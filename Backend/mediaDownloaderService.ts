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
  type MediaDownloadMode,
  type ParsedMediaLink,
  type VideoQualityOption,
} from '../Frontend/lib/mediaDownloader.ts';

const execFileAsync = promisify(execFile);

const MAX_METADATA_BYTES = 512 * 1024;
const MAX_THUMBNAIL_BYTES = 10 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES = 250 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const DOWNLOAD_TIMEOUT_MS = 90_000;
const MAX_REDIRECT_HOPS = 3;

export type ExtractorMode = 'cobalt' | 'yt-dlp' | 'native-youtube' | 'metadata_only';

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
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_match, dec) => {
      const code = Number(dec);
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
  if (parsed && parsed.platform === 'youtube' && parsed.contentType !== 'playlist') {
    return 'native-youtube';
  }
  return 'metadata_only';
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
        Accept: 'text/html',
        'User-Agent': 'Mozilla/5.0 (compatible; EDU-MediaHelper/1.0)',
      },
      validateUrl: (u) => Boolean(parseMediaLink(u.toString())),
    });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/html')) return null;
    const html = (await readResponseWithLimit(res, MAX_METADATA_BYTES)).toString('utf8');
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

async function fetchYtDlpMetadata(binary: string, url: string): Promise<{
  title: string | null;
  author: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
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

async function fetchNativeYoutubeMetadata(url: string): Promise<{
  title: string | null;
  author: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
} | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const { ytdl } = await getYtdlClient();
    const info = await ytdl.getInfo(url, { signal: controller.signal });
    const thumbs = info.videoDetails.thumbnails || [];
    const bestThumb = thumbs[thumbs.length - 1]?.url || thumbs[0]?.url || null;
    const duration =
      typeof info.videoDetails.lengthSeconds === 'number' && Number.isFinite(info.videoDetails.lengthSeconds)
        ? info.videoDetails.lengthSeconds
        : null;
    return {
      title: info.videoDetails.title ? info.videoDetails.title.trim().slice(0, 200) || null : null,
      author: info.videoDetails.author?.name ? info.videoDetails.author.name.trim().slice(0, 120) || null : null,
      thumbnailUrl: bestThumb && isAllowedThumbnailUrl(bestThumb) ? bestThumb : null,
      durationSeconds: duration,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function inspectMediaLink(rawUrl: string): Promise<MediaInspectResult | MediaErrorResult> {
  const parsed = parseMediaLink(rawUrl);
  if (!parsed) {
    return {
      ok: false,
      status: 400,
      code: 'UNSUPPORTED_URL',
      error: 'Please paste a valid YouTube, Facebook, TikTok, Instagram, or Spotify link.',
    };
  }

  const extractorMode = await getActiveExtractorMode(parsed);
  const extractorConfigured = extractorMode !== 'metadata_only';
  const canDirectDownload = extractorConfigured && !parsed.drmProtected;

  let title: string | null = null;
  let author: string | null = null;
  let description: string | null = null;
  let thumbnailUrl: string | null = null;
  let durationSeconds: number | null = null;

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
      }
    }
  } else if (extractorMode === 'native-youtube' && !parsed.drmProtected) {
    const ytMeta = await fetchNativeYoutubeMetadata(parsed.normalizedUrl);
    if (ytMeta) {
      title = ytMeta.title ?? title;
      author = ytMeta.author ?? author;
      thumbnailUrl = ytMeta.thumbnailUrl ?? thumbnailUrl;
      durationSeconds = ytMeta.durationSeconds ?? durationSeconds;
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

  let note: string;
  if (parsed.drmProtected) {
    note = 'Spotify streams are DRM-protected. You can preview the track, copy the link, and download the cover artwork.';
  } else if (extractorMode === 'native-youtube') {
    note = 'Direct YouTube video (MP4) and audio (MP3/M4A/Opus/WAV) downloads are ready for this link.';
  } else if (canDirectDownload) {
    note = 'Direct video and audio downloads are ready for this link.';
  } else {
    note = 'Preview, metadata, and thumbnail download are live. Configure COBALT_API_URL or install yt-dlp on the server to enable direct MP4/MP3 downloads.';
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

  res.status(503).json({
    error: 'Direct video/audio downloads for this platform require COBALT_API_URL or yt-dlp on the server. Built-in MP4/MP3 extraction currently supports YouTube links.',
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

async function fetchInnerTubePlayerFallback(videoId: string, signal: AbortSignal) {
  const res = await safeFetchWithRedirects('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: 'ANDROID_VR',
          clientVersion: '1.60.19',
          androidSdkVersion: 32,
          hl: 'en',
          gl: 'US',
        },
      },
      videoId,
      contentCheckOk: true,
      racyCheckOk: true,
    }),
    timeoutMs: 12_000,
    validateUrl: (u) => u.hostname === 'www.youtube.com',
  });
  if (!res.ok || signal.aborted) return [];
  const raw = await readResponseWithLimit(res, 2 * 1024 * 1024);
  const json = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
  return parseInnerTubeFallbackFormats(json);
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
    try {
      info = await ytdl.getInfo(parsed.normalizedUrl, { signal: controller.signal });
    } catch {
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
      const fallbackFormats = await fetchInnerTubePlayerFallback(parsed.mediaId, controller.signal);
      candidateFormats = fallbackFormats.map((f) => ({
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
        error: 'Could not extract downloadable video or audio streams for this YouTube link.',
        code: 'MEDIA_UNAVAILABLE',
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
