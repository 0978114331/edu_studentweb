interface SpeechRecognitionResultAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionResultAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function isMediaRecorderSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function normalizeAudioMimeType(rawMime: string): string {
  const base = rawMime.split(';')[0].trim().toLowerCase();
  if (!base) return 'audio/webm';
  if (base === 'video/mp4' || base === 'audio/x-m4a' || base === 'audio/m4a') {
    return 'audio/mp4';
  }
  if (base === 'audio/mp3') return 'audio/mpeg';
  return base;
}

export function isMobileSpeechDevice(
  userAgent?: string,
  maxTouchPoints?: number
): boolean {
  const ua =
    userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const touchPts =
    maxTouchPoints ?? (typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0);

  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return true;
  }
  // iPadOS Safari desktop-mode detection
  if (touchPts > 1 && /Macintosh/i.test(ua)) {
    return true;
  }
  return false;
}

export function shouldUseServerAudioFallback(): boolean {
  // Prefer server-side AI audio transcription whenever MediaRecorder is supported
  // because it accurately transcribes Khmer, English, and mixed Khmer+English speech
  // across iOS, Android, and Desktop browsers.
  if (isMediaRecorderSupported()) {
    return true;
  }
  return !isSpeechRecognitionSupported();
}

export function formatSpeechErrorMessage(code: string, isKm: boolean): string {
  const inIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  switch (code) {
    case 'not-allowed':
    case 'PermissionDeniedError':
    case 'NotAllowedError':
      return isKm
        ? inIframe
          ? 'Browser ឬផ្ទាំង Preview កំពុងបិទសិទ្ធិមីក្រូហ្វូន — សូមបើកវេបសាយតាម Link ផ្ទាល់ ឬចុច Allow Microphone ក្នុងការកំណត់ Browser។'
          : 'សូមអនុញ្ញាតសិទ្ធិប្រើមីក្រូហ្វូន៖ ចុចរូបសោ ឬ aA នៅរបារខាងលើ Browser -> Microphone -> Allow។'
        : inIframe
          ? 'Microphone access is blocked inside this preview frame. Open the app directly in its own browser tab and allow microphone access.'
          : 'Please allow microphone access in your browser bar (Lock or aA -> Microphone -> Allow).';
    case 'service-not-allowed':
    case 'language-not-supported':
      return isKm
        ? 'ទូរសព្ទ ឬ Browser នេះមិនទាន់បើកមុខងារបំប្លែងសំឡេងផ្ទាល់សម្រាប់ភាសានេះទេ (សូមបើក Dictation ក្នុង Settings)។'
        : 'Speech dictation service is disabled or unsupported in this browser.';
    case 'audio-capture':
    case 'NotFoundError':
      return isKm
        ? 'រកមិនឃើញមីក្រូហ្វូននៅលើឧបករណ៍នេះទេ។'
        : 'No microphone was detected on this device.';
    case 'no-speech':
      return isKm
        ? 'មិនឮសំឡេងនិយាយទេ សូមសាកល្បងម្តងទៀត។'
        : 'No speech detected. Please speak closer to the microphone and try again.';
    case 'network':
      return isKm
        ? 'មានបញ្ហាបណ្តាញក្នុងការបំប្លែងសំឡេងទៅជាអក្សរ។'
        : 'Network issue during speech recognition. Please try again.';
    default:
      return isKm
        ? 'មិនអាចប្រើការនិយាយជាសំឡេងបានទេនៅពេលនេះ។'
        : 'Voice input could not be completed right now.';
  }
}

export function startSpeechDictation(options: {
  lang: 'km-KH' | 'en-US';
  isKm: boolean;
  onInterim?: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (message: string, rawCode?: string) => void;
  onEnd?: () => void;
}): () => void {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    options.onError?.(
      options.isKm
        ? 'កម្មវិធី Browser នេះមិនទាន់គាំទ្រការបំប្លែងសំឡេងជាអក្សរផ្ទាល់ទេ។'
        : 'Direct speech dictation is not supported in this browser.',
      'unsupported'
    );
    options.onEnd?.();
    return () => {};
  }

  const recognition = new Ctor();
  recognition.lang = options.lang;
  recognition.continuous = false;
  recognition.interimResults = true;

  let stopped = false;

  recognition.onresult = (event) => {
    let interim = '';
    const finalParts: string[] = [];

    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      const transcript = res?.[0]?.transcript?.trim() ?? '';
      if (!transcript) continue;
      if (res.isFinal) {
        finalParts.push(transcript);
      } else {
        interim = interim ? `${interim} ${transcript}` : transcript;
      }
    }

    if (interim) {
      options.onInterim?.(interim);
    }
    if (finalParts.length > 0) {
      options.onInterim?.('');
      options.onFinal(finalParts.join(' '));
    }
  };

  recognition.onerror = (event) => {
    if (event.error === 'aborted') return;
    options.onError?.(formatSpeechErrorMessage(event.error, options.isKm), event.error);
  };

  recognition.onend = () => {
    options.onInterim?.('');
    if (!stopped) {
      options.onEnd?.();
    }
  };

  try {
    recognition.start();
  } catch (err) {
    options.onError?.(
      err instanceof Error ? err.message : formatSpeechErrorMessage('unknown', options.isKm),
      'start-failed'
    );
    options.onEnd?.();
  }

  return () => {
    stopped = true;
    try {
      recognition.stop();
    } catch {
      try {
        recognition.abort();
      } catch {
        // Ignore cleanup errors
      }
    }
    options.onInterim?.('');
    options.onEnd?.();
  };
}

export function startLiveSpeechStream(options: {
  lang: 'km-KH' | 'en-US' | 'bilingual';
  isKm: boolean;
  onInterim?: (text: string) => void;
  onFinalChunk: (text: string) => void;
  onStatusChange?: (listening: boolean) => void;
  onUnsupportedOrError?: (code: string) => void;
}): () => void {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    options.onUnsupportedOrError?.('unsupported');
    options.onStatusChange?.(false);
    return () => {};
  }

  let stopped = false;
  let restartTimer: number | null = null;
  let activeRecognition: SpeechRecognitionInstance | null = null;

  const targetLang: 'km-KH' | 'en-US' =
    options.lang === 'bilingual'
      ? options.isKm
        ? 'km-KH'
        : 'en-US'
      : options.lang;

  const startSession = () => {
    if (stopped) return;
    const recognition = new Ctor();
    activeRecognition = recognition;
    recognition.lang = targetLang;
    recognition.continuous = true;
    recognition.interimResults = true;

    let highestFinalIdx = -1;

    recognition.onresult = (event) => {
      if (stopped) return;
      let interim = '';
      const newFinals: string[] = [];

      for (let i = Math.max(0, event.resultIndex); i < event.results.length; i += 1) {
        const res = event.results[i];
        const piece = res?.[0]?.transcript?.trim() ?? '';
        if (!piece) continue;
        if (res.isFinal) {
          if (i > highestFinalIdx) {
            highestFinalIdx = i;
            newFinals.push(piece);
          }
        } else {
          interim = interim ? `${interim} ${piece}` : piece;
        }
      }

      options.onInterim?.(interim);
      if (newFinals.length > 0) {
        options.onInterim?.('');
        options.onFinalChunk(newFinals.join(' '));
      }
    };

    recognition.onerror = (event) => {
      if (stopped) return;
      if (event.error === 'no-speech' || event.error === 'aborted') {
        return;
      }
      if (
        event.error === 'not-allowed' ||
        event.error === 'service-not-allowed' ||
        event.error === 'audio-capture'
      ) {
        stopped = true;
        options.onStatusChange?.(false);
      }
      options.onUnsupportedOrError?.(event.error);
    };

    recognition.onend = () => {
      options.onInterim?.('');
      if (stopped) {
        options.onStatusChange?.(false);
        return;
      }
      if (restartTimer) window.clearTimeout(restartTimer);
      restartTimer = window.setTimeout(() => {
        if (!stopped) startSession();
      }, 180);
    };

    try {
      recognition.start();
      options.onStatusChange?.(true);
    } catch {
      options.onStatusChange?.(false);
      options.onUnsupportedOrError?.('start-failed');
    }
  };

  startSession();

  return () => {
    stopped = true;
    if (restartTimer) {
      window.clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (activeRecognition) {
      try {
        activeRecognition.stop();
      } catch {
        try {
          activeRecognition.abort();
        } catch {
          // ignore
        }
      }
      activeRecognition = null;
    }
    options.onInterim?.('');
    options.onStatusChange?.(false);
  };
}

export async function startAudioClipRecorder(options: {
  isKm: boolean;
  onRecorded: (audioBase64: string, mimeType: string) => void;
  onError: (message: string) => void;
}): Promise<() => void> {
  if (!isMediaRecorderSupported()) {
    options.onError(
      options.isKm
        ? 'Browser នេះមិនគាំទ្រការថតសំឡេងទេ (សូមប្រើ Safari ឬ Chrome ជំនាន់ថ្មី)។'
        : 'Audio recording is not supported in this browser.'
    );
    return () => {};
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const preferredMime = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg',
    ].find((m) => MediaRecorder.isTypeSupported(m));
    const recorder = preferredMime
      ? new MediaRecorder(stream, { mimeType: preferredMime })
      : new MediaRecorder(stream);

    const chunks: BlobPart[] = [];
    const rawMimeType = recorder.mimeType || preferredMime || 'audio/webm';
    const mimeType = normalizeAudioMimeType(rawMimeType);

    recorder.ondataavailable = (evt) => {
      if (evt.data && evt.data.size > 0) {
        chunks.push(evt.data);
      }
    };

    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: mimeType });
      if (blob.size < 400) {
        options.onError(formatSpeechErrorMessage('no-speech', options.isKm));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const res = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = res.indexOf(',');
        const base64 = commaIdx >= 0 ? res.slice(commaIdx + 1) : res;
        if (base64) {
          options.onRecorded(base64, mimeType);
        } else {
          options.onError(formatSpeechErrorMessage('unknown', options.isKm));
        }
      };
      reader.onerror = () => {
        options.onError(formatSpeechErrorMessage('unknown', options.isKm));
      };
      reader.readAsDataURL(blob);
    };

    recorder.start(250);
    return () => {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      } else {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  } catch (err) {
    const name = err instanceof DOMException ? err.name : 'not-allowed';
    options.onError(formatSpeechErrorMessage(name, options.isKm));
    return () => {};
  }
}
