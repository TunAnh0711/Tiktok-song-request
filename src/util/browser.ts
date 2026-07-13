import { exec } from 'node:child_process';

/** Give the HTTP server a beat to start listening before the browser hits it. */
const OPEN_DELAY_MS = 800;

/** Open the default browser (Windows). Set BOT_NO_OPEN=1 to suppress (tests). */
export function openBrowser(url: string): void {
  if (process.env.BOT_NO_OPEN === '1' || process.platform !== 'win32') return;
  setTimeout(() => {
    exec(`start "" "${url}"`, (error) => {
      if (error) console.log(`[main] open this in your browser: ${url}`);
    });
  }, OPEN_DELAY_MS);
}
