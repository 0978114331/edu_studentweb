import { cleanBilingualTranscript } from './transcriptClean';

export const LIVE_PCM_SAMPLE_RATE = 16000;

export interface AudioFocusFrameResult {
  samples: Float32Array;
  rawRms: number;
  outputRms: number;
  isPrimarySpeech: boolean;
  appliedGain: number;
}

/**
 * Real-time mono audio DSP focused on capturing the loudest primary speaker in
 * noisy / multi-speaker rooms across mobile phones and desktop microphones:
 *   1) ~95 Hz high-pass filter removes AC hum, fan rumble, wind, and desk thuds.
 *   2) Fast-attack / slow-decay dominant speaker envelope locks onto the loudest active voice.
 *   3) Soft downward expander (~16 dB attenuation) suppresses distant background chatter.
 *   4) Smooth AGC + soft limiter keeps quiet mics clear without digital clipping.
 */
export class PrimarySpeakerFocusProcessor {
  private readonly alphaHp: number;
  private prevIn = 0;
  private prevOut = 0;
  private primaryPeakRms = 0.012;
  private ambientFloorRms = 0.002;
  private smoothedGain = 1.0;

  constructor(sampleRate = 48000, highPassHz = 95) {
    const safeRate = Math.max(8000, sampleRate || 48000);
    const rc = 1 / (2 * Math.PI * highPassHz);
    const dt = 1 / safeRate;
    this.alphaHp = rc / (rc + dt);
  }

  processFrame(input: Float32Array): AudioFocusFrameResult {
    const n = input.length;
    if (n === 0) {
      return {
        samples: new Float32Array(0),
        rawRms: 0,
        outputRms: 0,
        isPrimarySpeech: false,
        appliedGain: 1,
      };
    }

    const filtered = new Float32Array(n);
    let rawSq = 0;
    let filtSq = 0;
    let xPrev = this.prevIn;
    let yPrev = this.prevOut;
    const a = this.alphaHp;

    for (let i = 0; i < n; i += 1) {
      const x = input[i];
      rawSq += x * x;
      const y = a * (yPrev + x - xPrev);
      filtered[i] = y;
      filtSq += y * y;
      xPrev = x;
      yPrev = y;
    }

    this.prevIn = xPrev;
    this.prevOut = yPrev;

    const rawRms = Math.sqrt(rawSq / n);
    const filtRms = Math.sqrt(filtSq / n);

    // Track dominant speaker peak (fast attack ~150ms, slow ~2s decay)
    if (filtRms > this.primaryPeakRms) {
      this.primaryPeakRms = this.primaryPeakRms * 0.6 + filtRms * 0.4;
    } else {
      this.primaryPeakRms = Math.max(0.008, this.primaryPeakRms * 0.985 + filtRms * 0.015);
    }

    // Track ambient room floor only during quieter periods
    if (filtRms < this.primaryPeakRms * 0.35) {
      this.ambientFloorRms = this.ambientFloorRms * 0.94 + filtRms * 0.06;
    } else {
      this.ambientFloorRms = this.ambientFloorRms * 0.996 + filtRms * 0.004;
    }
    this.ambientFloorRms = Math.min(0.025, Math.max(0.0005, this.ambientFloorRms));

    // Decide whether this block belongs to the primary foreground speaker
    const gateThreshold = Math.max(
      0.002,
      this.ambientFloorRms * 1.45,
      this.primaryPeakRms * 0.24
    );
    const isPrimarySpeech = filtRms >= gateThreshold;

    let targetGain: number;
    if (isPrimarySpeech) {
      // Gentle AGC normalize toward clear speech RMS (~0.16)
      targetGain = filtRms > 0.0001 ? Math.min(3.0, Math.max(0.85, 0.16 / filtRms)) : 1.0;
    } else {
      // Soft downward expansion (~ -16 dB) to push distant side-talk into background
      targetGain = 0.16;
    }

    // Smooth gain ramp avoids audible pumping/clicks while locking fast onto dominant speech
    const rampAlpha = targetGain > this.smoothedGain ? 0.48 : 0.38;
    const prevGain = this.smoothedGain;
    const nextGain = prevGain + (targetGain - prevGain) * rampAlpha;
    this.smoothedGain = nextGain;

    let outSq = 0;
    const out = new Float32Array(n);
    const invN = 1 / n;
    for (let i = 0; i < n; i += 1) {
      const g = prevGain + (nextGain - prevGain) * (i * invN);
      let s = filtered[i] * g;
      // Soft limiter prevents harsh clipping on sudden claps or close-mic plosives
      if (Math.abs(s) > 0.85) {
        s = Math.tanh(s);
      }
      out[i] = s;
      outSq += s * s;
    }

    return {
      samples: out,
      rawRms,
      outputRms: Math.sqrt(outSq / n),
      isPrimarySpeech,
      appliedGain: nextGain,
    };
  }
}

/**
 * Linear-interpolation resampler converting Float32 mono audio at `sourceRate`
 * directly to signed 16-bit PCM little-endian at 16kHz (`Int16Array`).
 */
export function downsampleFloat32ToInt16Pcm16k(
  samples: Float32Array,
  sourceRate: number,
  targetRate = LIVE_PCM_SAMPLE_RATE
): Int16Array {
  if (samples.length === 0) return new Int16Array(0);
  const safeSrc = sourceRate > 0 ? sourceRate : targetRate;
  const ratio = safeSrc / targetRate;
  const outLength = Math.max(1, Math.round(samples.length / ratio));
  const pcm = new Int16Array(outLength);

  for (let i = 0; i < outLength; i += 1) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = samples[Math.min(idx, samples.length - 1)];
    const s1 = samples[Math.min(idx + 1, samples.length - 1)];
    const interp = s0 + (s1 - s0) * frac;
    const clamped = Math.max(-1, Math.min(1, interp));
    pcm[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return pcm;
}

/**
 * Encodes an Int16Array (little-endian PCM16) to standard Base64 in both browser and Node.
 */
export function int16ArrayToBase64(pcm: Int16Array): string {
  if (pcm.length === 0) return '';
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Appends a live transcription delta/chunk cleanly while preserving natural spacing
 * between English words and keeping Khmer script clean.
 */
export function appendLiveTranscriptSegment(
  current: string,
  incomingRaw: string,
  options?: { isDelta?: boolean }
): string {
  if (!incomingRaw) return current;
  const hasLeadingSpace = /^\s/.test(incomingRaw);
  const trimmedIncoming = incomingRaw.trim();
  if (!trimmedIncoming) return current;

  const existing = current.trimEnd();
  if (!existing) {
    return cleanBilingualTranscript(trimmedIncoming);
  }

  let combined: string;
  if (options?.isDelta) {
    if (hasLeadingSpace) {
      combined = `${existing} ${trimmedIncoming}`;
    } else {
      const endsWithLatinOrNum = /[A-Za-z0-9.,!?;:)\]}"'។]$/.test(existing);
      const startsWithLatinOrNum = /^[A-Za-z0-9([{'"“]/.test(trimmedIncoming);
      combined =
        endsWithLatinOrNum && startsWithLatinOrNum
          ? `${existing} ${trimmedIncoming}`
          : `${existing}${trimmedIncoming}`;
    }
  } else {
    combined = `${existing} ${trimmedIncoming}`;
  }

  return cleanBilingualTranscript(combined);
}
