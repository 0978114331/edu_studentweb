export function concatFloat32Arrays(chunks: Float32Array[]): Float32Array {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export function encodeMonoWavBytes(samples: Float32Array, sampleRate = 16000): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (pos: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(pos + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

/**
 * Stitches two or more audio Blobs into a single clean playable PCM WAV Blob
 * using Web Audio decoding so Stop -> Continue Recording in the same session
 * always produces one seamless, playable recording across reloads.
 */
export async function mergeAudioBlobsToWav(blobs: Blob[]): Promise<{
  blob: Blob;
  mimeType: string;
  durationSeconds: number;
}> {
  const nonEmpty = blobs.filter((b) => b && b.size > 0);
  if (nonEmpty.length === 0) {
    throw new Error('No audio segments to merge.');
  }
  if (nonEmpty.length === 1) {
    return {
      blob: nonEmpty[0],
      mimeType: nonEmpty[0].type || 'audio/webm',
      durationSeconds: 0,
    };
  }

  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    return {
      blob: nonEmpty[nonEmpty.length - 1],
      mimeType: nonEmpty[nonEmpty.length - 1].type || 'audio/webm',
      durationSeconds: 0,
    };
  }

  const ctx = new AudioCtx();
  try {
    const decodedBuffers: AudioBuffer[] = [];
    for (const part of nonEmpty) {
      const arrayBuf = await part.arrayBuffer();
      const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
      decodedBuffers.push(audioBuf);
    }

    const targetRate = decodedBuffers[0]?.sampleRate || 44100;
    const monoSegments = decodedBuffers.map((buf) => {
      if (buf.numberOfChannels === 1) {
        return buf.getChannelData(0);
      }
      const len = buf.length;
      const mixed = new Float32Array(len);
      for (let ch = 0; ch < buf.numberOfChannels; ch += 1) {
        const chData = buf.getChannelData(ch);
        for (let i = 0; i < len; i += 1) {
          mixed[i] += chData[i] / buf.numberOfChannels;
        }
      }
      return mixed;
    });

    const combined = concatFloat32Arrays(monoSegments);
    const wavBytes = encodeMonoWavBytes(combined, targetRate);
    const wavCopy = new Uint8Array(wavBytes.byteLength);
    wavCopy.set(wavBytes);
    const wavBlob = new Blob([wavCopy.buffer], { type: 'audio/wav' });
    return {
      blob: wavBlob,
      mimeType: 'audio/wav',
      durationSeconds: Math.max(1, Math.round(combined.length / targetRate)),
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}
