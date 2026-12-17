import {
  downsampleToMono16k,
  encodeMonoPcmWav,
  normalizeQuietAudioSamples,
  TARGET_VOICE_SAMPLE_RATE,
} from './audioChunker';

export const LIVE_CHUNK_INTERVAL_MS = 4200;
export const LIVE_SILENCE_RMS_MIN = 0.008;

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

/**
 * Captures live mono PCM frames from an active MediaStream and periodically emits
 * compact WAV audio Blobs whenever speech was heard, working reliably across iOS Safari,
 * Android Chrome, and Desktop browsers.
 */
export function startLivePcmChunkCapture(options: {
  stream: MediaStream;
  intervalMs?: number;
  onChunkReady: (blob: Blob) => void;
}): () => Promise<Blob | null> {
  const intervalMs = options.intervalMs ?? LIVE_CHUNK_INTERVAL_MS;
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    return async () => null;
  }

  const ctx = new AudioCtx();
  const source = ctx.createMediaStreamSource(options.stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  // Keep a silent gain sink so ScriptProcessorNode fires on all browsers without audio echo
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;

  let bufferedFrames: Float32Array[] = [];
  let closed = false;

  processor.onaudioprocess = (event) => {
    if (closed) return;
    const channelData = event.inputBuffer.getChannelData(0);
    if (channelData && channelData.length > 0) {
      bufferedFrames.push(new Float32Array(channelData));
    }
  };

  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(ctx.destination);

  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }

  const flush = (): Blob | null => {
    const framesToFlush = bufferedFrames;
    bufferedFrames = [];
    const built = buildLiveWavChunkFromFrames({
      frames: framesToFlush,
      sampleRate: ctx.sampleRate || 48000,
    });
    return built ? built.blob : null;
  };

  const timer = window.setInterval(() => {
    if (closed) return;
    const blob = flush();
    if (blob) {
      options.onChunkReady(blob);
    }
  }, intervalMs);

  return async () => {
    if (closed) return null;
    closed = true;
    window.clearInterval(timer);
    const tail = flush();
    try {
      processor.disconnect();
      source.disconnect();
      silentGain.disconnect();
    } catch {
      // ignore disconnect errors
    }
    await ctx.close().catch(() => {});
    return tail;
  };
}
