import { TikTokLiveConnection, WebcastEvent, ControlEvent } from 'tiktok-live-connector';
import { env } from '../config/env.js';
import type { ChatMessage, GiftEvent } from '../types/index.js';

/**
 * Wrapper around tiktok-live-connector v2 that emits normalized ChatMessage and
 * GiftEvent objects and auto-reconnects with exponential backoff.
 */

interface TikTokChatPayload {
  content?: string;
  user?: {
    displayId?: string;
    uniqueId?: string;
    nickname?: string;
  };
}

interface TikTokGiftPayload {
  giftName?: string;
  gift?: {
    name?: string;
    diamond_count?: number;
    diamondCount?: number;
    type?: number;
  };
  diamondCount?: number;
  repeatCount?: number;
  repeatEnd?: boolean;
  giftType?: number;
  user?: {
    displayId?: string;
    uniqueId?: string;
    nickname?: string;
  };
}

interface ConnectionEventSource {
  on(event: WebcastEvent.CHAT, handler: (data: TikTokChatPayload) => void): void;
  on(event: WebcastEvent.GIFT, handler: (data: TikTokGiftPayload) => void): void;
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

export interface TikTokListenerHandlers {
  onChat: (msg: ChatMessage) => void;
  onGift?: (gift: GiftEvent) => void;
}

export function createTikTokListener(handlers: TikTokListenerHandlers): TikTokListener {
  let connected = false;
  let connection = buildConnection();
  let reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let manuallyStopped = false;

  function buildConnection(): TikTokLiveConnection {
    const options: Record<string, unknown> = {};
    if (env.EULER_API_KEY) {
      options.signApiKey = env.EULER_API_KEY;
    }
    const conn = new TikTokLiveConnection(env.TIKTOK_USERNAME, options);
    const events = conn as unknown as ConnectionEventSource;

    events.on(WebcastEvent.CHAT, (data: TikTokChatPayload) => {
      const comment = data.content?.trim();
      if (!comment) return;
      const handle = data.user?.displayId ?? data.user?.uniqueId ?? UNKNOWN_USER;
      handlers.onChat({
        uniqueId: handle,
        nickname: data.user?.nickname ?? handle,
        comment,
      });
    });

    events.on(WebcastEvent.GIFT, (data: TikTokGiftPayload) => {
      if (!handlers.onGift) return;
      // Streakable gifts (type 1) fire repeatedly until repeatEnd === true
      const giftType = data.giftType ?? data.gift?.type ?? 0;
      if (giftType === 1 && !data.repeatEnd) return;

      const handle = data.user?.displayId ?? data.user?.uniqueId ?? UNKNOWN_USER;
      const repeatCount = Math.max(1, Number(data.repeatCount) || 1);
      const unitDiamonds = Number(data.diamondCount ?? data.gift?.diamondCount ?? data.gift?.diamond_count) || 1;
      const giftName = data.giftName ?? data.gift?.name ?? 'Gift';

      handlers.onGift({
        uniqueId: handle,
        nickname: data.user?.nickname ?? handle,
        giftName,
        diamondCount: unitDiamonds * repeatCount,
        repeatCount,
      });
    });

    events.on(ControlEvent.CONNECTED, (state: unknown) => {
      connected = true;
      reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS;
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
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      connected = false;
      await connection.disconnect();
    },
    isConnected: () => connected,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (isRecord(error)) {
    try {
      return JSON.stringify(error);
    } catch {
      return Object.prototype.toString.call(error);
    }
  }
  return String(error);
}
