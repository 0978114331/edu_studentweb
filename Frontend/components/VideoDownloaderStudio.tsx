import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Film,
  History,
  Image as ImageIcon,
  Info,
  Loader2,
  Music,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import { useLang } from '@/context/LanguageContext';
import {
  AUDIO_FORMAT_OPTIONS,
  formatBytesLabel,
  formatDurationLabel,
  getPlatformInfo,
  parseMediaLink,
  sanitizeMediaUrl,
  SUPPORTED_MEDIA_PLATFORMS,
  VIDEO_QUALITY_OPTIONS,
  type AudioFormatOption,
  type ExtractedMediaLink,
  type MediaDownloadMode,
  type MediaPlatformId,
  type ParsedMediaLink,
  type VideoQualityOption,
} from '@/lib/mediaDownloader';

interface MediaInspectResponse {
  ok: true;
  parsed: ParsedMediaLink;
  title: string | null;
  author: string | null;
  description: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  extractorMode:
    | 'cobalt'
    | 'yt-dlp'
    | 'native-youtube'
    | 'native-tiktok'
    | 'native-facebook'
    | 'native-instagram'
    | 'metadata_only';
  extractorConfigured: boolean;
  canDirectDownload: boolean;
  extractedLinks?: ExtractedMediaLink[];
  extractorWarning?: string | null;
  videoQualities: VideoQualityOption[];
  audioFormats: AudioFormatOption[];
  note: string;
}

interface RecentHistoryItem {
  url: string;
  platform: MediaPlatformId;
  title: string;
  author: string | null;
  thumbnailUrl: string | null;
  timestamp: number;
}

const HISTORY_STORAGE_KEY = 'edu_media_downloader_history_v1';
const MAX_HISTORY_ITEMS = 6;

function readHistory(): RecentHistoryItem[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentHistoryItem =>
          Boolean(item) &&
          typeof item.url === 'string' &&
          typeof item.platform === 'string' &&
          typeof item.title === 'string' &&
          Boolean(parseMediaLink(item.url))
      )
      .slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

function saveHistory(items: RecentHistoryItem[]) {
  try {
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS)));
  } catch {
    // ignore quota errors
  }
}

function PlatformGlyph({ platform, className = 'h-4 w-4' }: { platform: MediaPlatformId; className?: string }) {
  switch (platform) {
    case 'youtube':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
          <path d="M23.5 6.2a3.02 3.02 0 0 0-2.12-2.14C19.5 3.55 12 3.55 12 3.55s-7.5 0-9.38.51A3.02 3.02 0 0 0 .5 6.2C0 8.08 0 12 0 12s0 3.92.5 5.8a3.02 3.02 0 0 0 2.12 2.14c1.88.51 9.38.51 9.38.51s7.5 0 9.38-.51a3.02 3.02 0 0 0 2.12-2.14C24 15.92 24 12 24 12s0-3.92-.5-5.8ZM9.6 15.56V8.44L15.82 12 9.6 15.56Z" />
        </svg>
      );
    case 'facebook':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
          <path d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07c0 6.02 4.39 11.01 10.13 11.93v-8.44H7.08v-3.49h3.05V9.41c0-3.03 1.79-4.7 4.53-4.7 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.95.93-1.95 1.89v2.26h3.33l-.53 3.49h-2.8V24C19.61 23.08 24 18.09 24 12.07Z" />
        </svg>
      );
    case 'tiktok':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
          <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 1 1-2.89-2.89c.28 0 .55.04.81.11V9.37a6.34 6.34 0 0 0-.81-.05A6.34 6.34 0 1 0 15.82 15.66V8.69a8.26 8.26 0 0 0 4.77 1.52V6.76a4.85 4.85 0 0 1-1-.07Z" />
        </svg>
      );
    case 'instagram':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
          <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
          <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
          <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
        </svg>
      );
    case 'spotify':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
          <path d="M12 0C5.37 0 0 5.37 0 12s5.37 12 12 12 12-5.37 12-12S18.63 0 12 0Zm5.5 17.31a.75.75 0 0 1-1.03.25c-2.82-1.72-6.37-2.11-10.55-1.15a.75.75 0 1 1-.33-1.46c4.57-1.05 8.5-.6 11.66 1.33.36.22.47.68.25 1.03Zm1.47-3.27a.94.94 0 0 1-1.29.31c-3.23-1.98-8.15-2.56-11.97-1.4a.94.94 0 1 1-.55-1.8c4.37-1.32 9.8-.68 13.5 1.6.44.27.58.85.31 1.29Zm.13-3.4c-3.87-2.3-10.26-2.51-13.95-1.39a1.12 1.12 0 1 1-.65-2.15c4.24-1.29 11.29-1.04 15.74 1.6a1.12 1.12 0 0 1-1.14 1.94Z" />
        </svg>
      );
  }
}

export default function VideoDownloaderStudio() {
  const { lang } = useLang();
  const isKm = lang === 'km';
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [urlInput, setUrlInput] = useState('');
  const [selectedHintPlatform, setSelectedHintPlatform] = useState<MediaPlatformId | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<MediaInspectResponse | null>(null);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [showEmbed, setShowEmbed] = useState(false);
  const [mode, setMode] = useState<MediaDownloadMode>('video');
  const [quality, setQuality] = useState<VideoQualityOption>('720');
  const [audioFormat, setAudioFormat] = useState<AudioFormatOption>('mp3');
  const [downloading, setDownloading] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedItemId, setCopiedItemId] = useState<string | null>(null);
  const [history, setHistory] = useState<RecentHistoryItem[]>([]);

  useEffect(() => {
    setHistory(readHistory());
  }, []);

  const detected = useMemo(() => parseMediaLink(urlInput), [urlInput]);
  const activePlatformInfo = useMemo(
    () => (detected ? getPlatformInfo(detected.platform) : selectedHintPlatform ? getPlatformInfo(selectedHintPlatform) : null),
    [detected, selectedHintPlatform]
  );

  const inspectUrl = useCallback(
    async (raw: string) => {
      const target = raw.trim();
      if (!target) {
        setError(isKm ? 'សូមបិទភ្ជាប់តំណភ្ជាប់វីដេអូជាមុនសិន។' : 'Paste a video or music link first.');
        inputRef.current?.focus();
        return;
      }
      if (!parseMediaLink(target)) {
        setError(
          isKm
            ? 'តំណភ្ជាប់នេះមិនទាន់គាំទ្រទេ។ សូមប្រើតំណ YouTube, Facebook, TikTok, Instagram ឬ Spotify។'
            : 'Unsupported link. Please paste a valid YouTube, Facebook, TikTok, Instagram, or Spotify link.'
        );
        return;
      }

      setLoading(true);
      setError('');
      setDownloadNotice('');
      setThumbFailed(false);
      setShowEmbed(false);

      try {
        const res = await fetch('/api/media/inspect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: target }),
        });
        const data = (await res.json()) as MediaInspectResponse | { ok: false; error?: string };
        if (!res.ok || !data.ok) {
          setResult(null);
          setError(
            (!data.ok && data.error) ||
              (isKm ? 'មិនអាចទាញយកព័ត៌មានពីតំណនេះបានទេ។' : 'Could not fetch details for this link.')
          );
          return;
        }

        setResult(data);
        if (data.parsed.drmProtected) {
          setMode('audio');
          setShowEmbed(Boolean(data.parsed.embedUrl));
        }

        const nextItem: RecentHistoryItem = {
          url: data.parsed.normalizedUrl,
          platform: data.parsed.platform,
          title: data.title || getPlatformInfo(data.parsed.platform).label,
          author: data.author,
          thumbnailUrl: data.thumbnailUrl,
          timestamp: Date.now(),
        };
        setHistory((prev) => {
          const updated = [nextItem, ...prev.filter((item) => item.url !== nextItem.url)].slice(0, MAX_HISTORY_ITEMS);
          saveHistory(updated);
          return updated;
        });
      } catch {
        setResult(null);
        setError(isKm ? 'មានបញ្ហាក្នុងការតភ្ជាប់ទៅម៉ាស៊ីនមេ។ សូមព្យាយាមម្តងទៀត។' : 'Network error. Please try again.');
      } finally {
        setLoading(false);
      }
    },
    [isKm]
  );

  const handlePaste = useCallback(async () => {
    setError('');
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setError(isKm ? 'មិនមានតំណភ្ជាប់ក្នុង Clipboard ទេ។' : 'Your clipboard is empty.');
        return;
      }
      setUrlInput(text.trim());
      if (parseMediaLink(text.trim())) {
        void inspectUrl(text.trim());
      }
    } catch {
      setError(
        isKm
          ? 'មិនអាចអាន Clipboard បានទេ។ សូមចុច Ctrl+V ឬ Paste ដោយផ្ទាល់។'
          : 'Clipboard access blocked. Paste directly using Ctrl+V or long-press.'
      );
      inputRef.current?.focus();
    }
  }, [inspectUrl, isKm]);

  const triggerMediaDownload = useCallback(
    async (opts?: {
      mode?: MediaDownloadMode;
      quality?: VideoQualityOption;
      audioFormat?: AudioFormatOption;
    }) => {
      if (!result) return;
      setError('');
      setDownloadNotice('');

      if (result.parsed.drmProtected) {
        setDownloadNotice(
          isKm
            ? 'Spotify ការពារដោយ DRM ដូច្នេះមិនអាចទាញយកឯកសារសំឡេងផ្ទាល់បានទេ។ អ្នកអាចទាញយករូបភាព Cover ឬចាក់មើលជាមុនបាន។'
            : 'Spotify streams are DRM-protected. You can download the cover artwork or play the preview embed.'
        );
        return;
      }

      if (!result.canDirectDownload) {
        setDownloadNotice(
          isKm
            ? 'ការមើលជាមុន តំណភ្ជាប់ និងទាញយករូបភាព Cover ដំណើរការបានសម្រាប់ប្រភេទតំណនេះ។'
            : 'Metadata preview, link tools, and cover download are active for this link type.'
        );
        return;
      }

      const activeMode = opts?.mode ?? mode;
      const activeQuality = opts?.quality ?? quality;
      const activeAudioFormat = opts?.audioFormat ?? audioFormat;

      setDownloading(true);
      try {
        const params = new URLSearchParams({
          url: result.parsed.normalizedUrl,
          mode: activeMode,
          quality: activeQuality,
          audioFormat: activeAudioFormat,
          title: result.title || `${result.parsed.platform}-media`,
        });
        const response = await fetch(`/api/media/download?${params.toString()}`);
        if (!response.ok) {
          const errBody = (await response.json().catch(() => null)) as { error?: string; code?: string } | null;
          if (errBody?.code === 'YOUTUBE_BOT_CHECK') {
            setError(
              isKm
                ? 'YouTube ទាមទារការផ្ទៀងផ្ទាត់អត្តសញ្ញាណសម្រាប់វីដេអូនេះពីម៉ាស៊ីនមេ ដូច្នេះមិនអាចទាញយកផ្ទាល់បានទេនៅពេលនេះ។ អ្នកអាចចាក់មើលជាមុន ឬទាញយក Cover បាន។'
                : 'YouTube requires sign-in verification for this video from our server, so direct download is unavailable right now. Preview and cover download remain active.'
            );
          } else {
            setError(errBody?.error || (isKm ? 'មិនអាចទាញយកឯកសារបានទេ។' : 'Could not download this media file.'));
          }
          return;
        }

        const blob = await response.blob();
        const disposition = response.headers.get('content-disposition') || '';
        const filenameMatch = /filename="([^"]+)"/i.exec(disposition);
        const fallbackExt = activeMode === 'audio' ? activeAudioFormat : 'mp4';
        const filename = filenameMatch?.[1] || `media-download.${fallbackExt}`;

        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
        setDownloadNotice(isKm ? 'បានចាប់ផ្ដើមទាញយកឯកសាររួចរាល់!' : 'Your download has started.');
      } catch {
        setError(isKm ? 'ការទាញយកមានបញ្ហា។ សូមព្យាយាមម្តងទៀត។' : 'Download failed. Please try again.');
      } finally {
        setDownloading(false);
      }
    },
    [audioFormat, isKm, mode, quality, result]
  );

  const handleDownloadMedia = useCallback(async () => {
    await triggerMediaDownload();
  }, [triggerMediaDownload]);

  const handleDownloadThumbnail = useCallback(() => {
    if (!result?.thumbnailUrl) return;
    const params = new URLSearchParams({
      url: result.thumbnailUrl,
      title: result.title || `${result.parsed.platform}-cover`,
    });
    const anchor = document.createElement('a');
    anchor.href = `/api/media/thumbnail?${params.toString()}`;
    anchor.download = '';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }, [result]);

  const handleCopyOriginal = useCallback(async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.parsed.normalizedUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      setError(isKm ? 'មិនអាចចម្លងតំណបានទេ។' : 'Could not copy the link.');
    }
  }, [isKm, result]);

  const handleCopyExtracted = useCallback(
    async (item: ExtractedMediaLink) => {
      const safe = sanitizeMediaUrl(item.url);
      if (!safe) return;
      try {
        await navigator.clipboard.writeText(safe);
        setCopiedItemId(item.id);
        window.setTimeout(() => setCopiedItemId((prev) => (prev === item.id ? null : prev)), 1800);
      } catch {
        setError(isKm ? 'មិនអាចចម្លងតំណបានទេ។' : 'Could not copy the link.');
      }
    },
    [isKm]
  );

  const safeOriginalUrl = result ? sanitizeMediaUrl(result.parsed.normalizedUrl) : null;
  const safeEmbedUrl = result?.parsed.embedUrl ? sanitizeMediaUrl(result.parsed.embedUrl) : null;
  const durationLabel = formatDurationLabel(result?.durationSeconds);
  const extractedLinks = useMemo(() => {
    const raw = result?.extractedLinks ?? [];
    return raw.filter((item) => Boolean(sanitizeMediaUrl(item.url)));
  }, [result]);
  const directDownloadUnavailable = Boolean(
    result &&
      !result.parsed.drmProtected &&
      (!result.canDirectDownload ||
        result.extractorWarning === 'youtube_bot_check' ||
        result.extractorWarning === 'youtube_unavailable')
  );

  return (
    <div className="space-y-6" data-testid="video-downloader-studio">
      <div className="max-w-2xl">
        <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-300">
          <Download className="h-4 w-4" />
          {isKm ? 'ទាញយកវីដេអូ & សំឡេង' : 'Media link downloader'}
        </div>
        <h2 className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
          {isKm ? 'ទាញយកពីតំណភ្ជាប់' : 'Download from a link'}
        </h2>
        <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
          {isKm
            ? 'បិទភ្ជាប់តំណពី YouTube, Facebook, TikTok, Instagram ឬ Spotify ដើម្បីមើលជាមុន និងទាញយក។'
            : 'Paste a link from YouTube, Facebook, TikTok, Instagram, or Spotify to preview and download.'}
        </p>
      </div>

      {/* Main workspace card */}
      <div className="rounded-2xl border border-slate-200/80 bg-white/95 p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/95 sm:p-6">
        {/* Platform selector buttons */}
        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label={isKm ? 'វេទិកាដែលគាំទ្រ' : 'Supported platforms'}>
          {SUPPORTED_MEDIA_PLATFORMS.map((platform) => {
            const isHighlighted = detected?.platform === platform.id || (!detected && selectedHintPlatform === platform.id);
            return (
              <button
                key={platform.id}
                type="button"
                onClick={() => {
                  setSelectedHintPlatform(platform.id);
                  inputRef.current?.focus();
                }}
                aria-pressed={isHighlighted}
                className={`inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-xl px-3.5 text-sm font-semibold transition ${
                  isHighlighted
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <PlatformGlyph platform={platform.id} className="h-4 w-4 shrink-0" />
                <span>{platform.label}</span>
              </button>
            );
          })}
        </div>

        {/* Link input form */}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void inspectUrl(urlInput);
          }}
          className="flex flex-col gap-3 sm:flex-row"
        >
          <div className="relative flex-1">
            <input
              ref={inputRef}
              type="text"
              inputMode="url"
              value={urlInput}
              onChange={(event) => {
                setUrlInput(event.target.value);
                if (error) setError('');
              }}
              placeholder={
                activePlatformInfo
                  ? `${isKm ? 'បិទភ្ជាប់តំណ' : 'Paste link'} (${activePlatformInfo.shortHint})`
                  : isKm
                    ? 'https://youtube.com/watch?v=... ឬតំណ TikTok / Facebook / Instagram / Spotify'
                    : 'Paste a YouTube, Facebook, TikTok, Instagram, or Spotify URL...'
              }
              maxLength={2048}
              aria-label={isKm ? 'តំណភ្ជាប់វីដេអូ ឬតន្ត្រី' : 'Video or music link'}
              data-testid="video-downloader-input"
              className="input h-12 pr-24"
            />
            <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
              {urlInput && (
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput('');
                    setError('');
                    setDownloadNotice('');
                    inputRef.current?.focus();
                  }}
                  aria-label={isKm ? 'សម្អាត' : 'Clear link'}
                  className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void handlePaste()}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-100 px-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{isKm ? 'បិទភ្ជាប់' : 'Paste'}</span>
              </button>
            </div>
          </div>
          <button
            type="submit"
            disabled={loading}
            data-testid="video-downloader-submit"
            className="btn-primary h-12 shrink-0 px-6 whitespace-nowrap disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {loading ? (isKm ? 'កំពុងពិនិត្យ...' : 'Checking...') : isKm ? 'ទាញព័ត៌មាន' : 'Get media'}
          </button>
        </form>

        {/* Quiet inline detection / hint text */}
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          {detected ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-brand-700 dark:text-brand-300">
              <PlatformGlyph platform={detected.platform} className="h-3.5 w-3.5" />
              {getPlatformInfo(detected.platform).label} · {detected.contentType}
              {detected.drmProtected
                ? ` · ${isKm ? 'មើលជាមុន & ទាញ Cover' : 'Preview & cover art'}`
                : ''}
            </span>
          ) : (
            <span>
              {activePlatformInfo
                ? activePlatformInfo.shortHint
                : isKm
                  ? 'គាំទ្រ: YouTube · Facebook · TikTok · Instagram · Spotify'
                  : 'Supported: YouTube · Facebook · TikTok · Instagram · Spotify'}
            </span>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Loading skeleton */}
        {loading && (
          <div className="mt-6 grid gap-5 border-t border-slate-100 pt-6 dark:border-slate-800 lg:grid-cols-[1.15fr_0.85fr]">
            <div className="aspect-video w-full animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
            <div className="space-y-3">
              <div className="h-4 w-32 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
              <div className="h-6 w-4/5 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
              <div className="h-10 w-full animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
              <div className="h-11 w-full animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
            </div>
          </div>
        )}

        {/* Result workspace */}
        {!loading && result && (
          <div
            data-testid="video-downloader-result"
            className="mt-6 grid items-stretch gap-6 border-t border-slate-100 pt-6 dark:border-slate-800 lg:grid-cols-[1.15fr_0.85fr]"
          >
            {/* Preview column */}
            <div className="flex min-w-0 flex-col">
              <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800">
                {showEmbed && safeEmbedUrl ? (
                  <iframe
                    src={safeEmbedUrl}
                    title={result.title || 'Media preview'}
                    className="h-full w-full border-0"
                    sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allowFullScreen
                  />
                ) : result.thumbnailUrl && !thumbFailed ? (
                  <img
                    src={result.thumbnailUrl}
                    alt={result.title || `${getPlatformInfo(result.parsed.platform).label} preview`}
                    referrerPolicy="no-referrer"
                    onError={() => setThumbFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-100 to-slate-200 p-4 text-center text-slate-500 dark:from-slate-800 dark:to-slate-900 dark:text-slate-400">
                    <PlatformGlyph platform={result.parsed.platform} className="h-10 w-10 opacity-70" />
                    <span className="text-sm font-semibold">
                      {result.title || getPlatformInfo(result.parsed.platform).label}
                    </span>
                  </div>
                )}
              </div>

              {safeEmbedUrl && (
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowEmbed((prev) => !prev)}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-slate-100 px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    {showEmbed ? <ImageIcon className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    {showEmbed
                      ? isKm
                        ? 'បង្ហាញរូបភាព Cover'
                        : 'Show thumbnail'
                      : isKm
                        ? 'ចាក់មើលជាមុន'
                        : 'Play preview'}
                  </button>
                </div>
              )}
            </div>

            {/* Metadata & download controls column */}
            <div className="flex min-w-0 flex-col justify-between gap-5">
              <div className="space-y-4">
                <div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
                      <PlatformGlyph platform={result.parsed.platform} className="h-3.5 w-3.5" />
                      {getPlatformInfo(result.parsed.platform).label}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{result.parsed.contentType}</span>
                    {result.author && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate max-w-[180px]">{result.author}</span>
                      </>
                    )}
                    {durationLabel && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{durationLabel}</span>
                      </>
                    )}
                  </div>
                  <h3 className="mt-1.5 text-lg font-bold leading-snug text-slate-900 dark:text-white sm:text-xl">
                    {result.title || `${getPlatformInfo(result.parsed.platform).label} ${result.parsed.contentType}`}
                  </h3>
                  {result.description && (
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      {result.description}
                    </p>
                  )}
                </div>

                {/* Format & quality controls */}
                {!result.parsed.drmProtected ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                      <button
                        type="button"
                        onClick={() => setMode('video')}
                        className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                          mode === 'video'
                            ? 'bg-white text-brand-700 shadow-sm dark:bg-slate-900 dark:text-brand-300'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                        }`}
                      >
                        <Film className="h-3.5 w-3.5" />
                        {isKm ? 'វីដេអូ (MP4)' : 'Video (MP4)'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('audio')}
                        className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                          mode === 'audio'
                            ? 'bg-white text-brand-700 shadow-sm dark:bg-slate-900 dark:text-brand-300'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                        }`}
                      >
                        <Music className="h-3.5 w-3.5" />
                        {isKm ? 'សំឡេង (Audio)' : 'Audio only'}
                      </button>
                    </div>

                    {mode === 'video' ? (
                      <div className="flex flex-wrap gap-1.5" role="group" aria-label={isKm ? 'គុណភាពវីដេអូ' : 'Video quality'}>
                        {VIDEO_QUALITY_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setQuality(opt.value)}
                            aria-pressed={quality === opt.value}
                            className={`min-h-9 rounded-lg px-3 text-xs font-semibold tabular-nums transition ${
                              quality === opt.value
                                ? 'bg-brand-600 text-white'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5" role="group" aria-label={isKm ? 'ទម្រង់សំឡេង' : 'Audio format'}>
                        {AUDIO_FORMAT_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setAudioFormat(opt.value)}
                            aria-pressed={audioFormat === opt.value}
                            className={`min-h-9 rounded-lg px-3 text-xs font-semibold transition ${
                              audioFormat === opt.value
                                ? 'bg-brand-600 text-white'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="rounded-xl bg-emerald-50/80 px-3.5 py-2.5 text-xs leading-relaxed text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                    {isKm
                      ? 'Spotify ការពារសំឡេងដោយ DRM — អ្នកអាចចាក់មើលជាមុន និងទាញយករូបភាព Cover ពីតំណនេះបាន។'
                      : 'Spotify streams are DRM-protected. You can play the official preview and download the cover artwork.'}
                  </p>
                )}

                {(result.extractorWarning === 'youtube_bot_check' ||
                  result.extractorWarning === 'youtube_unavailable') && (
                  <p
                    data-testid="video-downloader-warning"
                    className="rounded-xl bg-amber-50/90 px-3.5 py-2.5 text-xs leading-relaxed text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                  >
                    {isKm
                      ? 'ការមើលជាមុន និងទាញយករូបភាព Cover ដំណើរការបាន។ YouTube បានកម្រិតការទាញយកវីដេអូនេះពីម៉ាស៊ីនមេបណ្តោះអាសន្ន ដូច្នេះមិនអាចទាញយក MP4/MP3 ផ្ទាល់បានទេនៅពេលនេះ។'
                      : 'Preview and cover download are active. YouTube currently restricts direct stream extraction for this video from our server, so direct MP4/MP3 downloads are unavailable right now.'}
                  </p>
                )}

                {!result.extractorWarning && !result.canDirectDownload && !result.parsed.drmProtected && (
                  <p
                    data-testid="video-downloader-warning"
                    className="rounded-xl bg-amber-50/90 px-3.5 py-2.5 text-xs leading-relaxed text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                  >
                    {result.parsed.contentType === 'playlist'
                      ? isKm
                        ? 'តំណ Playlist គាំទ្រការមើលជាមុន និងទាញយក Cover។ សូមបិទភ្ជាប់តំណវីដេអូនីមួយៗដើម្បីទាញយក MP4 ឬ MP3។'
                        : 'Playlist links support preview and cover download. Paste an individual video link to download MP4 or MP3.'
                      : isKm
                        ? 'ការមើលជាមុន និងទាញយករូបភាព Cover ដំណើរការបានសម្រាប់តំណភ្ជាប់ប្រភេទនេះ។'
                        : 'Metadata preview, link tools, and thumbnail download are active for this link type.'}
                  </p>
                )}

                {!result.extractorWarning &&
                  result.canDirectDownload &&
                  !result.parsed.drmProtected &&
                  extractedLinks.length === 0 && (
                    <p
                      data-testid="video-downloader-warning"
                      className="rounded-xl bg-amber-50/90 px-3.5 py-2.5 text-xs leading-relaxed text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                    >
                      {isKm
                        ? 'មិនទាន់រកឃើញតំណវីដេអូសាធារណៈផ្ទាល់ទេ (អាចជាប៉ុស្តិ៍ឯកជន ឬត្រូវការការចូលគណនី)។ អ្នកអាចសាកល្បងទាញយក ឬប្រើតំណខាងក្រោម។'
                        : 'No direct public stream link was exposed for this post (it may be private or restricted). Preview and cover download remain active.'}
                    </p>
                  )}

                {downloadNotice && (
                  <p className="text-xs font-medium text-brand-700 dark:text-brand-300">{downloadNotice}</p>
                )}
              </div>

              {/* Action buttons */}
              <div className="space-y-2">
                {!result.parsed.drmProtected && (
                  <button
                    type="button"
                    onClick={() => void handleDownloadMedia()}
                    disabled={downloading || directDownloadUnavailable}
                    data-testid="video-downloader-action-btn"
                    className={`w-full min-h-11 inline-flex items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition ${
                      directDownloadUnavailable
                        ? 'cursor-not-allowed bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                        : 'btn-primary'
                    } disabled:opacity-75`}
                  >
                    {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    {downloading
                      ? isKm
                        ? 'កំពុងទាញយក...'
                        : 'Downloading...'
                      : directDownloadUnavailable
                        ? result.parsed.contentType === 'playlist'
                          ? isKm
                            ? 'មិនគាំទ្រទាញយក Playlist ផ្ទាល់ទេ'
                            : 'Playlist download unavailable'
                          : isKm
                            ? 'មិនអាចទាញយកផ្ទាល់បានទេ'
                            : 'Direct download unavailable'
                        : mode === 'audio'
                          ? isKm
                            ? `ទាញយក ${audioFormat.toUpperCase()}`
                            : `Download ${audioFormat.toUpperCase()}`
                          : isKm
                            ? `ទាញយក MP4 (${quality === 'max' ? 'ល្អបំផុត' : `${quality}p`})`
                            : `Download MP4 (${quality === 'max' ? 'Best' : `${quality}p`})`}
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2">
                  {result.thumbnailUrl && (
                    <button
                      type="button"
                      onClick={handleDownloadThumbnail}
                      className="btn-outline min-h-10 !px-3 text-xs whitespace-nowrap"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      {isKm ? 'ទាញយក Cover' : 'Save cover'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopyOriginal()}
                    className={`btn-outline min-h-10 !px-3 text-xs whitespace-nowrap ${result.thumbnailUrl ? '' : 'col-span-2'}`}
                  >
                    {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedLink ? (isKm ? 'បានចម្លង!' : 'Copied!') : isKm ? 'ចម្លងតំណ' : 'Copy link'}
                  </button>
                </div>

                {safeOriginalUrl && (
                  <a
                    href={safeOriginalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex w-full min-h-9 items-center justify-center gap-1.5 text-xs font-semibold text-slate-500 transition hover:text-brand-600 dark:text-slate-400 dark:hover:text-brand-300"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {isKm ? 'បើកតំណដើម' : 'Open original link'}
                  </a>
                )}
              </div>
            </div>

            {/* Extracted direct video & audio links */}
            {extractedLinks.length > 0 && (
              <div
                data-testid="extracted-media-links"
                className="min-w-0 lg:col-span-2 border-t border-slate-100 pt-5 dark:border-slate-800"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    {isKm ? 'តំណភ្ជាប់វីដេអូ និងសំឡេងដែលបានស្រង់ចេញ' : 'Extracted video & audio links'}
                  </div>
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                    {extractedLinks.length} {isKm ? 'តំណភ្ជាប់' : extractedLinks.length === 1 ? 'link ready' : 'links ready'}
                  </span>
                </div>
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-slate-50/60 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/40">
                  {extractedLinks.map((item) => {
                    const safeItemUrl = sanitizeMediaUrl(item.url);
                    if (!safeItemUrl) return null;
                    const sizeLabel = formatBytesLabel(item.sizeBytes);
                    const isCopied = copiedItemId === item.id;
                    return (
                      <div
                        key={item.id}
                        data-testid={`extracted-link-row-${item.id}`}
                        className="flex min-w-0 flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span
                            className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${
                              item.type === 'audio'
                                ? 'bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400'
                                : 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400'
                            }`}
                          >
                            {item.type === 'audio' ? <Music className="h-4 w-4" /> : <Film className="h-4 w-4" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                {item.label}
                              </span>
                              <span className="rounded-md bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                {item.quality} · {item.format}
                              </span>
                              {sizeLabel && (
                                <span className="text-[11px] font-medium tabular-nums text-slate-500 dark:text-slate-400">
                                  {sizeLabel}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 truncate text-xs text-slate-400 dark:text-slate-500">
                              {safeItemUrl}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleCopyExtracted(item)}
                            data-testid={`copy-extracted-${item.id}`}
                            className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            {isCopied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                            {isCopied ? (isKm ? 'បានចម្លង' : 'Copied') : isKm ? 'ចម្លងតំណ' : 'Copy link'}
                          </button>
                          <a
                            href={safeItemUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            {isKm ? 'បើកតំណ' : 'Open'}
                          </a>
                          <button
                            type="button"
                            disabled={downloading}
                            onClick={() =>
                              void triggerMediaDownload({
                                mode: item.type,
                                quality: item.proxyQuality ?? quality,
                                audioFormat: item.proxyAudioFormat ?? audioFormat,
                              })
                            }
                            className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-brand-600 px-2.5 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
                          >
                            <Download className="h-3.5 w-3.5" />
                            {isKm ? 'ទាញយក' : 'Save'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Recent links */}
      {history.length > 0 && (
        <div className="rounded-2xl border border-slate-200/80 bg-white/95 p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/95">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <History className="h-4 w-4 text-brand-600 dark:text-brand-400" />
              {isKm ? 'តំណថ្មីៗ' : 'Recent links'}
            </div>
            <button
              type="button"
              onClick={() => {
                setHistory([]);
                saveHistory([]);
              }}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 transition hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {isKm ? 'សម្អាត' : 'Clear'}
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {history.map((item) => (
              <button
                key={item.url}
                type="button"
                onClick={() => {
                  setUrlInput(item.url);
                  void inspectUrl(item.url);
                }}
                className="flex w-full items-center gap-3 py-2.5 text-left transition hover:opacity-80"
              >
                <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${getPlatformInfo(item.platform).accentClass}`}>
                  <PlatformGlyph platform={item.platform} className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {item.title}
                  </span>
                  <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                    {getPlatformInfo(item.platform).label}
                    {item.author ? ` · ${item.author}` : ''}
                  </span>
                </span>
                <Download className="h-4 w-4 shrink-0 text-slate-400" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
