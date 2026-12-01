import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import { Tunnel } from 'cloudflared';
import { env, needsSetup, setupMissing } from '../config/env.js';
import { currentSettings, saveSettings, scheduleRestart } from '../config/settings.js';
import { exchangeCodeForTokens, getAuthorizeUrl, isAuthorized } from '../spotify/auth.js';
import {
  addBannedUser,
  addBlacklistKeyword,
  getBlacklist,
  getHistory,
  removeBannedUser,
  removeBlacklistKeyword,
} from '../store/data.js';
import { openBrowser } from '../util/browser.js';
import { recentActivity } from './activity.js';
import type { NowPlaying, PlayerMode, SongRequest, VoteSkipState } from '../types/index.js';

const dirName = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(dirName, '../../public');
const BIND_HOST = '127.0.0.1';

const QUEUE_UPDATE_EVENT = 'queue:update';
const NOWPLAYING_UPDATE_EVENT = 'nowplaying:update';
const VOTESKIP_UPDATE_EVENT = 'voteskip:update';
const OVERLAY_TOAST_EVENT = 'overlay:toast';
const SHUTDOWN_DELAY_MS = 300;
const ALREADY_RUNNING_EXIT_DELAY_MS = 2500;

export interface ServerDeps {
  getQueue: () => SongRequest[];
  getNowPlaying: () => NowPlaying | null;
  getVoteSkip: () => VoteSkipState;
  isTikTokConnected: () => boolean;
  onAddManualRequest?: (
    query: string,
    requestedBy?: string,
    isPriority?: boolean,
  ) => Promise<{ ok: boolean; message: string }>;
  onSkipCurrent?: () => Promise<{ ok: boolean; message: string }>;
  onRemoveQueueItem?: (id: string) => boolean;
  onPromoteQueueItem?: (id: string) => boolean;
  onClearQueue?: () => void;
  onPlayerEnded?: () => void;
  onPlayerSync?: (payload: { isPlaying?: boolean; progressMs?: number; durationMs?: number }) => void;
}

export interface ServerHandle {
  io: SocketIOServer;
  emitQueueUpdate: (list: SongRequest[]) => void;
  emitNowPlaying: (nowPlaying: NowPlaying | null) => void;
  emitVoteSkip: (state: VoteSkipState) => void;
  emitToast: (text: string, kind?: 'info' | 'vip' | 'skip') => void;
}

export function startServer(deps: ServerDeps): ServerHandle {
  const app = express();
  const httpServer = createServer(app);
  const io = new SocketIOServer(httpServer);

  // Guard /api against DNS-rebinding & public tunnel access: only local Host allowed.
  const LOCAL_HOSTS = new Set([
    `127.0.0.1:${env.PORT}`,
    `localhost:${env.PORT}`,
    '127.0.0.1',
    'localhost',
  ]);
  app.use('/api', (req, res, next) => {
    if (!LOCAL_HOSTS.has(req.headers.host ?? '')) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    next();
  });
  app.use(express.json());

  // ── Pages ─────────────────────────────────────────────────────────────────
  const servePage = (file: string) => (_req: express.Request, res: express.Response): void => {
    res.sendFile(path.join(PUBLIC_DIR, file));
  };
  app.get('/', servePage('dashboard.html'));
  app.get('/setup', servePage('setup.html'));
  app.get('/overlay', servePage('overlay.html'));
  app.use('/public', express.static(PUBLIC_DIR));

  // ── Cloudflare Quick Tunnel (HTTPS for TikTok LIVE Studio) ────────────────
  let activeTunnel: Tunnel | null = null;
  let publicOverlayOrigin: string | null = null;
  let tunnelStatus: 'idle' | 'starting' | 'active' | 'error' = 'idle';
  let tunnelError: string | null = null;

  function stopHttpsTunnel(): void {
    if (!activeTunnel) return;
    try {
      const t = activeTunnel as unknown as {
        stop?: () => void;
        _stop?: () => void;
        process?: { kill: () => void };
      };
      if (typeof t.stop === 'function') t.stop();
      else if (typeof t._stop === 'function') t._stop();
      else if (t.process) t.process.kill();
    } catch {
      // ignore cleanup errors
    }
    activeTunnel = null;
    publicOverlayOrigin = null;
    tunnelStatus = 'idle';
    tunnelError = null;
  }

  function startHttpsTunnel(): void {
    if (activeTunnel || tunnelStatus === 'starting') return;
    tunnelStatus = 'starting';
    tunnelError = null;
    try {
      const tunnel = Tunnel.quick(`http://127.0.0.1:${env.PORT}`);
      activeTunnel = tunnel;
      tunnel.on('url', (url: string) => {
        publicOverlayOrigin = url;
        tunnelStatus = 'active';
        tunnelError = null;
        console.log(`\n========================================================`);
        console.log(`🚀 Link HTTPS cho TikTok LIVE Studio (dán trực tiếp):`);
        console.log(`   ${url}/overlay?theme=liquid&max=8&width=480&scale=1`);
        console.log(`========================================================\n`);
      });
      tunnel.on('error', (err: Error) => {
        tunnelStatus = 'error';
        tunnelError = err?.message ?? String(err);
        console.error(`[tunnel] error: ${tunnelError}`);
      });
      tunnel.on('exit', () => {
        activeTunnel = null;
        publicOverlayOrigin = null;
        if (tunnelStatus === 'active' || tunnelStatus === 'starting') {
          tunnelStatus = 'idle';
        }
      });
    } catch (err) {
      tunnelStatus = 'error';
      tunnelError = err instanceof Error ? err.message : String(err);
    }
  }

  // ── Status & Settings API ─────────────────────────────────────────────────
  app.get('/api/status', (_req, res) => {
    res.json({
      needsSetup,
      setupMissing,
      playerMode: env.PLAYER_MODE,
      tiktokUsername: env.TIKTOK_USERNAME,
      tiktokConnected: deps.isTikTokConnected(),
      spotifyAuthorized: isAuthorized(),
      nowPlaying: deps.getNowPlaying(),
      queue: deps.getQueue(),
      queueLength: deps.getQueue().length,
      voteSkip: deps.getVoteSkip(),
      giftPriorityMinCoins: env.GIFT_PRIORITY_MIN_COINS,
      commandPrefix: env.COMMAND_PREFIX,
      port: env.PORT,
      tunnelStatus,
      publicOverlayOrigin,
      tunnelError,
      blacklist: getBlacklist(),
      history: getHistory().slice(0, 20),
      activity: recentActivity(),
    });
  });

  app.post('/api/tunnel/start', (_req, res) => {
    startHttpsTunnel();
    res.json({ ok: true, tunnelStatus, publicOverlayOrigin });
  });

  app.post('/api/tunnel/stop', (_req, res) => {
    stopHttpsTunnel();
    res.json({ ok: true, tunnelStatus });
  });

  // ── Queue & Player Control API ────────────────────────────────────────────
  app.post('/api/queue/add', async (req, res) => {
    const body = req.body as { query?: unknown; requestedBy?: unknown; isPriority?: unknown } | undefined;
    const query = typeof body?.query === 'string' ? body.query.trim() : '';
    const requestedBy =
      typeof body?.requestedBy === 'string' && body.requestedBy.trim()
        ? body.requestedBy.trim().replace(/^@/, '')
        : env.TIKTOK_USERNAME || 'streamer';
    const isPriority = Boolean(body?.isPriority);
    if (!query) {
      res.status(400).json({ ok: false, message: 'Vui lòng nhập tên bài hát hoặc link.' });
      return;
    }
    if (!deps.onAddManualRequest) {
      res.status(503).json({ ok: false, message: 'Bot chưa khởi động.' });
      return;
    }
    const result = await deps.onAddManualRequest(query, requestedBy, isPriority);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/queue/skip', async (_req, res) => {
    if (!deps.onSkipCurrent) {
      res.status(503).json({ ok: false, message: 'Bot chưa khởi động.' });
      return;
    }
    const result = await deps.onSkipCurrent();
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/queue/:id/promote', (req, res) => {
    const ok = deps.onPromoteQueueItem ? deps.onPromoteQueueItem(req.params.id) : false;
    res.json({ ok });
  });

  app.delete('/api/queue/:id', (req, res) => {
    const ok = deps.onRemoveQueueItem ? deps.onRemoveQueueItem(req.params.id) : false;
    res.json({ ok });
  });

  app.post('/api/queue/clear', (_req, res) => {
    deps.onClearQueue?.();
    res.json({ ok: true });
  });

  app.post('/api/player/ended', (_req, res) => {
    deps.onPlayerEnded?.();
    res.json({ ok: true });
  });

  app.post('/api/player/sync', (req, res) => {
    const body = req.body as { isPlaying?: unknown; progressMs?: unknown; durationMs?: unknown } | undefined;
    deps.onPlayerSync?.({
      isPlaying: typeof body?.isPlaying === 'boolean' ? body.isPlaying : undefined,
      progressMs: typeof body?.progressMs === 'number' ? body.progressMs : undefined,
      durationMs: typeof body?.durationMs === 'number' ? body.durationMs : undefined,
    });
    res.json({ ok: true });
  });

  // ── Blacklist & History API ───────────────────────────────────────────────
  app.get('/api/blacklist', (_req, res) => {
    res.json(getBlacklist());
  });

  app.post('/api/blacklist/keyword', (req, res) => {
    const kw = typeof (req.body as { value?: unknown })?.value === 'string'
      ? (req.body as { value: string }).value
      : '';
    res.json({ ok: addBlacklistKeyword(kw), blacklist: getBlacklist() });
  });

  app.delete('/api/blacklist/keyword', (req, res) => {
    const kw = typeof (req.body as { value?: unknown })?.value === 'string'
      ? (req.body as { value: string }).value
      : '';
    res.json({ ok: removeBlacklistKeyword(kw), blacklist: getBlacklist() });
  });

  app.post('/api/blacklist/user', (req, res) => {
    const u = typeof (req.body as { value?: unknown })?.value === 'string'
      ? (req.body as { value: string }).value
      : '';
    res.json({ ok: addBannedUser(u), blacklist: getBlacklist() });
  });

  app.delete('/api/blacklist/user', (req, res) => {
    const u = typeof (req.body as { value?: unknown })?.value === 'string'
      ? (req.body as { value: string }).value
      : '';
    res.json({ ok: removeBannedUser(u), blacklist: getBlacklist() });
  });

  app.get('/api/history', (_req, res) => {
    res.json(getHistory());
  });

  app.post('/api/shutdown', (_req, res) => {
    console.log('[server] stop requested from the dashboard - shutting down');
    stopHttpsTunnel();
    res.json({ ok: true });
    setTimeout(() => process.exit(0), SHUTDOWN_DELAY_MS);
  });

  app.get('/api/settings', (_req, res) => {
    res.json(currentSettings());
  });

  app.post('/api/settings', (req, res) => {
    const body: unknown = req.body;
    if (typeof body !== 'object' || body === null) {
      res.status(400).json({ error: 'Invalid request body.' });
      return;
    }
    const rec = body as Record<string, unknown>;
    const str = (key: string, fallback = ''): string =>
      typeof rec[key] === 'string' ? rec[key] : fallback;
    const num = (key: string, fallback: number): number => {
      const n = Number(rec[key]);
      return Number.isFinite(n) ? n : fallback;
    };

    const mode: PlayerMode = str('playerMode') === 'spotify' ? 'spotify' : 'youtube';
    const error = saveSettings({
      playerMode: mode,
      tiktokUsername: str('tiktokUsername'),
      eulerApiKey: str('eulerApiKey'),
      spotifyClientId: str('spotifyClientId'),
      spotifyClientSecret: str('spotifyClientSecret'),
      commandPrefix: str('commandPrefix', env.COMMAND_PREFIX),
      userCooldownSeconds: num('userCooldownSeconds', env.USER_COOLDOWN_SECONDS),
      giftPriorityMinCoins: num('giftPriorityMinCoins', env.GIFT_PRIORITY_MIN_COINS),
      voteSkipThreshold: num('voteSkipThreshold', env.VOTE_SKIP_THRESHOLD),
      maxSongDurationMinutes: num('maxSongDurationMinutes', env.MAX_SONG_DURATION_MINUTES),
      modUsernames: str('modUsernames', env.MOD_USERNAMES.join(', ')),
    });
    if (error) {
      res.status(400).json({ error });
      return;
    }
    res.json({ ok: true });
    scheduleRestart();
  });

  // ── Spotify OAuth ─────────────────────────────────────────────────────────
  app.get('/login', (_req, res) => {
    res.redirect(getAuthorizeUrl());
  });

  app.get('/callback', (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : null;
    if (!code) {
      res.status(400).send(page('Spotify authorization failed', 'Missing ?code from Spotify.'));
      return;
    }
    exchangeCodeForTokens(code)
      .then(() => {
        console.log('[spotify] authorized — tokens acquired and saved');
        res.send(
          page(
            'Spotify connected ✅',
            'You can close this tab. The bot remembers this login on future starts.',
          ),
        );
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'Unknown error';
        console.error(`[spotify] authorization failed: ${message}`);
        res.status(500).send(page('Spotify authorization failed', message));
      });
  });

  // ── Realtime Socket.IO ────────────────────────────────────────────────────
  io.on('connection', (socket) => {
    socket.emit(QUEUE_UPDATE_EVENT, deps.getQueue());
    socket.emit(NOWPLAYING_UPDATE_EVENT, deps.getNowPlaying());
    socket.emit(VOTESKIP_UPDATE_EVENT, deps.getVoteSkip());
  });

  const base = `http://127.0.0.1:${env.PORT}`;

  httpServer.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.log('[server] the bot is already running - opening its dashboard instead.');
      openBrowser(`${base}/`);
      setTimeout(() => process.exit(0), ALREADY_RUNNING_EXIT_DELAY_MS);
      return;
    }
    console.error(`[server] failed to start: ${error.message}`);
    process.exit(1);
  });

  httpServer.listen(env.PORT, BIND_HOST, () => {
    console.log(`[server] listening on ${base} (mode: ${env.PLAYER_MODE.toUpperCase()})`);
    console.log(`[server] dashboard -> ${base}/`);
    console.log(`[server] overlay   -> ${base}/overlay`);
    if (env.AUTO_HTTPS_TUNNEL) {
      console.log('[tunnel] auto-starting Cloudflare HTTPS tunnel for TikTok LIVE Studio...');
      startHttpsTunnel();
    }
  });

  process.on('SIGINT', stopHttpsTunnel);
  process.on('SIGTERM', stopHttpsTunnel);
  process.on('exit', stopHttpsTunnel);

  return {
    io,
    emitQueueUpdate: (list) => io.emit(QUEUE_UPDATE_EVENT, list),
    emitNowPlaying: (nowPlaying) => io.emit(NOWPLAYING_UPDATE_EVENT, nowPlaying),
    emitVoteSkip: (state) => io.emit(VOTESKIP_UPDATE_EVENT, state),
    emitToast: (text, kind = 'info') => io.emit(OVERLAY_TOAST_EVENT, { text, kind }),
  };
}

function page(title: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;background:#121212;color:#fff;display:grid;place-items:center;height:100vh;margin:0}
.card{text-align:center;padding:2rem 3rem;background:#1db95422;border:1px solid #1db95466;border-radius:12px}
h1{margin:0 0 .5rem;font-size:1.4rem}</style></head>
<body><div class="card"><h1>${title}</h1><p>${body}</p></div></body></html>`;
}
