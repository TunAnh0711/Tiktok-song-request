import type { YouTubeTrack } from '../types/index.js';

/**
 * Zero-dependency, keyless YouTube search & URL resolver using native fetch.
 * Works cleanly on Node 18–24 without header-overflow issues or extra packages.
 */

const YOUTUBE_URL_RE =
  /(?:youtube\.com\/(?:watch\?.*?v=|shorts\/|embed\/)|youtu\.be\/|music\.youtube\.com\/watch\?.*?v=)([A-Za-z0-9_-]{11})/i;

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
};

function parseDurationText(text: string | undefined): number {
  if (!text) return 0;
  const parts = text.trim().split(':').map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return ((parts[0] ?? 0) * 60 + (parts[1] ?? 0)) * 1000;
  if (parts.length === 3) {
    return ((parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0)) * 1000;
  }
  return 0;
}

interface VideoRenderer {
  videoId?: string;
  title?: { runs?: Array<{ text?: string }>; simpleText?: string };
  ownerText?: { runs?: Array<{ text?: string }> };
  longBylineText?: { runs?: Array<{ text?: string }> };
  lengthText?: { simpleText?: string };
  thumbnail?: { thumbnails?: Array<{ url?: string }> };
}

function findFirstVideoRenderer(node: unknown): VideoRenderer | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findFirstVideoRenderer(item);
      if (found) return found;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  if (obj.videoRenderer && typeof obj.videoRenderer === 'object') {
    const vr = obj.videoRenderer as VideoRenderer;
    if (vr.videoId && vr.lengthText?.simpleText) return vr;
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      const found = findFirstVideoRenderer(val);
      if (found) return found;
    }
  }
  return null;
}

function extractYtInitialData(html: string): unknown | null {
  const markers = ['var ytInitialData = ', 'window["ytInitialData"] = ', 'ytInitialData = '];
  for (const marker of markers) {
    const start = html.indexOf(marker);
    if (start === -1) continue;
    const jsonStart = start + marker.length;
    const scriptEnd = html.indexOf(';</script>', jsonStart);
    if (scriptEnd === -1) continue;
    try {
      return JSON.parse(html.slice(jsonStart, scriptEnd));
    } catch {
      // try next marker
    }
  }
  return null;
}

async function lookupByVideoId(videoId: string): Promise<YouTubeTrack | null> {
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
    `https://www.youtube.com/watch?v=${videoId}`,
  )}&format=json`;
  const res = await fetch(oembedUrl, { headers: BROWSER_HEADERS });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    title?: string;
    author_name?: string;
    thumbnail_url?: string;
  };
  return {
    videoId,
    uri: `youtube:video:${videoId}`,
    title: data.title ?? 'YouTube Video',
    artist: data.author_name ?? 'YouTube',
    coverUrl: data.thumbnail_url ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    durationMs: 0,
  };
}

export async function searchYouTubeTrack(query: string): Promise<YouTubeTrack | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;

  const directMatch = YOUTUBE_URL_RE.exec(trimmed);
  if (directMatch?.[1]) {
    return lookupByVideoId(directMatch[1]);
  }

  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(trimmed)}`;
  const res = await fetch(url, { headers: BROWSER_HEADERS });
  if (!res.ok) {
    throw new Error(`YouTube search HTTP ${res.status}`);
  }
  const html = await res.text();
  const initialData = extractYtInitialData(html);
  if (!initialData) return null;

  const vr = findFirstVideoRenderer(initialData);
  if (!vr || !vr.videoId) return null;

  const title =
    vr.title?.runs?.map((r) => r.text ?? '').join('') || vr.title?.simpleText || 'Unknown Track';
  const artist =
    vr.ownerText?.runs?.[0]?.text || vr.longBylineText?.runs?.[0]?.text || 'YouTube';
  const thumbs = vr.thumbnail?.thumbnails ?? [];
  const coverUrl =
    thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`;

  return {
    videoId: vr.videoId,
    uri: `youtube:video:${vr.videoId}`,
    title,
    artist,
    coverUrl,
    durationMs: parseDurationText(vr.lengthText?.simpleText),
  };
}
