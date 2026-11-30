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
import { startServer } from './server/index.js';
import type { ChatMessage, NowPlaying, SongRequest } from './types/index.js';

/**
 * Entrypoint: wires the TikTok chat listener to the command pipeline, Spotify,
 * the in-memory queue, and the realtime overlay. When credentials are missing
 * it boots into setup mode: only the web server runs, and the browser is
 * pointed at the /setup wizard.
 */

const NOW_PLAYING_POLL_MS = 5000;

const queue = new SongQueue();
const cooldown = new CooldownTracker();

/** Latest now-playing snapshot, shared with newly-connected overlays. */
let currentNowPlaying: NowPlaying | null = null;
/** Track URI we last advanced past, so we shift the overlay queue only once per song. */
let lastAdvancedUri: string | null = null;
/** Latched once we learn the account isn't Premium, to stop hammering the API. */
let premiumDisabled = false;

let listener: TikTokListener | null = null;
let pollTimer: NodeJS.Timeout | null = null;

async function refreshNowPlayingOnce(): Promise<void> {
  try {
    const nowPlaying = await getCurrentlyPlaying();
    currentNowPlaying = nowPlaying;
    server.emitNowPlaying(nowPlaying);
    reconcileQueue(nowPlaying);
  } catch (error: unknown) {
    if (isAuthorized()) console.error(`[spotify] now-playing poll error: ${describeError(error)}`);
  }
}

async function performSkip(actor: string): Promise<{ ok: boolean; message: string }> {
  const result = await skipTrack();
  if (result.ok) {
    logActivity('ok', `Skipped current track (by @${actor})`);
    console.log(`[spotify] skipped current track (by @${actor})`);
    setTimeout(() => void refreshNowPlayingOnce(), 500);
    return { ok: true, message: 'Skipped current track.' };
  }
  logActivity('warn', `Skip failed: ${result.message}`);
  return { ok: false, message: result.message };
}

async function queueSongByQuery(
  query: string,
  requestedBy: string,
  bypassCooldown = false,
): Promise<{ ok: boolean; message: string }> {
  if (premiumDisabled) {
    return { ok: false, message: 'Spotify account is not Premium.' };
  }
  if (!bypassCooldown && !cooldown.isAllowed(requestedBy)) {
    return {
      ok: false,
      message: `Cooldown active (${cooldown.remainingSeconds(requestedBy)}s left).`,
    };
  }

  const track = await searchTrack(query).catch((error: unknown) => {
    console.error(`[spotify] search failed for "${query}": ${describeError(error)}`);
    logActivity('error', `Spotify search failed for "${query}"`);
    return null;
  });
  if (!track) {
    console.log(`[spotify] no match for "${query}" (requested by @${requestedBy})`);
    logActivity('warn', `No Spotify match for "${query}" (asked by @${requestedBy})`);
    return { ok: false, message: `No Spotify match for "${query}".` };
  }

  const result = await addToQueue(track.uri);
  if (result.ok) {
    if (!bypassCooldown) cooldown.record(requestedBy);
    const request: SongRequest = {
      id: randomUUID(),
      trackUri: track.uri,
      title: track.title,
      artist: track.artist,
      coverUrl: track.coverUrl,
      durationMs: track.durationMs,
      requestedBy,
      requestedAt: Date.now(),
    };
    const added = queue.add(request);
    logActivity('ok', `Queued "${track.title} — ${track.artist}" for @${requestedBy}`);
    if (added.ok) {
      server.emitQueueUpdate(queue.list());
      console.log(`[queue] + ${track.title} — ${track.artist} (@${requestedBy})`);
      return { ok: true, message: `Queued "${track.title} — ${track.artist}".` };
    }
    console.log(`[queue] queued on Spotify but not listed in overlay (${added.reason})`);
    return { ok: true, message: `Queued on Spotify (${added.reason}).` };
  }

  switch (result.reason) {
    case 'NO_ACTIVE_DEVICE':
      console.warn(
        '!! [spotify] NO ACTIVE DEVICE - open Spotify and press play on some device so the bot can queue tracks.',
      );
      logActivity('warn', 'No active Spotify device — press play in Spotify so requests can queue.');
      break;
    case 'NOT_PREMIUM':
      premiumDisabled = true;
      console.error('[spotify] account is not Premium — song requests disabled for this session.');
      logActivity('error', 'This Spotify account is not Premium — requests are disabled.');
      break;
    case 'UNAUTHORIZED':
      console.error(`[spotify] ${result.message} (open ${BASE_URL}/login)`);
      logActivity('error', 'Spotify login is invalid — click "Connect Spotify" on the dashboard.');
      break;
    default:
      console.error(`[spotify] queue failed: ${result.message}`);
      logActivity('error', `Spotify queue failed: ${result.message}`);
  }
  return { ok: false, message: result.message };
}

const server = startServer({
  getQueue: () => queue.list(),
  getNowPlaying: () => currentNowPlaying,
  isTikTokConnected: () => listener?.isConnected() ?? false,
  onAddManualRequest: (query, requestedBy) =>
    queueSongByQuery(query, requestedBy || env.TIKTOK_USERNAME || 'streamer', true),
  onSkipCurrent: () => performSkip(env.TIKTOK_USERNAME || 'streamer'),
  onRemoveQueueItem: (id) => {
    const removed = queue.remove(id);
    if (removed) {
      server.emitQueueUpdate(queue.list());
      logActivity('warn', 'Removed a song from the overlay queue');
    }
    return removed;
  },
  onClearQueue: () => {
    queue.clear();
    server.emitQueueUpdate(queue.list());
    logActivity('warn', 'Cleared the overlay queue');
  },
});

const BASE_URL = `http://127.0.0.1:${env.PORT}`;

if (needsSetup) {
  console.log('[setup] first-time setup needed - opening the setup page in your browser...');
  console.log(`[setup] (if it does not open, go to ${BASE_URL}/setup yourself)`);
  openBrowser(`${BASE_URL}/setup`);
} else {
  startBot();
}

function startBot(): void {
  // The bot runs windowless — the dashboard tab IS the app, so always show it.
  openBrowser(`${BASE_URL}/`);
  if (!isAuthorized()) {
    console.log('[spotify] not connected yet - click "Connect Spotify" on the dashboard.');
  }

  pollTimer = setInterval(() => {
    void refreshNowPlayingOnce();
  }, NOW_PLAYING_POLL_MS);

  listener = createTikTokListener(handleChat);
  void listener.connect();
}

// ── Command handling ──────────────────────────────────────────────────────
function handleChat(msg: ChatMessage): void {
  const parsed = parseCommand(msg.comment);
  if (!parsed) return;

  if (parsed.command === SKIP_COMMAND) {
    handleSkip(msg);
    return;
  }

  // Any non-skip command is the song-request prefix (parser guarantees this).
  void handleSongRequest(msg, parsed.args).catch((error: unknown) => {
    console.error(`[main] unhandled request error: ${describeError(error)}`);
  });
}

function handleSkip(msg: ChatMessage): void {
  const handle = msg.uniqueId.toLowerCase();
  const isOwner = env.TIKTOK_USERNAME && handle === env.TIKTOK_USERNAME.toLowerCase();
  const isMod = env.MOD_USERNAMES.includes(handle);
  if (!isOwner && !isMod) return;
  void performSkip(msg.uniqueId).catch((error: unknown) => {
    console.error(`[mod] skip failed: ${describeError(error)}`);
  });
}

async function handleSongRequest(msg: ChatMessage, query: string): Promise<void> {
  await queueSongByQuery(query, msg.uniqueId, false);
}

// ── Now-playing polling + overlay queue reconciliation ────────────────────
function reconcileQueue(nowPlaying: NowPlaying | null): void {
  if (!nowPlaying) return;
  const head = queue.list()[0];
  if (!head) return;
  const matches =
    head.title.toLowerCase() === nowPlaying.title.toLowerCase() &&
    head.artist.toLowerCase() === nowPlaying.artist.toLowerCase();
  if (matches && head.trackUri !== lastAdvancedUri) {
    lastAdvancedUri = head.trackUri;
    queue.shift();
    server.emitQueueUpdate(queue.list());
    console.log(`[queue] "${head.title}" is now playing — advanced overlay`);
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

// Never let a stray rejection take down the whole bot.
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
