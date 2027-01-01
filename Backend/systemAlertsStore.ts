import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {
  getSafeTelegramBotSnapshot,
  resolveActiveAdminChatId,
  resolveActiveTelegramToken,
  sendAdminTelegramAlert,
} from './telegramBotStore.ts';

export type SystemAlertCategory =
  | 'system_error'
  | 'security_alert'
  | 'new_user'
  | 'user_feedback'
  | 'user_activity'
  | 'payment';

export type SystemAlertSeverity = 'info' | 'warning' | 'critical';

export interface SystemAlertEntry {
  id: string;
  category: SystemAlertCategory;
  severity: SystemAlertSeverity;
  title: string;
  message: string;
  userEmail?: string;
  userName?: string;
  source?: string;
  createdAt: string;
  read: boolean;
  telegramDelivered?: boolean;
}

const DATA_DIR = process.env.VERCEL
  ? path.resolve(os.tmpdir(), 'edu-data')
  : path.resolve(process.cwd(), '.data');
const ALERTS_FILE_PATH = path.resolve(DATA_DIR, 'system-alerts.json');

let cachedAlerts: SystemAlertEntry[] | null = null;
const dedupeTimestamps = new Map<string, number>();

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadAlerts(): SystemAlertEntry[] {
  if (cachedAlerts) return cachedAlerts;
  try {
    if (fs.existsSync(ALERTS_FILE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(ALERTS_FILE_PATH, 'utf8'));
      if (Array.isArray(parsed)) {
        cachedAlerts = parsed.slice(0, 100) as SystemAlertEntry[];
        return cachedAlerts;
      }
    }
  } catch {
    // fallback cleanly
  }
  cachedAlerts = [];
  return cachedAlerts;
}

function persistAlerts(list: SystemAlertEntry[]): void {
  cachedAlerts = list.slice(0, 100);
  try {
    ensureDataDir();
    fs.writeFileSync(ALERTS_FILE_PATH, JSON.stringify(cachedAlerts, null, 2), 'utf8');
  } catch {
    // keep in memory on read-only FS
  }
}

function cleanText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function formatTelegramAlertText(entry: SystemAlertEntry): string {
  const iconMap: Record<SystemAlertCategory, string> = {
    system_error: '🚨 បញ្ហា System / System Alert',
    security_alert: '🛡️ ការព្រមានសុវត្ថិភាព / Security & Hack Alert',
    new_user: '👤 អ្នកប្រើប្រាស់ថ្មី / New User',
    user_feedback: '💬 មតិ & ទំនាក់ទំនង User',
    user_activity: '📊 សកម្មភាព User / Activity',
    payment: '💳 ការទូទាត់ / Payment Alert',
  };
  const header = iconMap[entry.category] || '🔔 EDU Alert';
  const lines = [
    header,
    `📌 ${entry.title}`,
  ];
  if (entry.userEmail) {
    lines.push(`📧 Email: ${entry.userEmail}`);
  }
  if (entry.userName) {
    lines.push(`👤 Name: ${entry.userName}`);
  }
  if (entry.message) {
    lines.push(`📝 ${entry.message}`);
  }
  if (entry.source) {
    lines.push(`🧭 Source: ${entry.source}`);
  }
  lines.push(`🕒 ${new Date(entry.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Phnom_Penh' })}`);
  return lines.join('\n');
}

function shouldSendCategoryToTelegram(category: SystemAlertCategory): boolean {
  const { adminAlerts } = getSafeTelegramBotSnapshot().config;
  if (!adminAlerts.enabled) return false;
  switch (category) {
    case 'new_user':
      return adminAlerts.notifyOnNewUser;
    case 'user_feedback':
      return adminAlerts.notifyOnFeedback;
    case 'system_error':
      return adminAlerts.notifyOnSystemError;
    case 'security_alert':
      return true;
    case 'user_activity':
    case 'payment':
      return adminAlerts.notifyOnUserActivity;
    default:
      return true;
  }
}

export function getSystemAlertsSnapshot(options?: {
  limit?: number;
  category?: SystemAlertCategory | 'all';
}): { alerts: SystemAlertEntry[]; unreadCount: number } {
  const all = loadAlerts();
  const limit = Math.max(1, Math.min(100, options?.limit ?? 60));
  const filtered =
    options?.category && options.category !== 'all'
      ? all.filter((a) => a.category === options.category)
      : all;
  return {
    alerts: filtered.slice(0, limit),
    unreadCount: all.filter((a) => !a.read).length,
  };
}

export function markSystemAlertsRead(alertIds?: string[]): { unreadCount: number } {
  const all = loadAlerts();
  const idSet = Array.isArray(alertIds) && alertIds.length > 0 ? new Set(alertIds) : null;
  const next = all.map((entry) => {
    if (!idSet || idSet.has(entry.id)) {
      return { ...entry, read: true };
    }
    return entry;
  });
  persistAlerts(next);
  return { unreadCount: next.filter((a) => !a.read).length };
}

export function clearSystemAlerts(): { unreadCount: number } {
  persistAlerts([]);
  return { unreadCount: 0 };
}

export async function pushSystemAndTelegramAlert(input: {
  category: SystemAlertCategory;
  severity?: SystemAlertSeverity;
  title: string;
  message: string;
  userEmail?: string;
  userName?: string;
  source?: string;
  dedupeKey?: string;
  dedupeWindowMs?: number;
  bypassCategoryToggle?: boolean;
  skipTelegram?: boolean;
}): Promise<{ recorded: boolean; entry: SystemAlertEntry | null; telegramDelivered: boolean }> {
  const dedupeKey = cleanText(input.dedupeKey, 160);
  const windowMs = Math.max(0, input.dedupeWindowMs ?? 0);
  if (dedupeKey && windowMs > 0) {
    const lastMs = dedupeTimestamps.get(dedupeKey) ?? 0;
    if (Date.now() - lastMs < windowMs) {
      return { recorded: false, entry: null, telegramDelivered: false };
    }
    dedupeTimestamps.set(dedupeKey, Date.now());
    if (dedupeTimestamps.size > 500) {
      const oldestKey = dedupeTimestamps.keys().next().value;
      if (oldestKey) dedupeTimestamps.delete(oldestKey);
    }
  }

  const entry: SystemAlertEntry = {
    id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    category: input.category,
    severity:
      input.severity ??
      (input.category === 'system_error' || input.category === 'security_alert'
        ? 'critical'
        : input.category === 'payment'
          ? 'warning'
          : 'info'),
    title: cleanText(input.title, 140) || 'System Event',
    message: cleanText(input.message, 800) || '',
    userEmail: cleanText(input.userEmail, 140) || undefined,
    userName: cleanText(input.userName, 100) || undefined,
    source: cleanText(input.source, 80) || undefined,
    createdAt: new Date().toISOString(),
    read: false,
    telegramDelivered: false,
  };

  let telegramDelivered = false;
  const shouldDeliver =
    !input.skipTelegram && (input.bypassCategoryToggle || shouldSendCategoryToTelegram(entry.category));
  if (shouldDeliver && resolveActiveTelegramToken() && resolveActiveAdminChatId()) {
    const tgRes = await sendAdminTelegramAlert({
      text: formatTelegramAlertText(entry),
    }).catch(() => ({ ok: false, delivered: false }));
    telegramDelivered = Boolean(tgRes.delivered);
    entry.telegramDelivered = telegramDelivered;
  }

  const all = loadAlerts();
  persistAlerts([entry, ...all]);
  return { recorded: true, entry, telegramDelivered };
}

export function resetSystemAlertsForTests(): void {
  cachedAlerts = null;
  dedupeTimestamps.clear();
  try {
    if (fs.existsSync(ALERTS_FILE_PATH)) fs.unlinkSync(ALERTS_FILE_PATH);
  } catch {
    // ignore
  }
}
