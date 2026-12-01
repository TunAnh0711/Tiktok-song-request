/**
 * Shared interfaces across all modules (types only, no runtime logic).
 */

export type PlayerMode = 'youtube' | 'spotify';
export type TrackSource = 'youtube' | 'spotify';

/** A single chat comment normalized from tiktok-live-connector. */
export interface ChatMessage {
  uniqueId: string;
  nickname: string;
  comment: string;
}

/** Normalized TikTok gift event used for VIP priority queue. */
export interface GiftEvent {
  uniqueId: string;
  nickname: string;
  giftName: string;
  diamondCount: number;
  repeatCount: number;
}

/** Result of parsing a chat comment into a bot command. */
export interface ParsedCommand {
  command: string;
  args: string;
}

/** A song request living in the queue / overlay. */
export interface SongRequest {
  id: string;
  source: TrackSource;
  trackUri: string;
  videoId?: string;
  title: string;
  artist: string;
  coverUrl?: string | null;
  durationMs?: number;
  requestedBy: string;
  requestedAt: number;
  isPriority?: boolean;
  giftCoins?: number;
}

/** Typed result of attempting to add a request to the local queue. */
export type QueueAddResult =
  | { ok: true; request: SongRequest }
  | { ok: false; reason: 'QUEUE_FULL' | 'DUPLICATE' };

/** A track returned by Spotify or YouTube search. */
export interface SpotifyTrack {
  uri: string;
  title: string;
  artist: string;
  coverUrl: string | null;
  durationMs: number;
}

export interface YouTubeTrack {
  videoId: string;
  uri: string;
  title: string;
  artist: string;
  coverUrl: string | null;
  durationMs: number;
}

export type QueueFailureReason =
  | 'NO_ACTIVE_DEVICE'
  | 'NOT_PREMIUM'
  | 'UNAUTHORIZED'
  | 'UNKNOWN';

export type QueueResult =
  | { ok: true }
  | { ok: false; reason: QueueFailureReason; message: string };

/** Currently-playing snapshot pushed to the overlay and dashboard. */
export interface NowPlaying {
  source: TrackSource;
  trackUri?: string;
  videoId?: string;
  title: string;
  artist: string;
  coverUrl?: string | null;
  requestedBy?: string;
  isPriority?: boolean;
  isPlaying: boolean;
  progressMs: number;
  durationMs: number;
}

export interface VoteSkipState {
  current: number;
  required: number;
}

export interface HistoryEntry {
  id: string;
  source: TrackSource;
  trackUri: string;
  videoId?: string;
  title: string;
  artist: string;
  coverUrl?: string | null;
  requestedBy: string;
  isPriority?: boolean;
  playedAt: number;
}
