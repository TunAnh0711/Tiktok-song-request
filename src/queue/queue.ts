import { env } from '../config/env.js';
import type { QueueAddResult, SongRequest } from '../types/index.js';

/**
 * In-memory ordered list of pending song requests with VIP priority ordering.
 * Priority (gift-boosted) requests jump ahead of regular requests while
 * preserving FIFO order within each tier.
 */
export class SongQueue {
  private readonly items: SongRequest[] = [];
  private readonly maxSize: number;

  constructor(maxSize: number = env.MAX_QUEUE_SIZE) {
    this.maxSize = maxSize;
  }

  /** Add a request unless full or duplicate. Priority songs jump ahead of normal songs. */
  add(request: SongRequest): QueueAddResult {
    if (this.items.length >= this.maxSize) {
      return { ok: false, reason: 'QUEUE_FULL' };
    }
    if (this.items.some((item) => item.trackUri === request.trackUri)) {
      return { ok: false, reason: 'DUPLICATE' };
    }

    if (request.isPriority) {
      const insertAt = this.findPriorityInsertIndex();
      this.items.splice(insertAt, 0, request);
    } else {
      this.items.push(request);
    }
    return { ok: true, request };
  }

  /** Promote the earliest non-priority queued song by a given viewer to VIP priority. */
  promoteByUser(uniqueId: string, giftCoins: number): SongRequest | null {
    const target = uniqueId.toLowerCase();
    const idx = this.items.findIndex(
      (item) => item.requestedBy.toLowerCase() === target && !item.isPriority,
    );
    if (idx === -1) return null;
    const [song] = this.items.splice(idx, 1);
    if (!song) return null;
    song.isPriority = true;
    song.giftCoins = (song.giftCoins ?? 0) + giftCoins;
    const insertAt = this.findPriorityInsertIndex();
    this.items.splice(insertAt, 0, song);
    return song;
  }

  /** Promote a specific request to the very top of the queue. */
  moveToTop(id: string): boolean {
    const idx = this.items.findIndex((item) => item.id === id);
    if (idx === -1) return false;
    const [item] = this.items.splice(idx, 1);
    if (!item) return false;
    item.isPriority = true;
    this.items.unshift(item);
    return true;
  }

  /** Remove and return the next request, or undefined if empty. */
  shift(): SongRequest | undefined {
    return this.items.shift();
  }

  /** Remove a specific request by id. */
  remove(id: string): boolean {
    const idx = this.items.findIndex((item) => item.id === id);
    if (idx === -1) return false;
    this.items.splice(idx, 1);
    return true;
  }

  list(): SongRequest[] {
    return [...this.items];
  }

  clear(): void {
    this.items.length = 0;
  }

  get size(): number {
    return this.items.length;
  }

  private findPriorityInsertIndex(): number {
    let idx = 0;
    while (idx < this.items.length && this.items[idx]?.isPriority) {
      idx++;
    }
    return idx;
  }
}
