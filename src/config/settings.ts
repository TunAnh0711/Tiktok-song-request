import fs from 'node:fs';
import path from 'node:path';
import { env } from './env.js';
import type { PlayerMode } from '../types/index.js';

/**
 * Persists settings entered in the /setup wizard to .env, then restarts the
 * process so the new configuration is picked up automatically.
 */

export const RESTART_EXIT_CODE = 42;

const ENV_PATH = path.resolve(process.cwd(), '.env');
const RESTART_DELAY_MS = 500;

export interface BotSettings {
  playerMode: PlayerMode;
  tiktokUsername: string;
  eulerApiKey: string;
  spotifyClientId: string;
  spotifyClientSecret: string;
  commandPrefix: string;
  userCooldownSeconds: number;
  giftPriorityMinCoins: number;
  voteSkipThreshold: number;
  maxSongDurationMinutes: number;
  modUsernames: string;
}

export function currentSettings(): BotSettings {
  return {
    playerMode: env.PLAYER_MODE,
    tiktokUsername: env.TIKTOK_USERNAME,
    eulerApiKey: env.EULER_API_KEY,
    spotifyClientId: env.SPOTIFY_CLIENT_ID,
    spotifyClientSecret: env.SPOTIFY_CLIENT_SECRET,
    commandPrefix: env.COMMAND_PREFIX,
    userCooldownSeconds: env.USER_COOLDOWN_SECONDS,
    giftPriorityMinCoins: env.GIFT_PRIORITY_MIN_COINS,
    voteSkipThreshold: env.VOTE_SKIP_THRESHOLD,
    maxSongDurationMinutes: env.MAX_SONG_DURATION_MINUTES,
    modUsernames: env.MOD_USERNAMES.join(', '),
  };
}

export function saveSettings(input: BotSettings): string | null {
  const playerMode: PlayerMode = input.playerMode === 'spotify' ? 'spotify' : 'youtube';
  const tiktokUsername = input.tiktokUsername.trim().replace(/^@/, '').toLowerCase();
  const eulerApiKey = input.eulerApiKey.trim();
  const spotifyClientId = input.spotifyClientId.trim();
  const spotifyClientSecret = input.spotifyClientSecret.trim();
  const commandPrefix = input.commandPrefix.trim() || '!sr';
  const userCooldownSeconds = Math.max(0, Math.floor(Number(input.userCooldownSeconds) || 0));
  const giftPriorityMinCoins = Math.max(0, Math.floor(Number(input.giftPriorityMinCoins) || 0));
  const voteSkipThreshold = Math.max(0, Math.floor(Number(input.voteSkipThreshold) || 0));
  const maxSongDurationMinutes = Math.max(0, Math.floor(Number(input.maxSongDurationMinutes) || 0));
  const modUsernames = input.modUsernames
    .split(',')
    .map((u) => u.trim().replace(/^@/, '').toLowerCase())
    .filter(Boolean)
    .join(',');

  if (!tiktokUsername) return 'Vui lòng nhập TikTok username của bạn.';
  if (/\s/.test(tiktokUsername)) return 'TikTok username không được chứa khoảng trắng.';

  if (playerMode === 'spotify') {
    if (!spotifyClientId) return 'Chế độ Spotify yêu cầu Spotify Client ID.';
    if (!spotifyClientSecret) return 'Chế độ Spotify yêu cầu Spotify Client Secret.';
  }

  const lines = [
    '# TikTok LIVE Song Request Bot - configuration',
    `# Managed by setup page (http://127.0.0.1:${env.PORT}/setup)`,
    `PLAYER_MODE=${playerMode}`,
    `TIKTOK_USERNAME=${tiktokUsername}`,
    `EULER_API_KEY=${eulerApiKey}`,
    `SPOTIFY_CLIENT_ID=${spotifyClientId}`,
    `SPOTIFY_CLIENT_SECRET=${spotifyClientSecret}`,
    `SPOTIFY_REDIRECT_URI=${env.SPOTIFY_REDIRECT_URI}`,
    `PORT=${env.PORT}`,
    `COMMAND_PREFIX=${commandPrefix}`,
    `USER_COOLDOWN_SECONDS=${userCooldownSeconds}`,
    `MAX_QUEUE_SIZE=${env.MAX_QUEUE_SIZE}`,
    `MAX_SONG_DURATION_MINUTES=${maxSongDurationMinutes}`,
    `GIFT_PRIORITY_MIN_COINS=${giftPriorityMinCoins}`,
    `VOTE_SKIP_THRESHOLD=${voteSkipThreshold}`,
    `AUTO_HTTPS_TUNNEL=${env.AUTO_HTTPS_TUNNEL}`,
    `MOD_USERNAMES=${modUsernames}`,
    '',
  ];
  fs.writeFileSync(ENV_PATH, lines.join('\n'), 'utf8');
  return null;
}

export function scheduleRestart(): void {
  console.log('[config] settings saved - restarting to apply them...');
  setTimeout(() => process.exit(RESTART_EXIT_CODE), RESTART_DELAY_MS);
}
