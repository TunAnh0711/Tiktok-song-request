import 'dotenv/config';
import { z } from 'zod';

/**
 * Loads and validates all environment configuration at startup.
 *
 * The four credential values are allowed to be missing or left as the
 * .env.example placeholders — in that case the app boots into "setup mode"
 * (browser wizard at /setup) instead of exiting, so a non-technical user can
 * configure everything without touching files. Structural values (port,
 * cooldowns) still hard-fail when malformed.
 */

/** Placeholder values from .env.example that count as "not configured yet". */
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

/** Split a comma-separated handle list into normalized, @-stripped, lowercased handles. */
const parseHandleList = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((entry) => entry.trim().replace(/^@/, '').toLowerCase())
    .filter((entry) => entry.length > 0);

const envSchema = z.object({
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
  USER_COOLDOWN_SECONDS: z.coerce.number().int().nonnegative().default(60),
  MAX_QUEUE_SIZE: z.coerce.number().int().positive().default(50),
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

/** Fully validated, immutable configuration object used across the app. */
export const env = Object.freeze(parsed.data);

export type Env = typeof env;

const REQUIRED_CREDENTIALS = [
  'TIKTOK_USERNAME',
  'EULER_API_KEY',
  'SPOTIFY_CLIENT_ID',
  'SPOTIFY_CLIENT_SECRET',
] as const;

/** Which credentials are still unset — drives the /setup wizard. */
export const setupMissing: readonly string[] = REQUIRED_CREDENTIALS.filter(
  (key) => env[key].length === 0,
);

/** True when the app should boot into setup mode instead of connecting. */
export const needsSetup = setupMissing.length > 0;
