import { supabase } from './supabase';

export interface StoredMemoryMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachmentNames?: string[];
  imageUrl?: string;
  engine?: string;
  model?: string;
  createdAt: string;
}

export const MAX_MEMORY_MESSAGES = 30;
export const MAX_MEMORY_IMAGES = 6;
const LOCAL_MEMORY_PREFIX = 'edu_account_memory_v1';

export function getMemoryStorageKey(userId: string, toolSlug: string): string {
  const safeUser = (userId || 'guest').trim() || 'guest';
  const safeTool = (toolSlug || 'default').trim() || 'default';
  return `${LOCAL_MEMORY_PREFIX}:${safeUser}:${safeTool}`;
}

/**
 * Keeps memory lean and fast across devices:
 * - removes empty streaming placeholders
 * - keeps up to `maxMessages` most recent messages
 * - preserves inline `imageUrl` only on the newest `maxImages` visual replies so storage never overflows
 */
export function normalizeToolMemoryMessages(
  messages: StoredMemoryMessage[],
  maxMessages = MAX_MEMORY_MESSAGES,
  maxImages = MAX_MEMORY_IMAGES
): StoredMemoryMessage[] {
  const filtered = messages.filter(
    (m) =>
      m.content.trim().length > 0 ||
      Boolean(m.imageUrl) ||
      Boolean(m.attachmentNames && m.attachmentNames.length > 0)
  );
  const sliced = filtered.slice(-Math.max(1, maxMessages));

  let keptImages = 0;
  const result = new Array<StoredMemoryMessage>(sliced.length);
  for (let i = sliced.length - 1; i >= 0; i -= 1) {
    const item = sliced[i];
    if (item.imageUrl) {
      if (keptImages < maxImages) {
        keptImages += 1;
        result[i] = { ...item };
      } else {
        const rest = { ...item };
        delete rest.imageUrl;
        result[i] = rest;
      }
    } else {
      result[i] = { ...item };
    }
  }
  return result;
}

/**
 * Downsamples large generated PNG data URLs (~1.5 MB) to compact WebP/JPEG (~55 KB)
 * so cross-device account memory syncs smoothly without exceeding storage quotas.
 */
export async function compressImageForMemory(
  dataUrl: string,
  maxDimension = 720,
  quality = 0.8
): Promise<string> {
  if (!dataUrl || typeof document === 'undefined' || !dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }
  if (dataUrl.length < 140_000) {
    return dataUrl;
  }

  return await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || 512;
        const h = img.naturalHeight || img.height || 512;
        const scale = Math.min(1, maxDimension / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(128, Math.round(w * scale));
        canvas.height = Math.max(128, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/webp', quality);
        if (compressed.startsWith('data:image/webp') && compressed.length < dataUrl.length) {
          resolve(compressed);
          return;
        }
        const jpeg = canvas.toDataURL('image/jpeg', quality);
        resolve(jpeg.length < dataUrl.length ? jpeg : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function readLocalCache(userId: string, toolSlug: string): StoredMemoryMessage[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(getMemoryStorageKey(userId, toolSlug));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredMemoryMessage[]) : [];
  } catch {
    return [];
  }
}

function writeLocalCache(userId: string, toolSlug: string, messages: StoredMemoryMessage[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const key = getMemoryStorageKey(userId, toolSlug);
    if (messages.length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(messages));
    }
  } catch {
    // ignore quota errors gracefully
  }
}

export async function loadToolMemory(
  userId: string | undefined,
  toolSlug: string
): Promise<StoredMemoryMessage[]> {
  if (!userId || !toolSlug) return [];
  const maxImages = toolSlug === 'photo-studio-history' ? 12 : MAX_MEMORY_IMAGES;
  try {
    const { data, error } = await supabase
      .from('edu_user_memories')
      .select('messages')
      .eq('user_id', userId)
      .eq('tool_slug', toolSlug)
      .maybeSingle();

    if (!error && data && Array.isArray((data as { messages?: unknown }).messages)) {
      const remote = normalizeToolMemoryMessages(
        (data as { messages: StoredMemoryMessage[] }).messages,
        MAX_MEMORY_MESSAGES,
        maxImages
      );
      writeLocalCache(userId, toolSlug, remote);
      return remote;
    }
  } catch {
    // fallback cleanly to local account cache if Supabase table not migrated yet
  }
  return readLocalCache(userId, toolSlug);
}

function generateRecordUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function saveToolMemory(
  userId: string | undefined,
  toolSlug: string,
  messages: StoredMemoryMessage[]
): Promise<void> {
  if (!userId || !toolSlug) return;
  const maxImages = toolSlug === 'photo-studio-history' ? 12 : MAX_MEMORY_IMAGES;
  const normalized = normalizeToolMemoryMessages(messages, MAX_MEMORY_MESSAGES, maxImages);
  writeLocalCache(userId, toolSlug, normalized);

  try {
    const updatedAt = new Date().toISOString();
    const { error } = await supabase.from('edu_user_memories').upsert(
      {
        user_id: userId,
        tool_slug: toolSlug,
        messages: normalized,
        updated_at: updatedAt,
      },
      { onConflict: 'user_id,tool_slug' }
    );

    // Compatibility fallback if remote edu_user_memories.id was created without DEFAULT
    if (error && /column\s+"?id"?|not-null/i.test(String(error.message ?? ''))) {
      await supabase.from('edu_user_memories').upsert(
        {
          id: generateRecordUuid(),
          user_id: userId,
          tool_slug: toolSlug,
          messages: normalized,
          updated_at: updatedAt,
        },
        { onConflict: 'user_id,tool_slug' }
      );
    }
  } catch {
    // keep local cache intact even if cloud table hasn't been migrated yet
  }
}

export async function clearToolMemory(
  userId: string | undefined,
  toolSlug: string
): Promise<void> {
  if (!userId || !toolSlug) return;
  writeLocalCache(userId, toolSlug, []);
  try {
    await supabase
      .from('edu_user_memories')
      .delete()
      .eq('user_id', userId)
      .eq('tool_slug', toolSlug);
  } catch {
    // ignore remote errors
  }
}

export interface AccountToolMemorySummary {
  toolSlug: string;
  messages: StoredMemoryMessage[];
  updatedAt: string;
}

export async function listAccountToolMemories(
  userId: string | undefined
): Promise<AccountToolMemorySummary[]> {
  if (!userId) return [];
  const bySlug = new Map<string, AccountToolMemorySummary>();

  if (typeof localStorage !== 'undefined') {
    const prefix = `${LOCAL_MEMORY_PREFIX}:${userId}:`;
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const toolSlug = k.slice(prefix.length);
      if (!toolSlug) continue;
      const maxImages = toolSlug === 'photo-studio-history' ? 12 : MAX_MEMORY_IMAGES;
      const messages = normalizeToolMemoryMessages(
        readLocalCache(userId, toolSlug),
        MAX_MEMORY_MESSAGES,
        maxImages
      );
      if (messages.length === 0) continue;
      const updatedAt =
        messages[messages.length - 1]?.createdAt || new Date().toISOString();
      bySlug.set(toolSlug, { toolSlug, messages, updatedAt });
    }
  }

  try {
    const { data, error } = await supabase
      .from('edu_user_memories')
      .select('tool_slug, messages, updated_at')
      .eq('user_id', userId);

    if (!error && Array.isArray(data)) {
      for (const row of data as Array<{
        tool_slug?: string;
        messages?: StoredMemoryMessage[];
        updated_at?: string;
      }>) {
        if (!row.tool_slug || !Array.isArray(row.messages)) continue;
        const maxImages = row.tool_slug === 'photo-studio-history' ? 12 : MAX_MEMORY_IMAGES;
        const messages = normalizeToolMemoryMessages(
          row.messages,
          MAX_MEMORY_MESSAGES,
          maxImages
        );
        if (messages.length === 0) continue;
        writeLocalCache(userId, row.tool_slug, messages);
        bySlug.set(row.tool_slug, {
          toolSlug: row.tool_slug,
          messages,
          updatedAt:
            row.updated_at ||
            messages[messages.length - 1]?.createdAt ||
            new Date().toISOString(),
        });
      }
    }
  } catch {
    // keep local cache entries
  }

  return Array.from(bySlug.values()).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );
}
