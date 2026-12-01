import { randomUUID } from 'node:crypto';
import { env, needsSetup } from './config/env.js';
import { openBrowser } from './util/browser.js';
import { logActivity } from './server/activity.js';
import { createTikTokListener, type TikTokListener } from './tiktok/listener.js';
import { parseCommand, SKIP_COMMAND } from './commands/parser.js';
import { CooldownTracker } from './commands/cooldown.js';
import { SongQueue } from './queue/queue.js';
import { isAuthorized } from './spotify/auth.js';
import { addToQueue, getCurrentlyPlaying, searchTrack, skipTrack } from './spotify/client.js';
import { searchYouTubeTrack } from './youtube/client.js';
import { isUserBanned, matchBlacklistedKeyword, recordHistory } from './store/data.js';
import { startServer } from './server/index.js';
import type { ChatMessage, GiftEvent, NowPlaying, SongRequest, VoteSkipState } from './types/index.js';

/**
 * Entrypoint: wires TikTok LIVE chat + gifts to YouTube (free built-in player)
 * OR Spotify Premium, with VIP Gift Priority, Viewer Vote-Skip, Blacklist,
 * History, and the real-time Liquid Glass overlay.
 */

const NOW_PLAYING_POLL_MS = 5000;

const queue = new SongQueue();
const cooldown = new CooldownTracker();

/** Users who sent qualifying gifts before requesting get VIP on their next !sr. */
const vipCredits = new Map<string, number>();
/** Viewers who voted !skip on the currently playing song. */
const skipVoters = new Set<string>();

let currentNowPlaying: NowPlaying | null = null;
let lastAdvancedUri: string | null = null;
let lastTrackKey: string | null = null;
let premiumDisabled = false;

let listener: TikTokListener | null = null;
let pollTimer: NodeJS.Timeout | null = null;

function getVoteSkipState(): VoteSkipState {
  return {
    current: skipVoters.size,
    required: env.VOTE_SKIP_THRESHOLD,
  };
}

function resetVotesIfTrackChanged(np: NowPlaying | null): void {
  const key = np ? `${np.trackUri ?? ''}|${np.title}|${np.artist}` : null;
  if (key !== lastTrackKey) {
    lastTrackKey = key;
    if (skipVoters.size > 0) {
      skipVoters.clear();
      server.emitVoteSkip(getVoteSkipState());
    }
  }
}

function startNextYouTubeSong(): boolean {
  const next = queue.shift();
  if (!next) {
    currentNowPlaying = null;
    resetVotesIfTrackChanged(null);
    server.emitNowPlaying(null);
    server.emitQueueUpdate(queue.list());
    return false;
  }

  currentNowPlaying = {
    source: 'youtube',
    trackUri: next.trackUri,
    videoId: next.videoId,
    title: next.title,
    artist: next.artist,
    coverUrl: next.coverUrl ?? null,
    requestedBy: next.requestedBy,
    isPriority: next.isPriority,
    isPlaying: true,
    progressMs: 0,
    durationMs: next.durationMs ?? 0,
  };

  recordHistory({
    id: next.id,
    source: 'youtube',
    trackUri: next.trackUri,
    videoId: next.videoId,
    title: next.title,
    artist: next.artist,
    coverUrl: next.coverUrl ?? null,
    requestedBy: next.requestedBy,
    isPriority: next.isPriority,
    playedAt: Date.now(),
  });

  resetVotesIfTrackChanged(currentNowPlaying);
  server.emitNowPlaying(currentNowPlaying);
  server.emitQueueUpdate(queue.list());
  console.log(`[youtube] ▶ Now playing: ${next.title} (@${next.requestedBy})`);
  return true;
}

async function refreshSpotifyNowPlayingOnce(): Promise<void> {
  try {
    const nowPlaying = await getCurrentlyPlaying();
    currentNowPlaying = nowPlaying;
    resetVotesIfTrackChanged(nowPlaying);
    server.emitNowPlaying(nowPlaying);
    reconcileSpotifyQueue(nowPlaying);
  } catch (error: unknown) {
    if (isAuthorized()) console.error(`[spotify] now-playing poll error: ${describeError(error)}`);
  }
}

async function performSkip(actor: string, reason?: string): Promise<{ ok: boolean; message: string }> {
  skipVoters.clear();
  server.emitVoteSkip(getVoteSkipState());

  if (env.PLAYER_MODE === 'youtube') {
    const hasNext = startNextYouTubeSong();
    const label = reason ?? `Bỏ qua bài (bởi @${actor})`;
    logActivity('ok', label);
    server.emitToast(`⏭ ${label}`, 'skip');
    return { ok: true, message: hasNext ? 'Đã chuyển sang bài tiếp theo.' : 'Đã bỏ qua (hàng chờ trống).' };
  }

  const result = await skipTrack();
  if (result.ok) {
    const label = reason ?? `Bỏ qua bài trên Spotify (bởi @${actor})`;
    logActivity('ok', label);
    server.emitToast(`⏭ ${label}`, 'skip');
    setTimeout(() => void refreshSpotifyNowPlayingOnce(), 500);
    return { ok: true, message: 'Đã chuyển sang bài tiếp theo.' };
  }
  logActivity('warn', `Bỏ qua thất bại: ${result.message}`);
  return { ok: false, message: result.message };
}

async function queueSongByQuery(
  query: string,
  requestedBy: string,
  options: { bypassCooldown?: boolean; forcePriority?: boolean } = {},
): Promise<{ ok: boolean; message: string }> {
  const { bypassCooldown = false, forcePriority = false } = options;
  const userKey = requestedBy.toLowerCase();

  if (!bypassCooldown && isUserBanned(userKey)) {
    logActivity('warn', `Chặn yêu cầu từ @${requestedBy} (trong danh sách chặn)`);
    return { ok: false, message: 'Người dùng bị chặn.' };
  }

  const blockedQuery = matchBlacklistedKeyword(query);
  if (!bypassCooldown && blockedQuery) {
    logActivity('warn', `Chặn từ khóa "${blockedQuery}" từ @${requestedBy}`);
    return { ok: false, message: `Từ khóa bị chặn: ${blockedQuery}` };
  }

  const giftCoins = vipCredits.get(userKey) ?? 0;
  const isPriority = forcePriority || giftCoins > 0;

  // VIP gift senders bypass normal cooldown
  if (!bypassCooldown && !isPriority && !cooldown.isAllowed(requestedBy)) {
    return {
      ok: false,
      message: `Đang cooldown (còn ${cooldown.remainingSeconds(requestedBy)}s).`,
    };
  }

  const maxDurationMs =
    env.MAX_SONG_DURATION_MINUTES > 0 ? env.MAX_SONG_DURATION_MINUTES * 60 * 1000 : 0;

  // ── Mode 1: YouTube Web Player (FREE, keyless) ──────────────────────────
  if (env.PLAYER_MODE === 'youtube') {
    const track = await searchYouTubeTrack(query).catch((error: unknown) => {
      console.error(`[youtube] search failed for "${query}": ${describeError(error)}`);
      logActivity('error', `Lỗi tìm YouTube cho "${query}"`);
      return null;
    });
    if (!track) {
      logActivity('warn', `Không tìm thấy bài "${query}" (@${requestedBy})`);
      return { ok: false, message: `Không tìm thấy "${query}" trên YouTube.` };
    }

    const blockedTitle = matchBlacklistedKeyword(`${track.title} ${track.artist}`);
    if (!bypassCooldown && blockedTitle) {
      logActivity('warn', `Chặn bài "${track.title}" (từ khóa cấm: ${blockedTitle})`);
      return { ok: false, message: `Bài hát chứa từ khóa bị chặn: ${blockedTitle}` };
    }

    if (!bypassCooldown && maxDurationMs > 0 && track.durationMs > maxDurationMs) {
      logActivity('warn', `Từ chối "${track.title}" vì dài quá ${env.MAX_SONG_DURATION_MINUTES} phút`);
      return { ok: false, message: `Bài hát dài quá ${env.MAX_SONG_DURATION_MINUTES} phút.` };
    }

    if (giftCoins > 0) vipCredits.delete(userKey);
    if (!bypassCooldown) cooldown.record(requestedBy);

    const request: SongRequest = {
      id: randomUUID(),
      source: 'youtube',
      trackUri: track.uri,
      videoId: track.videoId,
      title: track.title,
      artist: track.artist,
      coverUrl: track.coverUrl,
      durationMs: track.durationMs,
      requestedBy,
      requestedAt: Date.now(),
      isPriority,
      giftCoins: giftCoins > 0 ? giftCoins : undefined,
    };

    const added = queue.add(request);
    if (!added.ok) {
      const msg = added.reason === 'DUPLICATE' ? 'Bài này đã có trong hàng chờ.' : 'Hàng chờ đã đầy.';
      logActivity('warn', `${msg} ("${track.title}")`);
      return { ok: false, message: msg };
    }

    logActivity(
      'ok',
      `${isPriority ? '👑 VIP ' : ''}Thêm "${track.title}" bởi @${requestedBy}`,
    );

    if (!currentNowPlaying) {
      startNextYouTubeSong();
    } else {
      server.emitQueueUpdate(queue.list());
      server.emitToast(
        `${isPriority ? '👑 VIP ' : '🎵 '}+ ${track.title} — @${requestedBy}`,
        isPriority ? 'vip' : 'info',
      );
    }
    return { ok: true, message: `Đã thêm "${track.title}".` };
  }

  // ── Mode 2: Spotify Premium ─────────────────────────────────────────────
  if (premiumDisabled) {
    return { ok: false, message: 'Tài khoản Spotify chưa phải Premium.' };
  }

  const track = await searchTrack(query).catch((error: unknown) => {
    console.error(`[spotify] search failed for "${query}": ${describeError(error)}`);
    logActivity('error', `Lỗi tìm Spotify cho "${query}"`);
    return null;
  });
  if (!track) {
    logActivity('warn', `Không tìm thấy trên Spotify: "${query}" (@${requestedBy})`);
    return { ok: false, message: `Không tìm thấy "${query}" trên Spotify.` };
  }

  const blockedTitle = matchBlacklistedKeyword(`${track.title} ${track.artist}`);
  if (!bypassCooldown && blockedTitle) {
    logActivity('warn', `Chặn bài "${track.title}" (từ khóa cấm: ${blockedTitle})`);
    return { ok: false, message: `Bài hát chứa từ khóa bị chặn: ${blockedTitle}` };
  }

  if (!bypassCooldown && maxDurationMs > 0 && track.durationMs > maxDurationMs) {
    logActivity('warn', `Từ chối "${track.title}" vì dài quá ${env.MAX_SONG_DURATION_MINUTES} phút`);
    return { ok: false, message: `Bài hát dài quá ${env.MAX_SONG_DURATION_MINUTES} phút.` };
  }

  const result = await addToQueue(track.uri);
  if (result.ok) {
    if (giftCoins > 0) vipCredits.delete(userKey);
    if (!bypassCooldown) cooldown.record(requestedBy);
    const request: SongRequest = {
      id: randomUUID(),
      source: 'spotify',
      trackUri: track.uri,
      title: track.title,
      artist: track.artist,
      coverUrl: track.coverUrl,
      durationMs: track.durationMs,
      requestedBy,
      requestedAt: Date.now(),
      isPriority,
      giftCoins: giftCoins > 0 ? giftCoins : undefined,
    };
    const added = queue.add(request);
    logActivity('ok', `${isPriority ? '👑 VIP ' : ''}Thêm "${track.title} — ${track.artist}" bởi @${requestedBy}`);
    if (added.ok) {
      server.emitQueueUpdate(queue.list());
      server.emitToast(
        `${isPriority ? '👑 VIP ' : '🎵 '}+ ${track.title} — @${requestedBy}`,
        isPriority ? 'vip' : 'info',
      );
      return { ok: true, message: `Đã thêm "${track.title} — ${track.artist}".` };
    }
    return { ok: true, message: `Đã đẩy lên Spotify (${added.reason}).` };
  }

  switch (result.reason) {
    case 'NO_ACTIVE_DEVICE':
      logActivity('warn', 'Chưa có thiết bị Spotify đang phát — hãy bấm Play trên Spotify trước.');
      break;
    case 'NOT_PREMIUM':
      premiumDisabled = true;
      logActivity('error', 'Tài khoản Spotify không phải Premium — hãy chuyển sang chế độ YouTube miễn phí trong /setup!');
      break;
    case 'UNAUTHORIZED':
      logActivity('error', 'Chưa đăng nhập Spotify — bấm "Kết nối Spotify" trên Dashboard.');
      break;
    default:
      logActivity('error', `Lỗi Spotify: ${result.message}`);
  }
  return { ok: false, message: result.message };
}

const server = startServer({
  getQueue: () => queue.list(),
  getNowPlaying: () => currentNowPlaying,
  getVoteSkip: getVoteSkipState,
  isTikTokConnected: () => listener?.isConnected() ?? false,
  onAddManualRequest: (query, requestedBy, isPriority) =>
    queueSongByQuery(query, requestedBy || env.TIKTOK_USERNAME || 'streamer', {
      bypassCooldown: true,
      forcePriority: Boolean(isPriority),
    }),
  onSkipCurrent: () => performSkip(env.TIKTOK_USERNAME || 'streamer'),
  onRemoveQueueItem: (id) => {
    const removed = queue.remove(id);
    if (removed) {
      server.emitQueueUpdate(queue.list());
      logActivity('warn', 'Đã xóa 1 bài khỏi hàng chờ');
    }
    return removed;
  },
  onPromoteQueueItem: (id) => {
    const ok = queue.moveToTop(id);
    if (ok) {
      server.emitQueueUpdate(queue.list());
      logActivity('ok', '👑 Đã đẩy bài hát lên đầu hàng chờ');
    }
    return ok;
  },
  onClearQueue: () => {
    queue.clear();
    server.emitQueueUpdate(queue.list());
    logActivity('warn', 'Đã xóa toàn bộ hàng chờ');
  },
  onPlayerEnded: () => {
    if (env.PLAYER_MODE === 'youtube') {
      startNextYouTubeSong();
    }
  },
  onPlayerSync: (payload) => {
    if (env.PLAYER_MODE !== 'youtube' || !currentNowPlaying) return;
    if (typeof payload.isPlaying === 'boolean') currentNowPlaying.isPlaying = payload.isPlaying;
    if (typeof payload.progressMs === 'number') currentNowPlaying.progressMs = payload.progressMs;
    if (typeof payload.durationMs === 'number' && payload.durationMs > 0) {
      currentNowPlaying.durationMs = payload.durationMs;
    }
    server.emitNowPlaying(currentNowPlaying);
  },
});

const BASE_URL = `http://127.0.0.1:${env.PORT}`;

if (needsSetup) {
  console.log('[setup] first-time setup needed - opening /setup in your browser...');
  openBrowser(`${BASE_URL}/setup`);
} else {
  startBot();
}

function startBot(): void {
  openBrowser(`${BASE_URL}/`);

  if (env.PLAYER_MODE === 'spotify') {
    if (!isAuthorized()) {
      console.log('[spotify] not connected yet - click "Connect Spotify" on the dashboard.');
    }
    pollTimer = setInterval(() => {
      void refreshSpotifyNowPlayingOnce();
    }, NOW_PLAYING_POLL_MS);
  } else {
    console.log('[youtube] Running in FREE YouTube Web Player mode — audio plays directly from the Dashboard!');
  }

  listener = createTikTokListener({
    onChat: handleChat,
    onGift: handleGift,
  });
  void listener.connect();
}

// ── TikTok Chat & Gift handlers ───────────────────────────────────────────
function handleChat(msg: ChatMessage): void {
  const parsed = parseCommand(msg.comment);
  if (!parsed) return;

  if (parsed.command === SKIP_COMMAND) {
    handleSkipCommand(msg);
    return;
  }

  void queueSongByQuery(parsed.args, msg.uniqueId).catch((error: unknown) => {
    console.error(`[main] unhandled request error: ${describeError(error)}`);
  });
}

function handleGift(gift: GiftEvent): void {
  if (env.GIFT_PRIORITY_MIN_COINS <= 0) return;
  if (gift.diamondCount < env.GIFT_PRIORITY_MIN_COINS) return;

  const userKey = gift.uniqueId.toLowerCase();
  const promoted = queue.promoteByUser(userKey, gift.diamondCount);
  if (promoted) {
    server.emitQueueUpdate(queue.list());
    const text = `👑 @${gift.uniqueId} tặng ${gift.giftName} — đẩy "${promoted.title}" lên VIP!`;
    logActivity('ok', text);
    server.emitToast(text, 'vip');
    return;
  }

  const existing = vipCredits.get(userKey) ?? 0;
  vipCredits.set(userKey, existing + gift.diamondCount);
  const text = `👑 @${gift.uniqueId} tặng ${gift.giftName} — nhận 1 lượt order VIP!`;
  logActivity('ok', text);
  server.emitToast(text, 'vip');
}

function handleSkipCommand(msg: ChatMessage): void {
  const handle = msg.uniqueId.toLowerCase();
  const isOwner = env.TIKTOK_USERNAME && handle === env.TIKTOK_USERNAME.toLowerCase();
  const isMod = env.MOD_USERNAMES.includes(handle);

  if (isOwner || isMod) {
    void performSkip(msg.uniqueId).catch((error: unknown) => {
      console.error(`[mod] skip failed: ${describeError(error)}`);
    });
    return;
  }

  // Viewer Vote-Skip
  if (env.VOTE_SKIP_THRESHOLD <= 0 || !currentNowPlaying) return;
  if (isUserBanned(handle)) return;
  if (skipVoters.has(handle)) return;

  skipVoters.add(handle);
  const voteState = getVoteSkipState();
  server.emitVoteSkip(voteState);

  if (voteState.current >= voteState.required) {
    void performSkip(
      msg.uniqueId,
      `Đủ ${voteState.current}/${voteState.required} phiếu vote — tự động qua bài!`,
    );
  } else {
    const text = `🗳️ Vote bỏ qua bài: ${voteState.current}/${voteState.required} (@${msg.uniqueId})`;
    logActivity('warn', text);
    server.emitToast(text, 'skip');
  }
}

function reconcileSpotifyQueue(nowPlaying: NowPlaying | null): void {
  if (!nowPlaying) return;
  const head = queue.list()[0];
  if (!head) return;
  const matches =
    head.title.toLowerCase() === nowPlaying.title.toLowerCase() &&
    head.artist.toLowerCase() === nowPlaying.artist.toLowerCase();
  if (matches && head.trackUri !== lastAdvancedUri) {
    lastAdvancedUri = head.trackUri;
    const played = queue.shift();
    if (played) {
      recordHistory({
        id: played.id,
        source: 'spotify',
        trackUri: played.trackUri,
        title: played.title,
        artist: played.artist,
        coverUrl: played.coverUrl ?? null,
        requestedBy: played.requestedBy,
        isPriority: played.isPriority,
        playedAt: Date.now(),
      });
    }
    server.emitQueueUpdate(queue.list());
  }
}

// ── Graceful shutdown ─────────────────────────────────────────────────────
let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[main] received ${signal} - shutting down...`);
  if (pollTimer) clearInterval(pollTimer);
  const stopListener = listener ? listener.disconnect() : Promise.resolve();
  void stopListener.finally(() => process.exit(0));
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  console.error(`[main] unhandled promise rejection: ${describeError(reason)}`);
});

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null) {
    try {
      return JSON.stringify(error);
    } catch {
      return Object.prototype.toString.call(error);
    }
  }
  return String(error);
}
