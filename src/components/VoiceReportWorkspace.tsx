import { useEffect, useRef, useState } from 'react';
import {
  FileAudio,
  FileText,
  Loader2,
  Mic,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react';

export type VoiceReportOutputMode = 'report' | 'summary' | 'transcript';

interface VoiceReportWorkspaceProps {
  isKm: boolean;
  outputMode: VoiceReportOutputMode;
  onChangeOutputMode: (mode: VoiceReportOutputMode) => void;
  voiceRecording: boolean;
  voiceSeconds: number;
  voiceProcessing: boolean;
  voiceProgressText: string | null;
  running: boolean;
  micStream: MediaStream | null;
  onToggleRecord: () => void;
  onSelectAudioClick: () => void;
  onAudioFilesDropped: (files: File[]) => void;
  onRunQuickPrompt: (prompt: string) => void;
}

const BAR_COUNT = 22;
const IDLE_BARS = [
  16, 22, 34, 24, 42, 30, 52, 38, 62, 46, 56, 40, 64, 44, 50, 32, 44, 28, 36, 24, 20, 14,
];

export default function VoiceReportWorkspace({
  isKm,
  outputMode,
  onChangeOutputMode,
  voiceRecording,
  voiceSeconds,
  voiceProcessing,
  voiceProgressText,
  running,
  micStream,
  onToggleRecord,
  onSelectAudioClick,
  onAudioFilesDropped,
  onRunQuickPrompt,
}: VoiceReportWorkspaceProps) {
  const [dropActive, setDropActive] = useState(false);
  const [levels, setLevels] = useState<number[]>(IDLE_BARS);
  const animFrameRef = useRef<number | null>(null);

  // Real-time Web Audio level meter when microphone is actively recording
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
        const binIdx = Math.min(data.length - 1, Math.floor((i / BAR_COUNT) * (data.length * 0.7)));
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

  const formattedTimer = `${String(Math.floor(voiceSeconds / 60)).padStart(2, '0')}:${String(
    voiceSeconds % 60
  ).padStart(2, '0')}`;

  const modeOptions: Array<{
    id: VoiceReportOutputMode;
    labelKm: string;
    labelEn: string;
  }> = [
    { id: 'report', labelKm: 'របាយការណ៍ប្រជុំ', labelEn: 'Meeting Report' },
    { id: 'summary', labelKm: 'សង្ខេបខ្លី', labelEn: 'Quick Summary' },
    { id: 'transcript', labelKm: 'អត្ថបទពេញ', labelEn: 'Transcript Only' },
  ];

  const starters = isKm
    ? [
        'សង្ខេបកិច្ចប្រជុំប្រចាំសប្តាហ៍ និងកំណត់កិច្ចការបន្តសម្រាប់ក្រុមការងារ',
        'រៀបចំរបាយការណ៍ផ្លូវការជាភាសាខ្មែររលូន និងតារាងសកម្មភាពការងារ',
        'បំប្លែងកំណត់ត្រាសំឡេងភាសាអង់គ្លេស ទៅជារបាយការណ៍អង់គ្លេស + បកប្រែខ្មែរ',
      ]
    : [
        'Summarize weekly team meeting with key decisions & action items',
        'Turn rough meeting notes into an executive bilingual report',
        'Convert lecture audio notes into structured study takeaways',
      ];

  const busy = running || voiceProcessing;

  return (
    <div
      data-testid="voice-report-workspace"
      className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch"
    >
      {/* Left 7 Columns: Live Recorder + Audio File Dropzone */}
      <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col justify-between gap-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              {isKm ? 'ស្ទូឌីយោថត និងបញ្ចូលសំឡេងប្រជុំ' : 'Meeting Voice Capture'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isKm
                ? 'សំឡេងពីចម្ងាយ · ខ្មែរ និងអង់គ្លេស'
                : 'Distant speech · Khmer & English'}
            </p>
          </div>

          {/* Output Mode Segmented Switch */}
          <div
            role="tablist"
            aria-label={isKm ? 'ទម្រង់លទ្ធផល' : 'Output format'}
            className="inline-flex items-center self-start sm:self-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-1 shrink-0"
          >
            {modeOptions.map((opt) => {
              const active = outputMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`voice-mode-${opt.id}`}
                  onClick={() => onChangeOutputMode(opt.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-brand-600 dark:text-brand-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {isKm ? opt.labelKm : opt.labelEn}
                </button>
              );
            })}
          </div>
        </div>

        {/* Clean Mic Recorder Stage */}
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 sm:p-4 flex flex-col items-center text-center gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`grid place-items-center w-11 h-11 rounded-2xl transition-colors ${
                voiceRecording
                  ? 'bg-rose-600 text-white'
                  : voiceProcessing
                    ? 'bg-brand-600 text-white'
                    : 'bg-brand-600/10 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400'
              }`}
            >
              {voiceProcessing ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : voiceRecording ? (
                <Square className="w-4 h-4 fill-current" />
              ) : (
                <Mic className="w-5 h-5" />
              )}
            </div>
            <div className="text-left">
              <div
                data-testid="voice-timer"
                className="text-2xl font-extrabold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white"
              >
                {formattedTimer}
              </div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {voiceProcessing
                  ? voiceProgressText || (isKm ? 'កំពុងវិភាគសំឡេង...' : 'Processing audio...')
                  : voiceRecording
                    ? isKm
                      ? 'កំពុងថតសំឡេងប្រជុំ...'
                      : 'Recording meeting audio...'
                    : isKm
                      ? 'ត្រៀមថតសំឡេងប្រជុំ'
                      : 'Ready to record'}
              </div>
            </div>
          </div>

          {/* Real-time Waveform Visualizer */}
          <div
            aria-hidden="true"
            className="w-full max-w-md h-8 flex items-center justify-center gap-1 px-2"
          >
            {levels.map((pct, idx) => (
              <span
                key={idx}
                className={`w-1.5 rounded-full transition-all duration-100 ${
                  voiceRecording
                    ? 'bg-rose-500 dark:bg-rose-400'
                    : voiceProcessing
                      ? 'bg-brand-500 animate-pulse'
                      : 'bg-slate-300 dark:bg-slate-700'
                }`}
                style={{ height: `${Math.round((pct / 100) * 28)}px` }}
              />
            ))}
          </div>

          <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
                  <span>{isKm ? 'បញ្ឈប់ និងបង្កើតរបាយការណ៍' : 'Stop & Generate'}</span>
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
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:border-brand-500/70 transition whitespace-nowrap disabled:opacity-50"
            >
              <Upload className="w-4 h-4 text-brand-600 dark:text-brand-400" />
              <span>{isKm ? 'Upload ឯកសារសំឡេង' : 'Upload Audio File'}</span>
            </button>
          </div>
        </div>

        {/* Drag & Drop Audio Upload Footer */}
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
          className={`rounded-xl border border-dashed px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition ${
            dropActive
              ? 'border-brand-500 bg-brand-50/70 dark:bg-brand-950/30'
              : 'border-slate-300 dark:border-slate-700 hover:border-brand-400'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <FileAudio className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" />
            <span className="text-xs text-slate-600 dark:text-slate-300 truncate">
              {isKm
                ? 'អាចអូសទម្លាក់ឯកសារសំឡេងចូលទីនេះ (MP3, WAV, M4A, WEBM)'
                : 'Drag & drop audio files here (MP3, WAV, M4A, WEBM)'}
            </span>
          </div>
          <span className="text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
            ≤ 60 MB
          </span>
        </div>
      </div>

      {/* Right 5 Columns: Templates, Text Notes & Export Overview */}
      <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col justify-between gap-3.5">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {isKm ? 'គំរូរហ័សសម្រាប់សរសេររបាយការណ៍' : 'Quick Report Templates'}
            </h3>
            <span className="text-xs font-medium text-slate-400">
              {isKm ? '១-ចុច' : '1-Click'}
            </span>
          </div>

          <div className="space-y-2">
            {starters.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={busy}
                onClick={() => onRunQuickPrompt(prompt)}
                className="w-full min-h-[42px] text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 hover:border-brand-500/60 hover:bg-brand-50/40 dark:hover:bg-brand-950/25 px-3 py-2.5 text-xs text-slate-700 dark:text-slate-200 transition flex items-start gap-2 disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4 text-brand-500 shrink-0 mt-0.5" />
                <span className="leading-snug">{prompt}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Clean Unboxed Workflow & Export Note */}
        <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200">
            <FileText className="w-4 h-4 text-brand-500 shrink-0" />
            <span>
              {isKm
                ? 'រៀបចំឯកសារផ្លូវការ និងទាញយកភ្លាមៗ'
                : 'Formal Document Formatting & Instant Export'}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {isKm
              ? 'បង្កើតចំណងជើង សង្ខេបប្រតិបត្តិ ចំណុចសំខាន់ សេចក្តីសម្រេច និងកិច្ចការបន្ត រួចទាញយកជា Word (.doc) ឬ PDF ដោយផ្ទាល់។'
              : 'Outputs Title, Executive Summary, Key Discussion Points, Decisions & Action Items — ready to export as Word (.doc) or PDF.'}
          </p>
        </div>
      </div>
    </div>
  );
}
