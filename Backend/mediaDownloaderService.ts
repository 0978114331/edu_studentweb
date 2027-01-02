import { execFile, spawn } from 'node:child_process';
import { createWriteStream, createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import { lookup } from 'node:dns/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { Response } from 'express';
import type { VideoFormat, VideoInfo } from '@distube/ytdl-core';
import {
  AUDIO_FORMAT_OPTIONS,
  isAllowedThumbnailUrl,
  isPrivateOrReservedIpOrHost,
  parseMediaLink,
  sanitizeDownloadFilename,
  sanitizeMediaUrl,
  VIDEO_QUALITY_OPTIONS,
  type AudioFormatOption,
  type ExtractedMediaLink,
  type MediaDownloadMode,
  type ParsedMediaLink,
  type VideoQualityOption,
} from '../Frontend/lib/mediaDownloader.ts';

const execFileAsync = promisify(execFile);

const MAX_METADATA_BYTES = 1024 * 1024;
const MAX_HTML_EXTRACT_BYTES = 3 * 1024 * 1024;
const MAX_THUMBNAIL_BYTES = 10 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES = 250 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const DOWNLOAD_TIMEOUT_MS = 90_000;
const MAX_REDIRECT_HOPS = 4;

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';

export type ExtractorMode =
  | 'cobalt'
  | 'yt-dlp'
  | 'native-youtube'
  | 'native-tiktok'
  | 'native-facebook'
  | 'native-instagram'
  | 'metadata_only';

export interface MediaInspectResult {
  ok: true;
  parsed: ParsedMediaLink;
  title: string | null;
  author: string | null;
  description: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  extractorMode: ExtractorMode;
  extractorConfigured: boolean;
  canDirectDownload: boolean;
  extractedLinks: ExtractedMediaLink[];
  extractorWarning?: string | null;
  videoQualities: VideoQualityOption[];
  audioFormats: AudioFormatOption[];
  note: string;
}

export interface MediaErrorResult {
  ok: false;
  status: number;
  code: string;
  error: string;
}

let cachedYtDlpPath: string | null | undefined;
let cachedYtDlpCheckedAt = 0;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_match, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .trim();
}

export async function assertPublicResolvedHost(hostname: string): Promise<void> {
  if (isPrivateOrReservedIpOrHost(hostname)) {
    throw new Error('Blocked private or reserved host.');
  }
  const records = await lookup(hostname, { all: true, verbatim: true });
  if (!records.length) {
    throw new Error('Could not resolve host.');
  }
  for (const record of records) {
    if (isPrivateOrReservedIpOrHost(record.address)) {
      throw new Error('Blocked private or reserved IP address.');
    }
  }
}

async function readResponseWithLimit(response: globalThis.Response, maxBytes: number): Promise<Buffer> {
  const contentLength = Number(response.headers.get('content-length') || '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error('Remote response exceeded allowed size limit.');
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('Remote response exceeded allowed size limit.');
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks);
}

async function safeFetchWithRedirects(
  rawUrl: string,
  options: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    validateUrl?: (url: URL) => boolean;
  } = {}
): Promise<globalThis.Response> {
  let currentUrl = new URL(rawUrl);
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    if (currentUrl.protocol !== 'https:' && currentUrl.protocol !== 'http:') {
      throw new Error('Unsupported URL protocol.');
    }
    if (currentUrl.username || currentUrl.password) {
      throw new Error('URL credentials are not allowed.');
    }
    if (options.validateUrl && !options.validateUrl(currentUrl)) {
      throw new Error('Host is not allowed.');
    }
    await assertPublicResolvedHost(currentUrl.hostname);

    const response = await fetch(currentUrl.toString(), {
      method: hop === 0 ? options.method ?? 'GET' : 'GET',
      headers: options.headers,
      body: hop === 0 ? options.body : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return response;
      const nextUrl = new URL(location, currentUrl);
      if (nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') {
        throw new Error('Blocked unsafe redirect protocol.');
      }
      currentUrl = nextUrl;
      continue;
    }

    return response;
  }

  throw new Error('Too many redirects.');
}

function getCobaltConfig(): { apiUrl: string; apiKey: string | null } | null {
  const rawUrl = String(process.env.COBALT_API_URL || '').trim();
  if (!rawUrl) return null;
  const safe = sanitizeMediaUrl(rawUrl);
  if (!safe) return null;
  const apiKey = String(process.env.COBALT_API_KEY || '').trim() || null;
  return { apiUrl: safe.replace(/\/+$/, ''), apiKey };
}

async function resolveYtDlpBinary(): Promise<string | null> {
  const envPath = String(process.env.YTDLP_BINARY_PATH || '').trim();
  if (envPath) {
    if (envPath.includes('\0') || envPath.includes('..')) return null;
    return envPath;
  }
  const now = Date.now();
  if (cachedYtDlpPath !== undefined && now - cachedYtDlpCheckedAt < 5 * 60_000) {
    return cachedYtDlpPath;
  }
  cachedYtDlpCheckedAt = now;
  try {
    await execFileAsync('yt-dlp', ['--version'], { timeout: 3000, shell: false });
    cachedYtDlpPath = 'yt-dlp';
  } catch {
    cachedYtDlpPath = null;
  }
  return cachedYtDlpPath;
}

let cachedFfmpegPath: string | null | undefined;
let cachedFfmpegCheckedAt = 0;

async function resolveFfmpegBinary(): Promise<string | null> {
  const envPath = String(process.env.FFMPEG_PATH || '').trim();
  if (envPath) {
    if (envPath.includes('\0') || envPath.includes('..')) return null;
    return envPath;
  }
  const now = Date.now();
  if (cachedFfmpegPath !== undefined && now - cachedFfmpegCheckedAt < 5 * 60_000) {
    return cachedFfmpegPath;
  }
  cachedFfmpegCheckedAt = now;
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 3000, shell: false });
    cachedFfmpegPath = 'ffmpeg';
  } catch {
    cachedFfmpegPath = null;
  }
  return cachedFfmpegPath;
}

export async function getActiveExtractorMode(parsed?: ParsedMediaLink): Promise<ExtractorMode> {
  if (getCobaltConfig()) return 'cobalt';
  if (await resolveYtDlpBinary()) return 'yt-dlp';
  if (parsed && !parsed.drmProtected) {
    if (parsed.platform === 'youtube' && parsed.contentType !== 'playlist') {
      return 'native-youtube';
    }
    if (parsed.platform === 'tiktok') {
      return 'native-tiktok';
    }
    if (parsed.platform === 'facebook') {
      return 'native-facebook';
    }
    if (parsed.platform === 'instagram') {
      return 'native-instagram';
    }
  }
  return 'metadata_only';
}

function unescapeJsonUrl(raw: string): string {
  return raw
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002f/gi, '/')
    .replace(/\\u003d/gi, '=')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&')
    .trim();
}

async function resolveShortMediaLink(parsed: ParsedMediaLink): Promise<ParsedMediaLink> {
  const needsRedirectResolution =
    parsed.hostname === 'vm.tiktok.com' ||
    parsed.hostname === 'vt.tiktok.com' ||
    parsed.hostname === 'fb.watch' ||
    parsed.hostname === 'fb.com' ||
    parsed.normalizedUrl.includes('/share/');
  if (!needsRedirectResolution) return parsed;

  try {
    let currentUrl = new URL(parsed.normalizedUrl);
    for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
      await assertPublicResolvedHost(currentUrl.hostname);
      const res = await fetch(currentUrl.toString(), {
        method: 'GET',
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(5_000),
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        const nextUrl = new URL(location, currentUrl);
        if (nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') break;
        if (!parseMediaLink(nextUrl.toString())) break;
        currentUrl = nextUrl;
        continue;
      }
      break;
    }
    return parseMediaLink(currentUrl.toString()) ?? parsed;
  } catch {
    return parsed;
  }
}

function extractMetaTag(html: string, keys: string[]): string | null {
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern1 = new RegExp(
      `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']{1,500})["'][^>]*>`,
      'i'
    );
    const pattern2 = new RegExp(
      `<meta[^>]+content=["']([^"']{1,500})["'][^>]+(?:property|name)=["']${escaped}["'][^>]*>`,
      'i'
    );
    const match = pattern1.exec(html) || pattern2.exec(html);
    if (match?.[1]) {
      const cleaned = decodeHtmlEntities(match[1]);
      if (cleaned) return cleaned;
    }
  }
  return null;
}

async function fetchOfficialOEmbed(parsed: ParsedMediaLink): Promise<{
  title: string | null;
  author: string | null;
  thumbnailUrl: string | null;
} | null> {
  let endpoint: string | null = null;
  if (parsed.platform === 'youtube') {
    endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.normalizedUrl)}&format=json`;
  } else if (parsed.platform === 'tiktok') {
    endpoint = `https://www.tiktok.com/oembed?url=${encodeURIComponent(parsed.normalizedUrl)}`;
  } else if (parsed.platform === 'spotify') {
    endpoint = `https://open.spotify.com/oembed?url=${encodeURIComponent(parsed.normalizedUrl)}`;
  }
  if (!endpoint) return null;

  try {
    const res = await safeFetchWithRedirects(endpoint, {
      headers: { Accept: 'application/json', 'User-Agent': 'EDU-MediaHelper/1.0' },
      validateUrl: (u) =>
        u.hostname === 'www.youtube.com' ||
        u.hostname === 'www.tiktok.com' ||
        u.hostname === 'open.spotify.com',
    });
    if (!res.ok) return null;
    const raw = await readResponseWithLimit(res, MAX_METADATA_BYTES);
    const json = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
    const rawThumb = typeof json.thumbnail_url === 'string' ? json.thumbnail_url : null;
    return {
      title: typeof json.title === 'string' ? json.title.trim().slice(0, 200) || null : null,
      author: typeof json.author_name === 'string' ? json.author_name.trim().slice(0, 120) || null : null,
      thumbnailUrl: rawThumb && isAllowedThumbnailUrl(rawThumb) ? rawThumb : null,
    };
  } catch {
    return null;
  }
}

async function fetchAllowlistedOgMetadata(parsed: ParsedMediaLink): Promise<{
  title: string | null;
  description: string | null;
  thumbnailUrl: string | null;
} | null> {
  try {
    const res = await safeFetchWithRedirects(parsed.normalizedUrl, {
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'User-Agent': BROWSER_USER_AGENT,
      },
      validateUrl: (u) => Boolean(parseMediaLink(u.toString())),
    });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/html')) return null;
    const html = (await readResponseWithLimit(res, MAX_HTML_EXTRACT_BYTES)).toString('utf8');
    const title = extractMetaTag(html, ['og:title', 'twitter:title']);
    const description = extractMetaTag(html, ['og:description', 'twitter:description', 'description']);
    const rawThumb = extractMetaTag(html, ['og:image', 'og:image:secure_url', 'twitter:image']);
    return {
      title: title ? title.slice(0, 200) : null,
      description: description ? description.slice(0, 300) : null,
      thumbnailUrl: rawThumb && isAllowedThumbnailUrl(rawThumb) ? rawThumb : null,
    };
  } catch {
    return null;
  }
}

interface PlatformExtractedData {
  title?: string | null;
  author?: string | null;
  description?: string | null;
  thumbnailUrl?: string | null;
  durationSeconds?: number | null;
  extractedLinks: ExtractedMediaLink[];
  extractorWarning?: string | null;
}

async function extractTikTokMedia(parsed: ParsedMediaLink): Promise<PlatformExtractedData> {
  const extractedLinks: ExtractedMediaLink[] = [];
  let title: string | null = null;
  let author: string | null = null;
  let thumbnailUrl: string | null = null;
  let durationSeconds: number | null = null;

  try {
    const endpoint = `https://www.tikwm.com/api/?hd=1&url=${encodeURIComponent(parsed.normalizedUrl)}`;
    const res = await safeFetchWithRedirects(endpoint, {
      headers: {
        Accept: 'application/json',
        'User-Agent': BROWSER_USER_AGENT,
      },
      validateUrl: (u) => u.hostname === 'www.tikwm.com',
      timeoutMs: 12_000,
    });
    if (res.ok) {
      const raw = await readResponseWithLimit(res, MAX_METADATA_BYTES);
      const json = JSON.parse(raw.toString('utf8')) as {
        code?: number;
        data?: Record<string, unknown>;
      };
      if (json.code === 0 && json.data && typeof json.data === 'object') {
        const d = json.data;
        title = typeof d.title === 'string' ? d.title.trim().slice(0, 200) || null : null;
        const authorObj = d.author as Record<string, unknown> | undefined;
        author =
          typeof authorObj?.nickname === 'string'
            ? authorObj.nickname.trim().slice(0, 120) || null
            : typeof authorObj?.unique_id === 'string'
              ? `@${authorObj.unique_id.trim().slice(0, 100)}`
              : null;
        const rawCover =
          (typeof d.cover === 'string' && d.cover) ||
          (typeof d.origin_cover === 'string' && d.origin_cover) ||
          null;
        if (rawCover && isAllowedThumbnailUrl(rawCover)) {
          thumbnailUrl = rawCover;
        }
        durationSeconds =
          typeof d.duration === 'number' && Number.isFinite(d.duration) ? d.duration : null;

        const hdPlay = typeof d.hdplay === 'string' ? sanitizeMediaUrl(d.hdplay) : null;
        const sdPlay = typeof d.play === 'string' ? sanitizeMediaUrl(d.play) : null;
        const wmPlay = typeof d.wmplay === 'string' ? sanitizeMediaUrl(d.wmplay) : null;
        const musicUrl = typeof d.music === 'string' ? sanitizeMediaUrl(d.music) : null;

        if (hdPlay) {
          extractedLinks.push({
            id: 'tt-hd',
            label: 'HD MP4 (No Watermark)',
            quality: 'HD',
            format: 'mp4',
            type: 'video',
            url: hdPlay,
            hasAudio: true,
            sizeBytes: typeof d.hd_size === 'number' ? d.hd_size : null,
            proxyQuality: '1080',
          });
        }
        if (sdPlay && sdPlay !== hdPlay) {
          extractedLinks.push({
            id: 'tt-sd',
            label: 'MP4 (No Watermark)',
            quality: '720p',
            format: 'mp4',
            type: 'video',
            url: sdPlay,
            hasAudio: true,
            sizeBytes: typeof d.size === 'number' ? d.size : null,
            proxyQuality: '720',
          });
        }
        if (wmPlay && wmPlay !== sdPlay && wmPlay !== hdPlay) {
          extractedLinks.push({
            id: 'tt-wm',
            label: 'MP4 (With Watermark)',
            quality: '480p',
            format: 'mp4',
            type: 'video',
            url: wmPlay,
            hasAudio: true,
            sizeBytes: typeof d.wm_size === 'number' ? d.wm_size : null,
            proxyQuality: '480',
          });
        }
        if (musicUrl) {
          extractedLinks.push({
            id: 'tt-audio',
            label: 'Audio Track (MP3)',
            quality: 'Audio',
            format: 'mp3',
            type: 'audio',
            url: musicUrl,
            hasAudio: true,
            proxyAudioFormat: 'mp3',
          });
        }
      }
    }
  } catch {
    // Fall back to TikTok HTML extraction below
  }

  if (extractedLinks.length === 0) {
    try {
      const res = await safeFetchWithRedirects(parsed.normalizedUrl, {
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'User-Agent': BROWSER_USER_AGENT,
        },
        validateUrl: (u) => Boolean(parseMediaLink(u.toString())),
      });
      if (res.ok) {
        const html = (await readResponseWithLimit(res, MAX_HTML_EXTRACT_BYTES)).toString('utf8');
        const rehydrationMatch = /<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/i.exec(
          html
        );
        if (rehydrationMatch?.[1]) {
          const parsedJson = JSON.parse(rehydrationMatch[1]) as Record<string, unknown>;
          const defaultScope = parsedJson.__DEFAULT_SCOPE__ as Record<string, unknown> | undefined;
          const videoDetail = defaultScope?.['webapp.video-detail'] as Record<string, unknown> | undefined;
          const itemStruct = (videoDetail?.itemInfo as Record<string, unknown> | undefined)?.itemStruct as
            | Record<string, unknown>
            | undefined;
          if (itemStruct) {
            title =
              title ??
              (typeof itemStruct.desc === 'string' ? itemStruct.desc.trim().slice(0, 200) || null : null);
            const authorInfo = itemStruct.author as Record<string, unknown> | undefined;
            author =
              author ??
              (typeof authorInfo?.nickname === 'string' ? authorInfo.nickname.trim().slice(0, 120) || null : null);
            const videoInfo = itemStruct.video as Record<string, unknown> | undefined;
            const rawPlay =
              (typeof videoInfo?.playAddr === 'string' && sanitizeMediaUrl(unescapeJsonUrl(videoInfo.playAddr))) ||
              (typeof videoInfo?.downloadAddr === 'string' &&
                sanitizeMediaUrl(unescapeJsonUrl(videoInfo.downloadAddr))) ||
              null;
            if (rawPlay) {
              extractedLinks.push({
                id: 'tt-html-mp4',
                label: 'MP4 Video',
                quality: 'HD',
                format: 'mp4',
                type: 'video',
                url: rawPlay,
                hasAudio: true,
                proxyQuality: '720',
              });
            }
            const rawCover =
              (typeof videoInfo?.cover === 'string' && unescapeJsonUrl(videoInfo.cover)) || null;
            if (!thumbnailUrl && rawCover && isAllowedThumbnailUrl(rawCover)) {
              thumbnailUrl = rawCover;
            }
            const musicInfo = itemStruct.music as Record<string, unknown> | undefined;
            const rawMusic =
              typeof musicInfo?.playUrl === 'string' ? sanitizeMediaUrl(unescapeJsonUrl(musicInfo.playUrl)) : null;
            if (rawMusic) {
              extractedLinks.push({
                id: 'tt-html-audio',
                label: 'Audio Track (MP3)',
                quality: 'Audio',
                format: 'mp3',
                type: 'audio',
                url: rawMusic,
                hasAudio: true,
                proxyAudioFormat: 'mp3',
              });
            }
          }
        }
      }
    } catch {
      // ignore HTML fallback error
    }
  }

  return { title, author, thumbnailUrl, durationSeconds, extractedLinks };
}

async function extractFacebookMedia(parsed: ParsedMediaLink): Promise<PlatformExtractedData> {
  const extractedLinks: ExtractedMediaLink[] = [];
  let title: string | null = null;
  let description: string | null = null;
  let thumbnailUrl: string | null = null;
  let durationSeconds: number | null = null;

  try {
    const res = await safeFetchWithRedirects(parsed.normalizedUrl, {
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Sec-Fetch-Mode': 'navigate',
        'User-Agent': BROWSER_USER_AGENT,
      },
      validateUrl: (u) => Boolean(parseMediaLink(u.toString())),
      timeoutMs: 12_000,
    });
    if (res.ok) {
      const html = (await readResponseWithLimit(res, MAX_HTML_EXTRACT_BYTES)).toString('utf8');
      title =
        extractMetaTag(html, ['og:title', 'twitter:title']) ||
        (/<title>([^<]{1,200})<\/title>/i.exec(html)?.[1]
          ? decodeHtmlEntities(/<title>([^<]{1,200})<\/title>/i.exec(html)![1])
          : null);
      description = extractMetaTag(html, ['og:description', 'twitter:description', 'description']);
      const ogThumb = extractMetaTag(html, ['og:image', 'og:image:secure_url', 'twitter:image']);
      if (ogThumb && isAllowedThumbnailUrl(ogThumb)) {
        thumbnailUrl = ogThumb;
      } else {
        const jsonThumbMatch = /"preferred_thumbnail":\{"image":\{"uri":"([^"]+)"/.exec(html);
        if (jsonThumbMatch?.[1]) {
          const cleanThumb = sanitizeMediaUrl(unescapeJsonUrl(jsonThumbMatch[1]));
          if (cleanThumb && isAllowedThumbnailUrl(cleanThumb)) {
            thumbnailUrl = cleanThumb;
          }
        }
      }

      const durMatch = /"playable_duration_in_ms":(\d+)/.exec(html);
      if (durMatch?.[1]) {
        const ms = Number(durMatch[1]);
        if (Number.isFinite(ms) && ms > 0) durationSeconds = Math.round(ms / 1000);
      }

      const seenUrls = new Set<string>();
      const pushFbUrl = (
        rawCandidate: string | null | undefined,
        meta: Omit<ExtractedMediaLink, 'url'>
      ) => {
        if (!rawCandidate) return;
        const clean = sanitizeMediaUrl(unescapeJsonUrl(rawCandidate));
        if (!clean || seenUrls.has(clean)) return;
        seenUrls.add(clean);
        extractedLinks.push({ ...meta, url: clean });
      };

      const hdKeys = ['browser_native_hd_url', 'playable_url_quality_hd'];
      for (const key of hdKeys) {
        const m = new RegExp(`"${key}":"([^"]+)"`).exec(html);
        if (m?.[1]) {
          pushFbUrl(m[1], {
            id: `fb-${key}`,
            label: 'HD Video (MP4)',
            quality: 'HD',
            format: 'mp4',
            type: 'video',
            hasAudio: true,
            proxyQuality: '720',
          });
        }
      }

      const sdKeys = ['browser_native_sd_url', 'playable_url'];
      for (const key of sdKeys) {
        const m = new RegExp(`"${key}":"([^"]+)"`).exec(html);
        if (m?.[1]) {
          pushFbUrl(m[1], {
            id: `fb-${key}`,
            label: 'SD Video (MP4)',
            quality: '360p',
            format: 'mp4',
            type: 'video',
            hasAudio: true,
            proxyQuality: '480',
          });
        }
      }

      if (extractedLinks.length === 0) {
        const ogVideo = extractMetaTag(html, ['og:video:secure_url', 'og:video']);
        if (ogVideo) {
          pushFbUrl(ogVideo, {
            id: 'fb-og-video',
            label: 'Video (MP4)',
            quality: 'SD',
            format: 'mp4',
            type: 'video',
            hasAudio: true,
            proxyQuality: '720',
          });
        }
      }
    }
  } catch {
    // Ignore HTML extraction failures
  }

  return {
    title: title ? title.slice(0, 200) : null,
    description: description ? description.slice(0, 300) : null,
    thumbnailUrl,
    durationSeconds,
    extractedLinks,
  };
}

async function extractInstagramMedia(parsed: ParsedMediaLink): Promise<PlatformExtractedData> {
  const extractedLinks: ExtractedMediaLink[] = [];
  let title: string | null = null;
  let description: string | null = null;
  let thumbnailUrl: string | null = null;

  const candidatePages = Array.from(
    new Set(
      [
        parsed.normalizedUrl,
        parsed.embedUrl ? `${parsed.embedUrl.replace(/\/+$/, '')}/captioned/` : null,
      ].filter((v): v is string => Boolean(v))
    )
  );

  for (const pageUrl of candidatePages) {
    try {
      const res = await safeFetchWithRedirects(pageUrl, {
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'User-Agent': BROWSER_USER_AGENT,
        },
        validateUrl: (u) => Boolean(parseMediaLink(u.toString())),
        timeoutMs: 10_000,
      });
      if (!res.ok) continue;
      const html = (await readResponseWithLimit(res, MAX_HTML_EXTRACT_BYTES)).toString('utf8');
      title = title ?? extractMetaTag(html, ['og:title', 'twitter:title']);
      description = description ?? extractMetaTag(html, ['og:description', 'twitter:description', 'description']);
      const ogThumb = extractMetaTag(html, ['og:image', 'og:image:secure_url', 'twitter:image']);
      if (!thumbnailUrl && ogThumb && isAllowedThumbnailUrl(ogThumb)) {
        thumbnailUrl = ogThumb;
      }

      const seen = new Set<string>(extractedLinks.map((l) => l.url));
      const candidates = [
        extractMetaTag(html, ['og:video:secure_url', 'og:video']),
        /"video_url":"([^"]+)"/.exec(html)?.[1],
        /"video_versions":\[\{[^}]*"url":"([^"]+)"/.exec(html)?.[1],
      ];
      for (let i = 0; i < candidates.length; i++) {
        const raw = candidates[i];
        if (!raw) continue;
        const clean = sanitizeMediaUrl(unescapeJsonUrl(raw));
        if (!clean || seen.has(clean)) continue;
        seen.add(clean);
        extractedLinks.push({
          id: `ig-video-${i}`,
          label: 'Instagram Video (MP4)',
          quality: 'HD',
          format: 'mp4',
          type: 'video',
          url: clean,
          hasAudio: true,
          proxyQuality: '720',
        });
      }
      if (extractedLinks.length > 0) break;
    } catch {
      // try next candidate page
    }
  }

  return {
    title: title ? title.slice(0, 200) : null,
    description: description ? description.slice(0, 300) : null,
    thumbnailUrl,
    extractedLinks,
  };
}

async function fetchYtDlpMetadata(binary: string, url: string): Promise<{
  title: string | null;
  author: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  extractedLinks: ExtractedMediaLink[];
} | null> {
  try {
    const { stdout } = await execFileAsync(
      binary,
      ['--dump-single-json', '--no-playlist', '--no-warnings', '--skip-download', '--', url],
      { timeout: 15_000, maxBuffer: 4 * 1024 * 1024, shell: false }
    );
    const json = JSON.parse(stdout) as Record<string, unknown>;
    const rawThumb = typeof json.thumbnail === 'string' ? json.thumbnail : null;
    const duration = typeof json.duration === 'number' && Number.isFinite(json.duration) ? json.duration : null;
    const extractedLinks: ExtractedMediaLink[] = [];
    const formats = Array.isArray(json.formats) ? (json.formats as Array<Record<string, unknown>>) : [];
    const seen = new Set<string>();
    for (const fmt of formats) {
      const safeUrl = typeof fmt.url === 'string' ? sanitizeMediaUrl(fmt.url) : null;
      if (!safeUrl || seen.has(safeUrl)) continue;
      const vcodec = String(fmt.vcodec || 'none');
      const acodec = String(fmt.acodec || 'none');
      const ext = String(fmt.ext || 'mp4');
      const height = typeof fmt.height === 'number' ? fmt.height : undefined;
      if (vcodec !== 'none' && acodec !== 'none' && ext === 'mp4') {
        seen.add(safeUrl);
        extractedLinks.push({
          id: `ytdlp-${String(fmt.format_id || extractedLinks.length)}`,
          label: `${height ? `${height}p` : 'Video'} MP4`,
          quality: height ? `${height}p` : 'HD',
          format: 'mp4',
          type: 'video',
          url: safeUrl,
          hasAudio: true,
          sizeBytes: typeof fmt.filesize === 'number' ? fmt.filesize : null,
        });
      }
    }
    return {
      title: typeof json.title === 'string' ? json.title.trim().slice(0, 200) || null : null,
      author:
        typeof json.uploader === 'string'
          ? json.uploader.trim().slice(0, 120) || null
          : typeof json.channel === 'string'
            ? json.channel.trim().slice(0, 120) || null
            : null,
      thumbnailUrl: rawThumb && isAllowedThumbnailUrl(rawThumb) ? rawThumb : null,
      durationSeconds: duration,
      extractedLinks: extractedLinks.slice(0, 8),
    };
  } catch {
    return null;
  }
}

async function ssrfSafeFetch(input: string | URL | Request, init?: RequestInit): Promise<globalThis.Response> {
  const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const parsedUrl = new URL(rawUrl);
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('Unsupported URL protocol.');
  }
  await assertPublicResolvedHost(parsedUrl.hostname);
  return fetch(input, init);
}

let cachedYtdlClient: InstanceType<(typeof import('@distube/ytdl-core'))['Ytdl']> | null = null;

async function getYtdlModule() {
  return await import('@distube/ytdl-core');
}

async function getYtdlClient() {
  const mod = await getYtdlModule();
  if (!cachedYtdlClient) {
    cachedYtdlClient = new mod.Ytdl({
      timeoutMs: 15_000,
      fetch: ssrfSafeFetch,
    });
  }
  return { ytdl: cachedYtdlClient, mod };
}

async function fetchNativeYoutubeData(parsed: ParsedMediaLink): Promise<{
  title: string | null;
  author: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  extractedLinks: ExtractedMediaLink[];
  extractorWarning: string | null;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  let title: string | null = null;
  let author: string | null = null;
  let thumbnailUrl: string | null = null;
  let durationSeconds: number | null = null;
  const extractedLinks: ExtractedMediaLink[] = [];
  let botCheckHit = false;

  try {
    const { ytdl } = await getYtdlClient();
    const info = await ytdl.getInfo(parsed.normalizedUrl, { signal: controller.signal });
    const thumbs = info.videoDetails.thumbnails || [];
    const bestThumb = thumbs[thumbs.length - 1]?.url || thumbs[0]?.url || null;
    durationSeconds =
      typeof info.videoDetails.lengthSeconds === 'number' && Number.isFinite(info.videoDetails.lengthSeconds)
        ? info.videoDetails.lengthSeconds
        : null;
    title = info.videoDetails.title ? info.videoDetails.title.trim().slice(0, 200) || null : null;
    author = info.videoDetails.author?.name ? info.videoDetails.author.name.trim().slice(0, 120) || null : null;
    thumbnailUrl = bestThumb && isAllowedThumbnailUrl(bestThumb) ? bestThumb : null;

    const seen = new Set<string>();
    const combinedFormats = info.formats.filter((f) => !f.isDrm && !f.isOtf && !f.isLive && f.url);
    for (const f of combinedFormats) {
      if (f.hasVideo && f.hasAudio && f.container === 'mp4') {
        const safeUrl = sanitizeMediaUrl(f.url);
        if (!safeUrl || seen.has(safeUrl)) continue;
        seen.add(safeUrl);
        extractedLinks.push({
          id: `yt-mp4-${f.height || extractedLinks.length}`,
          label: `${f.height ? `${f.height}p` : 'Video'} MP4 (Video + Audio)`,
          quality: f.height ? `${f.height}p` : 'SD',
          format: 'mp4',
          type: 'video',
          url: safeUrl,
          hasAudio: true,
          proxyQuality: f.height && f.height >= 720 ? '720' : '360',
        });
      }
    }
    const bestAudio = combinedFormats
      .filter((f) => f.hasAudio && !f.hasVideo)
      .sort((a, b) => (b.audioBitrate || b.bitrate || 0) - (a.audioBitrate || a.bitrate || 0))[0];

    if (extractedLinks.length === 0 && bestAudio) {
      const targetHeights = new Set([1080, 720, 480, 360]);
      const pickedHeights = new Set<number>();
      const adaptiveVideos = combinedFormats
        .filter((f) => f.hasVideo && !f.hasAudio && f.container === 'mp4' && f.height && targetHeights.has(f.height))
        .sort((a, b) => (b.height || 0) - (a.height || 0) || (b.bitrate || 0) - (a.bitrate || 0));
      for (const f of adaptiveVideos) {
        const h = f.height!;
        if (pickedHeights.has(h)) continue;
        const safeUrl = sanitizeMediaUrl(f.url);
        if (!safeUrl || seen.has(safeUrl)) continue;
        pickedHeights.add(h);
        seen.add(safeUrl);
        const proxyQ: VideoQualityOption = h >= 1080 ? '1080' : h >= 720 ? '720' : h >= 480 ? '480' : '360';
        extractedLinks.push({
          id: `yt-mp4-${h}`,
          label: `${h}p MP4 Video`,
          quality: `${h}p`,
          format: 'mp4',
          type: 'video',
          url: safeUrl,
          hasAudio: false,
          proxyQuality: proxyQ,
        });
      }
    }

    if (bestAudio?.url) {
      const safeAudioUrl = sanitizeMediaUrl(bestAudio.url);
      if (safeAudioUrl) {
        extractedLinks.push({
          id: 'yt-audio-best',
          label: `Audio (${bestAudio.container === 'mp4' ? 'M4A' : bestAudio.container.toUpperCase()})`,
          quality: `${bestAudio.audioBitrate || 128}kbps`,
          format: bestAudio.container === 'mp4' ? 'm4a' : bestAudio.container || 'webm',
          type: 'audio',
          url: safeAudioUrl,
          hasAudio: true,
          proxyAudioFormat: 'mp3',
        });
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/bot|sign in|login|confirm|403/i.test(msg)) {
      botCheckHit = true;
    }
  } finally {
    clearTimeout(timer);
  }

  if (extractedLinks.length === 0 && parsed.mediaId) {
    try {
      const fallback = await fetchInnerTubePlayerFallback(parsed.mediaId, AbortSignal.timeout(6_000));
      if (fallback.botCheckHit) botCheckHit = true;
      const seen = new Set<string>();
      for (const f of fallback.formats) {
        if (f.hasVideo && f.hasAudio && f.container === 'mp4') {
          const safeUrl = sanitizeMediaUrl(f.url);
          if (!safeUrl || seen.has(safeUrl)) continue;
          seen.add(safeUrl);
          extractedLinks.push({
            id: `yt-it-${f.height || extractedLinks.length}`,
            label: `${f.height ? `${f.height}p` : 'Video'} MP4 (Video + Audio)`,
            quality: f.height ? `${f.height}p` : 'SD',
            format: 'mp4',
            type: 'video',
            url: safeUrl,
            hasAudio: true,
            proxyQuality: f.height && f.height >= 720 ? '720' : '360',
          });
        }
      }
      const bestAudio = fallback.formats
        .filter((f) => f.hasAudio && !f.hasVideo)
        .sort((a, b) => (b.audioBitrate || b.bitrate || 0) - (a.audioBitrate || a.bitrate || 0))[0];

      if (extractedLinks.length === 0 && bestAudio) {
        const targetHeights = new Set([1080, 720, 480, 360]);
        const pickedHeights = new Set<number>();
        const adaptiveVideos = fallback.formats
          .filter((f) => f.hasVideo && !f.hasAudio && f.container === 'mp4' && f.height && targetHeights.has(f.height))
          .sort((a, b) => (b.height || 0) - (a.height || 0) || (b.bitrate || 0) - (a.bitrate || 0));
        for (const f of adaptiveVideos) {
          const h = f.height!;
          if (pickedHeights.has(h)) continue;
          const safeUrl = sanitizeMediaUrl(f.url);
          if (!safeUrl || seen.has(safeUrl)) continue;
          pickedHeights.add(h);
          seen.add(safeUrl);
          const proxyQ: VideoQualityOption = h >= 1080 ? '1080' : h >= 720 ? '720' : h >= 480 ? '480' : '360';
          extractedLinks.push({
            id: `yt-it-${h}`,
            label: `${h}p MP4 Video`,
            quality: `${h}p`,
            format: 'mp4',
            type: 'video',
            url: safeUrl,
            hasAudio: false,
            proxyQuality: proxyQ,
          });
        }
      }

      if (bestAudio?.url) {
        const safeAudioUrl = sanitizeMediaUrl(bestAudio.url);
        if (safeAudioUrl) {
          extractedLinks.push({
            id: 'yt-it-audio',
            label: `Audio (${bestAudio.container === 'mp4' ? 'M4A' : bestAudio.container.toUpperCase()})`,
            quality: `${bestAudio.audioBitrate || 128}kbps`,
            format: bestAudio.container === 'mp4' ? 'm4a' : bestAudio.container || 'webm',
            type: 'audio',
            url: safeAudioUrl,
            hasAudio: true,
            proxyAudioFormat: 'mp3',
          });
        }
      }
    } catch {
      // ignore fallback errors
    }
  }

  return {
    title,
    author,
    thumbnailUrl,
    durationSeconds,
    extractedLinks,
    extractorWarning:
      extractedLinks.length === 0
        ? botCheckHit
          ? 'youtube_bot_check'
          : 'youtube_unavailable'
        : null,
  };
}

export async function inspectMediaLink(rawUrl: string): Promise<MediaInspectResult | MediaErrorResult> {
  const initialParsed = parseMediaLink(rawUrl);
  if (!initialParsed) {
    return {
      ok: false,
      status: 400,
      code: 'UNSUPPORTED_URL',
      error: 'Please paste a valid YouTube, Facebook, TikTok, Instagram, or Spotify link.',
    };
  }

  const parsed = await resolveShortMediaLink(initialParsed);
  const extractorMode = await getActiveExtractorMode(parsed);
  const extractorConfigured = extractorMode !== 'metadata_only';

  let title: string | null = null;
  let author: string | null = null;
  let description: string | null = null;
  let thumbnailUrl: string | null = null;
  let durationSeconds: number | null = null;
  let extractedLinks: ExtractedMediaLink[] = [];
  let extractorWarning: string | null = null;

  if (parsed.platform === 'youtube' && parsed.mediaId && parsed.contentType !== 'playlist') {
    thumbnailUrl = `https://i.ytimg.com/vi/${encodeURIComponent(parsed.mediaId)}/hqdefault.jpg`;
  }

  if (extractorMode === 'yt-dlp' && !parsed.drmProtected) {
    const binary = await resolveYtDlpBinary();
    if (binary) {
      const ytdlpMeta = await fetchYtDlpMetadata(binary, parsed.normalizedUrl);
      if (ytdlpMeta) {
        title = ytdlpMeta.title ?? title;
        author = ytdlpMeta.author ?? author;
        thumbnailUrl = ytdlpMeta.thumbnailUrl ?? thumbnailUrl;
        durationSeconds = ytdlpMeta.durationSeconds ?? durationSeconds;
        extractedLinks = ytdlpMeta.extractedLinks;
      }
    }
  } else if (extractorMode === 'native-youtube' && !parsed.drmProtected) {
    const ytData = await fetchNativeYoutubeData(parsed);
    title = ytData.title ?? title;
    author = ytData.author ?? author;
    thumbnailUrl = ytData.thumbnailUrl ?? thumbnailUrl;
    durationSeconds = ytData.durationSeconds ?? durationSeconds;
    extractedLinks = ytData.extractedLinks;
    extractorWarning = ytData.extractorWarning;
  } else if (parsed.platform === 'tiktok' && !parsed.drmProtected) {
    const ttData = await extractTikTokMedia(parsed);
    title = ttData.title ?? title;
    author = ttData.author ?? author;
    thumbnailUrl = ttData.thumbnailUrl ?? thumbnailUrl;
    durationSeconds = ttData.durationSeconds ?? durationSeconds;
    extractedLinks = ttData.extractedLinks;
  } else if (parsed.platform === 'facebook' && !parsed.drmProtected) {
    const fbData = await extractFacebookMedia(parsed);
    title = fbData.title ?? title;
    description = fbData.description ?? description;
    thumbnailUrl = fbData.thumbnailUrl ?? thumbnailUrl;
    durationSeconds = fbData.durationSeconds ?? durationSeconds;
    extractedLinks = fbData.extractedLinks;
  } else if (parsed.platform === 'instagram' && !parsed.drmProtected) {
    const igData = await extractInstagramMedia(parsed);
    title = igData.title ?? title;
    description = igData.description ?? description;
    thumbnailUrl = igData.thumbnailUrl ?? thumbnailUrl;
    extractedLinks = igData.extractedLinks;
  }

  const cobalt = getCobaltConfig();
  if (cobalt && extractedLinks.length === 0 && !parsed.drmProtected) {
    const resolved = await requestCobaltDownloadUrl(cobalt, parsed.normalizedUrl, 'video', '720', 'mp3');
    if (resolved.ok) {
      extractedLinks.push({
        id: 'cobalt-video-720',
        label: 'Video (MP4 720p)',
        quality: '720p',
        format: 'mp4',
        type: 'video',
        url: resolved.url,
        hasAudio: true,
        proxyQuality: '720',
      });
    }
  }

  if (!title || !thumbnailUrl) {
    const oembed = await fetchOfficialOEmbed(parsed);
    if (oembed) {
      title = title ?? oembed.title;
      author = author ?? oembed.author;
      thumbnailUrl = oembed.thumbnailUrl ?? thumbnailUrl;
    }
  }

  if (!title || !thumbnailUrl) {
    const og = await fetchAllowlistedOgMetadata(parsed);
    if (og) {
      title = title ?? og.title;
      description = description ?? og.description;
      thumbnailUrl = og.thumbnailUrl ?? thumbnailUrl;
    }
  }

  const canDirectDownload =
    extractorConfigured &&
    !parsed.drmProtected &&
    extractorWarning !== 'youtube_bot_check' &&
    extractorWarning !== 'youtube_unavailable';

  let note: string;
  if (parsed.drmProtected) {
    note = 'Spotify streams are DRM-protected. You can preview the track, copy the link, and download the cover artwork.';
  } else if (extractedLinks.length > 0) {
    note = `Extracted ${extractedLinks.length} direct media link${extractedLinks.length > 1 ? 's' : ''} ready to copy, open, or download.`;
  } else if (extractorWarning === 'youtube_bot_check' || extractorWarning === 'youtube_unavailable') {
    note = 'Preview and cover are ready. YouTube temporarily restricted direct stream extraction for this video on our server.';
  } else if (canDirectDownload) {
    note = 'Direct video and audio downloads are ready for this link.';
  } else {
    note = 'Preview, metadata, and cover download are ready for this link.';
  }

  return {
    ok: true,
    parsed,
    title,
    author,
    description,
    thumbnailUrl,
    durationSeconds,
    extractorMode,
    extractorConfigured,
    canDirectDownload,
    extractedLinks,
    extractorWarning,
    videoQualities: VIDEO_QUALITY_OPTIONS.map((q) => q.value),
    audioFormats: AUDIO_FORMAT_OPTIONS.map((f) => f.value),
    note,
  };
}

function validateQuality(raw: unknown): VideoQualityOption {
  const val = String(raw || '720');
  const valid = VIDEO_QUALITY_OPTIONS.some((q) => q.value === val);
  return valid ? (val as VideoQualityOption) : '720';
}

function validateAudioFormat(raw: unknown): AudioFormatOption {
  const val = String(raw || 'mp3');
  const valid = AUDIO_FORMAT_OPTIONS.some((f) => f.value === val);
  return valid ? (val as AudioFormatOption) : 'mp3';
}

function validateMode(raw: unknown): MediaDownloadMode {
  return String(raw || 'video') === 'audio' ? 'audio' : 'video';
}

async function requestCobaltDownloadUrl(
  cobalt: { apiUrl: string; apiKey: string | null },
  targetUrl: string,
  mode: MediaDownloadMode,
  quality: VideoQualityOption,
  audioFormat: AudioFormatOption
): Promise<{ ok: true; url: string; filename?: string } | MediaErrorResult> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (cobalt.apiKey) {
    headers.Authorization = `Api-Key ${cobalt.apiKey}`;
  }

  const body = JSON.stringify({
    url: targetUrl,
    downloadMode: mode === 'audio' ? 'audio' : 'auto',
    videoQuality: quality,
    audioFormat,
    filenameStyle: 'pretty',
  });

  try {
    const res = await safeFetchWithRedirects(`${cobalt.apiUrl}/`, {
      method: 'POST',
      headers,
      body,
      timeoutMs: 20_000,
    });
    const raw = await readResponseWithLimit(res, MAX_METADATA_BYTES);
    const json = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        code: 'EXTRACTOR_ERROR',
        error: 'The configured download service could not process this link.',
      };
    }

    const status = String(json.status || '');
    if ((status === 'tunnel' || status === 'redirect') && typeof json.url === 'string') {
      const safeUrl = sanitizeMediaUrl(json.url);
      if (!safeUrl) {
        return { ok: false, status: 502, code: 'UNSAFE_MEDIA_URL', error: 'Blocked unsafe media URL.' };
      }
      return {
        ok: true,
        url: safeUrl,
        filename: typeof json.filename === 'string' ? json.filename : undefined,
      };
    }

    if (status === 'picker' && Array.isArray(json.picker) && json.picker.length > 0) {
      const first = json.picker[0] as Record<string, unknown>;
      const safeUrl = typeof first?.url === 'string' ? sanitizeMediaUrl(first.url) : null;
      if (safeUrl) return { ok: true, url: safeUrl };
    }

    return {
      ok: false,
      status: 422,
      code: 'MEDIA_UNAVAILABLE',
      error: 'Could not find a downloadable stream for this link.',
    };
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'EXTRACTOR_UNREACHABLE',
      error: 'The configured download service is currently unreachable.',
    };
  }
}

export async function streamMediaDownload(
  params: {
    rawUrl: string;
    mode?: string;
    quality?: string;
    audioFormat?: string;
    title?: string;
  },
  res: Response
): Promise<void> {
  const parsed = parseMediaLink(params.rawUrl);
  if (!parsed) {
    res.status(400).json({ error: 'Please provide a valid YouTube, Facebook, TikTok, Instagram, or Spotify link.' });
    return;
  }
  if (parsed.drmProtected) {
    res.status(403).json({ error: 'Spotify audio streams are DRM-protected and cannot be downloaded directly.' });
    return;
  }

  const mode = validateMode(params.mode);
  const quality = validateQuality(params.quality);
  const audioFormat = validateAudioFormat(params.audioFormat);
  const ext = mode === 'audio' ? audioFormat : 'mp4';
  const safeName = sanitizeDownloadFilename(params.title || `${parsed.platform}-${parsed.mediaId || 'media'}`, ext);

  const cobalt = getCobaltConfig();
  if (cobalt) {
    const resolved = await requestCobaltDownloadUrl(cobalt, parsed.normalizedUrl, mode, quality, audioFormat);
    if (!resolved.ok) {
      res.status(resolved.status).json({ error: resolved.error, code: resolved.code });
      return;
    }

    try {
      const upstream = await safeFetchWithRedirects(resolved.url, { timeoutMs: DOWNLOAD_TIMEOUT_MS });
      if (!upstream.ok || !upstream.body) {
        res.status(502).json({ error: 'Could not stream the media file from the download service.' });
        return;
      }

      const contentType = upstream.headers.get('content-type') || (mode === 'audio' ? `audio/${audioFormat}` : 'video/mp4');
      res.setHeader('Content-Type', contentType.split(';')[0] || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName.replace(/"/g, '')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');

      const reader = upstream.body.getReader();
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_DOWNLOAD_BYTES) {
            await reader.cancel().catch(() => {});
            break;
          }
          res.write(Buffer.from(value));
        }
      }
      res.end();
      return;
    } catch {
      if (!res.headersSent) {
        res.status(502).json({ error: 'Download stream failed. Please try again.' });
      } else {
        res.end();
      }
      return;
    }
  }

  const ytdlpBinary = await resolveYtDlpBinary();
  if (ytdlpBinary) {
    const { spawn } = await import('node:child_process');
    const args =
      mode === 'audio'
        ? [
            '-f', 'bestaudio/best',
            '-x', '--audio-format', audioFormat,
            '--no-playlist', '--no-exec', '--max-filesize', '250M',
            '-o', '-', '--', parsed.normalizedUrl,
          ]
        : [
            '-f', quality === 'max' ? 'best[ext=mp4]/best' : `best[height<=${quality}][ext=mp4]/best[height<=${quality}]/best`,
            '--no-playlist', '--no-exec', '--max-filesize', '250M',
            '-o', '-', '--', parsed.normalizedUrl,
          ];

    res.setHeader('Content-Type', mode === 'audio' ? `audio/${audioFormat}` : 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    const child = spawn(ytdlpBinary, args, { shell: false, stdio: ['ignore', 'pipe', 'ignore'] });
    let bytesSent = 0;
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, DOWNLOAD_TIMEOUT_MS);

    child.stdout.on('data', (chunk: Buffer) => {
      bytesSent += chunk.length;
      if (bytesSent > MAX_DOWNLOAD_BYTES) {
        child.kill('SIGKILL');
        return;
      }
      if (!res.writableEnded) {
        res.write(chunk);
      }
    });

    child.on('error', () => {
      clearTimeout(timer);
      if (!res.headersSent) {
        res.status(502).json({ error: 'Could not start video extractor.' });
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    child.on('close', () => {
      clearTimeout(timer);
      if (!res.headersSent) {
        res.status(502).json({ error: 'Could not download media for this link.' });
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    res.on('close', () => {
      clearTimeout(timer);
      if (!child.killed) child.kill('SIGKILL');
    });
    return;
  }

  if (parsed.platform === 'youtube' && parsed.contentType !== 'playlist') {
    await streamNativeYoutubeDownload({ parsed, mode, quality, audioFormat, safeName, res });
    return;
  }

  if (parsed.platform === 'tiktok' || parsed.platform === 'facebook' || parsed.platform === 'instagram') {
    const resolvedParsed = await resolveShortMediaLink(parsed);
    await streamDirectPlatformDownload({ parsed: resolvedParsed, mode, quality, audioFormat, safeName, res });
    return;
  }

  res.status(503).json({
    error: 'Direct video/audio downloads are not supported for this link type.',
    code: 'EXTRACTOR_NOT_CONFIGURED',
  });
}

function getAudioMimeType(audioFormat: AudioFormatOption): string {
  switch (audioFormat) {
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
      return 'audio/mp4';
    case 'opus':
      return 'audio/opus';
    case 'wav':
      return 'audio/wav';
    default:
      return 'audio/mpeg';
  }
}

function parseInnerTubeFallbackFormats(playerJson: Record<string, unknown>): Array<{
  url: string;
  hasVideo: boolean;
  hasAudio: boolean;
  height?: number;
  bitrate?: number;
  audioBitrate?: number;
  mimeType: string;
  container: string;
  videoCodec?: string;
  audioCodec?: string;
}> {
  const streamingData = playerJson.streamingData as Record<string, unknown> | undefined;
  if (!streamingData || typeof streamingData !== 'object') return [];
  const rawList: unknown[] = [
    ...(Array.isArray(streamingData.formats) ? streamingData.formats : []),
    ...(Array.isArray(streamingData.adaptiveFormats) ? streamingData.adaptiveFormats : []),
  ];
  const results: Array<{
    url: string;
    hasVideo: boolean;
    hasAudio: boolean;
    height?: number;
    bitrate?: number;
    audioBitrate?: number;
    mimeType: string;
    container: string;
    videoCodec?: string;
    audioCodec?: string;
  }> = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const rawUrl = typeof entry.url === 'string' ? sanitizeMediaUrl(entry.url) : null;
    if (!rawUrl) continue;
    const mimeType = typeof entry.mimeType === 'string' ? entry.mimeType : '';
    const isVideo = mimeType.startsWith('video/') || typeof entry.height === 'number';
    const codecsMatch = /codecs="([^"]+)"/i.exec(mimeType);
    const codecs = codecsMatch?.[1] || '';
    const hasAudio =
      mimeType.startsWith('audio/') ||
      codecs.includes('mp4a') ||
      codecs.includes('opus') ||
      typeof entry.audioChannels === 'number';
    const container = mimeType.includes('webm') ? 'webm' : mimeType.includes('mp4') ? 'mp4' : '';
    results.push({
      url: rawUrl,
      hasVideo: isVideo,
      hasAudio,
      height: typeof entry.height === 'number' ? entry.height : undefined,
      bitrate: typeof entry.bitrate === 'number' ? entry.bitrate : undefined,
      audioBitrate: typeof entry.averageBitrate === 'number' ? Math.round(entry.averageBitrate / 1000) : undefined,
      mimeType,
      container,
      videoCodec: isVideo ? codecs.split(',')[0]?.trim() : undefined,
      audioCodec: hasAudio ? (isVideo ? codecs.split(',')[1]?.trim() : codecs.trim()) : undefined,
    });
  }
  return results;
}

async function fetchInnerTubePlayerFallback(
  videoId: string,
  signal: AbortSignal
): Promise<{
  formats: ReturnType<typeof parseInnerTubeFallbackFormats>;
  botCheckHit: boolean;
}> {
  const clients = [
    {
      ua: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
      client: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.60.19',
        androidSdkVersion: 32,
        hl: 'en',
        gl: 'US',
      },
    },
    {
      ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
      client: {
        clientName: 'IOS',
        clientVersion: '20.10.4',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        osName: 'iPhone',
        osVersion: '18.3.2.22D82',
        hl: 'en',
        gl: 'US',
      },
    },
  ];

  let botCheckHit = false;
  for (const cfg of clients) {
    if (signal.aborted) break;
    const res = await safeFetchWithRedirects('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': cfg.ua,
      },
      body: JSON.stringify({
        context: { client: cfg.client },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      }),
      timeoutMs: 8_000,
      validateUrl: (u) => u.hostname === 'www.youtube.com',
    });
    if (!res.ok || signal.aborted) {
      if (res.status === 403 || res.status === 429) botCheckHit = true;
      continue;
    }
    const raw = await readResponseWithLimit(res, 2 * 1024 * 1024);
    const json = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
    const playStatus = (json.playabilityStatus as Record<string, unknown> | undefined)?.status;
    if (playStatus === 'LOGIN_REQUIRED') {
      botCheckHit = true;
    }
    const formats = parseInnerTubeFallbackFormats(json);
    if (formats.length > 0) {
      return { formats, botCheckHit };
    }
  }
  return { formats: [], botCheckHit };
}

async function downloadStreamToFile(
  readable: Readable,
  destPath: string,
  maxBytes: number,
  signal: AbortSignal
): Promise<number> {
  let bytes = 0;
  const out = createWriteStream(destPath);
  const onAbort = () => {
    readable.destroy(new Error('Download aborted.'));
    out.destroy(new Error('Download aborted.'));
  };
  signal.addEventListener('abort', onAbort, { once: true });

  try {
    for await (const chunk of readable) {
      if (signal.aborted) throw new Error('Download aborted.');
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buf.byteLength;
      if (bytes > maxBytes) {
        throw new Error('Media stream exceeded maximum allowed download size.');
      }
      if (!out.write(buf)) {
        await new Promise<void>((resolve, reject) => {
          out.once('drain', resolve);
          out.once('error', reject);
        });
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.once('error', reject);
    });
    return bytes;
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (!out.closed) out.destroy();
  }
}

async function runFfmpegCommand(
  ffmpegBinary: string,
  args: string[],
  signal: AbortSignal,
  registerChild: (child: ReturnType<typeof spawn>) => void
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpegBinary, args, { shell: false, stdio: ['ignore', 'ignore', 'pipe'] });
    registerChild(child);

    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4000) stderr += chunk.toString('utf8');
    });

    const onAbort = () => {
      if (!child.killed) child.kill('SIGKILL');
      reject(new Error('FFmpeg aborted.'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    child.on('error', (err) => {
      signal.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code) => {
      signal.removeEventListener('abort', onAbort);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-300)}`));
    });
  });
}

async function streamNativeYoutubeDownload(params: {
  parsed: ParsedMediaLink;
  mode: MediaDownloadMode;
  quality: VideoQualityOption;
  audioFormat: AudioFormatOption;
  safeName: string;
  res: Response;
}): Promise<void> {
  const { parsed, mode, quality, audioFormat, safeName, res } = params;
  const controller = new AbortController();
  const activeChildren = new Set<ReturnType<typeof spawn>>();
  let workDir: string | null = null;

  const abortAll = () => {
    if (!controller.signal.aborted) controller.abort();
    for (const child of activeChildren) {
      if (!child.killed) child.kill('SIGKILL');
    }
  };

  const timer = setTimeout(abortAll, DOWNLOAD_TIMEOUT_MS);
  res.on('close', abortAll);

  try {
    const { ytdl } = await getYtdlClient();
    let info: VideoInfo | null = null;
    let botCheckHit = false;
    try {
      info = await ytdl.getInfo(parsed.normalizedUrl, { signal: controller.signal });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/bot|sign in|login|confirm|403/i.test(msg)) {
        botCheckHit = true;
      }
      info = null;
    }

    type GenericFormat = {
      url?: string;
      hasVideo: boolean;
      hasAudio: boolean;
      height?: number;
      bitrate?: number;
      audioBitrate?: number;
      container: string;
      videoCodec?: string;
      audioCodec?: string;
      rawYtdl?: VideoFormat;
    };

    let candidateFormats: GenericFormat[] = [];
    if (info && info.formats.length > 0) {
      candidateFormats = info.formats
        .filter((f) => !f.isDrm && !f.isOtf && !f.isLive)
        .map((f) => ({
          url: f.url,
          hasVideo: f.hasVideo,
          hasAudio: f.hasAudio,
          height: f.height,
          bitrate: f.bitrate,
          audioBitrate: f.audioBitrate,
          container: f.container,
          videoCodec: f.videoCodec,
          audioCodec: f.audioCodec,
          rawYtdl: f,
        }));
    } else if (parsed.mediaId) {
      const fallback = await fetchInnerTubePlayerFallback(parsed.mediaId, controller.signal);
      if (fallback.botCheckHit) botCheckHit = true;
      candidateFormats = fallback.formats.map((f) => ({
        url: f.url,
        hasVideo: f.hasVideo,
        hasAudio: f.hasAudio,
        height: f.height,
        bitrate: f.bitrate,
        audioBitrate: f.audioBitrate,
        container: f.container,
        videoCodec: f.videoCodec,
        audioCodec: f.audioCodec,
      }));
    }

    if (candidateFormats.length === 0) {
      res.status(422).json({
        error: botCheckHit
          ? 'YouTube requires sign-in verification for this video from our server, so direct download is unavailable right now. Preview and cover download remain active.'
          : 'Could not extract downloadable video or audio streams for this YouTube link.',
        code: botCheckHit ? 'YOUTUBE_BOT_CHECK' : 'MEDIA_UNAVAILABLE',
      });
      return;
    }

    const openFormatStream = async (fmt: GenericFormat): Promise<Readable> => {
      if (fmt.url) {
        const safeUrl = sanitizeMediaUrl(fmt.url);
        if (!safeUrl) throw new Error('Unsafe upstream stream URL.');
        await assertPublicResolvedHost(new URL(safeUrl).hostname);
      }
      if (info && fmt.rawYtdl) {
        return ytdl.download(info, { format: fmt.rawYtdl, signal: controller.signal });
      }
      if (!fmt.url) throw new Error('Missing stream URL.');
      const upstream = await safeFetchWithRedirects(fmt.url, { timeoutMs: DOWNLOAD_TIMEOUT_MS });
      if (!upstream.ok || !upstream.body) {
        throw new Error('Upstream YouTube stream failed.');
      }
      return Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
    };

    const pickBestAudio = (): GenericFormat | undefined => {
      const audioOnly = candidateFormats
        .filter((f) => f.hasAudio && !f.hasVideo)
        .sort((a, b) => {
          const aIsMp4 = a.container === 'mp4' || a.audioCodec?.includes('mp4a') ? 1 : 0;
          const bIsMp4 = b.container === 'mp4' || b.audioCodec?.includes('mp4a') ? 1 : 0;
          const bitrateDiff = (b.audioBitrate || b.bitrate || 0) - (a.audioBitrate || a.bitrate || 0);
          if (Math.abs(bitrateDiff) > 20) return bitrateDiff;
          return bIsMp4 - aIsMp4;
        });
      if (audioOnly.length > 0) return audioOnly[0];
      return candidateFormats
        .filter((f) => f.hasAudio)
        .sort((a, b) => (b.audioBitrate || b.bitrate || 0) - (a.audioBitrate || a.bitrate || 0))[0];
    };

    const ffmpegBinary = await resolveFfmpegBinary();
    workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'edu-yt-'));

    if (mode === 'audio') {
      const audioFmt = pickBestAudio();
      if (!audioFmt) {
        res.status(422).json({ error: 'No audio stream available for this YouTube video.', code: 'MEDIA_UNAVAILABLE' });
        return;
      }

      const audioReadable = await openFormatStream(audioFmt);
      if (ffmpegBinary) {
        const inputPath = path.join(workDir, `audio-in.${audioFmt.container || 'bin'}`);
        const outPath = path.join(workDir, `audio-out.${audioFormat}`);
        await downloadStreamToFile(audioReadable, inputPath, MAX_DOWNLOAD_BYTES, controller.signal);

        const codecArgs: Record<AudioFormatOption, string[]> = {
          mp3: ['-vn', '-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3'],
          m4a: ['-vn', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'ipod'],
          opus: ['-vn', '-c:a', 'libopus', '-b:a', '160k', '-f', 'opus'],
          wav: ['-vn', '-c:a', 'pcm_s16le', '-f', 'wav'],
        };

        await runFfmpegCommand(
          ffmpegBinary,
          ['-y', '-i', inputPath, ...codecArgs[audioFormat], outPath],
          controller.signal,
          (child) => activeChildren.add(child)
        );

        const stats = await fs.stat(outPath);
        if (stats.size > MAX_DOWNLOAD_BYTES) {
          res.status(413).json({ error: 'Converted audio exceeds maximum size limit.' });
          return;
        }
        res.setHeader('Content-Type', getAudioMimeType(audioFormat));
        res.setHeader('Content-Length', String(stats.size));
        res.setHeader('Content-Disposition', `attachment; filename="${safeName.replace(/"/g, '')}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store');
        await pipeline(createReadStream(outPath), res);
        return;
      }

      res.setHeader('Content-Type', audioFmt.container === 'mp4' ? 'audio/mp4' : 'audio/webm');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName.replace(/"/g, '')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      let sent = 0;
      for await (const chunk of audioReadable) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        sent += buf.byteLength;
        if (sent > MAX_DOWNLOAD_BYTES || controller.signal.aborted) break;
        if (!res.writableEnded) res.write(buf);
      }
      if (!res.writableEnded) res.end();
      return;
    }

    // Video mode
    const targetHeight = quality === 'max' ? 4320 : Number(quality) || 720;
    const progressiveMp4 = candidateFormats
      .filter((f) => f.hasVideo && f.hasAudio && f.container === 'mp4' && (f.height || 0) <= targetHeight)
      .sort((a, b) => (b.height || 0) - (a.height || 0) || (b.bitrate || 0) - (a.bitrate || 0))[0];

    const adaptivePool = candidateFormats.filter((f) => f.hasVideo && !f.hasAudio);
    const adaptiveCapped = adaptivePool.filter((f) => (f.height || 0) <= targetHeight);
    const chosenVideoPool = adaptiveCapped.length > 0 ? adaptiveCapped : adaptivePool;
    const bestVideoOnly = chosenVideoPool.sort((a, b) => {
      const heightDiff =
        adaptiveCapped.length > 0
          ? (b.height || 0) - (a.height || 0)
          : (a.height || 0) - (b.height || 0);
      if (heightDiff !== 0) return heightDiff;
      const aAvc = a.videoCodec?.startsWith('avc1') || a.container === 'mp4' ? 1 : 0;
      const bAvc = b.videoCodec?.startsWith('avc1') || b.container === 'mp4' ? 1 : 0;
      if (bAvc !== aAvc) return bAvc - aAvc;
      return (b.bitrate || 0) - (a.bitrate || 0);
    })[0];

    const bestAudioOnly = pickBestAudio();

    if (
      progressiveMp4 &&
      (!ffmpegBinary || !bestVideoOnly || !bestAudioOnly || (progressiveMp4.height || 0) >= (bestVideoOnly.height || 0))
    ) {
      const videoReadable = await openFormatStream(progressiveMp4);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName.replace(/"/g, '')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      let sent = 0;
      for await (const chunk of videoReadable) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        sent += buf.byteLength;
        if (sent > MAX_DOWNLOAD_BYTES || controller.signal.aborted) break;
        if (!res.writableEnded) res.write(buf);
      }
      if (!res.writableEnded) res.end();
      return;
    }

    if (ffmpegBinary && bestVideoOnly && bestAudioOnly) {
      const videoPath = path.join(workDir, `video-in.${bestVideoOnly.container || 'mp4'}`);
      const audioPath = path.join(workDir, `audio-in.${bestAudioOnly.container || 'm4a'}`);
      const outPath = path.join(workDir, 'muxed-out.mp4');

      const [videoReadable, audioReadable] = await Promise.all([
        openFormatStream(bestVideoOnly),
        openFormatStream(bestAudioOnly),
      ]);
      const [vBytes, aBytes] = await Promise.all([
        downloadStreamToFile(videoReadable, videoPath, MAX_DOWNLOAD_BYTES, controller.signal),
        downloadStreamToFile(audioReadable, audioPath, MAX_DOWNLOAD_BYTES, controller.signal),
      ]);
      if (vBytes + aBytes > MAX_DOWNLOAD_BYTES) {
        res.status(413).json({ error: 'Selected video quality exceeds maximum 250 MB limit.' });
        return;
      }

      const audioIsAac = bestAudioOnly.container === 'mp4' || Boolean(bestAudioOnly.audioCodec?.includes('mp4a'));
      try {
        await runFfmpegCommand(
          ffmpegBinary,
          [
            '-y',
            '-i',
            videoPath,
            '-i',
            audioPath,
            '-c:v',
            'copy',
            '-c:a',
            audioIsAac ? 'copy' : 'aac',
            ...(audioIsAac ? [] : ['-b:a', '192k']),
            '-movflags',
            '+faststart',
            outPath,
          ],
          controller.signal,
          (child) => activeChildren.add(child)
        );
      } catch {
        await runFfmpegCommand(
          ffmpegBinary,
          [
            '-y',
            '-i',
            videoPath,
            '-i',
            audioPath,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '22',
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-movflags',
            '+faststart',
            outPath,
          ],
          controller.signal,
          (child) => activeChildren.add(child)
        );
      }

      const stats = await fs.stat(outPath);
      if (stats.size > MAX_DOWNLOAD_BYTES) {
        res.status(413).json({ error: 'Muxed MP4 exceeds maximum size limit.' });
        return;
      }
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(stats.size));
      res.setHeader('Content-Disposition', `attachment; filename="${safeName.replace(/"/g, '')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      await pipeline(createReadStream(outPath), res);
      return;
    }

    res.status(422).json({
      error: 'Could not prepare a downloadable MP4 stream for this video.',
      code: 'MEDIA_UNAVAILABLE',
    });
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({
        error: 'Could not download YouTube stream right now. Please try a different quality or try again shortly.',
        code: 'YOUTUBE_STREAM_FAILED',
        detail: err instanceof Error ? err.message : undefined,
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  } finally {
    clearTimeout(timer);
    if (workDir) {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

async function streamDirectPlatformDownload(params: {
  parsed: ParsedMediaLink;
  mode: MediaDownloadMode;
  quality: VideoQualityOption;
  audioFormat: AudioFormatOption;
  safeName: string;
  res: Response;
}): Promise<void> {
  const { parsed, mode, quality, audioFormat, safeName, res } = params;
  const controller = new AbortController();
  const activeChildren = new Set<ReturnType<typeof spawn>>();
  let workDir: string | null = null;

  const abortAll = () => {
    if (!controller.signal.aborted) controller.abort();
    for (const child of activeChildren) {
      if (!child.killed) child.kill('SIGKILL');
    }
  };

  const timer = setTimeout(abortAll, DOWNLOAD_TIMEOUT_MS);
  res.on('close', abortAll);

  try {
    let data: PlatformExtractedData = { extractedLinks: [] };
    if (parsed.platform === 'tiktok') {
      data = await extractTikTokMedia(parsed);
    } else if (parsed.platform === 'facebook') {
      data = await extractFacebookMedia(parsed);
    } else if (parsed.platform === 'instagram') {
      data = await extractInstagramMedia(parsed);
    }

    const links = data.extractedLinks;
    if (links.length === 0) {
      res.status(422).json({
        error: `Could not extract a downloadable media stream for this ${parsed.platform} link. Make sure the post is public.`,
        code: 'MEDIA_UNAVAILABLE',
      });
      return;
    }

    const videoLinks = links.filter((l) => l.type === 'video');
    const audioLinks = links.filter((l) => l.type === 'audio');
    const preferLower = quality === '360' || quality === '480';
    const chosenLink =
      mode === 'audio'
        ? audioLinks[0] || videoLinks[0]
        : (preferLower && videoLinks.length > 1 ? videoLinks[videoLinks.length - 1] : videoLinks[0]) || links[0];

    const referer =
      parsed.platform === 'tiktok'
        ? 'https://www.tiktok.com/'
        : parsed.platform === 'facebook'
          ? 'https://www.facebook.com/'
          : 'https://www.instagram.com/';

    const upstream = await safeFetchWithRedirects(chosenLink.url, {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Referer: referer,
      },
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
    });
    if (!upstream.ok || !upstream.body) {
      res.status(502).json({ error: 'Upstream media stream could not be downloaded.' });
      return;
    }

    const ffmpegBinary = await resolveFfmpegBinary();
    const needsAudioTranscode =
      mode === 'audio' &&
      ffmpegBinary &&
      (chosenLink.type === 'video' || chosenLink.format !== audioFormat);

    if (needsAudioTranscode && ffmpegBinary) {
      workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'edu-media-'));
      const inputPath = path.join(workDir, `in.${chosenLink.format || 'mp4'}`);
      const outPath = path.join(workDir, `out.${audioFormat}`);
      const readable = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
      await downloadStreamToFile(readable, inputPath, MAX_DOWNLOAD_BYTES, controller.signal);

      const codecArgs: Record<AudioFormatOption, string[]> = {
        mp3: ['-vn', '-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3'],
        m4a: ['-vn', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'ipod'],
        opus: ['-vn', '-c:a', 'libopus', '-b:a', '160k', '-f', 'opus'],
        wav: ['-vn', '-c:a', 'pcm_s16le', '-f', 'wav'],
      };
      await runFfmpegCommand(
        ffmpegBinary,
        ['-y', '-i', inputPath, ...codecArgs[audioFormat], outPath],
        controller.signal,
        (child) => activeChildren.add(child)
      );

      const stats = await fs.stat(outPath);
      if (stats.size > MAX_DOWNLOAD_BYTES) {
        res.status(413).json({ error: 'Converted audio exceeds maximum size limit.' });
        return;
      }
      res.setHeader('Content-Type', getAudioMimeType(audioFormat));
      res.setHeader('Content-Length', String(stats.size));
      res.setHeader('Content-Disposition', `attachment; filename="${safeName.replace(/"/g, '')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      await pipeline(createReadStream(outPath), res);
      return;
    }

    const upstreamType = upstream.headers.get('content-type') || (mode === 'audio' ? getAudioMimeType(audioFormat) : 'video/mp4');
    res.setHeader('Content-Type', upstreamType.split(';')[0] || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    const reader = upstream.body.getReader();
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_DOWNLOAD_BYTES || controller.signal.aborted) {
          await reader.cancel().catch(() => {});
          break;
        }
        if (!res.writableEnded) res.write(Buffer.from(value));
      }
    }
    if (!res.writableEnded) res.end();
  } catch {
    if (!res.headersSent) {
      res.status(502).json({ error: 'Download stream failed. Please try again.' });
    } else if (!res.writableEnded) {
      res.end();
    }
  } finally {
    clearTimeout(timer);
    if (workDir) {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export async function proxyMediaThumbnail(
  rawUrl: string,
  title: string | undefined,
  res: Response
): Promise<void> {
  if (!isAllowedThumbnailUrl(rawUrl)) {
    res.status(400).json({ error: 'Thumbnail URL is not from an allowed media host.' });
    return;
  }

  try {
    const upstream = await safeFetchWithRedirects(rawUrl, {
      timeoutMs: FETCH_TIMEOUT_MS,
      validateUrl: (u) => isAllowedThumbnailUrl(u.toString()),
    });
    if (!upstream.ok) {
      res.status(502).json({ error: 'Could not fetch thumbnail image.' });
      return;
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase().split(';')[0];
    if (!contentType.startsWith('image/')) {
      res.status(415).json({ error: 'Remote thumbnail was not an image.' });
      return;
    }

    const buffer = await readResponseWithLimit(upstream, MAX_THUMBNAIL_BYTES);
    const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg';
    const filename = sanitizeDownloadFilename(title ? `${title}-cover` : 'media-cover', ext);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buffer);
  } catch {
    if (!res.headersSent) {
      res.status(502).json({ error: 'Failed to download thumbnail image.' });
    }
  }
}
