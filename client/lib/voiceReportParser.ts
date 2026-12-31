import { cleanMathExpression, parseMarkdownBlocks } from './markdownParser';
import { cleanBilingualTranscript, formatReportTimestamp } from './transcriptClean';

export type VoiceLanguageMode = 'km-KH' | 'en-US' | 'bilingual';

export interface StructuredVoiceReport {
  title: string;
  executiveSummary: string;
  keyDiscussionPoints: string[];
  importantDecisions: string[];
  meetingResults: string[];
  actionItems: string[];
  extraSections: Array<{ heading: string; bullets: string[]; paragraphs: string[] }>;
  rawMarkdown: string;
}

export interface VoiceDraftState {
  sessionId?: string;
  docTitle: string;
  participants: string;
  timestampLabel: string;
  voiceLang: VoiceLanguageMode;
  outputMode: 'report' | 'summary' | 'transcript';
  transcript: string;
  reportMarkdown: string;
  audioDurationSeconds: number;
  audioMimeType?: string;
  audioSizeBytes?: number;
  updatedAt: string;
}

const DRAFT_STORAGE_PREFIX = 'edu_voice_assistant_draft_v1';

export function getVoiceDraftStorageKey(userId?: string): string {
  const safe = (userId || 'guest').trim() || 'guest';
  return `${DRAFT_STORAGE_PREFIX}:${safe}`;
}

export function createDefaultVoiceDraft(isKm: boolean): VoiceDraftState {
  return {
    docTitle: isKm ? 'កំណត់ហេតុ និងរបាយការណ៍ប្រជុំ' : 'Meeting Minutes & AI Report',
    participants: '',
    timestampLabel: formatReportTimestamp(new Date(), isKm ? 'km' : 'en'),
    voiceLang: isKm ? 'km-KH' : 'en-US',
    outputMode: 'report',
    transcript: '',
    reportMarkdown: '',
    audioDurationSeconds: 0,
    updatedAt: new Date().toISOString(),
  };
}

export function loadVoiceDraft(userId?: string): VoiceDraftState | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(getVoiceDraftStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VoiceDraftState>;
    if (!parsed || typeof parsed !== 'object') return null;
    const voiceLang =
      parsed.voiceLang === 'en-US' || parsed.voiceLang === 'bilingual'
        ? parsed.voiceLang
        : 'km-KH';
    const outputMode =
      parsed.outputMode === 'summary' || parsed.outputMode === 'transcript'
        ? parsed.outputMode
        : 'report';
    return {
      sessionId: typeof parsed.sessionId === 'string' ? parsed.sessionId : undefined,
      docTitle: typeof parsed.docTitle === 'string' && parsed.docTitle.trim()
        ? parsed.docTitle
        : 'Meeting Minutes & AI Report',
      participants: typeof parsed.participants === 'string' ? parsed.participants : '',
      timestampLabel: typeof parsed.timestampLabel === 'string' ? parsed.timestampLabel : '',
      voiceLang,
      outputMode,
      transcript: typeof parsed.transcript === 'string' ? parsed.transcript : '',
      reportMarkdown: typeof parsed.reportMarkdown === 'string' ? parsed.reportMarkdown : '',
      audioDurationSeconds:
        typeof parsed.audioDurationSeconds === 'number' && parsed.audioDurationSeconds >= 0
          ? parsed.audioDurationSeconds
          : 0,
      audioMimeType: typeof parsed.audioMimeType === 'string' ? parsed.audioMimeType : undefined,
      audioSizeBytes: typeof parsed.audioSizeBytes === 'number' ? parsed.audioSizeBytes : undefined,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveVoiceDraft(draft: VoiceDraftState, userId?: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      getVoiceDraftStorageKey(userId),
      JSON.stringify({
        ...draft,
        updatedAt: new Date().toISOString(),
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

export function clearVoiceDraft(userId?: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(getVoiceDraftStorageKey(userId));
  } catch {
    // ignore storage errors
  }
}

function classifyReportHeading(
  heading: string
): 'summary' | 'keyPoints' | 'decisions' | 'results' | 'actionItems' | 'title' | 'other' {
  const h = heading.toLowerCase();
  if (/executive summary|overview|summary|សេចក្តីសង្ខេប|ទិដ្ឋភាពទូទៅ/.test(h)) {
    return 'summary';
  }
  if (/key\s*(discussion)?\s*points?|discussion|takeaways|topics|ចំណុចពិភាក្សា|ចំណុចសំខាន់/.test(h)) {
    return 'keyPoints';
  }
  if (/important\s*decisions?|decisions?\s*(made)?|agreements?|សេចក្តីសម្រេច/.test(h)) {
    return 'decisions';
  }
  if (/meeting\s*results?|results?|outcomes?|findings?|លទ្ធផល/.test(h)) {
    return 'results';
  }
  if (/action\s*items?|tasks?|next\s*steps?|follow[\s-]*up|កិច្ចការបន្ត|ភារកិច្ច|សកម្មភាព/.test(h)) {
    return 'actionItems';
  }
  if (/title|meeting minutes|កំណត់ហេតុ/.test(h)) {
    return 'title';
  }
  return 'other';
}

function cleanBulletText(line: string): string {
  return cleanMathExpression(
    line
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+[.)]\s+/, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .trim()
  );
}

export function parseStructuredVoiceReport(markdown: string, fallbackTitle = 'Meeting Report'): StructuredVoiceReport {
  const rawMarkdown = (markdown || '').trim();
  const result: StructuredVoiceReport = {
    title: fallbackTitle,
    executiveSummary: '',
    keyDiscussionPoints: [],
    importantDecisions: [],
    meetingResults: [],
    actionItems: [],
    extraSections: [],
    rawMarkdown,
  };

  if (!rawMarkdown) return result;

  const blocks = parseMarkdownBlocks(rawMarkdown);
  let activeSlot: 'summary' | 'keyPoints' | 'decisions' | 'results' | 'actionItems' | 'title' | 'other' = 'summary';
  let activeExtra: { heading: string; bullets: string[]; paragraphs: string[] } | null = null;

  for (const block of blocks) {
    if (block.type === 'heading') {
      const slot = classifyReportHeading(block.text);
      if (block.level === 1 && slot === 'other') {
        result.title = block.text.trim();
        activeSlot = 'summary';
        activeExtra = null;
        continue;
      }
      if (slot === 'title') {
        const stripped = block.text.replace(/^(?:title|ចំណងជើង)\s*[:៖]?\s*/i, '').trim();
        if (stripped) result.title = stripped;
        activeSlot = 'summary';
        activeExtra = null;
        continue;
      }
      activeSlot = slot;
      if (slot === 'other') {
        activeExtra = { heading: block.text.trim(), bullets: [], paragraphs: [] };
        result.extraSections.push(activeExtra);
      } else {
        activeExtra = null;
      }
      continue;
    }

    if (block.type === 'list') {
      const cleaned = block.items.map(cleanBulletText).filter(Boolean);
      if (activeSlot === 'keyPoints') {
        result.keyDiscussionPoints.push(...cleaned);
      } else if (activeSlot === 'decisions') {
        result.importantDecisions.push(...cleaned);
      } else if (activeSlot === 'results') {
        result.meetingResults.push(...cleaned);
      } else if (activeSlot === 'actionItems') {
        result.actionItems.push(...cleaned);
      } else if (activeSlot === 'summary') {
        if (result.keyDiscussionPoints.length === 0 && result.executiveSummary) {
          result.keyDiscussionPoints.push(...cleaned);
        } else {
          result.executiveSummary = [result.executiveSummary, ...cleaned.map((c) => `• ${c}`)]
            .filter(Boolean)
            .join('\n');
        }
      } else if (activeExtra) {
        activeExtra.bullets.push(...cleaned);
      }
      continue;
    }

    if (block.type === 'paragraph' || block.type === 'blockquote') {
      const cleanPara = block.text
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .join(' ');
      if (!cleanPara) continue;

      if (activeSlot === 'summary') {
        result.executiveSummary = result.executiveSummary
          ? `${result.executiveSummary}\n\n${cleanPara}`
          : cleanPara;
      } else if (activeSlot === 'keyPoints') {
        result.keyDiscussionPoints.push(cleanBulletText(cleanPara));
      } else if (activeSlot === 'decisions') {
        result.importantDecisions.push(cleanBulletText(cleanPara));
      } else if (activeSlot === 'results') {
        result.meetingResults.push(cleanBulletText(cleanPara));
      } else if (activeSlot === 'actionItems') {
        result.actionItems.push(cleanBulletText(cleanPara));
      } else if (activeExtra) {
        activeExtra.paragraphs.push(cleanPara);
      }
    }
  }

  return result;
}

export function buildVoiceDocumentMarkdown(params: {
  title: string;
  timestampLabel: string;
  participants?: string;
  transcript: string;
  reportMarkdown: string;
  isKm?: boolean;
}): string {
  const parts: string[] = [];
  const metaLines: string[] = [];
  if (params.timestampLabel.trim()) {
    metaLines.push(
      params.isKm ? `**កាលបរិច្ឆេទ និងម៉ោង:** ${params.timestampLabel}` : `**Date & Time:** ${params.timestampLabel}`
    );
  }
  if (params.participants?.trim()) {
    metaLines.push(
      params.isKm ? `**អ្នកចូលរួម:** ${params.participants.trim()}` : `**Participants:** ${params.participants.trim()}`
    );
  }

  if (metaLines.length > 0) {
    parts.push(metaLines.join('\n\n'));
  }

  const cleanTranscript = cleanBilingualTranscript(params.transcript);
  if (cleanTranscript) {
    parts.push(
      `### ${params.isKm ? 'អត្ថបទសំឡេងផ្ទាល់ (Live Transcript)' : 'Live Speech Transcript'}\n\n${cleanTranscript}`
    );
  }

  if (params.reportMarkdown.trim()) {
    parts.push(
      `---\n\n## ${params.isKm ? 'របាយការណ៍វិភាគ និងសង្ខេបប្រជុំដោយ AI' : 'AI Meeting Report'}\n\n${params.reportMarkdown.trim()}`
    );
  }

  return parts.join('\n\n').trim() || (params.isKm ? 'មិនទាន់មានខ្លឹមសារកត់ត្រានៅឡើយទេ។' : 'No meeting transcript or report recorded yet.');
}
