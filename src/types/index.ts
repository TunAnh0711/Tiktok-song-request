/**
 * Shared interfaces for everything that crosses a module boundary.
 * Keep this file free of runtime logic — types only.
 */

/** A single chat comment, normalized away from the TikTok library's shape. */
export interface ChatMessage {
  uniqueId: string;
  nickname: string;
  comment: string;
}

/** Result of parsing a chat comment into a bot command. */
export interface ParsedCommand {
  command: string;
  args: string;
}

/** A song request as it lives in the in-memory queue / overlay. */
export interface SongRequest {
  id: string;
  trackUri: string;
  title: string;
  artist: string;
  coverUrl?: string | null;
  durationMs?: number;
  requestedBy: string;
  requestedAt: number;
}

/** Typed result of attempting to add a request to the local queue. */
export type QueueAddResult =
  | { ok: true; request: SongRequest }
  | { ok: false; reason: 'QUEUE_FULL' | 'DUPLICATE' };

/** A track as returned by a Spotify search, trimmed to what we need. */
export interface SpotifyTrack {
  uri: string;
  title: string;
  artist: string;
  coverUrl: string | null;
  durationMs: number;
}

/** Why a Spotify queue attempt failed, in terms the caller can act on. */
export type QueueFailureReason =
  | 'NO_ACTIVE_DEVICE'
  | 'NOT_PREMIUM'
  | 'UNAUTHORIZED'
  | 'UNKNOWN';

/** Typed union for the Spotify "add to queue" call — never throws for expected states. */
export type QueueResult =
  | { ok: true }
  | { ok: false; reason: QueueFailureReason; message: string };

/** Currently-playing snapshot pushed to the overlay. */
export interface NowPlaying {
  title: string;
  artist: string;
  coverUrl?: string | null;
  isPlaying: boolean;
  progressMs: number;
  durationMs: number;
}
