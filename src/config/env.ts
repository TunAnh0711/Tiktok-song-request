import 'dotenv/config';
import { z } from 'zod';
import type { PlayerMode } from '../types/index.js';

/**
 * Loads and validates all environment configuration at startup.
 * Supports YouTube Web Player mode (free, no Spotify Premium required)
 * as well as Spotify Premium mode.
 */

const PLACEHOLDER_VALUES = new Set([
  'yourhandle',
  'your_euler_stream_api_key',
  'your_spotify_client_id',
  'your_spotify_client_secret',
]);

const credential = () =>
  z
    .string()
    .default('')
    .transform((value) => (PLACEHOLDER_VALUES.has(value.trim()) ? '' : value.trim()));

const parseHandleList = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((entry) => entry.trim().replace(/^@/, '').toLowerCase())
    .filter((entry) => entry.length > 0);

const envSchema = z.object({
  PLAYER_MODE: z.enum(['youtube', 'spotify']).default('youtube'),
  TIKTOK_USERNAME: credential().transform((value) => value.replace(/^@/, '').toLowerCase()),
  EULER_API_KEY: credential(),
  SPOTIFY_CLIENT_ID: credential(),
  SPOTIFY_CLIENT_SECRET: credential(),
  SPOTIFY_REDIRECT_URI: z
    .string()
    .url('must be a valid URL')
    .default('http://127.0.0.1:8888/callback'),
  PORT: z.coerce.number().int().positive().default(8888),
  COMMAND_PREFIX: z.string().min(1).default('!sr'),
  USER_COOLDOWN_SECONDS: z.coerce.number().int().nonnegative().default(30),
  MAX_QUEUE_SIZE: z.coerce.number().int().positive().default(50),
  MAX_SONG_DURATION_MINUTES: z.coerce.number().int().nonnegative().default(10),
  GIFT_PRIORITY_MIN_COINS: z.coerce.number().int().nonnegative().default(1),
  VOTE_SKIP_THRESHOLD: z.coerce.number().int().nonnegative().default(3),
  AUTO_HTTPS_TUNNEL: z
    .string()
    .optional()
    .default('true')
    .transform((v) => v.toLowerCase() !== 'false' && v !== '0'),
  MOD_USERNAMES: z
    .string()
    .optional()
    .transform(parseHandleList),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('\n[config] Invalid environment configuration:\n');
  for (const issue of parsed.error.issues) {
    console.error(`  • ${issue.path.join('.') || '(root)'}: ${issue.message}`);
  }
  console.error('\nFix the values in .env (or delete it to use the setup page), then try again.\n');
  process.exit(1);
}

export const env = Object.freeze(parsed.data);

export type Env = typeof env;

function computeMissingCredentials(mode: PlayerMode): readonly string[] {
  const missing: string[] = [];
  if (env.TIKTOK_USERNAME.length === 0) missing.push('TIKTOK_USERNAME');
  if (mode === 'spotify') {
    if (env.SPOTIFY_CLIENT_ID.length === 0) missing.push('SPOTIFY_CLIENT_ID');
    if (env.SPOTIFY_CLIENT_SECRET.length === 0) missing.push('SPOTIFY_CLIENT_SECRET');
  }
  return missing;
}

export const setupMissing: readonly string[] = computeMissingCredentials(env.PLAYER_MODE);

export const needsSetup = setupMissing.length > 0;
