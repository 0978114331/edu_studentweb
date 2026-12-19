export type CollabEngine = 'openai' | 'gemini' | 'anthropic';

export interface EngineStatusMap {
  gemini: boolean;
  openai: boolean;
  anthropic: boolean;
}

export interface TextEngineRunners {
  gemini?: (systemInstruction: string, input: string) => Promise<{ text: string; model?: string }>;
  openai?: (systemInstruction: string, input: string) => Promise<{ text: string; model?: string }>;
  anthropic?: (systemInstruction: string, input: string) => Promise<{ text: string; model?: string }>;
}

export interface CollabRunResult {
  text: string;
  primaryEngine: CollabEngine;
  model?: string;
  enginesUsed: CollabEngine[];
  fallbackFrom?: CollabEngine;
}

const TRANSCRIPT_REVIEW_SYSTEM = `You are a bilingual Khmer & English Speech-to-Text Verification Editor.
Your job is to verify and repair rough or faint/distant meeting transcripts produced by ASR engines.
STRICT RULES:
1. Repair broken/choppy Khmer syllables (e.g. "រ បា យ កា រ ណ៍" -> "របាយការណ៍"), misheard homophones, or unclear distant words using the surrounding sentence context so every word has accurate spelling and clear meaning.
2. Preserve BOTH Khmer (អក្សរខ្មែរ) and English terms accurately. NEVER replace Khmer with Thai script.
3. Keep the speaker's exact facts, names, dates, numbers, and intent. Do NOT add fabricated ideas or commentary.
4. Return ONLY the clean, corrected transcript text with natural punctuation and paragraphs—no preamble or meta remarks.`;

const MEETING_POLISH_SYSTEM = `You are a Senior Bilingual Executive Report Editor (Khmer & English).
Another AI drafted a meeting report or transcript summary from spoken audio. Review the draft against the source transcript and refine it cleanly:
1. Fix any remaining typos, garbled words from faint/distant audio, or unnatural phrasing in Khmer or English so every word is accurate and meaningful.
2. Ensure complete, accurate alignment with the source transcript—never drop key dates, decisions, figures, or action items.
3. Preserve clean markdown structure (### Headings, concise bullets). For English-only transcripts, ensure each section includes clear English plus fluent natural Khmer explanation; for Khmer transcripts, ensure 100% smooth connected Khmer (អក្សរខ្មែររលូន មិនដាច់ពាក្យ).
4. Return ONLY the refined final document with no meta commentary.`;

export function buildResilientProviderOrder(
  preferred: CollabEngine,
  status: EngineStatusMap
): CollabEngine[] {
  const all: CollabEngine[] = ['openai', 'gemini', 'anthropic'];
  const ordered = [preferred, ...all.filter((e) => e !== preferred)];
  return ordered.filter((engine) => status[engine]);
}

export function buildReviewerOrder(
  primaryEngine: CollabEngine,
  status: EngineStatusMap
): CollabEngine[] {
  // Prefer Claude first as cross-editor when distinct from primary, then OpenAI, then Gemini
  const preference: CollabEngine[] = ['anthropic', 'openai', 'gemini'];
  return preference.filter((e) => e !== primaryEngine && status[e]);
}

export async function runResilientTextEngines(params: {
  order: CollabEngine[];
  systemInstruction: string;
  input: string;
  runners: TextEngineRunners;
}): Promise<{
  text: string;
  engine: CollabEngine;
  model?: string;
  fallbackFrom?: CollabEngine;
}> {
  let lastError: unknown;
  let lastFailedEngine: CollabEngine | undefined;
  let firstAttempted: CollabEngine | undefined;

  for (const engine of params.order) {
    const fn = params.runners[engine];
    if (!fn) continue;
    if (!firstAttempted) firstAttempted = engine;

    try {
      const out = await fn(params.systemInstruction, params.input);
      const trimmed = out.text?.trim() ?? '';
      if (!trimmed) {
        lastFailedEngine = engine;
        lastError = Object.assign(new Error(`${engine} returned an empty response.`), { engine });
        continue;
      }
      return {
        text: trimmed,
        engine,
        model: out.model,
        fallbackFrom: firstAttempted && firstAttempted !== engine ? firstAttempted : undefined,
      };
    } catch (err) {
      lastFailedEngine = engine;
      if (err instanceof Error) {
        try {
          (err as Error & { engine?: CollabEngine }).engine ??= engine;
        } catch {
          // Ignore non-extensible error instances
        }
      }
      lastError = err;
    }
  }

  if (lastError instanceof Error && lastFailedEngine) {
    try {
      (lastError as Error & { engine?: CollabEngine }).engine ??= lastFailedEngine;
    } catch {
      // Ignore
    }
  }
  throw lastError ?? Object.assign(new Error('No AI text engine succeeded.'), { engine: lastFailedEngine });
}

export async function collaborateTranscriptRepair(params: {
  primaryTranscript: string;
  primaryEngine: CollabEngine;
  secondaryTranscript?: string;
  secondaryEngine?: CollabEngine;
  lang?: string;
  status: EngineStatusMap;
  runners: TextEngineRunners;
  cleanFallback: (text: string) => string;
}): Promise<{
  text: string;
  enginesUsed: CollabEngine[];
}> {
  const cleanPrimary = params.cleanFallback(params.primaryTranscript);
  const cleanSecondary = params.secondaryTranscript
    ? params.cleanFallback(params.secondaryTranscript)
    : '';

  if (!cleanPrimary && !cleanSecondary) {
    return { text: '', enginesUsed: [params.primaryEngine] };
  }

  const baseText = cleanPrimary || cleanSecondary;
  const enginesUsed: CollabEngine[] = [params.primaryEngine];
  if (params.secondaryEngine && cleanSecondary && params.secondaryEngine !== params.primaryEngine) {
    enginesUsed.push(params.secondaryEngine);
  }

  const reviewers = buildReviewerOrder(params.primaryEngine, params.status);
  if (reviewers.length === 0) {
    return { text: baseText, enginesUsed };
  }

  const userPayload = [
    params.lang ? `Preferred UI/Context Language: ${params.lang}` : '',
    `ASR Transcript #1 (${params.primaryEngine.toUpperCase()}):\n"""\n${baseText}\n"""`,
    cleanSecondary && cleanSecondary !== baseText
      ? `ASR Transcript #2 (${(params.secondaryEngine ?? 'secondary').toUpperCase()}):\n"""\n${cleanSecondary}\n"""`
      : '',
    'Reconcile any faint or misheard words carefully into accurate spelling and meaning, and output ONLY the corrected transcript.',
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const reviewed = await runResilientTextEngines({
      order: reviewers,
      systemInstruction: TRANSCRIPT_REVIEW_SYSTEM,
      input: userPayload,
      runners: params.runners,
    });
    const finalClean = params.cleanFallback(reviewed.text);
    if (finalClean && finalClean.length >= Math.max(2, Math.floor(baseText.length * 0.45))) {
      if (!enginesUsed.includes(reviewed.engine)) {
        enginesUsed.push(reviewed.engine);
      }
      return { text: finalClean, enginesUsed };
    }
  } catch {
    // Graceful degradation: keep clean ASR transcript if secondary cross-check is unavailable
  }

  return { text: baseText, enginesUsed };
}

export async function collaborateMeetingReportSynthesis(params: {
  input: string;
  systemInstruction: string;
  preferredEngine: CollabEngine;
  status: EngineStatusMap;
  runners: TextEngineRunners;
}): Promise<CollabRunResult> {
  const order = buildResilientProviderOrder(params.preferredEngine, params.status);
  const draft = await runResilientTextEngines({
    order,
    systemInstruction: params.systemInstruction,
    input: params.input,
    runners: params.runners,
  });

  const enginesUsed: CollabEngine[] = [draft.engine];
  const reviewers = buildReviewerOrder(draft.engine, params.status);

  if (reviewers.length === 0) {
    return {
      text: draft.text,
      primaryEngine: draft.engine,
      model: draft.model,
      enginesUsed,
      fallbackFrom: draft.fallbackFrom,
    };
  }

  const reviewInput = [
    `SOURCE TRANSCRIPT / USER REQUEST:\n"""\n${params.input.slice(0, 18000)}\n"""`,
    `INITIAL REPORT DRAFT (${draft.engine.toUpperCase()}):\n"""\n${draft.text.slice(0, 18000)}\n"""`,
    'Verify accuracy, clarity, Khmer/English spelling, and completeness against the source transcript. Return ONLY the polished final report.',
  ].join('\n\n');

  try {
    const refined = await runResilientTextEngines({
      order: reviewers,
      systemInstruction: MEETING_POLISH_SYSTEM,
      input: reviewInput,
      runners: params.runners,
    });
    if (refined.text.length >= Math.floor(draft.text.length * 0.5)) {
      if (!enginesUsed.includes(refined.engine)) {
        enginesUsed.push(refined.engine);
      }
      return {
        text: refined.text,
        primaryEngine: draft.engine,
        model: refined.model ?? draft.model,
        enginesUsed,
        fallbackFrom: draft.fallbackFrom,
      };
    }
  } catch {
    // Graceful fallback to draft when secondary verifier hits rate limits or is offline
  }

  return {
    text: draft.text,
    primaryEngine: draft.engine,
    model: draft.model,
    enginesUsed,
    fallbackFrom: draft.fallbackFrom,
  };
}
