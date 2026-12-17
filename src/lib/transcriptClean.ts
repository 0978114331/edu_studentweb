/**
 * Pure utilities for cleaning bilingual Khmer/English voice transcripts and
 * normalizing choppy intra-word whitespace produced by speech-to-text models.
 */

const KHMER_CHAR_RE = /[\u1780-\u17FF]/;
const LATIN_CHAR_RE = /[A-Za-z]/;

/**
 * Repairs choppy whitespace inside Khmer words/syllables (e.g. "រ បា យ កា រ ណ៍" -> "របាយការណ៍",
 * "ក ម្ម វិ ធី" -> "កម្មវិធី") while keeping spacing around English words, numbers, and punctuation intact.
 */
export function cleanBilingualTranscript(rawText: string): string {
  if (!rawText || typeof rawText !== 'string') return '';

  // Remove Thai characters if any leaked from multilingual ASR and strip ASR non-speech noise markers
  let text = rawText
    .replace(/[\u0E00-\u0E7F]+/g, ' ')
    .replace(/<(?:noise|silence|music|inaudible|no[_ ]speech)>|\[(?:noise|silence|music|inaudible|no[_ ]speech)\]|\((?:noise|silence|music|inaudible|no[_ ]speech)\)/gi, ' ')
    .replace(/\u200B/g, '');

  // Collapse multiple spaces/tabs on each line while preserving newlines
  text = text
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && arr[idx - 1].length > 0))
    .join('\n')
    .trim();

  // 1. Always glue stray spaces before Khmer dependent vowels, signs, or coeng subscripts
  text = text.replace(/\s+([\u17B6-\u17D3\u17DD])/g, '$1');
  text = text.replace(/(\u17D2)\s+([\u1780-\u17A2])/g, '$1$2');

  // 2. Stitch choppy Khmer syllable chunks separated by single spaces while preserving phrase breaks between multi-syllable words.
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

  // 3. Ensure clean single spacing before/after Khmer sentence punctuation and Latin-Khmer transitions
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

/**
 * Classifies whether spoken transcript text is predominantly English, Khmer, or mixed bilingual.
 */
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

export function formatReportTimestamp(date: Date = new Date(), locale: 'en' | 'km' = 'en'): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  const ss = pad(date.getSeconds());

  if (locale === 'km') {
    return `${dd}/${mm}/${yyyy} · ${hh}:${min}:${ss}`;
  }
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
}
