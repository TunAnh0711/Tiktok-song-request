import { TikTokLiveConnection, WebcastEvent, ControlEvent } from 'tiktok-live-connector';
import { env } from '../config/env.js';
import type { ChatMessage } from '../types/index.js';

/**
 * Wrapper around tiktok-live-connector v2 that isolates the rest of the app from
 * the library. It emits normalized ChatMessage objects and auto-reconnects with
 * exponential backoff when the LIVE ends or the network blips.
 *
 * Payload shape verified against the installed v2.4.0 types: WebcastEvent.CHAT
 * delivers the raw `tiktok-live-proto/v3` WebcastChatMessage, where the text is
 * `content` and the user's handle is `user.displayId` (NOT the legacy
 * `comment` / `user.uniqueId`). Re-verify on library upgrades.
 */

/** Minimal shape of the v3-proto chat payload — only the fields we read. */
interface TikTokChatPayload {
  content?: string;
  user?: {
    displayId?: string;
    nickname?: string;
  };
}

/**
 * The library types its emitter surface via `typed-emitter`, whose CJS type
 * declarations fail to resolve under moduleResolution NodeNext — instances
 * appear to lack `.on()` at compile time even though the class extends
 * EventEmitter at runtime. This interface restores typed access to exactly the
 * events we consume (payloads verified against the installed v2.4.0 types).
 */
interface ConnectionEventSource {
  on(event: WebcastEvent.CHAT, handler: (data: TikTokChatPayload) => void): void;
  on(event: WebcastEvent.STREAM_END, handler: () => void): void;
  on(event: ControlEvent.CONNECTED, handler: (state: unknown) => void): void;
  on(event: ControlEvent.DISCONNECTED, handler: () => void): void;
  on(event: ControlEvent.ERROR, handler: (error: unknown) => void): void;
}

const INITIAL_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 30_000;
const BACKOFF_FACTOR = 2;
const UNKNOWN_USER = 'unknown';

export interface TikTokListener {
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  isConnected: () => boolean;
}

export function createTikTokListener(onChat: (msg: ChatMessage) => void): TikTokListener {
  let connected = false;
  let connection = buildConnection();
  let reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let manuallyStopped = false;

  function buildConnection(): TikTokLiveConnection {
    const conn = new TikTokLiveConnection(env.TIKTOK_USERNAME, {
      signApiKey: env.EULER_API_KEY,
    });
    const events = conn as unknown as ConnectionEventSource;

    events.on(WebcastEvent.CHAT, (data: TikTokChatPayload) => {
      const comment = data.content?.trim();
      if (!comment) return;
      onChat({
        uniqueId: data.user?.displayId ?? UNKNOWN_USER,
        nickname: data.user?.nickname ?? data.user?.displayId ?? UNKNOWN_USER,
        comment,
      });
    });

    events.on(ControlEvent.CONNECTED, (state: unknown) => {
      connected = true;
      reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS; // reset backoff on a healthy connection
      const roomId = isRecord(state) && state.roomId != null ? String(state.roomId) : 'unknown';
      console.log(`[tiktok] connected to @${env.TIKTOK_USERNAME}'s LIVE (room ${roomId})`);
    });

    events.on(WebcastEvent.STREAM_END, () => {
      console.log('[tiktok] LIVE ended');
    });

    events.on(ControlEvent.DISCONNECTED, () => {
      connected = false;
      console.warn('[tiktok] disconnected');
      scheduleReconnect();
    });

    events.on(ControlEvent.ERROR, (error: unknown) => {
      console.error(`[tiktok] error: ${describeError(error)}`);
    });

    return conn;
  }

  function scheduleReconnect(): void {
    if (manuallyStopped || reconnectTimer) return;
    console.log(`[tiktok] reconnecting in ${Math.round(reconnectDelayMs / 1000)}s...`);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connection = buildConnection();
      void openConnection();
    }, reconnectDelayMs);
    reconnectDelayMs = Math.min(reconnectDelayMs * BACKOFF_FACTOR, MAX_RECONNECT_DELAY_MS);
  }

  async function openConnection(): Promise<void> {
    try {
      await connection.connect();
    } catch (error) {
      console.error(`[tiktok] connect failed: ${describeError(error)}`);
      scheduleReconnect();
    }
  }

  return {
    connect: async () => {
      manuallyStopped = false;
      await openConnection();
    },
    disconnect: async () => {
      manuallyStopped = true;
      connected = false;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      try {
        await connection.disconnect();
      } catch (error) {
        console.error(`[tiktok] disconnect error: ${describeError(error)}`);
      }
    },
    isConnected: () => connected,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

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
