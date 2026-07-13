import { getAccessToken } from './auth.js';
import type { NowPlaying, QueueResult, SpotifyTrack } from '../types/index.js';

/**
 * Thin, typed wrapper over the Spotify Web API. Every method sources a valid
 * token via getAccessToken(). Expected failure states (no device, not premium)
 * are returned as typed results rather than thrown.
 */

const API_BASE = 'https://api.spotify.com/v1';

const HTTP_NO_CONTENT = 204;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

// ── Minimal shapes of the Spotify JSON we actually read ─────────────────────
interface SpotifyApiArtist {
  name: string;
}
interface SpotifyApiTrack {
  uri: string;
  name: string;
  artists: SpotifyApiArtist[];
  duration_ms?: number;
}
interface SpotifySearchResponse {
  tracks?: { items?: SpotifyApiTrack[] };
}
interface SpotifyCurrentlyPlayingResponse {
  is_playing: boolean;
  progress_ms: number | null;
  item: SpotifyApiTrack | null;
}

const UNKNOWN_ARTIST = 'Unknown Artist';

function firstArtistName(track: SpotifyApiTrack): string {
  return track.artists[0]?.name ?? UNKNOWN_ARTIST;
}

/** Search for the single best-matching track, or null if nothing matches. */
export async function searchTrack(query: string): Promise<SpotifyTrack | null> {
  const token = await getAccessToken();
  const params = new URLSearchParams({ q: query, type: 'track', limit: '1' });
  const response = await fetch(`${API_BASE}/search?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error(`Spotify search failed (${response.status}): ${await response.text()}`);
  }
  const data = (await response.json()) as SpotifySearchResponse;
  const track = data.tracks?.items?.[0];
  if (!track) return null;
  return { uri: track.uri, title: track.name, artist: firstArtistName(track) };
}

/**
 * Add a track to the active device's playback queue.
 * 2xx → ok (documented as 204, but Spotify now returns 200 with an opaque id);
 * 404 → no active device; 403 → not premium; 401 → refresh once & retry.
 */
export async function addToQueue(uri: string): Promise<QueueResult> {
  const attempt = async (forceRefresh: boolean): Promise<Response> => {
    const token = await getAccessToken(forceRefresh);
    const params = new URLSearchParams({ uri });
    return fetch(`${API_BASE}/me/player/queue?${params.toString()}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  };

  let response = await attempt(false);
  if (response.status === HTTP_UNAUTHORIZED) {
    response = await attempt(true); // token may have been revoked — force a refresh and retry once.
  }

  if (response.ok) return { ok: true };

  switch (response.status) {
    case HTTP_NOT_FOUND:
      return {
        ok: false,
        reason: 'NO_ACTIVE_DEVICE',
        message: 'No active Spotify device. Open Spotify and start playing something first.',
      };
    case HTTP_FORBIDDEN:
      return {
        ok: false,
        reason: 'NOT_PREMIUM',
        message: 'Spotify Premium is required to queue tracks (free accounts get 403).',
      };
    case HTTP_UNAUTHORIZED:
      return {
        ok: false,
        reason: 'UNAUTHORIZED',
        message: 'Spotify authorization is invalid. Re-authorize via /login.',
      };
    default:
      return {
        ok: false,
        reason: 'UNKNOWN',
        message: `Unexpected Spotify response (${response.status}): ${await response.text()}`,
      };
  }
}

/** The currently-playing track, or null when nothing is playing. */
export async function getCurrentlyPlaying(): Promise<NowPlaying | null> {
  const token = await getAccessToken();
  const response = await fetch(`${API_BASE}/me/player/currently-playing`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === HTTP_NO_CONTENT) return null; // nothing playing
  if (!response.ok) {
    throw new Error(
      `Spotify currently-playing failed (${response.status}): ${await response.text()}`,
    );
  }
  const data = (await response.json()) as SpotifyCurrentlyPlayingResponse;
  if (!data.item) return null;
  return {
    title: data.item.name,
    artist: firstArtistName(data.item),
    isPlaying: data.is_playing,
    progressMs: data.progress_ms ?? 0,
    durationMs: data.item.duration_ms ?? 0,
  };
}
