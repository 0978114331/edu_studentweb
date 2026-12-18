const KHMER_CHAR_RE = /[\u1780-\u17FF]/;
const LATIN_CHAR_RE = /[A-Za-z]/;

/**
 * Self-contained helper for /api serverless handlers to repair choppy
 * intra-word Khmer spaces and strip leaked Thai script without importing outside /api.
 */
export function cleanBilingualTranscript(rawText: string): string {
  if (!rawText || typeof rawText !== 'string') return '';

  let text = rawText
    .replace(/[\u0E00-\u0E7F]+/g, ' ')
    .replace(/<(?:noise|silence|music|inaudible|no[_ ]speech)>|\[(?:noise|silence|music|inaudible|no[_ ]speech)\]|\((?:noise|silence|music|inaudible|no[_ ]speech)\)/gi, ' ')
    .replace(/\u200B/g, '');

  text = text
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && arr[idx - 1].length > 0))
    .join('\n')
    .trim();

  text = text.replace(/\s+([\u17B6-\u17D3\u17DD])/g, '$1');
  text = text.replace(/(\u17D2)\s+([\u1780-\u17A2])/g, '$1$2');

  const clusterCount = (token: string): number => {
    const matches = token.match(/[\u1780-\u17B5](?:\u17D2[\u1780-\u17A2])*[\u17B6-\u17D3\u17DD]*/g);
    return matches ? matches.length : 0;
  };
  const isPureKhmer = (token: string): boolean => /^[\u1780-\u17DD]+$/.test(token);

  text = text
    .split('\n')
    .map((line) => {
      const parts = line.split(/( +)/);
      const clusters = parts.map((p) => (isPureKhmer(p) ? clusterCount(p) : 0));
      let merged = '';
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (/^ +$/.test(part) && i > 0 && i < parts.length - 1) {
          const leftClusters = clusters[i - 1];
          const rightClusters = clusters[i + 1];
          if (leftClusters > 0 && rightClusters > 0 && (leftClusters === 1 || rightClusters === 1)) {
            continue;
          }
        }
        merged += part;
      }
      return merged;
    })
    .join('\n');

  text = text
    .replace(/([A-Za-z0-9])([\u1780-\u17B5])/g, '$1 $2')
    .replace(/([\u1780-\u17D3\u17DD])([A-Za-z0-9])/g, '$1 $2')
    .replace(/\s+([។៕៖,.!?;:])/g, '$1')
    .replace(/([។៕])(?=\S)/g, '$1 ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  return text;
}

export type TranscriptLanguageMode = 'en' | 'km' | 'bilingual';

export function detectTranscriptLanguage(rawText: string): TranscriptLanguageMode {
  let kmCount = 0;
  let enCount = 0;

  for (const ch of rawText) {
    if (KHMER_CHAR_RE.test(ch)) kmCount++;
    else if (LATIN_CHAR_RE.test(ch)) enCount++;
  }

  if (enCount > 0 && kmCount === 0) return 'en';
  if (kmCount > 0 && enCount === 0) return 'km';
  if (enCount === 0 && kmCount === 0) return 'en';

  const total = enCount + kmCount;
  if (enCount / total >= 0.72) return 'en';
  if (kmCount / total >= 0.65) return 'km';
  return 'bilingual';
}

export function normalizeAudioMime(rawMime: string): string {
  const base = rawMime.split(';')[0].trim().toLowerCase();
  if (!base) return 'audio/webm';
  if (base === 'video/mp4' || base === 'audio/x-m4a' || base === 'audio/m4a') {
    return 'audio/mp4';
  }
  if (base === 'audio/mp3') {
    return 'audio/mpeg';
  }
  return base;
}
