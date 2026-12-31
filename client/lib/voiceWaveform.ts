export interface WaveformFrameInput {
  timeDomainBytes: ArrayLike<number>;
  frequencyBytes: ArrayLike<number>;
  prevLevels?: number[];
  barCount?: number;
  silenceThreshold?: number;
}

export interface WaveformFrameOutput {
  levels: number[];
  rms: number;
  isSpeechActive: boolean;
}

export const DEFAULT_WAVEFORM_BAR_COUNT = 28;
export const DEFAULT_SILENCE_RMS_THRESHOLD = 0.022;

export function createQuietWaveformLevels(barCount = DEFAULT_WAVEFORM_BAR_COUNT): number[] {
  return Array.from({ length: barCount }, () => 4);
}

/**
 * Computes real-time voice-reactive waveform bar percentages (4..96) from
 * Web Audio time-domain (RMS volume) and frequency-bin samples.
 * When the speaker pauses briefly (rms < silenceThreshold), bars smoothly settle
 * to a flat quiet baseline (4%).
 */
export function computeVoiceWaveformLevels({
  timeDomainBytes,
  frequencyBytes,
  prevLevels,
  barCount = DEFAULT_WAVEFORM_BAR_COUNT,
  silenceThreshold = DEFAULT_SILENCE_RMS_THRESHOLD,
}: WaveformFrameInput): WaveformFrameOutput {
  const safeCount = Math.max(4, barCount);
  const previous =
    prevLevels && prevLevels.length === safeCount
      ? prevLevels
      : createQuietWaveformLevels(safeCount);

  let sumSq = 0;
  const tdLen = timeDomainBytes.length || 0;
  for (let i = 0; i < tdLen; i += 1) {
    const normalized = (timeDomainBytes[i] - 128) / 128;
    sumSq += normalized * normalized;
  }
  const rms = tdLen > 0 ? Math.sqrt(sumSq / tdLen) : 0;
  const isSpeechActive = rms >= silenceThreshold;

  const freqLen = frequencyBytes.length || 0;
  const center = (safeCount - 1) / 2;
  const volumeGain = isSpeechActive
    ? Math.min(1, Math.max(0.18, (rms - silenceThreshold) / 0.16))
    : 0;

  const levels: number[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    let target = 4;
    if (isSpeechActive) {
      // Symmetrical envelope around center + real FFT bin modulation
      const distFromCenter = Math.abs(i - center) / Math.max(1, center);
      const envelope = Math.max(0.28, 1 - distFromCenter * 0.65);
      const binIdx =
        freqLen > 0
          ? Math.min(freqLen - 1, Math.floor((distFromCenter * 0.72) * (freqLen - 1)))
          : 0;
      const binEnergy = freqLen > 0 ? frequencyBytes[binIdx] / 255 : volumeGain;
      const combined = volumeGain * 0.68 + binEnergy * 0.32;
      target = Math.round(6 + Math.min(1, combined * envelope) * 90);
    }

    // Fast attack, smooth quiet decay so brief pauses drop visibly without jitter
    const prev = previous[i] ?? 4;
    const alpha = target > prev ? 0.55 : 0.32;
    const smoothed = Math.round(prev + (target - prev) * alpha);
    levels.push(Math.max(4, Math.min(96, isSpeechActive ? smoothed : Math.min(smoothed, Math.max(4, prev - 10)))));
  }

  return {
    levels,
    rms,
    isSpeechActive,
  };
}
