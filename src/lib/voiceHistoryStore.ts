import type { VoiceDraftState } from './voiceReportParser';
import { loadToolMemory, saveToolMemory, type StoredMemoryMessage } from './userMemory';

const VOICE_CLOUD_META_SLUG = 'ai-voice-report-meta';

export interface VoiceRecordingMeta {
  id: string;
  userId: string;
  docTitle: string;
  participants: string;
  timestampLabel: string;
  voiceLang: VoiceDraftState['voiceLang'];
  transcript: string;
  reportMarkdown: string;
  audioDurationSeconds: number;
  audioMimeType?: string;
  audioFileName?: string;
  audioSizeBytes?: number;
  hasAudio: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VoiceRecordingRecord extends VoiceRecordingMeta {
  audioBlob: Blob | null;
}

const IDB_NAME = 'edu_voice_history_db';
const IDB_VERSION = 1;
const STORE_RECORDS = 'recordings';
const META_STORAGE_PREFIX = 'edu_voice_history_meta_v1';

export function getVoiceHistoryMetaKey(userId?: string): string {
  const safe = (userId || 'guest').trim() || 'guest';
  return `${META_STORAGE_PREFIX}:${safe}`;
}

export function createVoiceSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `rec-${crypto.randomUUID()}`;
  }
  return `rec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function sortVoiceHistoryNewestFirst<T extends { updatedAt: string; createdAt?: string }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    const tA = new Date(a.updatedAt || a.createdAt || 0).getTime();
    const tB = new Date(b.updatedAt || b.createdAt || 0).getTime();
    return tB - tA;
  });
}

export function upsertVoiceHistoryMeta(
  list: VoiceRecordingMeta[],
  next: VoiceRecordingMeta
): VoiceRecordingMeta[] {
  const filtered = list.filter((item) => item.id !== next.id);
  return sortVoiceHistoryNewestFirst([next, ...filtered]);
}

export function removeVoiceHistoryMeta(
  list: VoiceRecordingMeta[],
  id: string
): VoiceRecordingMeta[] {
  return list.filter((item) => item.id !== id);
}

function readMetaFallback(userId?: string): VoiceRecordingMeta[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(getVoiceHistoryMetaKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sortVoiceHistoryNewestFirst(
      parsed.filter((item): item is VoiceRecordingMeta => Boolean(item && typeof item.id === 'string'))
    );
  } catch {
    return [];
  }
}

function writeMetaFallback(items: VoiceRecordingMeta[], userId?: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(getVoiceHistoryMetaKey(userId), JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

function openVoiceHistoryDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_RECORDS)) {
          const store = db.createObjectStore(STORE_RECORDS, { keyPath: 'id' });
          store.createIndex('userId', 'userId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function stripAudioBlob(record: VoiceRecordingRecord): VoiceRecordingMeta {
  const { audioBlob: _blob, ...meta } = record;
  void _blob;
  return meta;
}

export async function saveVoiceRecordingToHistory(
  record: VoiceRecordingRecord
): Promise<VoiceRecordingMeta[]> {
  const safeUser = (record.userId || 'guest').trim() || 'guest';
  const normalized: VoiceRecordingRecord = {
    ...record,
    userId: safeUser,
    hasAudio: Boolean(record.audioBlob && record.audioBlob.size > 0) || record.hasAudio,
    audioSizeBytes: record.audioBlob ? record.audioBlob.size : record.audioSizeBytes,
  };

  // Update metadata cache synchronously as well
  const currentMeta = readMetaFallback(safeUser);
  const nextMeta = upsertVoiceHistoryMeta(currentMeta, stripAudioBlob(normalized));
  writeMetaFallback(nextMeta, safeUser);

  if (safeUser !== 'guest') {
    const cloudPayload: StoredMemoryMessage[] = nextMeta.slice(0, 15).map((m) => ({
      id: m.id,
      role: 'assistant',
      content: JSON.stringify(m),
      createdAt: m.updatedAt || m.createdAt || new Date().toISOString(),
    }));
    void saveToolMemory(safeUser, VOICE_CLOUD_META_SLUG, cloudPayload);
  }

  const db = await openVoiceHistoryDb();
  if (!db) return nextMeta;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_RECORDS, 'readwrite');
      tx.objectStore(STORE_RECORDS).put(normalized);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  db.close();
  return listVoiceRecordingHistory(safeUser);
}

export async function listVoiceRecordingHistory(userId?: string): Promise<VoiceRecordingMeta[]> {
  const safeUser = (userId || 'guest').trim() || 'guest';
  const fallback = readMetaFallback(safeUser);
  const cloudItems: VoiceRecordingMeta[] = [];
  if (safeUser !== 'guest') {
    try {
      const rows = await loadToolMemory(safeUser, VOICE_CLOUD_META_SLUG);
      for (const row of rows) {
        if (!row.content) continue;
        try {
          const parsed = JSON.parse(row.content) as VoiceRecordingMeta;
          if (parsed && typeof parsed.id === 'string') {
            cloudItems.push(parsed);
          }
        } catch {
          // ignore malformed entry
        }
      }
    } catch {
      // ignore cloud read failures
    }
  }

  const db = await openVoiceHistoryDb();
  if (!db) {
    const mergedOffline = new Map<string, VoiceRecordingMeta>();
    for (const c of cloudItems) mergedOffline.set(c.id, c);
    for (const m of fallback) mergedOffline.set(m.id, m);
    const out = sortVoiceHistoryNewestFirst(Array.from(mergedOffline.values()));
    if (out.length > 0) writeMetaFallback(out, safeUser);
    return out;
  }

  const records = await new Promise<VoiceRecordingMeta[] | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_RECORDS, 'readonly');
      const store = tx.objectStore(STORE_RECORDS);
      const index = store.index('userId');
      const req = index.getAll(safeUser);
      req.onsuccess = () => {
        const list = Array.isArray(req.result)
          ? (req.result as VoiceRecordingRecord[]).map(stripAudioBlob)
          : [];
        resolve(sortVoiceHistoryNewestFirst(list));
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  db.close();

  const mergedMap = new Map<string, VoiceRecordingMeta>();
  for (const c of cloudItems) mergedMap.set(c.id, c);
  for (const m of fallback) mergedMap.set(m.id, m);
  for (const r of records ?? []) mergedMap.set(r.id, r);
  const merged = sortVoiceHistoryNewestFirst(Array.from(mergedMap.values()));
  writeMetaFallback(merged, safeUser);
  return merged;
}

export async function loadVoiceRecordingById(id: string): Promise<VoiceRecordingRecord | null> {
  if (!id) return null;
  const db = await openVoiceHistoryDb();
  if (db) {
    const rec = await new Promise<VoiceRecordingRecord | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_RECORDS, 'readonly');
        const req = tx.objectStore(STORE_RECORDS).get(id);
        req.onsuccess = () => resolve((req.result as VoiceRecordingRecord | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    db.close();
    if (rec) return rec;
  }

  // Fallback to metadata cache if IndexedDB doesn't hold it
  for (const scope of ['guest']) {
    const found = readMetaFallback(scope).find((m) => m.id === id);
    if (found) return { ...found, audioBlob: null };
  }
  return null;
}

export async function deleteVoiceRecordingFromHistory(
  id: string,
  userId?: string
): Promise<VoiceRecordingMeta[]> {
  const safeUser = (userId || 'guest').trim() || 'guest';
  const nextMeta = removeVoiceHistoryMeta(readMetaFallback(safeUser), id);
  writeMetaFallback(nextMeta, safeUser);

  if (safeUser !== 'guest') {
    const cloudPayload: StoredMemoryMessage[] = nextMeta.slice(0, 15).map((m) => ({
      id: m.id,
      role: 'assistant',
      content: JSON.stringify(m),
      createdAt: m.updatedAt || m.createdAt || new Date().toISOString(),
    }));
    void saveToolMemory(safeUser, VOICE_CLOUD_META_SLUG, cloudPayload);
  }

  const db = await openVoiceHistoryDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_RECORDS, 'readwrite');
        tx.objectStore(STORE_RECORDS).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    db.close();
  }

  return listVoiceRecordingHistory(safeUser);
}
