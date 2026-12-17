import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Download,
  FileAudio,
  FileEdit,
  FileText,
  History,
  Lightbulb,
  Loader2,
  Mic,
  Plus,
  Sparkles,
  Square,
  Target,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  parseStructuredVoiceReport,
  type VoiceDraftState,
} from '@/lib/voiceReportParser';
import {
  computeVoiceWaveformLevels,
  createQuietWaveformLevels,
  DEFAULT_WAVEFORM_BAR_COUNT,
} from '@/lib/voiceWaveform';
import type { VoiceRecordingMeta } from '@/lib/voiceHistoryStore';
import FormattedMessage from './FormattedMessage';

export type VoiceReportOutputMode = 'report' | 'summary' | 'transcript';

interface VoiceReportWorkspaceProps {
  isKm: boolean;
  draft: VoiceDraftState;
  onUpdateDraft: (patch: Partial<VoiceDraftState>) => void;
  interimTranscript: string;
  liveDictationListening: boolean;
  autoSaveState: 'saved' | 'saving';
  voiceRecording: boolean;
  voiceSeconds: number;
  voiceProcessing: boolean;
  voiceProgressText: string | null;
  running: boolean;
  micStream: MediaStream | null;
  savedAudioUrl: string | null;
  savedAudioName: string | null;
  exportingPdf: boolean;
  historyItems: VoiceRecordingMeta[];
  activeSessionId?: string;
  hasRecordedAudio: boolean;
  statusBanner: { type: 'success' | 'info'; message: string } | null;
  onDismissStatusBanner: () => void;
  onStartNewRecording: () => void;
  onContinueRecording: () => void;
  onStopRecording: () => void;
  onRequestDiscardCurrent: () => void;
  onSelectAudioClick: () => void;
  onAudioFilesDropped: (files: File[]) => void;
  onGenerateSummary: () => void;
  onTranscribeAudioOnly: () => void;
  onSelectHistoryItem: (id: string) => void;
  onRequestDeleteHistoryItem: (item: VoiceRecordingMeta) => void;
  onExportDocx: () => void;
  onExportPdf: () => void;
}

function formatHms(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatHistoryDate(iso: string, fallback: string, isKm: boolean): string {
  if (iso) {
    const dt = new Date(iso);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleString(isKm ? 'km-KH' : 'en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  }
  return fallback;
}

export default function VoiceReportWorkspace({
  isKm,
  draft,
  onUpdateDraft,
  interimTranscript,
  liveDictationListening,
  autoSaveState,
  voiceRecording,
  voiceSeconds,
  voiceProcessing,
  voiceProgressText,
  running,
  micStream,
  savedAudioUrl,
  savedAudioName,
  exportingPdf,
  historyItems,
  activeSessionId,
  hasRecordedAudio,
  statusBanner,
  onDismissStatusBanner,
  onStartNewRecording,
  onContinueRecording,
  onStopRecording,
  onRequestDiscardCurrent,
  onSelectAudioClick,
  onAudioFilesDropped,
  onGenerateSummary,
  onTranscribeAudioOnly,
  onSelectHistoryItem,
  onRequestDeleteHistoryItem,
  onExportDocx,
  onExportPdf,
}: VoiceReportWorkspaceProps) {
  const [dropActive, setDropActive] = useState(false);
  const [levels, setLevels] = useState<number[]>(() =>
    createQuietWaveformLevels(DEFAULT_WAVEFORM_BAR_COUNT)
  );
  const [speechActive, setSpeechActive] = useState(false);
  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [reportViewMode, setReportViewMode] = useState<'structured' | 'edit' | 'full'>('structured');
  const animFrameRef = useRef<number | null>(null);
  const levelsRef = useRef<number[]>(createQuietWaveformLevels(DEFAULT_WAVEFORM_BAR_COUNT));
  const liveTranscriptBoxRef = useRef<HTMLDivElement>(null);

  // Real-time RMS Volume + Voice-Activity Waveform Visualizer
  useEffect(() => {
    if (!voiceRecording || !micStream) {
      const quiet = createQuietWaveformLevels(DEFAULT_WAVEFORM_BAR_COUNT);
      levelsRef.current = quiet;
      setLevels(quiet);
      setSpeechActive(false);
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
      return;
    }

    const AudioCtx =
      typeof window !== 'undefined'
        ? window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.65;
    const source = ctx.createMediaStreamSource(micStream);
    source.connect(analyser);
    const timeDomain = new Uint8Array(analyser.fftSize);
    const freqBins = new Uint8Array(analyser.frequencyBinCount);

    const tick = () => {
      analyser.getByteTimeDomainData(timeDomain);
      analyser.getByteFrequencyData(freqBins);
      const frame = computeVoiceWaveformLevels({
        timeDomainBytes: timeDomain,
        frequencyBytes: freqBins,
        prevLevels: levelsRef.current,
        barCount: DEFAULT_WAVEFORM_BAR_COUNT,
      });
      levelsRef.current = frame.levels;
      setLevels(frame.levels);
      setSpeechActive(frame.isSpeechActive);
      animFrameRef.current = requestAnimationFrame(tick);
    };
    tick();

    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
      source.disconnect();
      void ctx.close().catch(() => {});
    };
  }, [voiceRecording, micStream]);

  // Auto-scroll live transcript viewport while streaming speech
  useEffect(() => {
    if (voiceRecording && liveTranscriptBoxRef.current) {
      liveTranscriptBoxRef.current.scrollTop = liveTranscriptBoxRef.current.scrollHeight;
    }
  }, [voiceRecording, draft.transcript, interimTranscript]);

  const structuredReport = useMemo(
    () => parseStructuredVoiceReport(draft.reportMarkdown, draft.docTitle),
    [draft.reportMarkdown, draft.docTitle]
  );

  const hasStructuredSections =
    structuredReport.keyDiscussionPoints.length > 0 ||
    structuredReport.importantDecisions.length > 0 ||
    structuredReport.meetingResults.length > 0 ||
    structuredReport.actionItems.length > 0;

  const busy = running || voiceProcessing;
  const wordCount = useMemo(() => {
    const combined = `${draft.transcript} ${interimTranscript}`.trim();
    if (!combined) return 0;
    return combined.split(/\s+/).filter(Boolean).length;
  }, [draft.transcript, interimTranscript]);

  const langOptions: Array<{
    id: VoiceDraftState['voiceLang'];
    label: string;
  }> = [
    { id: 'km-KH', label: 'ខ្មែរ' },
    { id: 'en-US', label: 'EN' },
    { id: 'bilingual', label: 'KH+EN' },
  ];

  const hasTranscript = draft.transcript.trim().length > 0;
  const hasReport = draft.reportMarkdown.trim().length > 0;
  const hasAnySessionContent = hasTranscript || hasReport || Boolean(savedAudioUrl) || hasRecordedAudio;
  const canContinueSession = !voiceRecording && hasAnySessionContent;
  const showReportSection = hasReport || voiceProcessing || running;

  async function handleCopyText(text: string, which: 'transcript' | 'report') {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'transcript') {
        setCopiedTranscript(true);
        window.setTimeout(() => setCopiedTranscript(false), 1600);
      } else {
        setCopiedReport(true);
        window.setTimeout(() => setCopiedReport(false), 1600);
      }
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div data-testid="voice-report-workspace" className="space-y-5 sm:space-y-6">
      {/* Success / Info Notification Toast */}
      {statusBanner && (
        <div
          role="status"
          data-testid="voice-status-banner"
          className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/95 dark:bg-emerald-950/60 px-4 py-3 text-xs sm:text-sm font-semibold text-emerald-800 dark:text-emerald-200 shadow-sm"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{statusBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={onDismissStatusBanner}
            aria-label={isKm ? 'បិទសារជូនដំណឹង' : 'Dismiss notification'}
            className="grid place-items-center w-7 h-7 rounded-lg text-emerald-700/80 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TOP STUDIO BAND: Recording Controls (Left) + Persistent Recording History (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
        {/* Recording Studio Card */}
        <section
          aria-label={isKm ? 'បន្ទប់ថតសំឡេង' : 'Recording Studio'}
          className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm p-4 sm:p-5 flex flex-col justify-between gap-4"
        >
          {/* Top Bar: Live Status + Speech Language */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              data-testid="voice-live-status"
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                voiceRecording
                  ? speechActive
                    ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70'
                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70'
                  : voiceProcessing || running
                    ? 'bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-300 border border-brand-200 dark:border-brand-800/70'
                    : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/60'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  voiceRecording
                    ? speechActive
                      ? 'bg-rose-500 animate-ping motion-reduce:animate-none'
                      : 'bg-amber-500'
                    : voiceProcessing || running
                      ? 'bg-brand-500 animate-pulse'
                      : 'bg-emerald-500'
                }`}
              />
              <span>
                {voiceRecording
                  ? speechActive
                    ? isKm
                      ? 'កំពុងថត · សំឡេងសកម្ម'
                      : 'Recording · Voice Active'
                    : liveDictationListening
                      ? isKm
                        ? 'កំពុងស្តាប់ · ស្ងាត់បណ្តោះអាសន្ន'
                        : 'Listening · Quiet'
                      : isKm
                        ? 'កំពុងថតសំឡេង...'
                        : 'Recording...'
                  : voiceProcessing || running
                    ? isKm
                      ? 'AI កំពុងវិភាគ...'
                      : 'AI Processing...'
                    : hasAnySessionContent
                      ? isKm
                        ? 'បានផ្អាក / រក្សាទុកក្នុងប្រវត្តិ'
                        : 'Paused · Saved to History'
                      : isKm
                        ? 'ត្រៀមរួចរាល់'
                        : 'Ready'}
              </span>
            </span>

            <div
              role="group"
              aria-label={isKm ? 'ភាសាសំឡេង' : 'Speech language'}
              className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-0.5"
            >
              {langOptions.map((opt) => {
                const active = draft.voiceLang === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={voiceRecording}
                    onClick={() => onUpdateDraft({ voiceLang: opt.id })}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-brand-600 dark:text-brand-400 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    } disabled:opacity-60`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Voice-Reactive Network Stage & Timer */}
          <div className="relative overflow-hidden rounded-2xl border border-indigo-100/90 dark:border-indigo-900/50 bg-gradient-to-br from-indigo-50/80 via-sky-50/50 to-slate-50 dark:from-slate-950 dark:via-indigo-950/30 dark:to-slate-900 px-4 py-4 flex flex-col items-center text-center gap-3">
            <div className="relative w-full h-24 flex items-center justify-center">
              <svg
                aria-hidden="true"
                viewBox="0 0 320 96"
                className={`pointer-events-none absolute inset-0 w-full h-full transition-opacity duration-300 ${
                  voiceRecording && speechActive
                    ? 'opacity-100'
                    : voiceRecording
                      ? 'opacity-60'
                      : 'opacity-45'
                }`}
              >
                <g
                  stroke="currentColor"
                  strokeWidth="1.15"
                  className={
                    voiceRecording && speechActive
                      ? 'text-brand-500/50 dark:text-sky-400/45'
                      : 'text-indigo-400/35 dark:text-indigo-400/20'
                  }
                >
                  <line x1="26" y1="22" x2="90" y2="36" />
                  <line x1="90" y1="36" x2="160" y2="48" />
                  <line x1="230" y1="36" x2="160" y2="48" />
                  <line x1="294" y1="22" x2="230" y2="36" />
                  <line x1="34" y1="74" x2="96" y2="62" />
                  <line x1="96" y1="62" x2="160" y2="48" />
                  <line x1="224" y1="62" x2="160" y2="48" />
                  <line x1="286" y1="74" x2="224" y2="62" />
                </g>
                {[
                  { cx: 26, cy: 22, r: 2.8 },
                  { cx: 90, cy: 36, r: 3.4 },
                  { cx: 230, cy: 36, r: 3.4 },
                  { cx: 294, cy: 22, r: 2.8 },
                  { cx: 34, cy: 74, r: 2.8 },
                  { cx: 96, cy: 62, r: 3.2 },
                  { cx: 224, cy: 62, r: 3.2 },
                  { cx: 286, cy: 74, r: 2.8 },
                ].map((node, idx) => (
                  <circle
                    key={idx}
                    cx={node.cx}
                    cy={node.cy}
                    r={node.r}
                    className={
                      voiceRecording && speechActive
                        ? 'fill-brand-500/80 dark:fill-sky-400/80 animate-pulse motion-reduce:animate-none'
                        : 'fill-indigo-400/50 dark:fill-indigo-300/35'
                    }
                  />
                ))}
              </svg>

              {voiceRecording && speechActive && (
                <>
                  <span className="absolute w-24 h-24 rounded-full bg-rose-500/20 animate-ping motion-reduce:animate-none" />
                  <span className="absolute w-20 h-20 rounded-full border-2 border-rose-400/45" />
                </>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={
                  voiceRecording
                    ? onStopRecording
                    : canContinueSession
                      ? onContinueRecording
                      : onStartNewRecording
                }
                aria-label={
                  voiceRecording
                    ? isKm
                      ? 'បញ្ឈប់ការថត'
                      : 'Stop Recording'
                    : canContinueSession
                      ? isKm
                        ? 'បន្តថតសំឡេង'
                        : 'Continue Recording'
                      : isKm
                        ? 'ចាប់ផ្តើមថតសំឡេងថ្មី'
                        : 'New Recording'
                }
                className={`relative z-10 grid place-items-center w-16 h-16 rounded-full shadow-lg transition-transform active:scale-95 disabled:opacity-50 ${
                  voiceRecording
                    ? 'bg-gradient-to-br from-rose-500 to-rose-600 text-white ring-4 ring-rose-500/25'
                    : voiceProcessing || running
                      ? 'bg-gradient-to-br from-brand-500 to-accent-500 text-white ring-4 ring-brand-500/20'
                      : 'bg-gradient-to-br from-sky-500 via-brand-600 to-indigo-600 text-white ring-4 ring-brand-500/15 hover:scale-105'
                }`}
              >
                {voiceProcessing || running ? (
                  <Loader2 className="w-7 h-7 animate-spin" />
                ) : voiceRecording ? (
                  <Square className="w-6 h-6 fill-current" />
                ) : (
                  <Mic className="w-7 h-7" />
                )}
              </button>
            </div>

            <div className="space-y-0.5">
              <div
                data-testid="voice-timer"
                className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white"
              >
                {formatHms(voiceSeconds)}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {voiceProcessing
                  ? voiceProgressText ||
                    (isKm ? 'កំពុងដំណើរការ AI...' : 'Processing with AI...')
                  : voiceRecording
                    ? speechActive
                      ? isKm
                        ? 'កំពុងចាប់សំឡេង និងសរសេរចូលឯកសារខាងក្រោមផ្ទាល់'
                        : 'Voice detected — transcribing live into the document below'
                      : isKm
                        ? 'សំឡេងស្ងាត់ — ពេលអ្នកនិយាយបន្ត រលកសំឡេងនឹងដំណើរការឡើងវិញ'
                        : 'Quiet — waveform stays calm until you speak again'
                    : canContinueSession
                      ? isKm
                        ? 'ចុច "បន្តថតសំឡេង" ដើម្បីថតបន្ថែមក្នុងឯកសារដដែល ឬចុច "ថតថ្មី"'
                        : 'Press Continue Recording to append to this session, or start a New Recording'
                      : isKm
                        ? 'ចុច "ថតថ្មី" ដើម្បីចាប់ផ្តើម ឬបង្ហោះឯកសារសំឡេង'
                        : 'Click New Recording to start, or upload an existing audio file'}
              </p>
            </div>

            {/* Voice-Activity Volume-Driven Waveform */}
            <div
              aria-hidden="true"
              data-testid="voice-waveform"
              data-speech-active={voiceRecording && speechActive ? 'true' : 'false'}
              className="w-full max-w-sm h-9 flex items-center justify-center gap-1"
            >
              {levels.map((pct, idx) => (
                <span
                  key={idx}
                  className={`w-1.5 rounded-full transition-all duration-75 ${
                    voiceRecording && speechActive
                      ? 'bg-gradient-to-t from-rose-500 to-brand-500'
                      : voiceRecording
                        ? 'bg-slate-300 dark:bg-slate-700'
                        : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                  style={{ height: `${Math.max(4, Math.round((pct / 100) * 34))}px` }}
                />
              ))}
            </div>
          </div>

          {/* Recording Management Action Buttons */}
          <div className="flex flex-wrap items-center gap-2.5">
            {voiceRecording ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onStopRecording}
                  data-testid="voice-stop-btn"
                  className="flex-1 min-w-[140px] min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 py-2.5 text-sm font-bold shadow-sm transition whitespace-nowrap"
                >
                  <Square className="w-4 h-4 fill-current" />
                  <span>{isKm ? 'បញ្ឈប់ការថត (Stop)' : 'Stop'}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onRequestDiscardCurrent}
                  data-testid="voice-discard-btn"
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 px-4 py-2.5 text-sm font-semibold transition whitespace-nowrap"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{isKm ? 'បោះបង់' : 'Delete / Discard'}</span>
                </button>
              </>
            ) : (
              <>
                {canContinueSession && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onContinueRecording}
                    data-testid="voice-continue-btn"
                    className="flex-1 min-w-[165px] min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white px-4 py-2.5 text-sm font-bold shadow-sm transition whitespace-nowrap disabled:opacity-50"
                  >
                    <Mic className="w-4 h-4 shrink-0" />
                    <span>{isKm ? 'បន្តថតសំឡេង' : 'Continue Recording'}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={onStartNewRecording}
                  data-testid="voice-new-btn"
                  className={`${
                    canContinueSession
                      ? 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:border-brand-500'
                      : 'flex-1 min-w-[155px] bg-brand-600 hover:bg-brand-700 text-white shadow-sm'
                  } min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition whitespace-nowrap disabled:opacity-50`}
                >
                  {canContinueSession ? <Plus className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  <span>{isKm ? 'ថតថ្មី (New Recording)' : 'New Recording'}</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={onSelectAudioClick}
                  data-testid="voice-upload-btn"
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:border-brand-500/70 transition whitespace-nowrap disabled:opacity-50"
                >
                  <Upload className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                  <span>{isKm ? 'បង្ហោះសំឡេង' : 'Upload Audio'}</span>
                </button>

                {hasAnySessionContent && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onRequestDiscardCurrent}
                    data-testid="voice-discard-btn"
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-900/40 text-rose-700 dark:text-rose-300 px-3.5 py-2.5 text-sm font-semibold transition whitespace-nowrap disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>{isKm ? 'លុប / បោះបង់' : 'Delete / Discard'}</span>
                  </button>
                )}
              </>
            )}
          </div>

          {/* Compact Dropzone OR Original Recorded Audio Player */}
          {savedAudioUrl ? (
            <div
              data-testid="saved-audio-player"
              className="rounded-xl border border-emerald-200/80 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/25 p-3 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                    {isKm ? 'សំឡេងដើមត្រូវបានរក្សាទុក' : 'Original Audio Preserved'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {!voiceRecording && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onTranscribeAudioOnly}
                      data-testid="voice-transcribe-audio-btn"
                      className="inline-flex items-center gap-1 rounded-lg bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 transition disabled:opacity-50"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>{isKm ? 'បំប្លែងសំឡេងជាអក្សរ' : 'Transcribe Audio'}</span>
                    </button>
                  )}
                  <a
                    href={savedAudioUrl}
                    download={savedAudioName || 'meeting-recording.wav'}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isKm ? 'ទាញយកសំឡេង' : 'Save Audio'}</span>
                  </a>
                </div>
              </div>
              <audio controls src={savedAudioUrl} className="w-full h-9" />
            </div>
          ) : (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDropActive(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDropActive(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDropActive(false);
                const dropped = Array.from(e.dataTransfer.files ?? []);
                if (dropped.length > 0) onAudioFilesDropped(dropped);
              }}
              onClick={() => {
                if (!busy && !voiceRecording) onSelectAudioClick();
              }}
              className={`rounded-xl border border-dashed px-3.5 py-2.5 flex items-center justify-between gap-2.5 cursor-pointer transition ${
                dropActive
                  ? 'border-brand-500 bg-brand-50/70 dark:bg-brand-950/30'
                  : 'border-slate-300 dark:border-slate-700 hover:border-brand-400'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <FileAudio className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" />
                <span className="text-xs text-slate-600 dark:text-slate-300 truncate">
                  {isKm
                    ? 'អូសទម្លាក់ឯកសារសំឡេង (MP3, WAV, M4A, WEBM)'
                    : 'Drag & drop audio file (MP3, WAV, M4A, WEBM)'}
                </span>
              </div>
              <span className="text-[11px] font-semibold tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                ≤ 60 MB
              </span>
            </div>
          )}
        </section>

        {/* Persistent Recording History Panel */}
        <section
          aria-label={isKm ? 'ប្រវត្តិការថតសំឡេង' : 'Recording History'}
          data-testid="voice-recording-history"
          className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm p-4 sm:p-5 flex flex-col gap-3 min-h-[280px]"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2 min-w-0">
              <History className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {isKm ? 'ប្រវត្តិការថតសំឡេង' : 'Recording History'}
              </h3>
            </div>
            <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-slate-600 dark:text-slate-300">
              {historyItems.length}
            </span>
          </div>

          {historyItems.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-4 py-8 gap-2 text-slate-400 dark:text-slate-500">
              <Clock className="w-7 h-7 opacity-60" />
              <p className="text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400">
                {isKm
                  ? 'រាល់ការថតសំឡេងដែលបានបញ្ឈប់ នឹងត្រូវរក្សាទុកជាអចិន្ត្រៃយ៍នៅទីនេះ។'
                  : 'Every stopped recording is permanently saved here with its audio, transcript, and report.'}
              </p>
            </div>
          ) : (
            <ul className="flex-1 space-y-2 max-h-[300px] overflow-y-auto pr-1">
              {historyItems.map((item) => {
                const isActive = item.id === activeSessionId;
                return (
                  <li
                    key={item.id}
                    className={`rounded-xl border transition p-2.5 flex items-start justify-between gap-2 ${
                      isActive
                        ? 'border-brand-500/70 bg-brand-50/50 dark:bg-brand-950/30'
                        : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-brand-400/60'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={voiceRecording || busy}
                      onClick={() => onSelectHistoryItem(item.id)}
                      data-testid={`history-item-${item.id}`}
                      className="flex-1 min-w-0 text-left space-y-1 disabled:opacity-60"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {item.docTitle || (isKm ? 'គ្មានចំណងជើង' : 'Untitled Recording')}
                        </span>
                        {item.hasAudio && (
                          <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100/80 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                            {formatHms(item.audioDurationSeconds)}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                        {item.transcript.trim() ||
                          (isKm ? 'ឯកសារសំឡេងត្រូវបានរក្សាទុក' : 'Saved audio recording')}
                      </p>
                      <div className="flex items-center gap-2 text-[10px] text-slate-400 tabular-nums">
                        <span>{formatHistoryDate(item.updatedAt, item.timestampLabel, isKm)}</span>
                        {item.reportMarkdown.trim() && (
                          <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
                            · {isKm ? 'មានរបាយការណ៍ AI' : 'Summary ready'}
                          </span>
                        )}
                      </div>
                    </button>

                    <button
                      type="button"
                      disabled={voiceRecording || busy}
                      onClick={() => onRequestDeleteHistoryItem(item)}
                      aria-label={
                        isKm ? `លុប ${item.docTitle}` : `Delete ${item.docTitle}`
                      }
                      data-testid={`delete-history-${item.id}`}
                      className="grid place-items-center w-8 h-8 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition shrink-0 disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* LOWER STAGE: Larger, Wider Microsoft Word-Style Live Transcription & Report Document */}
      <section
        aria-label={isKm ? 'ឯកសារអត្ថបទផ្ទាល់ A4' : 'Live Speech Document'}
        className="w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-900/95 shadow-sm overflow-hidden flex flex-col"
      >
        {/* Document Action Bar */}
        <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <div className="inline-flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <FileText className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" />
              <span>{isKm ? 'ឯកសារអត្ថបទផ្ទាល់ (ទម្រង់ A4)' : 'Live Text (A4 Document)'}</span>
            </div>

            <span
              data-testid="voice-autosave-badge"
              className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/60 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
            >
              <CheckCircle2 className="w-3 h-3" />
              <span>
                {autoSaveState === 'saving'
                  ? isKm
                    ? 'កំពុងរក្សាទុក...'
                    : 'Saving...'
                  : 'Auto Save'}
              </span>
            </span>

            <span className="text-xs text-slate-400 tabular-nums">
              {wordCount} {isKm ? 'ពាក្យ' : 'words'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || voiceRecording || (!hasTranscript && !savedAudioUrl)}
              onClick={onGenerateSummary}
              data-testid="voice-generate-summary-btn"
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white px-3.5 py-2 min-h-[40px] text-xs font-bold shadow-xs disabled:opacity-45 transition"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileEdit className="w-3.5 h-3.5" />}
              <span>
                {isKm ? 'កែឯកសារ / បង្កើតសង្ខេប AI' : 'Edit Document / Generate Summary'}
              </span>
            </button>

            <button
              type="button"
              disabled={!hasAnySessionContent}
              onClick={onExportDocx}
              data-testid="voice-export-docx-btn"
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-2 min-h-[40px] text-xs font-semibold disabled:opacity-45 transition"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Word (.docx)</span>
            </button>

            <button
              type="button"
              disabled={!hasAnySessionContent || exportingPdf}
              onClick={onExportPdf}
              data-testid="voice-export-pdf-btn"
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 px-3 py-2 min-h-[40px] text-xs font-semibold disabled:opacity-45 transition"
            >
              {exportingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>PDF (.pdf)</span>
            </button>

            {hasAnySessionContent && !voiceRecording && !busy && (
              <button
                type="button"
                onClick={onRequestDiscardCurrent}
                aria-label={isKm ? 'លុបឯកសារនេះ' : 'Delete this document'}
                title={isKm ? 'លុបឯកសារនេះ' : 'Delete this document'}
                data-testid="voice-doc-delete-btn"
                className="grid place-items-center w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 hover:border-rose-300 transition"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Wide & Spacious A4 Paper Canvas */}
        <div className="p-3.5 sm:p-6">
          <article
            data-testid="a4-document-preview"
            className="mx-auto w-full max-w-5xl bg-white text-slate-900 rounded-xl border border-slate-200/90 shadow-md p-5 sm:p-9 space-y-6"
          >
            {/* A4 Header */}
            <header className="border-b-2 border-indigo-600 pb-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-widest text-indigo-600">
                  EDU AI VOICE ASSISTANT · A4 DOCUMENT
                </span>
                <span className="text-xs font-medium text-slate-500 tabular-nums">
                  {draft.timestampLabel}
                </span>
              </div>

              <input
                type="text"
                value={draft.docTitle}
                onChange={(e) => onUpdateDraft({ docTitle: e.target.value })}
                aria-label={isKm ? 'ចំណងជើងឯកសារ' : 'Document Title'}
                placeholder={isKm ? 'ចំណងជើងកំណត់ហេតុប្រជុំ...' : 'Meeting Minutes Title...'}
                className="w-full text-xl sm:text-2xl font-extrabold text-slate-900 bg-transparent border-0 border-b border-transparent focus:border-indigo-300 focus:outline-none py-1 leading-snug"
              />

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:text-sm text-slate-600 pt-0.5">
                <label className="inline-flex items-center gap-2 flex-1 min-w-[220px]">
                  <Users className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="font-semibold text-slate-500 shrink-0">
                    {isKm ? 'អ្នកចូលរួម៖' : 'Participants:'}
                  </span>
                  <input
                    type="text"
                    value={draft.participants}
                    onChange={(e) => onUpdateDraft({ participants: e.target.value })}
                    placeholder={isKm ? 'បញ្ចូលឈ្មោះអ្នកចូលរួម...' : 'Add participants...'}
                    className="w-full bg-transparent text-slate-800 placeholder-slate-400 border-b border-dashed border-slate-200 focus:border-indigo-400 focus:outline-none py-0.5 text-xs sm:text-sm"
                  />
                </label>
                {draft.audioDurationSeconds > 0 && (
                  <span className="text-xs font-medium text-slate-500 tabular-nums">
                    {isKm ? 'រយៈពេលសំឡេង៖' : 'Audio:'} {formatHms(draft.audioDurationSeconds)}
                  </span>
                )}
              </div>
            </header>

            {/* Larger, Wider Editable Live Transcript */}
            <section aria-label={isKm ? 'អត្ថបទសំឡេងផ្ទាល់' : 'Live Transcript'} className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  {isKm ? '១. អត្ថបទសំឡេងផ្ទាល់ (អាចកែសម្រួលដោយផ្ទាល់)' : '1. Live Speech Transcript (Editable)'}
                </h4>
                {hasTranscript && (
                  <button
                    type="button"
                    onClick={() => void handleCopyText(draft.transcript, 'transcript')}
                    className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold text-slate-500 hover:text-indigo-600 hover:bg-slate-100 transition"
                  >
                    {copiedTranscript ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedTranscript ? (isKm ? 'បានចម្លង' : 'Copied') : isKm ? 'ចម្លង' : 'Copy'}</span>
                  </button>
                )}
              </div>

              {voiceRecording ? (
                <div
                  ref={liveTranscriptBoxRef}
                  data-testid="live-transcript-stream"
                  className="min-h-[300px] sm:min-h-[360px] max-h-[520px] overflow-y-auto rounded-xl border border-indigo-200/80 bg-indigo-50/25 p-4 sm:p-5 text-[15px] leading-relaxed text-slate-800 whitespace-pre-wrap"
                >
                  {draft.transcript || interimTranscript ? (
                    <>
                      <span>{draft.transcript}</span>
                      {interimTranscript && (
                        <span className="text-indigo-600/80 italic">
                          {draft.transcript ? ' ' : ''}
                          {interimTranscript}
                        </span>
                      )}
                      <span
                        aria-hidden="true"
                        className="inline-block w-0.5 h-4 ml-1 align-middle bg-indigo-600 animate-pulse"
                      />
                    </>
                  ) : (
                    <span className="text-slate-400 italic">
                      {isKm
                        ? 'កំពុងស្តាប់... សូមនិយាយជាភាសាខ្មែរ ឬអង់គ្លេស អក្សរនឹងលេចឡើងភ្លាមៗនៅទីនេះ។'
                        : 'Listening... speak in Khmer or English and words will stream here immediately.'}
                    </span>
                  )}
                </div>
              ) : (
                <textarea
                  rows={12}
                  value={draft.transcript}
                  onChange={(e) => onUpdateDraft({ transcript: e.target.value })}
                  aria-label={isKm ? 'ខ្លឹមសារអត្ថបទសំឡេង' : 'Speech transcript text'}
                  placeholder={
                    isKm
                      ? 'ចុច "ថតថ្មី" ដើម្បីបំប្លែងការនិយាយទៅជាអក្សរផ្ទាល់ ឬវាយ/កែសម្រួលកំណត់ត្រាប្រជុំនៅទីនេះ... បន្ទាប់មកចុច "កែឯកសារ / បង្កើតសង្ខេប AI" នៅពេលអ្នករួចរាល់។'
                      : 'Click "New Recording" for real-time speech-to-text, or write and edit your full transcript here... Click "Edit Document / Generate Summary" whenever you are ready.'
                  }
                  className="w-full min-h-[300px] sm:min-h-[360px] rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white p-4 sm:p-5 text-[15px] leading-relaxed text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 resize-y"
                />
              )}
            </section>

            {/* Part 2: AI Meeting Report (ONLY shown when generated or processing — no empty 4-box placeholders!) */}
            {showReportSection && (
              <section
                data-testid="voice-meeting-report-section"
                aria-label={isKm ? 'របាយការណ៍ប្រជុំដោយ AI' : 'AI Meeting Report'}
                className="pt-5 border-t border-slate-200 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{isKm ? '២. របាយការណ៍ និងសង្ខេប AI' : '2. AI Summary & Report'}</span>
                  </span>

                  {hasReport && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="inline-flex rounded-lg border border-slate-200 p-0.5 text-xs">
                        {hasStructuredSections && (
                          <button
                            type="button"
                            onClick={() => setReportViewMode('structured')}
                            className={`px-2.5 py-1 rounded-md font-semibold transition ${
                              reportViewMode === 'structured'
                                ? 'bg-indigo-600 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {isKm ? 'ទម្រង់សង្ខេប' : 'Structured'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setReportViewMode('edit')}
                          data-testid="voice-edit-report-btn"
                          className={`px-2.5 py-1 rounded-md font-semibold transition ${
                            reportViewMode === 'edit'
                              ? 'bg-indigo-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {isKm ? 'កែរបាយការណ៍' : 'Edit Report'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setReportViewMode('full')}
                          className={`px-2.5 py-1 rounded-md font-semibold transition ${
                            reportViewMode === 'full' || (!hasStructuredSections && reportViewMode === 'structured')
                              ? 'bg-indigo-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {isKm ? 'អត្ថបទពេញ' : 'Full View'}
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleCopyText(draft.reportMarkdown, 'report')}
                        className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold text-slate-500 hover:text-indigo-600 hover:bg-slate-100 transition"
                      >
                        {copiedReport ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedReport ? (isKm ? 'បានចម្លង' : 'Copied') : isKm ? 'ចម្លង' : 'Copy'}</span>
                      </button>
                    </div>
                  )}
                </div>

                {(voiceProcessing || running) && (
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-indigo-800">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0 text-indigo-600" />
                    <span>
                      {voiceProgressText ||
                        (isKm
                          ? 'កំពុងបង្កើតសេចក្តីសង្ខេប និងរបាយការណ៍ប្រជុំដោយ AI...'
                          : 'Generating AI meeting summary and report...')}
                    </span>
                  </div>
                )}

                {hasReport && (
                  reportViewMode === 'edit' ? (
                    <textarea
                      rows={10}
                      value={draft.reportMarkdown}
                      onChange={(e) => onUpdateDraft({ reportMarkdown: e.target.value })}
                      aria-label={isKm ? 'កែប្រែរបាយការណ៍ AI' : 'Edit AI Report'}
                      className="w-full min-h-[240px] rounded-xl border border-indigo-200 bg-slate-50 focus:bg-white p-4 text-sm leading-relaxed text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 resize-y"
                    />
                  ) : reportViewMode === 'structured' && hasStructuredSections ? (
                    <div className="space-y-4">
                      {structuredReport.executiveSummary && (
                        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-1.5">
                          <h5 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                            {isKm ? 'សេចក្តីសង្ខេបប្រតិបត្តិ' : 'Executive Summary'}
                          </h5>
                          <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                            {structuredReport.executiveSummary}
                          </p>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <ReportSectionCard
                          icon={<Lightbulb className="w-4 h-4 text-amber-600" />}
                          title={isKm ? 'ចំណុចពិភាក្សាសំខាន់ៗ' : 'Key Discussion Points'}
                          items={structuredReport.keyDiscussionPoints}
                          emptyText={isKm ? 'មិនទាន់មានទិន្នន័យ' : 'None noted'}
                          accent="amber"
                        />
                        <ReportSectionCard
                          icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />}
                          title={isKm ? 'សេចក្តីសម្រេចសំខាន់ៗ' : 'Important Decisions'}
                          items={structuredReport.importantDecisions}
                          emptyText={isKm ? 'មិនទាន់មានទិន្នន័យ' : 'None noted'}
                          accent="emerald"
                        />
                        <ReportSectionCard
                          icon={<Target className="w-4 h-4 text-indigo-600" />}
                          title={isKm ? 'លទ្ធផលនៃកិច្ចប្រជុំ' : 'Meeting Results'}
                          items={structuredReport.meetingResults}
                          emptyText={isKm ? 'មិនទាន់មានទិន្នន័យ' : 'None noted'}
                          accent="indigo"
                        />
                        <ReportSectionCard
                          icon={<ClipboardList className="w-4 h-4 text-sky-600" />}
                          title={isKm ? 'កិច្ចការបន្ត និងភារកិច្ច' : 'Action Items and Tasks'}
                          items={structuredReport.actionItems}
                          emptyText={isKm ? 'មិនទាន់មានទិន្នន័យ' : 'None noted'}
                          accent="sky"
                          ordered
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="prose-sm text-slate-800 [&_*]:!text-slate-800 [&_h1]:!text-slate-900 [&_h2]:!text-slate-900 [&_h3]:!text-indigo-900">
                      <FormattedMessage content={draft.reportMarkdown} />
                    </div>
                  )
                )}
              </section>
            )}
          </article>
        </div>
      </section>
    </div>
  );
}

export function VoiceDeleteConfirmModal({
  open,
  isKm,
  targetTitle,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  isKm: boolean;
  targetTitle: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="voice-delete-dialog-title"
        data-testid="voice-delete-confirm-dialog"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xl space-y-4"
      >
        <div className="flex items-start gap-3">
          <div className="grid place-items-center w-10 h-10 rounded-full bg-rose-100 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1 min-w-0">
            <h3
              id="voice-delete-dialog-title"
              className="text-base font-bold text-slate-900 dark:text-white"
            >
              {isKm ? 'បញ្ជាក់ការលុបការថតសំឡេង?' : 'Delete Recording & Document?'}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {isKm
                ? `តើអ្នកពិតជាចង់លុប "${targetTitle}" ឬទេ? សំឡេង និងអត្ថបទដែលបានរក្សាទុកនឹងត្រូវដកចេញ។`
                : `Are you sure you want to delete "${targetTitle}"? This audio recording and document will be permanently removed.`}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            data-testid="voice-delete-cancel-btn"
            className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          >
            {isKm ? 'បោះបង់' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            data-testid="voice-delete-confirm-btn"
            className="min-h-[40px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 text-xs font-bold shadow-xs transition"
          >
            {isKm ? 'យល់ព្រម លុបចោល' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}

function ReportSectionCard({
  icon,
  title,
  items,
  emptyText,
  accent,
  ordered = false,
}: {
  icon: React.ReactNode;
  title: string;
  items: string[];
  emptyText: string;
  accent: 'amber' | 'emerald' | 'indigo' | 'sky';
  ordered?: boolean;
}) {
  const borderAccent =
    accent === 'emerald'
      ? 'border-emerald-200/80 bg-emerald-50/35'
      : accent === 'amber'
        ? 'border-amber-200/80 bg-amber-50/35'
        : accent === 'sky'
          ? 'border-sky-200/80 bg-sky-50/35'
          : 'border-indigo-200/80 bg-indigo-50/35';

  return (
    <div className={`rounded-xl border p-3.5 space-y-2 ${borderAccent}`}>
      <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
        {icon}
        <span>{title}</span>
      </div>
      {items.length > 0 ? (
        ordered ? (
          <ol className="list-decimal pl-4 space-y-1 text-xs text-slate-700 leading-relaxed">
            {items.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ol>
        ) : (
          <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700 leading-relaxed">
            {items.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        )
      ) : (
        <p className="text-xs text-slate-400 italic">{emptyText}</p>
      )}
    </div>
  );
}
