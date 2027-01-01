export const MAX_RAW_UPLOAD_BYTES = Math.floor(2.9 * 1024 * 1024);
export const MAX_VOICE_FILE_BYTES = 60 * 1024 * 1024;
export const TARGET_VOICE_SAMPLE_RATE = 16000;
export const MAX_CHUNK_SECONDS = 25;

export interface AudioChunkPayload {
  base64: string;
  mimeType: string;
  part: number;
  total: number;
}

export interface SampleRange {
  startSample: number;
  endSample: number;
}

export function computeChunkSampleRanges(
  totalSamples: number,
  sampleRate: number,
  maxChunkSeconds: number = MAX_CHUNK_SECONDS
): SampleRange[] {
  if (totalSamples <= 0 || sampleRate <= 0 || maxChunkSeconds <= 0) {
    return [];
  }
  const chunkLen = Math.max(1, Math.floor(sampleRate * maxChunkSeconds));
  const ranges: SampleRange[] = [];
  for (let start = 0; start < totalSamples; start += chunkLen) {
    ranges.push({
      startSample: start,
      endSample: Math.min(totalSamples, start + chunkLen),
    });
  }
  return ranges;
}

export function downsampleToMono16k(
  channels: Float32Array[],
  srcSampleRate: number,
  targetSampleRate: number = TARGET_VOICE_SAMPLE_RATE
): Int16Array {
  if (channels.length === 0 || channels[0].length === 0 || srcSampleRate <= 0 || targetSampleRate <= 0) {
    return new Int16Array(0);
  }

  const srcLen = channels[0].length;
  const channelCount = channels.length;
  const mono = new Float32Array(srcLen);

  for (let i = 0; i < srcLen; i += 1) {
    let sum = 0;
    for (let c = 0; c < channelCount; c += 1) {
      sum += channels[c]?.[i] ?? 0;
    }
    mono[i] = sum / channelCount;
  }

  const ratio = srcSampleRate / targetSampleRate;
  const outLen = Math.max(1, Math.floor(srcLen / ratio));
  const pcm = new Int16Array(outLen);

  for (let i = 0; i < outLen; i += 1) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = mono[idx] ?? 0;
    const s1 = mono[Math.min(idx + 1, srcLen - 1)] ?? s0;
    const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    pcm[i] = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);
  }

  return pcm;
}

/**
 * Boosts faint / distant speech in 16-bit mono PCM audio cleanly with a soft cap
 * to avoid clipping while preserving near-zero room silence.
 */
export function normalizeQuietAudioSamples(samples: Int16Array): Int16Array {
  if (samples.length === 0) return samples;
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }

  // Only boost audible faint recordings (skip pure digital silence and already-loud audio)
  if (peak < 40 || peak >= 18000) {
    return samples;
  }

  const targetPeak = 24000;
  const gain = Math.min(6.5, targetPeak / peak);
  if (gain <= 1.15) {
    return samples;
  }

  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const scaled = samples[i] * gain;
    if (scaled > 32767) out[i] = 32767;
    else if (scaled < -32768) out[i] = -32768;
    else out[i] = Math.round(scaled);
  }
  return out;
}

export function encodeMonoPcmWav(
  samples: Int16Array,
  sampleRate: number = TARGET_VOICE_SAMPLE_RATE
): Uint8Array {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk length
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono channel
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let byteOffset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(byteOffset, samples[i], true);
    byteOffset += 2;
  }

  return new Uint8Array(buffer);
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read audio stream.'));
    reader.readAsDataURL(blob);
  });
  return dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
}

export async function chunkAudioBlobForTranscription(
  blob: Blob,
  fallbackMimeType?: string,
  options?: { enhanceQuietAudio?: boolean }
): Promise<AudioChunkPayload[]> {
  const resolvedMime = fallbackMimeType || blob.type || 'audio/webm';
  const shouldNormalizeWithWebAudio =
    blob.size > MAX_RAW_UPLOAD_BYTES || Boolean(options?.enhanceQuietAudio);

  if (!shouldNormalizeWithWebAudio && blob.size <= MAX_RAW_UPLOAD_BYTES) {
    const base64 = await blobToBase64(blob);
    return [{ base64, mimeType: resolvedMime, part: 1, total: 1 }];
  }

  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    if (blob.size <= 3.1 * 1024 * 1024) {
      const base64 = await blobToBase64(blob);
      return [{ base64, mimeType: resolvedMime, part: 1, total: 1 }];
    }
    throw new Error('Browser audio decoder unavailable for files larger than 3 MB.');
  }

  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);

    const channels: Float32Array[] = [];
    for (let c = 0; c < audioBuffer.numberOfChannels; c += 1) {
      channels.push(audioBuffer.getChannelData(c));
    }

    const mono16kRaw = downsampleToMono16k(
      channels,
      audioBuffer.sampleRate,
      TARGET_VOICE_SAMPLE_RATE
    );
    const mono16k = normalizeQuietAudioSamples(mono16kRaw);
    const ranges = computeChunkSampleRanges(
      mono16k.length,
      TARGET_VOICE_SAMPLE_RATE,
      MAX_CHUNK_SECONDS
    );

    if (ranges.length === 0) {
      const base64 = await blobToBase64(blob);
      return [{ base64, mimeType: resolvedMime, part: 1, total: 1 }];
    }

    const payloads: AudioChunkPayload[] = [];
    for (let i = 0; i < ranges.length; i += 1) {
      const { startSample, endSample } = ranges[i];
      const slice = mono16k.subarray(startSample, endSample);
      const wavBytes = encodeMonoPcmWav(slice, TARGET_VOICE_SAMPLE_RATE);
      const chunkBlob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
      const base64 = await blobToBase64(chunkBlob);
      payloads.push({
        base64,
        mimeType: 'audio/wav',
        part: i + 1,
        total: ranges.length,
      });
    }
    return payloads;
  } catch (err) {
    if (blob.size <= 3.1 * 1024 * 1024) {
      const base64 = await blobToBase64(blob);
      return [{ base64, mimeType: resolvedMime, part: 1, total: 1 }];
    }
    throw err;
  } finally {
    await ctx.close().catch(() => {});
  }
}
