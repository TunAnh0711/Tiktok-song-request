// Used by package-for-friend.cmd: writes a share-ready .env into the staging
// folder given as argv[2]. Keeps the sharer's service keys (Euler + Spotify app)
// so the friend only has to enter their own TikTok username. Personal values
// (TikTok username, Spotify login tokens) are never included.
import fs from 'node:fs';
import path from 'node:path';

const stagingDir = process.argv[2];
if (!stagingDir) {
  console.error('usage: node tools/make-share-env.mjs <staging-dir>');
  process.exit(1);
}

const source = fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '';
const read = (key) => {
  const match = source.match(new RegExp(`^${key}=(.*)$`, 'm'));
  return match ? match[1].trim() : '';
};

const eulerApiKey = read('EULER_API_KEY');
const spotifyClientId = read('SPOTIFY_CLIENT_ID');
const spotifyClientSecret = read('SPOTIFY_CLIENT_SECRET');

const lines = [
  '# TikTok LIVE Song Request Bot - configuration',
  '# The service keys below were pre-filled by the person who shared this bot.',
  'TIKTOK_USERNAME=',
  `EULER_API_KEY=${eulerApiKey}`,
  `SPOTIFY_CLIENT_ID=${spotifyClientId}`,
  `SPOTIFY_CLIENT_SECRET=${spotifyClientSecret}`,
  'SPOTIFY_REDIRECT_URI=http://127.0.0.1:8888/callback',
  'PORT=8888',
  'COMMAND_PREFIX=!sr',
  'USER_COOLDOWN_SECONDS=60',
  'MAX_QUEUE_SIZE=50',
  'MOD_USERNAMES=',
  '',
];

fs.mkdirSync(stagingDir, { recursive: true });
fs.writeFileSync(path.join(stagingDir, '.env'), lines.join('\n'), 'utf8');

const included = [eulerApiKey, spotifyClientId, spotifyClientSecret].filter(Boolean).length;
console.log(`share .env written (${included}/3 service keys pre-filled)`);
if (included < 3) {
  console.warn('WARNING: some keys are missing in your .env - your friend would have to find them himself.');
}
