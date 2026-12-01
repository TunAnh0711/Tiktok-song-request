import fs from 'node:fs';
import path from 'node:path';
import type { HistoryEntry } from '../types/index.js';

/**
 * Lightweight local JSON persistence for blacklist keywords, banned users,
 * and recently played song history (.bot-data.json, gitignored).
 */

const DATA_FILE = path.resolve(process.cwd(), '.bot-data.json');
const MAX_HISTORY = 50;

export interface PersistedData {
  blacklistKeywords: string[];
  bannedUsers: string[];
  history: HistoryEntry[];
}

const state: PersistedData = {
  blacklistKeywords: [],
  bannedUsers: [],
  history: [],
};

function load(): void {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) as Partial<PersistedData>;
    if (Array.isArray(raw.blacklistKeywords)) {
      state.blacklistKeywords = raw.blacklistKeywords
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
    }
    if (Array.isArray(raw.bannedUsers)) {
      state.bannedUsers = raw.bannedUsers
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim().replace(/^@/, '').toLowerCase())
        .filter(Boolean);
    }
    if (Array.isArray(raw.history)) {
      state.history = raw.history.slice(0, MAX_HISTORY);
    }
  } catch {
    // Ignore corrupted data file; next save will overwrite cleanly.
  }
}

function save(): void {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    console.warn(`[store] failed to save .bot-data.json: ${err instanceof Error ? err.message : String(err)}`);
  }
}

load();

export function getBlacklist(): { keywords: string[]; users: string[] } {
  return {
    keywords: [...state.blacklistKeywords],
    users: [...state.bannedUsers],
  };
}

export function addBlacklistKeyword(keyword: string): boolean {
  const norm = keyword.trim().toLowerCase();
  if (!norm || state.blacklistKeywords.includes(norm)) return false;
  state.blacklistKeywords.push(norm);
  save();
  return true;
}

export function removeBlacklistKeyword(keyword: string): boolean {
  const norm = keyword.trim().toLowerCase();
  const idx = state.blacklistKeywords.indexOf(norm);
  if (idx === -1) return false;
  state.blacklistKeywords.splice(idx, 1);
  save();
  return true;
}

export function addBannedUser(username: string): boolean {
  const norm = username.trim().replace(/^@/, '').toLowerCase();
  if (!norm || state.bannedUsers.includes(norm)) return false;
  state.bannedUsers.push(norm);
  save();
  return true;
}

export function removeBannedUser(username: string): boolean {
  const norm = username.trim().replace(/^@/, '').toLowerCase();
  const idx = state.bannedUsers.indexOf(norm);
  if (idx === -1) return false;
  state.bannedUsers.splice(idx, 1);
  save();
  return true;
}

export function isUserBanned(username: string): boolean {
  return state.bannedUsers.includes(username.trim().replace(/^@/, '').toLowerCase());
}

export function matchBlacklistedKeyword(text: string): string | null {
  const lower = text.toLowerCase();
  for (const kw of state.blacklistKeywords) {
    if (lower.includes(kw)) return kw;
  }
  return null;
}

export function getHistory(): HistoryEntry[] {
  return [...state.history];
}

export function recordHistory(entry: HistoryEntry): void {
  state.history.unshift(entry);
  if (state.history.length > MAX_HISTORY) {
    state.history.length = MAX_HISTORY;
  }
  save();
}
