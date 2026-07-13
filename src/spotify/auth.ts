import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';

/**
 * Spotify Authorization Code flow + token store.
 * Access tokens live ~1h; getAccessToken() refreshes transparently before expiry.
 * The refresh token is persisted to disk so /login is a one-time step — later
 * bot starts restore the session automatically.
 */

const TOKEN_FILE = path.resolve(process.cwd(), '.spotify-tokens.json');

const ACCOUNTS_BASE = 'https://accounts.spotify.com';
const SCOPES = [
  'user-modify-playback-state',
  'user-read-playback-state',
  'user-read-currently-playing',
].join(' ');

const MILLIS_PER_SECOND = 1000;
/** Refresh this many ms before the token actually expires, to avoid edge-of-expiry 401s. */
const REFRESH_MARGIN_MS = 60 * MILLIS_PER_SECOND;

interface TokenState {
  accessToken: string | null;
  refreshToken: string | null;
  /** Epoch ms at which the current access token expires. */
  expiresAt: number;
}

interface SpotifyTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
}

const tokenState: TokenState = { accessToken: null, refreshToken: null, expiresAt: 0 };

function persistRefreshToken(): void {
  if (!tokenState.refreshToken) return;
  try {
    fs.writeFileSync(TOKEN_FILE, JSON.stringify({ refreshToken: tokenState.refreshToken }), 'utf8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[spotify] could not save login for next time: ${message}`);
  }
}

function clearPersistedTokens(): void {
  tokenState.accessToken = null;
  tokenState.refreshToken = null;
  tokenState.expiresAt = 0;
  try {
    fs.rmSync(TOKEN_FILE, { force: true });
  } catch {
    // Nothing useful to do — the stale file will simply fail again next boot.
  }
}

/** Restore a saved session from a previous run, if credentials are configured. */
function loadPersistedRefreshToken(): void {
  if (!env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_CLIENT_SECRET) return;
  try {
    if (!fs.existsSync(TOKEN_FILE)) return;
    const data = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')) as { refreshToken?: unknown };
    if (typeof data.refreshToken === 'string' && data.refreshToken.length > 0) {
      tokenState.refreshToken = data.refreshToken;
      console.log('[spotify] restored saved login - no need to open /login again');
    }
  } catch {
    // Corrupted file — treat as not logged in; the next /login rewrites it.
  }
}
loadPersistedRefreshToken();

/** Thrown for authorization problems the caller is expected to handle. */
export class SpotifyAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpotifyAuthError';
  }
}

function basicAuthHeader(): string {
  const raw = `${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`;
  return `Basic ${Buffer.from(raw).toString('base64')}`;
}

/** The URL to send the streamer to in order to grant the bot access. */
export function getAuthorizeUrl(): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: env.SPOTIFY_CLIENT_ID,
    scope: SCOPES,
    redirect_uri: env.SPOTIFY_REDIRECT_URI,
  });
  return `${ACCOUNTS_BASE}/authorize?${params.toString()}`;
}

/** True once we hold a refresh token (i.e. the OAuth callback has completed). */
export function isAuthorized(): boolean {
  return tokenState.refreshToken !== null;
}

/** Exchange the ?code from the OAuth callback for access + refresh tokens. */
export async function exchangeCodeForTokens(code: string): Promise<void> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: env.SPOTIFY_REDIRECT_URI,
  });
  const data = await requestToken(body);
  tokenState.accessToken = data.access_token;
  tokenState.refreshToken = data.refresh_token ?? tokenState.refreshToken;
  tokenState.expiresAt = Date.now() + data.expires_in * MILLIS_PER_SECOND;
  persistRefreshToken();
}

/**
 * Returns a valid access token, refreshing when within the refresh margin of
 * expiry (or when forceRefresh is set, e.g. after an unexpected 401).
 */
export async function getAccessToken(forceRefresh = false): Promise<string> {
  if (!tokenState.refreshToken && !tokenState.accessToken) {
    throw new SpotifyAuthError('Spotify is not authorized yet. Open /login to connect your account.');
  }
  const stale = !tokenState.accessToken || Date.now() >= tokenState.expiresAt - REFRESH_MARGIN_MS;
  if (forceRefresh || stale) {
    await refreshAccessToken();
  }
  if (!tokenState.accessToken) {
    throw new SpotifyAuthError('Failed to obtain a valid Spotify access token.');
  }
  return tokenState.accessToken;
}

async function refreshAccessToken(): Promise<void> {
  if (!tokenState.refreshToken) {
    throw new SpotifyAuthError('Cannot refresh: no refresh token. Re-authorize via /login.');
  }
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: tokenState.refreshToken,
  });
  let data: SpotifyTokenResponse;
  try {
    data = await requestToken(body);
  } catch (error) {
    // A revoked grant or changed app credentials makes the saved token useless —
    // drop it so the user is cleanly asked to /login again instead of looping.
    const message = error instanceof Error ? error.message : String(error);
    if (/invalid_grant|invalid_client/.test(message)) {
      clearPersistedTokens();
      throw new SpotifyAuthError('Saved Spotify login is no longer valid. Open /login to reconnect.');
    }
    throw error;
  }
  tokenState.accessToken = data.access_token;
  if (data.refresh_token) tokenState.refreshToken = data.refresh_token;
  tokenState.expiresAt = Date.now() + data.expires_in * MILLIS_PER_SECOND;
  persistRefreshToken();
}

async function requestToken(body: URLSearchParams): Promise<SpotifyTokenResponse> {
  const response = await fetch(`${ACCOUNTS_BASE}/api/token`, {
    method: 'POST',
    headers: {
      Authorization: basicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  });
  if (!response.ok) {
    throw new SpotifyAuthError(
      `Spotify token request failed (${response.status}): ${await response.text()}`,
    );
  }
  return (await response.json()) as SpotifyTokenResponse;
}
