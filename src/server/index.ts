import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import { Tunnel } from 'cloudflared';
import { env, needsSetup, setupMissing } from '../config/env.js';
import { currentSettings, saveSettings, scheduleRestart } from '../config/settings.js';
import { exchangeCodeForTokens, getAuthorizeUrl, isAuthorized } from '../spotify/auth.js';
import { openBrowser } from '../util/browser.js';
import { recentActivity } from './activity.js';
import type { NowPlaying, SongRequest } from '../types/index.js';

/**
 * Express + Socket.IO server. Serves the overlay, the status dashboard, the
 * first-run setup wizard, and the Spotify OAuth callback — and pushes queue /
 * now-playing updates to every connected overlay in real time.
 *
 * Bound to 127.0.0.1 only: the settings API reads and writes credentials, so
 * nothing outside this machine may reach it.
 */

const dirName = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(dirName, '../../public');
const BIND_HOST = '127.0.0.1';

const QUEUE_UPDATE_EVENT = 'queue:update';
const NOWPLAYING_UPDATE_EVENT = 'nowplaying:update';
/** Lets the HTTP response flush before the process exits. */
const SHUTDOWN_DELAY_MS = 300;
/** Long enough for the "already running" browser open to spawn before we exit. */
const ALREADY_RUNNING_EXIT_DELAY_MS = 2500;

/** State accessors main.ts provides so the server can report and snapshot. */
export interface ServerDeps {
  getQueue: () => SongRequest[];
  getNowPlaying: () => NowPlaying | null;
  isTikTokConnected: () => boolean;
  onAddManualRequest?: (query: string, requestedBy?: string) => Promise<{ ok: boolean; message: string }>;
  onSkipCurrent?: () => Promise<{ ok: boolean; message: string }>;
  onRemoveQueueItem?: (id: string) => boolean;
  onClearQueue?: () => void;
}

/** What startServer() hands back so main.ts can push updates. */
export interface ServerHandle {
  io: SocketIOServer;
  emitQueueUpdate: (list: SongRequest[]) => void;
  emitNowPlaying: (nowPlaying: NowPlaying | null) => void;
}

export function startServer(deps: ServerDeps): ServerHandle {
  const app = express();
  const httpServer = createServer(app);
  const io = new SocketIOServer(httpServer);

  // Guard /api against DNS-rebinding: the Host header must be a local origin.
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

  let activeTunnel: Tunnel | null = null;
  let publicOverlayOrigin: string | null = null;
  let tunnelStatus: 'idle' | 'starting' | 'active' | 'error' = 'idle';
  let tunnelError: string | null = null;

  function stopHttpsTunnel(): void {
    if (!activeTunnel) return;
    try {
      const t = activeTunnel as unknown as { stop?: () => void; _stop?: () => void; process?: { kill: () => void } };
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
        console.log(`[tunnel] HTTPS overlay ready for TikTok LIVE Studio -> ${url}/overlay`);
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

  // ── Status + settings API (dashboard/wizard) ──────────────────────────────
  app.get('/api/status', (_req, res) => {
    res.json({
      needsSetup,
      setupMissing,
      tiktokUsername: env.TIKTOK_USERNAME,
      tiktokConnected: deps.isTikTokConnected(),
      spotifyAuthorized: isAuthorized(),
      nowPlaying: deps.getNowPlaying(),
      queue: deps.getQueue(),
      queueLength: deps.getQueue().length,
      commandPrefix: env.COMMAND_PREFIX,
      port: env.PORT,
      tunnelStatus,
      publicOverlayOrigin,
      tunnelError,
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

  app.post('/api/queue/add', async (req, res) => {
    const body = req.body as { query?: unknown; requestedBy?: unknown } | undefined;
    const query = typeof body?.query === 'string' ? body.query.trim() : '';
    const requestedBy = typeof body?.requestedBy === 'string' && body.requestedBy.trim()
      ? body.requestedBy.trim().replace(/^@/, '')
      : env.TIKTOK_USERNAME || 'streamer';
    if (!query) {
      res.status(400).json({ ok: false, message: 'Please enter a song name or Spotify link.' });
      return;
    }
    if (!deps.onAddManualRequest) {
      res.status(503).json({ ok: false, message: 'Bot is not started yet.' });
      return;
    }
    const result = await deps.onAddManualRequest(query, requestedBy);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/queue/skip', async (_req, res) => {
    if (!deps.onSkipCurrent) {
      res.status(503).json({ ok: false, message: 'Bot is not started yet.' });
      return;
    }
    const result = await deps.onSkipCurrent();
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.delete('/api/queue/:id', (req, res) => {
    const removed = deps.onRemoveQueueItem ? deps.onRemoveQueueItem(req.params.id) : false;
    res.json({ ok: removed });
  });

  app.post('/api/queue/clear', (_req, res) => {
    deps.onClearQueue?.();
    res.json({ ok: true });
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
    const value = (key: string): string => {
      const raw = (body as Record<string, unknown>)[key];
      return typeof raw === 'string' ? raw : '';
    };
    const error = saveSettings({
      tiktokUsername: value('tiktokUsername'),
      eulerApiKey: value('eulerApiKey'),
      spotifyClientId: value('spotifyClientId'),
      spotifyClientSecret: value('spotifyClientSecret'),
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

  // ── Realtime ─────────────────────────────────────────────────────────────
  io.on('connection', (socket) => {
    // Hand the new overlay the current state right away so it isn't blank until
    // the next update.
    socket.emit(QUEUE_UPDATE_EVENT, deps.getQueue());
    socket.emit(NOWPLAYING_UPDATE_EVENT, deps.getNowPlaying());
  });

  const base = `http://127.0.0.1:${env.PORT}`;

  // A second double-click while the bot runs should behave like "show me the
  // app": open the existing instance's dashboard and quietly bow out.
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
    console.log(`[server] listening on ${base}`);
    console.log(`[server] dashboard  -> ${base}/`);
    console.log(`[server] overlay for LIVE Studio -> ${base}/overlay`);
  });

  return {
    io,
    emitQueueUpdate: (list) => io.emit(QUEUE_UPDATE_EVENT, list),
    emitNowPlaying: (nowPlaying) => io.emit(NOWPLAYING_UPDATE_EVENT, nowPlaying),
  };
}

/** Tiny HTML page for the OAuth callback responses. */
function page(title: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;background:#121212;color:#fff;display:grid;place-items:center;height:100vh;margin:0}
.card{text-align:center;padding:2rem 3rem;background:#1db95422;border:1px solid #1db95466;border-radius:12px}
h1{margin:0 0 .5rem;font-size:1.4rem}</style></head>
<body><div class="card"><h1>${title}</h1><p>${body}</p></div></body></html>`;
}
