export type ChatHistoryRole = 'user' | 'assistant';

export interface ChatHistoryMessage {
  id: string;
  role: ChatHistoryRole;
  content: string;
  attachmentNames?: string[];
  createdAt?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  updatedAt: string;
  messages: ChatHistoryMessage[];
}

export const CHAT_HISTORY_STORAGE_KEY = 'edu_ai_chat_history_v1';
const MAX_CHAT_SESSIONS = 30;

export function buildSessionTitle(messages: Pick<ChatHistoryMessage, 'role' | 'content'>[]): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.content.trim().length > 0);
  if (!firstUser) return 'New Conversation';
  const clean = firstUser.content.replace(/\s+/g, ' ').trim();
  return clean.length > 72 ? `${clean.slice(0, 69)}...` : clean;
}

export function sortSessionsDesc(sessions: ChatSession[]): ChatSession[] {
  return [...sessions].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export function upsertChatSession(
  sessions: ChatSession[],
  incoming: { id: string; messages: ChatHistoryMessage[]; updatedAt?: string }
): ChatSession[] {
  const cleanMessages = incoming.messages
    .filter((m) => m.content.trim().length > 0 || (m.attachmentNames && m.attachmentNames.length > 0))
    .map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      attachmentNames: m.attachmentNames,
      createdAt: m.createdAt,
    }));

  if (cleanMessages.length === 0) {
    return sessions;
  }

  const nextSession: ChatSession = {
    id: incoming.id,
    title: buildSessionTitle(cleanMessages),
    updatedAt: incoming.updatedAt || new Date().toISOString(),
    messages: cleanMessages,
  };

  const remaining = sessions.filter((s) => s.id !== incoming.id);
  return sortSessionsDesc([nextSession, ...remaining]).slice(0, MAX_CHAT_SESSIONS);
}

export function deleteChatSession(sessions: ChatSession[], sessionId: string): ChatSession[] {
  return sessions.filter((s) => s.id !== sessionId);
}

export function parseChatHistory(raw: string | null | undefined): ChatSession[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: ChatSession[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        Array.isArray(item.messages)
      ) {
        const messages: ChatHistoryMessage[] = item.messages
          .filter(
            (m: unknown): m is ChatHistoryMessage =>
              Boolean(m) &&
              typeof m === 'object' &&
              typeof (m as ChatHistoryMessage).id === 'string' &&
              ((m as ChatHistoryMessage).role === 'user' ||
                (m as ChatHistoryMessage).role === 'assistant') &&
              typeof (m as ChatHistoryMessage).content === 'string'
          )
          .map((m: ChatHistoryMessage) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            attachmentNames: Array.isArray(m.attachmentNames) ? m.attachmentNames : undefined,
            createdAt: typeof m.createdAt === 'string' ? m.createdAt : undefined,
          }));
        if (messages.length > 0) {
          valid.push({
            id: item.id,
            title:
              typeof item.title === 'string' && item.title.trim().length > 0
                ? item.title
                : buildSessionTitle(messages),
            updatedAt:
              typeof item.updatedAt === 'string'
                ? item.updatedAt
                : new Date().toISOString(),
            messages,
          });
        }
      }
    }
    return sortSessionsDesc(valid).slice(0, MAX_CHAT_SESSIONS);
  } catch {
    return [];
  }
}

export function loadChatHistory(): ChatSession[] {
  if (typeof window === 'undefined') return [];
  try {
    return parseChatHistory(window.localStorage.getItem(CHAT_HISTORY_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function saveChatHistory(sessions: ChatSession[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      CHAT_HISTORY_STORAGE_KEY,
      JSON.stringify(sessions.slice(0, MAX_CHAT_SESSIONS))
    );
  } catch {
    // ignore storage quota failures
  }
}

export function clearChatHistoryStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(CHAT_HISTORY_STORAGE_KEY);
  } catch {
    // ignore
  }
}
