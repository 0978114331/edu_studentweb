export type MediaPlatformId = 'youtube' | 'facebook' | 'tiktok' | 'instagram' | 'spotify';

export type MediaContentType =
  | 'video'
  | 'short'
  | 'reel'
  | 'music'
  | 'track'
  | 'album'
  | 'playlist'
  | 'post'
  | 'unknown';

export type MediaDownloadMode = 'video' | 'audio';
export type VideoQualityOption = 'max' | '1080' | '720' | '480' | '360';
export type AudioFormatOption = 'mp3' | 'm4a' | 'opus' | 'wav';

export interface MediaPlatformInfo {
  id: MediaPlatformId;
  label: string;
  labelKm: string;
  shortHint: string;
  accentClass: string;
  supportsVideo: boolean;
  supportsAudio: boolean;
  drmProtected: boolean;
  allowedHosts: readonly string[];
}

export interface ExtractedMediaLink {
  id: string;
  label: string;
  quality: string;
  format: string;
  type: MediaDownloadMode;
  url: string;
  hasAudio: boolean;
  sizeBytes?: number | null;
  proxyQuality?: VideoQualityOption;
  proxyAudioFormat?: AudioFormatOption;
}

export interface ParsedMediaLink {
  platform: MediaPlatformId;
  contentType: MediaContentType;
  mediaId: string | null;
  normalizedUrl: string;
  hostname: string;
  embedUrl: string | null;
  supportsVideo: boolean;
  supportsAudio: boolean;
  drmProtected: boolean;
}

export const SUPPORTED_MEDIA_PLATFORMS: readonly MediaPlatformInfo[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    labelKm: 'YouTube',
    shortHint: 'youtube.com · youtu.be · Shorts',
    accentClass: 'bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-400',
    supportsVideo: true,
    supportsAudio: true,
    drmProtected: false,
    allowedHosts: ['youtube.com', 'youtu.be', 'music.youtube.com', 'youtube-nocookie.com'],
  },
  {
    id: 'facebook',
    label: 'Facebook',
    labelKm: 'Facebook',
    shortHint: 'facebook.com · fb.watch · Reels',
    accentClass: 'bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400',
    supportsVideo: true,
    supportsAudio: true,
    drmProtected: false,
    allowedHosts: ['facebook.com', 'fb.watch', 'fb.com'],
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    labelKm: 'TikTok',
    shortHint: 'tiktok.com · vm.tiktok.com',
    accentClass: 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100',
    supportsVideo: true,
    supportsAudio: true,
    drmProtected: false,
    allowedHosts: ['tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'],
  },
  {
    id: 'instagram',
    label: 'Instagram',
    labelKm: 'Instagram',
    shortHint: 'instagram.com · Reels · Posts',
    accentClass: 'bg-pink-50 text-pink-600 dark:bg-pink-950/50 dark:text-pink-400',
    supportsVideo: true,
    supportsAudio: true,
    drmProtected: false,
    allowedHosts: ['instagram.com', 'instagr.am'],
  },
  {
    id: 'spotify',
    label: 'Spotify',
    labelKm: 'Spotify',
    shortHint: 'open.spotify.com · Tracks · Playlists',
    accentClass: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400',
    supportsVideo: false,
    supportsAudio: false,
    drmProtected: true,
    allowedHosts: ['open.spotify.com', 'spotify.link'],
  },
] as const;

export const ALLOWED_THUMBNAIL_HOSTS: readonly string[] = [
  'i.ytimg.com',
  'img.youtube.com',
  'i9.ytimg.com',
  'yt3.ggpht.com',
  'lh3.googleusercontent.com',
  'tiktokcdn.com',
  'tiktokcdn-us.com',
  'tiktokcdn-eu.com',
  'tiktokv.com',
  'tikwm.com',
  'ibytedtos.com',
  'byteimg.com',
  'muscdn.com',
  'fbcdn.net',
  'cdninstagram.com',
  'scdn.co',
  'spotifycdn.com',
  'fbsbx.com',
];

export const VIDEO_QUALITY_OPTIONS: readonly { value: VideoQualityOption; label: string }[] = [
  { value: 'max', label: 'Best' },
  { value: '1080', label: '1080p' },
  { value: '720', label: '720p' },
  { value: '480', label: '480p' },
  { value: '360', label: '360p' },
];

export const AUDIO_FORMAT_OPTIONS: readonly { value: AudioFormatOption; label: string }[] = [
  { value: 'mp3', label: 'MP3' },
  { value: 'm4a', label: 'M4A' },
  { value: 'opus', label: 'OPUS' },
  { value: 'wav', label: 'WAV' },
];

export function matchesDomain(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const allowed = domain.toLowerCase().replace(/\.$/, '');
  return host === allowed || host.endsWith(`.${allowed}`);
}

export function isPrivateOrReservedIpOrHost(value: string): boolean {
  const raw = value.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!raw) return true;
  if (
    raw === 'localhost' ||
    raw.endsWith('.localhost') ||
    raw.endsWith('.local') ||
    raw.endsWith('.internal') ||
    raw === '::1' ||
    raw === '::' ||
    raw === '0.0.0.0'
  ) {
    return true;
  }

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (raw.startsWith('::ffff:')) {
    const mapped = raw.slice('::ffff:'.length);
    if (mapped.includes('.')) {
      return isPrivateOrReservedIpOrHost(mapped);
    }
    return true;
  }

  // IPv6 private/link-local ranges
  if (raw.includes(':')) {
    if (
      raw.startsWith('fc') ||
      raw.startsWith('fd') ||
      raw.startsWith('fe8') ||
      raw.startsWith('fe9') ||
      raw.startsWith('fea') ||
      raw.startsWith('feb') ||
      raw.startsWith('ff')
    ) {
      return true;
    }
    return false;
  }

  // IPv4 literal check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(raw);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map((part) => Number(part));
    if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0) return true;
    if (a >= 224) return true; // multicast / reserved
  }

  return false;
}

export function sanitizeMediaUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('//')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    if (isPrivateOrReservedIpOrHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isAllowedThumbnailUrl(raw: string | null | undefined): boolean {
  const safe = sanitizeMediaUrl(raw);
  if (!safe) return false;
  try {
    const parsed = new URL(safe);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_THUMBNAIL_HOSTS.some((domain) => matchesDomain(parsed.hostname, domain));
  } catch {
    return false;
  }
}

function normalizeCandidateUrl(rawInput: string): URL | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (trimmed.startsWith('//')) return null;

  // Reject explicit non-HTTP schemes immediately before attempting prefixing
  const schemeMatch = /^([a-zA-Z][a-zA-Z\d+\-.]*):/.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') return null;
  }

  const candidate = schemeMatch ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (isPrivateOrReservedIpOrHost(parsed.hostname)) return null;
    if (parsed.port && parsed.port !== '80' && parsed.port !== '443') return null;
    return parsed;
  } catch {
    return null;
  }
}

function detectPlatform(hostname: string): MediaPlatformInfo | null {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  for (const platform of SUPPORTED_MEDIA_PLATFORMS) {
    if (platform.allowedHosts.some((allowed) => matchesDomain(host, allowed))) {
      return platform;
    }
  }
  return null;
}

function parseYouTubeDetails(url: URL): { contentType: MediaContentType; mediaId: string | null; embedUrl: string | null; normalizedUrl: string } {
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  const isMusic = matchesDomain(host, 'music.youtube.com');

  let videoId: string | null = null;
  let contentType: MediaContentType = isMusic ? 'music' : 'video';

  if (matchesDomain(host, 'youtu.be')) {
    const match = /^\/([a-zA-Z0-9_-]{6,20})/.exec(path);
    videoId = match ? match[1] : null;
  } else if (path.startsWith('/shorts/')) {
    const match = /^\/shorts\/([a-zA-Z0-9_-]{6,20})/.exec(path);
    videoId = match ? match[1] : null;
    contentType = 'short';
  } else if (path === '/embed/videoseries') {
    const listId = url.searchParams.get('list');
    if (listId && /^[a-zA-Z0-9_-]{6,64}$/.test(listId)) {
      return {
        contentType: 'playlist',
        mediaId: listId,
        embedUrl: `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(listId)}`,
        normalizedUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`,
      };
    }
  } else if (
    path.startsWith('/embed/') ||
    path.startsWith('/live/') ||
    path.startsWith('/v/') ||
    path.startsWith('/e/') ||
    path.startsWith('/watch/')
  ) {
    const match = /^\/(?:embed|live|v|e|watch)\/([a-zA-Z0-9_-]{6,20})/.exec(path);
    videoId = match ? match[1] : null;
  } else if (path === '/watch' || path === '/' || path === '') {
    const v = url.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) {
      videoId = v;
    }
  } else if (path === '/playlist') {
    const listId = url.searchParams.get('list');
    if (listId && /^[a-zA-Z0-9_-]{6,64}$/.test(listId)) {
      return {
        contentType: 'playlist',
        mediaId: listId,
        embedUrl: `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(listId)}`,
        normalizedUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`,
      };
    }
  }

  if (videoId) {
    return {
      contentType,
      mediaId: videoId,
      embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`,
      normalizedUrl: isMusic
        ? `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`
        : `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
    };
  }

  return {
    contentType,
    mediaId: null,
    embedUrl: null,
    normalizedUrl: url.toString(),
  };
}

function parseTikTokDetails(url: URL): { contentType: MediaContentType; mediaId: string | null; embedUrl: string | null; normalizedUrl: string } {
  const path = url.pathname;
  const videoMatch = /\/video\/(\d{6,25})/.exec(path);
  const photoMatch = /\/photo\/(\d{6,25})/.exec(path);
  const mediaId = videoMatch?.[1] ?? photoMatch?.[1] ?? null;
  const contentType: MediaContentType = photoMatch ? 'post' : 'video';

  return {
    contentType,
    mediaId,
    embedUrl: videoMatch ? `https://www.tiktok.com/player/v1/${encodeURIComponent(videoMatch[1])}` : null,
    normalizedUrl: url.toString(),
  };
}

function parseInstagramDetails(url: URL): { contentType: MediaContentType; mediaId: string | null; embedUrl: string | null; normalizedUrl: string } {
  const path = url.pathname;
  const match = /^\/(reel|reels|p|tv)\/([a-zA-Z0-9_-]{5,32})/.exec(path);
  if (match) {
    const rawKind = match[1];
    const id = match[2];
    const contentType: MediaContentType = rawKind === 'reel' || rawKind === 'reels' ? 'reel' : rawKind === 'tv' ? 'video' : 'post';
    const embedSegment = rawKind === 'reel' || rawKind === 'reels' ? 'reel' : 'p';
    return {
      contentType,
      mediaId: id,
      embedUrl: `https://www.instagram.com/${embedSegment}/${encodeURIComponent(id)}/embed`,
      normalizedUrl: `https://www.instagram.com/${embedSegment}/${encodeURIComponent(id)}/`,
    };
  }
  return {
    contentType: 'unknown',
    mediaId: null,
    embedUrl: null,
    normalizedUrl: url.toString(),
  };
}

function parseFacebookDetails(url: URL): { contentType: MediaContentType; mediaId: string | null; embedUrl: string | null; normalizedUrl: string } {
  const path = url.pathname;
  let contentType: MediaContentType = 'video';
  let mediaId: string | null = null;

  const reelMatch = /^\/reel\/(\d{5,30})/.exec(path);
  const videoMatch = /\/videos\/(?:[^/]+\/)?(\d{5,30})/.exec(path);
  const shareMatch = /^\/share\/([rv]\/[a-zA-Z0-9_-]+)/.exec(path);
  const watchParam = url.searchParams.get('v');

  if (reelMatch) {
    contentType = 'reel';
    mediaId = reelMatch[1];
  } else if (videoMatch) {
    contentType = 'video';
    mediaId = videoMatch[1];
  } else if (watchParam && /^\d{5,30}$/.test(watchParam)) {
    contentType = 'video';
    mediaId = watchParam;
  } else if (shareMatch) {
    contentType = shareMatch[1].startsWith('r/') ? 'reel' : 'video';
    mediaId = shareMatch[1];
  }

  const normalizedUrl = url.toString();
  const embedUrl =
    matchesDomain(url.hostname, 'facebook.com') && (reelMatch || videoMatch || (watchParam && /^\d{5,30}$/.test(watchParam)))
      ? `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(normalizedUrl)}&show_text=false`
      : null;

  return { contentType, mediaId, embedUrl, normalizedUrl };
}

function parseSpotifyDetails(url: URL): { contentType: MediaContentType; mediaId: string | null; embedUrl: string | null; normalizedUrl: string } {
  // Handle optional locale prefix like /intl-en/track/...
  const cleanPath = url.pathname.replace(/^\/intl-[a-z-]+(?=\/)/i, '');
  const match = /^\/(track|album|playlist|episode|show)\/([a-zA-Z0-9]{10,32})/.exec(cleanPath);
  if (match) {
    const kind = match[1];
    const id = match[2];
    const contentType: MediaContentType =
      kind === 'track' ? 'track' : kind === 'album' ? 'album' : kind === 'playlist' ? 'playlist' : 'music';
    return {
      contentType,
      mediaId: id,
      embedUrl: `https://open.spotify.com/embed/${kind}/${encodeURIComponent(id)}`,
      normalizedUrl: `https://open.spotify.com/${kind}/${encodeURIComponent(id)}`,
    };
  }
  return {
    contentType: 'music',
    mediaId: null,
    embedUrl: null,
    normalizedUrl: url.toString(),
  };
}

export function parseMediaLink(rawInput: string): ParsedMediaLink | null {
  const url = normalizeCandidateUrl(rawInput);
  if (!url) return null;

  const platform = detectPlatform(url.hostname);
  if (!platform) return null;

  let details: { contentType: MediaContentType; mediaId: string | null; embedUrl: string | null; normalizedUrl: string };
  switch (platform.id) {
    case 'youtube':
      details = parseYouTubeDetails(url);
      break;
    case 'tiktok':
      details = parseTikTokDetails(url);
      break;
    case 'instagram':
      details = parseInstagramDetails(url);
      break;
    case 'facebook':
      details = parseFacebookDetails(url);
      break;
    case 'spotify':
      details = parseSpotifyDetails(url);
      break;
  }

  return {
    platform: platform.id,
    contentType: details.contentType,
    mediaId: details.mediaId,
    normalizedUrl: details.normalizedUrl,
    hostname: url.hostname.toLowerCase(),
    embedUrl: details.embedUrl,
    supportsVideo: platform.supportsVideo,
    supportsAudio: platform.supportsAudio,
    drmProtected: platform.drmProtected,
  };
}

export function getPlatformInfo(id: MediaPlatformId): MediaPlatformInfo {
  return SUPPORTED_MEDIA_PLATFORMS.find((p) => p.id === id) ?? SUPPORTED_MEDIA_PLATFORMS[0];
}

export function sanitizeDownloadFilename(rawTitle: string | null | undefined, ext: string): string {
  const cleanExt = ext.toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
  const stripped = Array.from(String(rawTitle || 'media-download').normalize('NFKD'))
    .map((ch) => {
      const code = ch.charCodeAt(0);
      return code < 32 || code === 127 ? ' ' : ch;
    })
    .join('');
  const base = stripped
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/g, '');
  return `${base || 'media-download'}.${cleanExt}`;
}

export function formatDurationLabel(seconds: number | null | undefined): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatBytesLabel(bytes: number | null | undefined): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}
