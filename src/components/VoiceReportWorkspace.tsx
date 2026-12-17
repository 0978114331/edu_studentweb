import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  FileAudio,
  FileText,
  Lightbulb,
  Loader2,
  Mic,
  RotateCcw,
  Sparkles,
  Square,
  Target,
  Upload,
  Users,
} from 'lucide-react';
import {
  parseStructuredVoiceReport,
  type VoiceDraftState,
} from '@/lib/voiceReportParser';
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
  onToggleRecord: () => void;
  onSelectAudioClick: () => void;
  onAudioFilesDropped: (files: File[]) => void;
  onRunQuickPrompt: (prompt: string) => void;
  onAnalyzeTranscript: () => void;
  onExportDocx: () => void;
  onExportPdf: () => void;
  onClearDraft: () => void;
}

const BAR_COUNT = 24;
const IDLE_BARS = [
  16, 22, 34, 24, 42, 30, 52, 38, 62, 46, 56, 40, 64, 44, 50, 32, 44, 28, 36, 24, 30, 22, 18, 14,
];

function formatHms(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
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
  onToggleRecord,
  onSelectAudioClick,
  onAudioFilesDropped,
  onRunQuickPrompt,
  onAnalyzeTranscript,
  onExportDocx,
  onExportPdf,
  onClearDraft,
}: VoiceReportWorkspaceProps) {
  const [dropActive, setDropActive] = useState(false);
  const [levels, setLevels] = useState<number[]>(IDLE_BARS);
  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [reportViewMode, setReportViewMode] = useState<'structured' | 'full'>('structured');
  const animFrameRef = useRef<number | null>(null);
  const liveTranscriptBoxRef = useRef<HTMLDivElement>(null);

  // Real-time Web Audio waveform visualizer
  useEffect(() => {
    if (!voiceRecording || !micStream) {
      setLevels(IDLE_BARS);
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
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.72;
    const source = ctx.createMediaStreamSource(micStream);
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);

    const tick = () => {
      analyser.getByteFrequencyData(data);
      const next: number[] = [];
      for (let i = 0; i < BAR_COUNT; i += 1) {
        const binIdx = Math.min(data.length - 1, Math.floor((i / BAR_COUNT) * (data.length * 0.72)));
        const norm = data[binIdx] / 255;
        next.push(Math.max(14, Math.min(96, Math.round(14 + norm * 82))));
      }
      setLevels(next);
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

  const modeOptions: Array<{
    id: VoiceReportOutputMode;
    labelKm: string;
    labelEn: string;
  }> = [
    { id: 'report', labelKm: 'របាយការណ៍ប្រជុំ', labelEn: 'Meeting Report' },
    { id: 'summary', labelKm: 'សង្ខេបខ្លី', labelEn: 'Quick Summary' },
    { id: 'transcript', labelKm: 'អត្ថបទពេញ', labelEn: 'Transcript Only' },
  ];

  const langOptions: Array<{
    id: VoiceDraftState['voiceLang'];
    label: string;
  }> = [
    { id: 'km-KH', label: 'ខ្មែរ' },
    { id: 'en-US', label: 'EN' },
    { id: 'bilingual', label: 'KH+EN' },
  ];

  const starters = isKm
    ? [
        'សង្ខេបកិច្ចប្រជុំប្រចាំសប្តាហ៍ និងកំណត់កិច្ចការបន្តសម្រាប់ក្រុមការងារ',
        'រៀបចំរបាយការណ៍ផ្លូវការជាភាសាខ្មែររលូន និងសេចក្តីសម្រេចសំខាន់ៗ',
      ]
    : [
        'Summarize weekly team meeting with key decisions & action items',
        'Turn rough meeting notes into an executive bilingual report',
      ];

  const hasAnyDocumentContent =
    Boolean(draft.transcript.trim()) ||
    Boolean(draft.reportMarkdown.trim()) ||
    Boolean(savedAudioUrl);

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
      // ignore clipboard error
    }
  }

  return (
    <div
      data-testid="voice-report-workspace"
      className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start"
    >
      {/* LEFT PANEL: Live Capture Controls, Network Mic Stage & Audio Upload */}
      <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm p-3.5 sm:p-4 flex flex-col gap-3">
        {/* Top Row: Live Status Badge + Language Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                voiceRecording
                  ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70'
                  : voiceProcessing || running
                    ? 'bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-300 border border-brand-200 dark:border-brand-800/70'
                    : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/60'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  voiceRecording
                    ? 'bg-rose-500 animate-ping motion-reduce:animate-none'
                    : voiceProcessing || running
                      ? 'bg-brand-500 animate-pulse'
                      : 'bg-emerald-500'
                }`}
              />
              <span>
                {voiceRecording
                  ? liveDictationListening
                    ? isKm
                      ? 'កំពុងស្តាប់ និងបំប្លែងអក្សរផ្ទាល់'
                      : 'Live Transcription'
                    : isKm
                      ? 'កំពុងថតសំឡេង...'
                      : 'Listening...'
                  : voiceProcessing || running
                    ? isKm
                      ? 'AI កំពុងវិភាគ...'
                      : 'AI Analyzing...'
                    : isKm
                      ? 'ត្រៀមរួចរាល់'
                      : 'Ready'}
              </span>
            </span>
          </div>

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
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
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

        {/* Network Animation Microphone Stage */}
        <div className="relative overflow-hidden rounded-2xl border border-indigo-100 dark:border-indigo-900/50 bg-gradient-to-br from-indigo-50/90 via-sky-50/60 to-violet-50/90 dark:from-slate-950 dark:via-indigo-950/35 dark:to-slate-900 px-3.5 py-3.5 flex flex-col items-center text-center gap-2.5">
          {/* Glowing Mic + SVG Constellation Network Halo */}
          <div className="relative z-10 w-full h-24 flex items-center justify-center">
            <svg
              aria-hidden="true"
              viewBox="0 0 280 96"
              className={`pointer-events-none absolute inset-0 w-full h-full transition-opacity duration-500 ${
                voiceRecording ? 'opacity-95' : 'opacity-65'
              }`}
            >
              <g
                stroke="currentColor"
                strokeWidth="1.15"
                className={
                  voiceRecording
                    ? 'text-brand-500/45 dark:text-sky-400/40'
                    : 'text-indigo-400/35 dark:text-indigo-400/25'
                }
              >
                <line x1="28" y1="24" x2="82" y2="38" />
                <line x1="82" y1="38" x2="140" y2="48" />
                <line x1="198" y1="38" x2="140" y2="48" />
                <line x1="252" y1="24" x2="198" y2="38" />
                <line x1="34" y1="74" x2="88" y2="62" />
                <line x1="88" y1="62" x2="140" y2="48" />
                <line x1="192" y1="62" x2="140" y2="48" />
                <line x1="246" y1="74" x2="192" y2="62" />
                <line x1="82" y1="38" x2="88" y2="62" />
                <line x1="198" y1="38" x2="192" y2="62" />
              </g>
              {[
                { cx: 28, cy: 24, r: 2.8 },
                { cx: 82, cy: 38, r: 3.5 },
                { cx: 198, cy: 38, r: 3.5 },
                { cx: 252, cy: 24, r: 2.8 },
                { cx: 34, cy: 74, r: 2.8 },
                { cx: 88, cy: 62, r: 3.2 },
                { cx: 192, cy: 62, r: 3.2 },
                { cx: 246, cy: 74, r: 2.8 },
              ].map((node, idx) => (
                <circle
                  key={idx}
                  cx={node.cx}
                  cy={node.cy}
                  r={node.r}
                  className={`${
                    voiceRecording
                      ? 'fill-brand-500/75 dark:fill-sky-400/80 animate-pulse motion-reduce:animate-none'
                      : 'fill-indigo-400/55 dark:fill-indigo-300/45'
                  }`}
                  style={voiceRecording ? { animationDelay: `${idx * 130}ms` } : undefined}
                />
              ))}
            </svg>

            {voiceRecording && (
              <>
                <span className="absolute w-24 h-24 rounded-full bg-rose-500/20 animate-ping motion-reduce:animate-none" />
                <span className="absolute w-20 h-20 rounded-full border-2 border-rose-400/45 animate-pulse motion-reduce:animate-none" />
              </>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={onToggleRecord}
              aria-label={
                voiceRecording
                  ? isKm
                    ? 'បញ្ឈប់ការថតសំឡេង'
                    : 'Stop Recording'
                  : isKm
                    ? 'ចាប់ផ្តើមថតសំឡេង'
                    : 'Start Recording'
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

          {/* Timer */}
          <div className="relative z-10 space-y-0.5">
            <div
              data-testid="voice-timer"
              className="text-2xl sm:text-[26px] font-extrabold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white"
            >
              {formatHms(voiceSeconds)}
            </div>
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              {voiceProcessing
                ? voiceProgressText ||
                  (isKm ? 'កំពុងសំយោគរបាយការណ៍ AI...' : 'Synthesizing AI meeting report...')
                : voiceRecording
                  ? isKm
                    ? 'និយាយឥឡូវនេះ — អត្ថបទនឹងបង្ហាញលើក្រដាស A4 ភ្លាមៗ'
                    : 'Speak clearly — text streams live into your A4 document'
                  : isKm
                    ? 'ចុចប៊ូតុងខាងក្រោមដើម្បីថតសំឡេង ឬបង្ហោះឯកសារ'
                    : 'Click below to start recording or upload audio'}
            </p>
          </div>

          {/* Real-time Audio Waveform Bars */}
          <div
            aria-hidden="true"
            className="relative z-10 w-full max-w-xs h-8 flex items-center justify-center gap-1"
          >
            {levels.map((pct, idx) => (
              <span
                key={idx}
                className={`w-1.5 rounded-full transition-all duration-100 ${
                  voiceRecording
                    ? 'bg-gradient-to-t from-rose-500 to-brand-500'
                    : voiceProcessing || running
                      ? 'bg-brand-500/80 animate-pulse motion-reduce:animate-none'
                      : 'bg-indigo-300/80 dark:bg-indigo-700/80'
                }`}
                style={{ height: `${Math.max(4, Math.round((pct / 100) * 30))}px` }}
              />
            ))}
          </div>

          {/* Primary Buttons: Start/Stop & Upload */}
          <div className="relative z-10 w-full grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onToggleRecord}
              data-testid="voice-record-btn"
              className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition whitespace-nowrap disabled:opacity-50 ${
                voiceRecording
                  ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-sm'
                  : 'bg-brand-600 hover:bg-brand-700 text-white shadow-sm'
              }`}
            >
              {voiceRecording ? (
                <>
                  <Square className="w-4 h-4 fill-current" />
                  <span>{isKm ? 'បញ្ឈប់ & វិភាគ AI' : 'Stop Recording'}</span>
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" />
                  <span>{isKm ? 'ចាប់ផ្តើមថតសំឡេង' : 'Start Recording'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={busy || voiceRecording}
              onClick={onSelectAudioClick}
              data-testid="voice-upload-btn"
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900 px-4 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:border-brand-500/70 transition whitespace-nowrap disabled:opacity-50"
            >
              <Upload className="w-4 h-4 text-brand-600 dark:text-brand-400" />
              <span>{isKm ? 'បញ្ចូលឯកសារសំឡេង' : 'Upload Audio'}</span>
            </button>
          </div>
        </div>

        {/* Drag & Drop Audio Dropzone */}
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
                ? 'អូសទម្លាក់ឯកសារ (MP3, WAV, M4A, WEBM)'
                : 'Drag & drop audio (MP3, WAV, M4A, WEBM)'}
            </span>
          </div>
          <span className="text-[11px] font-semibold tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
            ≤ 60 MB
          </span>
        </div>

        {/* Saved Original Recorded/Uploaded Audio Player */}
        {savedAudioUrl && (
          <div
            data-testid="saved-audio-player"
            className="rounded-xl border border-emerald-200/80 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/25 p-3 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                  {isKm ? 'សំឡេងដើមត្រូវបានរក្សាទុក' : 'Original Audio Saved'}
                </span>
              </div>
              <a
                href={savedAudioUrl}
                download={savedAudioName || 'meeting-recording.webm'}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isKm ? 'ទាញយក' : 'Save Audio'}</span>
              </a>
            </div>
            <audio controls src={savedAudioUrl} className="w-full h-9" />
          </div>
        )}

        {/* Output Format Switch + Quick Starters */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <div className="space-y-1.5">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {isKm ? 'ទម្រង់របាយការណ៍' : 'Report Mode'}
            </span>
            <div
              role="tablist"
              aria-label={isKm ? 'ទម្រង់លទ្ធផល' : 'Output format'}
              className="w-full grid grid-cols-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-0.5"
            >
              {modeOptions.map((opt) => {
                const active = draft.outputMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`voice-mode-${opt.id}`}
                    onClick={() => onUpdateDraft({ outputMode: opt.id })}
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold text-center whitespace-nowrap transition ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-brand-600 dark:text-brand-400 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {isKm ? opt.labelKm : opt.labelEn}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            {starters.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={busy || voiceRecording}
                onClick={() => onRunQuickPrompt(prompt)}
                className="w-full min-h-[40px] text-left rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 hover:border-brand-500/60 hover:bg-brand-50/40 dark:hover:bg-brand-950/25 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 transition flex items-start gap-2 disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-brand-500 shrink-0 mt-0.5" />
                <span className="leading-snug">{prompt}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* RIGHT PANEL: Microsoft Word-Style A4 Document Preview & AI Meeting Report */}
      <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-900/95 shadow-sm overflow-hidden flex flex-col">
        {/* Document Chrome Header Bar */}
        <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3.5 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
              <FileText className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" />
              <span>{isKm ? 'អត្ថបទផ្ទាល់ (ទម្រង់ A4)' : 'Live Text (A4 Document)'}</span>
            </div>

            <span
              data-testid="voice-autosave-badge"
              className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/60 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
            >
              <CheckCircle2 className="w-3 h-3" />
              <span>
                {autoSaveState === 'saving'
                  ? isKm
                    ? 'កំពុងរក្សាទុក...'
                    : 'Saving...'
                  : isKm
                    ? 'Auto Save'
                    : 'Auto Save'}
              </span>
            </span>

            <span className="text-[11px] text-slate-400 tabular-nums hidden sm:inline">
              {wordCount} {isKm ? 'ពាក្យ' : 'words'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {draft.transcript.trim().length > 0 && !voiceRecording && (
              <button
                type="button"
                disabled={busy}
                onClick={onAnalyzeTranscript}
                data-testid="voice-analyze-btn"
                className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-950/50 px-2.5 py-1.5 min-h-[36px] text-xs font-semibold text-brand-700 dark:text-brand-300 hover:bg-brand-100 dark:hover:bg-brand-900/60 disabled:opacity-50 transition"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>
                  {draft.reportMarkdown.trim()
                    ? isKm
                      ? 'វិភាគឡើងវិញ'
                      : 'Re-analyze'
                    : isKm
                      ? 'បង្កើតរបាយការណ៍ AI'
                      : 'Generate AI Report'}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={!hasAnyDocumentContent}
              onClick={onExportDocx}
              data-testid="voice-export-docx-btn"
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1.5 min-h-[36px] text-xs font-semibold disabled:opacity-45 transition"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{isKm ? 'Word (.docx)' : 'Word (.docx)'}</span>
            </button>

            <button
              type="button"
              disabled={!hasAnyDocumentContent || exportingPdf}
              onClick={onExportPdf}
              data-testid="voice-export-pdf-btn"
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 px-2.5 py-1.5 min-h-[36px] text-xs font-semibold disabled:opacity-45 transition"
            >
              {exportingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>{isKm ? 'PDF (.pdf)' : 'PDF (.pdf)'}</span>
            </button>

            {hasAnyDocumentContent && !voiceRecording && !busy && (
              <button
                type="button"
                onClick={onClearDraft}
                aria-label={isKm ? 'សម្អាតឯកសារ' : 'Clear document'}
                title={isKm ? 'សម្អាតឯកសារ' : 'Clear document'}
                className="grid place-items-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 hover:border-rose-300 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Word-Style White A4 Paper Sheet */}
        <div className="p-3 sm:p-4">
          <article
            data-testid="a4-document-preview"
            className="mx-auto w-full bg-white text-slate-900 rounded-xl border border-slate-200/90 shadow-md p-4 sm:p-6 space-y-4 min-h-[340px]"
          >
            {/* A4 Document Header */}
            <header className="border-b-2 border-indigo-600 pb-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase tracking-widest text-indigo-600">
                  EDU AI VOICE ASSISTANT · A4 DOCUMENT
                </span>
                <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                  {draft.timestampLabel}
                </span>
              </div>

              <input
                type="text"
                value={draft.docTitle}
                onChange={(e) => onUpdateDraft({ docTitle: e.target.value })}
                aria-label={isKm ? 'ចំណងជើងឯកសារ' : 'Document Title'}
                placeholder={isKm ? 'ចំណងជើងកំណត់ហេតុប្រជុំ...' : 'Meeting Minutes Title...'}
                className="w-full text-lg sm:text-xl font-extrabold text-slate-900 bg-transparent border-0 border-b border-transparent focus:border-indigo-300 focus:outline-none py-0.5 leading-snug"
              />

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 pt-0.5">
                <label className="inline-flex items-center gap-1.5 flex-1 min-w-[200px]">
                  <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="font-semibold text-slate-500 shrink-0">
                    {isKm ? 'អ្នកចូលរួម៖' : 'Participants:'}
                  </span>
                  <input
                    type="text"
                    value={draft.participants}
                    onChange={(e) => onUpdateDraft({ participants: e.target.value })}
                    placeholder={isKm ? 'បញ្ចូលឈ្មោះអ្នកចូលរួម...' : 'Add participants...'}
                    className="w-full bg-transparent text-slate-800 placeholder-slate-400 border-b border-dashed border-slate-200 focus:border-indigo-400 focus:outline-none py-0.5 text-xs"
                  />
                </label>
                {draft.audioDurationSeconds > 0 && (
                  <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                    {isKm ? 'រយៈពេលសំឡេង៖' : 'Audio:'} {formatHms(draft.audioDurationSeconds)}
                  </span>
                )}
              </div>
            </header>

            {/* Part 1: Real-Time Live Transcript inside A4 Document */}
            <section aria-label={isKm ? 'អត្ថបទសំឡេងផ្ទាល់' : 'Live Transcript'} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  {isKm ? '១. អត្ថបទសំឡេងផ្ទាល់ (Live Transcript)' : '1. Live Speech Transcript'}
                </h4>
                {draft.transcript.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleCopyText(draft.transcript, 'transcript')}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-slate-500 hover:text-indigo-600 hover:bg-slate-100 transition"
                  >
                    {copiedTranscript ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedTranscript ? (isKm ? 'បានចម្លង' : 'Copied') : isKm ? 'ចម្លង' : 'Copy'}</span>
                  </button>
                )}
              </div>

              {voiceRecording ? (
                <div
                  ref={liveTranscriptBoxRef}
                  data-testid="live-transcript-stream"
                  className="min-h-[96px] max-h-52 overflow-y-auto rounded-lg border border-indigo-200/80 bg-indigo-50/25 p-3 text-sm leading-relaxed text-slate-800 whitespace-pre-wrap"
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
                        : 'Listening... speak in Khmer or English and words will appear here immediately.'}
                    </span>
                  )}
                </div>
              ) : (
                <textarea
                  rows={4}
                  value={draft.transcript}
                  onChange={(e) => onUpdateDraft({ transcript: e.target.value })}
                  aria-label={isKm ? 'ខ្លឹមសារអត្ថបទសំឡេង' : 'Speech transcript text'}
                  placeholder={
                    isKm
                      ? 'ចុច "ចាប់ផ្តើមថតសំឡេង" ដើម្បីបំប្លែងការនិយាយទៅជាអក្សរផ្ទាល់ ឬវាយបញ្ចូលកំណត់ត្រាប្រជុំនៅទីនេះ...'
                      : 'Click "Start Recording" for real-time speech-to-text, upload an audio file, or type/paste meeting notes here...'
                  }
                  className="w-full min-h-[96px] rounded-lg border border-slate-200 bg-slate-50/60 focus:bg-white p-3 text-sm leading-relaxed text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 resize-y"
                />
              )}
            </section>

            {/* Part 2: Separate AI Meeting Report Section */}
            <section
              data-testid="voice-meeting-report-section"
              aria-label={isKm ? 'របាយការណ៍ប្រជុំដោយ AI' : 'AI Meeting Report'}
              className="pt-4 border-t border-slate-200 space-y-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                    <Sparkles className="w-3 h-3" />
                    <span>{isKm ? '២. របាយការណ៍ប្រជុំ AI' : '2. AI Meeting Report'}</span>
                  </span>
                </div>

                {draft.reportMarkdown.trim().length > 0 && (
                  <div className="flex items-center gap-1.5">
                    {hasStructuredSections && (
                      <div className="inline-flex rounded-lg border border-slate-200 p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setReportViewMode('structured')}
                          className={`px-2 py-0.5 rounded-md font-semibold transition ${
                            reportViewMode === 'structured'
                              ? 'bg-indigo-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {isKm ? 'ទម្រង់សង្ខេប' : 'Structured'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setReportViewMode('full')}
                          className={`px-2 py-0.5 rounded-md font-semibold transition ${
                            reportViewMode === 'full'
                              ? 'bg-indigo-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {isKm ? 'អត្ថបទពេញ' : 'Full View'}
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleCopyText(draft.reportMarkdown, 'report')}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-slate-500 hover:text-indigo-600 hover:bg-slate-100 transition"
                    >
                      {copiedReport ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedReport ? (isKm ? 'បានចម្លង' : 'Copied') : isKm ? 'ចម្លង' : 'Copy'}</span>
                    </button>
                  </div>
                )}
              </div>

              {(voiceProcessing || running) && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-semibold text-indigo-800">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0 text-indigo-600" />
                  <span>
                    {voiceProgressText ||
                      (isKm
                        ? 'AI កំពុងវិភាគសំឡេង និងសង្ខេបចំណុចសំខាន់ សេចក្តីសម្រេច លទ្ធផល និងភារកិច្ច...'
                        : 'AI is analyzing the meeting to extract key points, decisions, results, and action items...')}
                  </span>
                </div>
              )}

              {draft.reportMarkdown.trim().length > 0 ? (
                reportViewMode === 'structured' && hasStructuredSections ? (
                  <div className="space-y-3.5">
                    {structuredReport.executiveSummary && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-1">
                        <h5 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                          {isKm ? 'សេចក្តីសង្ខេបប្រតិបត្តិ' : 'Executive Summary'}
                        </h5>
                        <p className="text-xs sm:text-[13px] text-slate-700 leading-relaxed whitespace-pre-line">
                          {structuredReport.executiveSummary}
                        </p>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <ReportSectionCard
                        icon={<Lightbulb className="w-3.5 h-3.5 text-amber-600" />}
                        title={isKm ? 'ចំណុចពិភាក្សាសំខាន់ៗ' : 'Key Discussion Points'}
                        items={structuredReport.keyDiscussionPoints}
                        emptyText={isKm ? 'មិនទាន់មានទិន្នន័យ' : 'None noted'}
                        accent="amber"
                      />
                      <ReportSectionCard
                        icon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                        title={isKm ? 'សេចក្តីសម្រេចសំខាន់ៗ' : 'Important Decisions'}
                        items={structuredReport.importantDecisions}
                        emptyText={isKm ? 'មិនទាន់មានទិន្នន័យ' : 'None noted'}
                        accent="emerald"
                      />
                      <ReportSectionCard
                        icon={<Target className="w-3.5 h-3.5 text-indigo-600" />}
                        title={isKm ? 'លទ្ធផលនៃកិច្ចប្រជុំ' : 'Meeting Results'}
                        items={structuredReport.meetingResults}
                        emptyText={isKm ? 'មិនទាន់មានទិន្នន័យ' : 'None noted'}
                        accent="indigo"
                      />
                      <ReportSectionCard
                        icon={<ClipboardList className="w-3.5 h-3.5 text-sky-600" />}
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
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  {[
                    {
                      icon: <Lightbulb className="w-3.5 h-3.5 text-amber-500" />,
                      label: isKm ? 'ចំណុចពិភាក្សាសំខាន់ៗ' : 'Key Discussion Points',
                    },
                    {
                      icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />,
                      label: isKm ? 'សេចក្តីសម្រេចសំខាន់ៗ' : 'Important Decisions',
                    },
                    {
                      icon: <Target className="w-3.5 h-3.5 text-indigo-500" />,
                      label: isKm ? 'លទ្ធផលនៃកិច្ចប្រជុំ' : 'Meeting Results',
                    },
                    {
                      icon: <ClipboardList className="w-3.5 h-3.5 text-sky-500" />,
                      label: isKm ? 'កិច្ចការបន្ត និងភារកិច្ច' : 'Action Items & Tasks',
                    },
                  ].map((box) => (
                    <div
                      key={box.label}
                      className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-3 py-2.5 flex items-center gap-2 text-slate-500"
                    >
                      {box.icon}
                      <span className="font-medium">{box.label}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </article>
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
        <p className="text-[11px] text-slate-400 italic">{emptyText}</p>
      )}
    </div>
  );
}
