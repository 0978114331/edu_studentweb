import {
  downsampleToMono16k,
  encodeMonoPcmWav,
  normalizeQuietAudioSamples,
  TARGET_VOICE_SAMPLE_RATE,
} from './audioChunker';

export const LIVE_CHUNK_INTERVAL_MS = 3200;
export const LIVE_SILENCE_RMS_MIN = 0.0018;
export const LIVE_VAD_SPEECH_RMS = 0.0035;
export const LIVE_VAD_SILENCE_FLUSH_MS = 600;
export const LIVE_VAD_MIN_SPEECH_DURATION_SEC = 0.55;

/**
 * Computes RMS amplitude [0..1] of a Float32 PCM buffer.
 */
export function computeFloat32Rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i];
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / samples.length);
}

/**
 * Pure VAD helper deciding when a captured speech segment has paused long enough
 * to flush immediately for responsive live mobile dictation.
 */
export function shouldFlushOnSilencePause(params: {
  heardSpeech: boolean;
  bufferedDurationSec: number;
  silenceDurationMs: number;
  minDurationSec?: number;
  silenceFlushMs?: number;
}): boolean {
  const {
    heardSpeech,
    bufferedDurationSec,
    silenceDurationMs,
    minDurationSec = LIVE_VAD_MIN_SPEECH_DURATION_SEC,
    silenceFlushMs = LIVE_VAD_SILENCE_FLUSH_MS,
  } = params;
  return heardSpeech && bufferedDurationSec >= minDurationSec && silenceDurationMs >= silenceFlushMs;
}

/**
 * Creates or unlocks a shared AudioContext synchronously inside a user tap/click handler
 * so iOS Safari and Android mobile WebKit do not suspend Web Audio capture after `await getUserMedia`.
 */
export function createUnlockedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  try {
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    // 1-sample silent buffer unlocks iOS WebKit audio processing inside click gesture
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
    return ctx;
  } catch {
    return null;
  }
}

/**
 * Concatenates buffered Float32 audio blocks and encodes a compact 16kHz mono WAV Blob
 * suitable for fast (<2s) cross-device speech transcription.
 * Returns null if the segment is too short (<0.4s) or purely silent.
 */
export function buildLiveWavChunkFromFrames(params: {
  frames: Float32Array[];
  sampleRate: number;
  minRms?: number;
  minDurationSec?: number;
}): { blob: Blob; rms: number; durationSec: number } | null {
  const {
    frames,
    sampleRate,
    minRms = LIVE_SILENCE_RMS_MIN,
    minDurationSec = 0.4,
  } = params;

  if (frames.length === 0 || sampleRate <= 0) return null;

  let totalSamples = 0;
  for (const f of frames) totalSamples += f.length;
  const durationSec = totalSamples / sampleRate;
  if (totalSamples === 0 || durationSec < minDurationSec) {
    return null;
  }

  const merged = new Float32Array(totalSamples);
  let offset = 0;
  for (const f of frames) {
    merged.set(f, offset);
    offset += f.length;
  }

  const rms = computeFloat32Rms(merged);
  if (rms < minRms) {
    return null;
  }

  const pcm16k = downsampleToMono16k([merged], sampleRate, TARGET_VOICE_SAMPLE_RATE);
  const boosted = normalizeQuietAudioSamples(pcm16k);
  const wavBytes = encodeMonoPcmWav(boosted, TARGET_VOICE_SAMPLE_RATE);
  const blob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
  return { blob, rms, durationSec };
}

export interface LivePcmCaptureHandle {
  stop: () => Promise<Blob | null>;
  analyser: AnalyserNode | null;
}

/**
 * Captures live mono PCM frames from an active MediaStream using ONE shared AudioContext & AnalyserNode
 * (avoiding iOS Safari's dual-AudioContext / dual-MediaStreamSource stall) and periodically or on
 * speech pauses emits compact WAV audio Blobs whenever speech is heard.
 */
export function startLivePcmChunkCapture(options: {
  stream: MediaStream;
  audioContext?: AudioContext | null;
  intervalMs?: number;
  onChunkReady: (blob: Blob) => void;
}): LivePcmCaptureHandle {
  const intervalMs = options.intervalMs ?? LIVE_CHUNK_INTERVAL_MS;
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  const ctx = options.audioContext ?? (AudioCtx ? new AudioCtx() : null);
  if (!ctx) {
    return {
      stop: async () => null,
      analyser: null,
    };
  }

  const source = ctx.createMediaStreamSource(options.stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.65;

  const processor = ctx.createScriptProcessor(2048, 1, 1);
  // Keep a silent gain sink so ScriptProcessorNode fires on all browsers without audio echo
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;

  let bufferedFrames: Float32Array[] = [];
  let bufferedSamples = 0;
  let heardSpeech = false;
  let lastSpeechAt = 0;
  let closed = false;

  const flush = (): Blob | null => {
    const framesToFlush = bufferedFrames;
    bufferedFrames = [];
    bufferedSamples = 0;
    heardSpeech = false;
    lastSpeechAt = 0;
    const built = buildLiveWavChunkFromFrames({
      frames: framesToFlush,
      sampleRate: ctx.sampleRate || 48000,
    });
    return built ? built.blob : null;
  };

  processor.onaudioprocess = (event) => {
    if (closed) return;
    const channelData = event.inputBuffer.getChannelData(0);
    if (!channelData || channelData.length === 0) return;

    const copy = new Float32Array(channelData);
    bufferedFrames.push(copy);
    bufferedSamples += copy.length;

    const blockRms = computeFloat32Rms(copy);
    const now = Date.now();
    if (blockRms >= LIVE_VAD_SPEECH_RMS) {
      heardSpeech = true;
      lastSpeechAt = now;
    } else if (
      lastSpeechAt > 0 &&
      shouldFlushOnSilencePause({
        heardSpeech,
        bufferedDurationSec: bufferedSamples / (ctx.sampleRate || 48000),
        silenceDurationMs: now - lastSpeechAt,
      })
    ) {
      const blob = flush();
      if (blob) {
        options.onChunkReady(blob);
      }
    }
  };

  source.connect(analyser);
  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(ctx.destination);

  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }

  const timer = window.setInterval(() => {
    if (closed) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const blob = flush();
    if (blob) {
      options.onChunkReady(blob);
    }
  }, intervalMs);

  const stop = async () => {
    if (closed) return null;
    closed = true;
    window.clearInterval(timer);
    const tail = flush();
    try {
      processor.disconnect();
      analyser.disconnect();
      source.disconnect();
      silentGain.disconnect();
    } catch {
      // ignore disconnect errors
    }
    await ctx.close().catch(() => {});
    return tail;
  };

  return { stop, analyser };
}
