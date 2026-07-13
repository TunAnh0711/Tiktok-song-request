import { env } from '../config/env.js';
import type { ParsedCommand } from '../types/index.js';

/**
 * Turns a raw chat comment into a { command, args } pair, or null if it isn't a
 * recognized command. Matching is case-insensitive; whitespace is collapsed.
 */

/** Mod-only command to skip the current track. Recognized here, acted on later. */
export const SKIP_COMMAND = '!skip';

const WHITESPACE = /\s+/g;

export function parseCommand(comment: string): ParsedCommand | null {
  const normalized = comment.trim().replace(WHITESPACE, ' ');
  if (normalized.length === 0) return null;

  const lower = normalized.toLowerCase();

  // Standalone !skip (no args).
  if (lower === SKIP_COMMAND) {
    return { command: SKIP_COMMAND, args: '' };
  }

  // Song request: must start with the configured prefix followed by a space.
  const prefix = env.COMMAND_PREFIX.toLowerCase();
  if (lower === prefix || lower.startsWith(`${prefix} `)) {
    const args = normalized.slice(env.COMMAND_PREFIX.length).trim();
    if (args.length === 0) return null; // "!sr" with nothing after it — ignore.
    return { command: prefix, args };
  }

  return null;
}
