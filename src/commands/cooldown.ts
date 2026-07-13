import { env } from '../config/env.js';

/**
 * Per-viewer rate limiter keyed by TikTok uniqueId. Purely time-based; holds no
 * request content. Stale entries are pruned opportunistically on record().
 */

const MILLIS_PER_SECOND = 1000;
const PRUNE_INTERVAL_MS = 5 * 60 * MILLIS_PER_SECOND;

export class CooldownTracker {
  private readonly lastRequestAt = new Map<string, number>();
  private readonly cooldownMs: number;
  private lastPruneAt = 0;

  constructor(cooldownSeconds: number = env.USER_COOLDOWN_SECONDS) {
    this.cooldownMs = cooldownSeconds * MILLIS_PER_SECOND;
  }

  /** True when the viewer has no active cooldown. */
  isAllowed(uniqueId: string): boolean {
    return this.remainingSeconds(uniqueId) === 0;
  }

  /** Stamp the current time for a viewer and opportunistically prune old entries. */
  record(uniqueId: string): void {
    const now = Date.now();
    this.lastRequestAt.set(uniqueId, now);
    this.pruneStale(now);
  }

  /** Whole seconds left on a viewer's cooldown (0 when allowed). */
  remainingSeconds(uniqueId: string): number {
    const last = this.lastRequestAt.get(uniqueId);
    if (last === undefined) return 0;
    const remaining = this.cooldownMs - (Date.now() - last);
    return remaining > 0 ? Math.ceil(remaining / MILLIS_PER_SECOND) : 0;
  }

  private pruneStale(now: number): void {
    if (now - this.lastPruneAt < PRUNE_INTERVAL_MS) return;
    this.lastPruneAt = now;
    for (const [id, timestamp] of this.lastRequestAt) {
      if (now - timestamp > this.cooldownMs) this.lastRequestAt.delete(id);
    }
  }
}
