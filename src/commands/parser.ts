import { env } from '../config/env.js';
import type { ParsedCommand } from '../types/index.js';

/**
 * Turns a raw chat comment into a { command, args } pair, or null if it isn't a
 * recognized command. Matching is case-insensitive; whitespace is collapsed.
 */

export const SKIP_COMMAND = '!skip';
export const VOTE_SKIP_COMMAND = '!voteskip';

const WHITESPACE = /\s+/g;

export function parseCommand(comment: string): ParsedCommand | null {
  const normalized = comment.trim().replace(WHITESPACE, ' ');
  if (normalized.length === 0) return null;

  const lower = normalized.toLowerCase();

  if (lower === SKIP_COMMAND || lower === VOTE_SKIP_COMMAND) {
    return { command: SKIP_COMMAND, args: '' };
  }

  const prefix = env.COMMAND_PREFIX.toLowerCase();
  if (lower === prefix || lower.startsWith(`${prefix} `)) {
    const args = normalized.slice(env.COMMAND_PREFIX.length).trim();
    if (args.length === 0) return null;
    return { command: prefix, args };
  }

  return null;
}
