// Temporary diagnostic - prints the REAL errors behind "Failed to retrieve Room ID".
// Run: node --env-file=.env diag.mjs
import { TikTokLiveConnection } from 'tiktok-live-connector';

const rawName = (process.env.TIKTOK_USERNAME ?? '').trim();
const key = (process.env.EULER_API_KEY ?? '').trim();
console.log(`username in .env: "${rawName}" | euler key: ${key.length} chars`);

function dumpErr(prefix, err) {
  const info = err?.info ?? err?.message ?? String(err);
  console.log(`${prefix} FAILED: ${info}`);
  const reqErrs = err?.exception?.config?.requestErrs ?? err?.config?.requestErrs ?? [];
  for (const re of reqErrs) {
    const route = re?.config?.routeId ?? re?.options?.context?.routeId ?? '?';
    const status = re?.response?.statusCode ?? re?.code ?? '?';
    const body = typeof re?.response?.body === 'string' ? re.response.body.slice(0, 200) : '';
    console.log(`  - route=${route} status=${status} msg=${re?.message ?? ''} ${body ? 'body=' + JSON.stringify(body) : ''}`);
  }
  if (!reqErrs.length && err?.exception) {
    console.log('  exception message:', err.exception.message ?? '(none)');
    if (err.exception.response) {
      console.log('  status:', err.exception.response.statusCode, 'body:', String(err.exception.response.body).slice(0, 300));
    }
  }
}

const candidates = [...new Set([rawName.replace(/^@/, ''), rawName])];
for (const name of candidates) {
  console.log(`\n=== testing username: "${name}" ===`);
  const conn = new TikTokLiveConnection(name, { signApiKey: key });
  try {
    console.log('fetchIsLive:', await conn.fetchIsLive());
  } catch (err) {
    dumpErr('fetchIsLive', err);
  }
  try {
    console.log('fetchRoomId:', await conn.fetchRoomId());
  } catch (err) {
    dumpErr('fetchRoomId', err);
  }
}
