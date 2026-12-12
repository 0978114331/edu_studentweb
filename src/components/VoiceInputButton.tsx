import { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, MicOff } from 'lucide-react';
import { transcribeVoiceAudio } from '@/lib/aiClient';
import {
  isMediaRecorderSupported,
  shouldUseServerAudioFallback,
  startAudioClipRecorder,
  startSpeechDictation,
} from '@/lib/speechRecognition';

export default function VoiceInputButton({
  disabled,
  isKm,
  onAppendTranscript,
  onError,
}: {
  disabled?: boolean;
  isKm: boolean;
  onAppendTranscript: (text: string) => void;
  onError?: (message: string) => void;
}) {
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [interimText, setInterimText] = useState('');
  const stopRef = useRef<(() => void) | null>(null);

  const cancelledRef = useRef(false);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      stopRef.current?.();
      stopRef.current = null;
    };
  }, []);

  async function startClipMode() {
    cancelledRef.current = false;
    setListening(true);
    setInterimText(
      isKm ? 'កំពុងស្តាប់ (ខ្មែរ / EN)... ចុចឈប់' : 'Listening (ខ្មែរ / EN)... tap to stop'
    );
    const stopRec = await startAudioClipRecorder({
      isKm,
      onRecorded: async (audioBase64, mimeType) => {
        setListening(false);
        setInterimText('');
        setTranscribing(true);
        try {
          const result = await transcribeVoiceAudio({
            audioBase64,
            mimeType,
            lang: isKm ? 'km' : 'en',
          });
          if (result.text.trim()) {
            onAppendTranscript(result.text.trim());
          } else {
            onError?.(
              isKm
                ? 'មិនឮសំឡេងនិយាយច្បាស់ទេ សូមសាកល្បងម្តងទៀត។'
                : 'No clear speech was detected. Please try again.'
            );
          }
        } catch (err) {
          onError?.(
            err instanceof Error
              ? err.message
              : isKm
                ? 'ការបំប្លែងសំឡេងមានបញ្ហា។'
                : 'Audio transcription failed.'
          );
        } finally {
          setTranscribing(false);
          stopRef.current = null;
        }
      },
      onError: (msg) => {
        setListening(false);
        setInterimText('');
        stopRef.current = null;
        onError?.(msg);
      },
    });
    if (cancelledRef.current) {
      stopRec();
      stopRef.current = null;
      return;
    }
    stopRef.current = stopRec;
  }

  function toggleVoice() {
    if (disabled || transcribing) return;

    if (listening) {
      cancelledRef.current = true;
      stopRef.current?.();
      stopRef.current = null;
      setListening(false);
      setInterimText('');
      return;
    }

    if (shouldUseServerAudioFallback() && isMediaRecorderSupported()) {
      void startClipMode();
      return;
    }

    setListening(true);
    setInterimText('');
    stopRef.current = startSpeechDictation({
      lang: isKm ? 'km-KH' : 'en-US',
      isKm,
      onInterim: (text) => setInterimText(text),
      onFinal: (text) => {
        if (text.trim()) {
          onAppendTranscript(text.trim());
        }
      },
      onError: (msg, rawCode) => {
        setListening(false);
        setInterimText('');
        stopRef.current = null;
        // Automatically fall back to MediaRecorder + AI audio transcription when Web Speech blocks km-KH
        if (
          (rawCode === 'service-not-allowed' ||
            rawCode === 'language-not-supported' ||
            rawCode === 'unsupported') &&
          isMediaRecorderSupported()
        ) {
          void startClipMode();
          return;
        }
        onError?.(msg);
      },
      onEnd: () => {
        stopRef.current = null;
        setListening(false);
        setInterimText('');
      },
    });
  }

  return (
    <div className="relative inline-flex items-center">
      <button
        type="button"
        disabled={disabled || transcribing}
        onClick={toggleVoice}
        title={
          transcribing
            ? isKm
              ? 'កំពុងបំប្លែងសំឡេងជាអក្សរ...'
              : 'Transcribing voice...'
            : listening
              ? isKm
                ? 'ចុចដើម្បីបញ្ឈប់ការនិយាយ'
                : 'Click to stop voice input'
              : isKm
                ? 'និយាយជាសំឡេង (ខ្មែរ / English)'
                : 'Voice input (speak your message)'
        }
        aria-label={
          transcribing
            ? isKm
              ? 'កំពុងបំប្លែងសំឡេង'
              : 'Transcribing voice'
            : listening
              ? isKm
                ? 'បញ្ឈប់ការនិយាយជាសំឡេង'
                : 'Stop voice input'
              : isKm
                ? 'និយាយជាសំឡេង'
                : 'Voice input'
        }
        aria-pressed={listening}
        className={`grid place-items-center w-9 h-9 rounded-full transition-all shrink-0 ${
          listening
            ? 'bg-rose-500 text-white shadow-sm ring-4 ring-rose-500/25 animate-pulse'
            : transcribing
              ? 'bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-400'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40'
        }`}
      >
        {transcribing ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : listening ? (
          <MicOff className="w-4 h-4" />
        ) : (
          <Mic className="w-4 h-4" />
        )}
      </button>

      {(listening || transcribing) && (
        <span className="ml-1.5 inline-flex items-center gap-1.5 rounded-full bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-2.5 py-0.5 text-[11px] font-medium text-rose-600 dark:text-rose-300 max-w-[190px] truncate">
          <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-ping shrink-0" />
          <span className="truncate">
            {transcribing
              ? isKm
                ? 'កំពុងបំប្លែងសំឡេង...'
                : 'Transcribing...'
              : interimText || (isKm ? 'កំពុងស្តាប់...' : 'Listening...')}
          </span>
        </span>
      )}
    </div>
  );
}
