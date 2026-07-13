import fs from 'node:fs';
import path from 'node:path';
import { env } from './env.js';

/**
 * Persists settings entered in the /setup wizard to .env, then restarts the
 * process so the new configuration is picked up. start-bot.cmd watches for
 * RESTART_EXIT_CODE and relaunches automatically.
 */

/** Exit code start-bot.cmd interprets as "restart me" (any other code stops). */
export const RESTART_EXIT_CODE = 42;

const ENV_PATH = path.resolve(process.cwd(), '.env');
const RESTART_DELAY_MS = 500; // let the HTTP response flush before exiting

export interface BotSettings {
  tiktokUsername: string;
  eulerApiKey: string;
  spotifyClientId: string;
  spotifyClientSecret: string;
}

/** Current values for pre-filling the setup form. */
export function currentSettings(): BotSettings {
  return {
    tiktokUsername: env.TIKTOK_USERNAME,
    eulerApiKey: env.EULER_API_KEY,
    spotifyClientId: env.SPOTIFY_CLIENT_ID,
    spotifyClientSecret: env.SPOTIFY_CLIENT_SECRET,
  };
}

/**
 * Validates and writes the full .env file, preserving the non-wizard settings
 * currently in effect. Returns an error message on invalid input, null on success.
 */
export function saveSettings(input: BotSettings): string | null {
  const tiktokUsername = input.tiktokUsername.trim().replace(/^@/, '').toLowerCase();
  const eulerApiKey = input.eulerApiKey.trim();
  const spotifyClientId = input.spotifyClientId.trim();
  const spotifyClientSecret = input.spotifyClientSecret.trim();

  if (!tiktokUsername) return 'TikTok username is required.';
  if (/\s/.test(tiktokUsername)) return 'TikTok username cannot contain spaces.';
  if (!eulerApiKey) return 'Euler Stream API key is required.';
  if (!spotifyClientId) return 'Spotify Client ID is required.';
  if (!spotifyClientSecret) return 'Spotify Client Secret is required.';

  const lines = [
    '# TikTok LIVE Song Request Bot - configuration',
    '# Managed by the setup page (http://127.0.0.1:' + String(env.PORT) + '/setup); safe to edit by hand too.',
    `TIKTOK_USERNAME=${tiktokUsername}`,
    `EULER_API_KEY=${eulerApiKey}`,
    `SPOTIFY_CLIENT_ID=${spotifyClientId}`,
    `SPOTIFY_CLIENT_SECRET=${spotifyClientSecret}`,
    `SPOTIFY_REDIRECT_URI=${env.SPOTIFY_REDIRECT_URI}`,
    `PORT=${env.PORT}`,
    `COMMAND_PREFIX=${env.COMMAND_PREFIX}`,
    `USER_COOLDOWN_SECONDS=${env.USER_COOLDOWN_SECONDS}`,
    `MAX_QUEUE_SIZE=${env.MAX_QUEUE_SIZE}`,
    `MOD_USERNAMES=${env.MOD_USERNAMES.join(',')}`,
    '',
  ];
  fs.writeFileSync(ENV_PATH, lines.join('\n'), 'utf8');
  return null;
}

/** Exit with the restart code shortly, giving the HTTP response time to flush. */
export function scheduleRestart(): void {
  console.log('[config] settings saved - restarting to apply them...');
  setTimeout(() => process.exit(RESTART_EXIT_CODE), RESTART_DELAY_MS);
}
