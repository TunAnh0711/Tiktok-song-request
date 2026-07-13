/**
 * Small in-memory feed of noteworthy events for the dashboard. With the bot
 * running windowless, this is how the streamer sees what happened (songs
 * queued, device warnings) without a console.
 */

export type ActivityKind = 'ok' | 'warn' | 'error';

export interface ActivityEvent {
  at: number;
  kind: ActivityKind;
  text: string;
}

const MAX_EVENTS = 30;

const events: ActivityEvent[] = [];

export function logActivity(kind: ActivityKind, text: string): void {
  events.push({ at: Date.now(), kind, text });
  if (events.length > MAX_EVENTS) events.shift();
}

/** Newest first, capped at MAX_EVENTS. */
export function recentActivity(): ActivityEvent[] {
  return [...events].reverse();
}
