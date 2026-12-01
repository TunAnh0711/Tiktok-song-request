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
interface SpotifyApiImage {
  url: string;
}
interface SpotifyApiTrack {
  uri: string;
  name: string;
  artists: SpotifyApiArtist[];
  album?: { images?: SpotifyApiImage[] };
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
const SPOTIFY_TRACK_ID_RE = /(?:spotify:track:|open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/)([A-Za-z0-9]{22})/i;

function firstArtistName(track: SpotifyApiTrack): string {
  return track.artists[0]?.name ?? UNKNOWN_ARTIST;
}

function bestCoverUrl(track: SpotifyApiTrack): string | null {
  const images = track.album?.images;
  if (!images || images.length === 0) return null;
  // Prefer medium-sized cover (~300px) if present, else first
  return images[1]?.url ?? images[0]?.url ?? null;
}

function toSpotifyTrack(track: SpotifyApiTrack): SpotifyTrack {
  return {
    uri: track.uri,
    title: track.name,
    artist: firstArtistName(track),
    coverUrl: bestCoverUrl(track),
    durationMs: track.duration_ms ?? 0,
  };
}

/** Search for the single best-matching track (or resolve a direct Spotify URL/URI), or null if nothing matches. */
export async function searchTrack(query: string): Promise<SpotifyTrack | null> {
  const token = await getAccessToken();
  const directMatch = SPOTIFY_TRACK_ID_RE.exec(query);
  if (directMatch?.[1]) {
    const response = await fetch(`${API_BASE}/tracks/${directMatch[1]}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (response.status === HTTP_NOT_FOUND) return null;
    if (!response.ok) {
      throw new Error(`Spotify track lookup failed (${response.status}): ${await response.text()}`);
    }
    const track = (await response.json()) as SpotifyApiTrack;
    return toSpotifyTrack(track);
  }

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
  return toSpotifyTrack(track);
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

/** Skip to the next track on the active Spotify device. */
export async function skipTrack(): Promise<QueueResult> {
  const attempt = async (forceRefresh: boolean): Promise<Response> => {
    const token = await getAccessToken(forceRefresh);
    return fetch(`${API_BASE}/me/player/next`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  };

  let response = await attempt(false);
  if (response.status === HTTP_UNAUTHORIZED) {
    response = await attempt(true);
  }

  if (response.ok) return { ok: true };

  switch (response.status) {
    case HTTP_NOT_FOUND:
      return {
        ok: false,
        reason: 'NO_ACTIVE_DEVICE',
        message: 'No active Spotify device.',
      };
    case HTTP_FORBIDDEN:
      return {
        ok: false,
        reason: 'NOT_PREMIUM',
        message: 'Spotify Premium is required to skip tracks.',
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
    source: 'spotify',
    trackUri: data.item.uri,
    title: data.item.name,
    artist: firstArtistName(data.item),
    coverUrl: bestCoverUrl(data.item),
    isPlaying: data.is_playing,
    progressMs: data.progress_ms ?? 0,
    durationMs: data.item.duration_ms ?? 0,
  };
}
