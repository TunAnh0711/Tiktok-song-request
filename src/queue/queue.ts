import { env } from '../config/env.js';
import type { QueueAddResult, SongRequest } from '../types/index.js';

/**
 * In-memory ordered list of pending song requests. Pure state — it knows nothing
 * about Spotify or sockets. Enforces a size cap and de-dupes by track URI.
 */
export class SongQueue {
  private readonly items: SongRequest[] = [];
  private readonly maxSize: number;

  constructor(maxSize: number = env.MAX_QUEUE_SIZE) {
    this.maxSize = maxSize;
  }

  /** Add a request unless the queue is full or the exact track is already queued. */
  add(request: SongRequest): QueueAddResult {
    if (this.items.length >= this.maxSize) {
      return { ok: false, reason: 'QUEUE_FULL' };
    }
    if (this.items.some((item) => item.trackUri === request.trackUri)) {
      return { ok: false, reason: 'DUPLICATE' };
    }
    this.items.push(request);
    return { ok: true, request };
  }

  /** Remove and return the next request, or undefined if empty. */
  shift(): SongRequest | undefined {
    return this.items.shift();
  }

  /** Remove a specific request by id. Returns true if found and removed. */
  remove(id: string): boolean {
    const idx = this.items.findIndex((item) => item.id === id);
    if (idx === -1) return false;
    this.items.splice(idx, 1);
    return true;
  }

  /** Promote a queued request to the top of the local overlay queue. */
  moveToTop(id: string): boolean {
    const idx = this.items.findIndex((item) => item.id === id);
    if (idx <= 0) return false;
    const [item] = this.items.splice(idx, 1);
    if (!item) return false;
    this.items.unshift(item);
    return true;
  }

  /** A shallow copy of the current queue, safe for callers to read/emit. */
  list(): SongRequest[] {
    return [...this.items];
  }

  clear(): void {
    this.items.length = 0;
  }

  get size(): number {
    return this.items.length;
  }
}
