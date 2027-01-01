import type { RealtimeChannel } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

/**
 * Unified real-time payment event client:
 * - Shares ONE multiplexed SSE stream + Supabase Realtime connection per session/role
 *   so multiple mounted admin/user components never duplicate connections or auth checks.
 * - On single-process Node hosts (server.ts), uses SSE `/api/payments/events` + Supabase Realtime.
 * - On Vercel serverless hosts (`mode: 'serverless'`), stops SSE reconnect loops and relies
 *   on Supabase Realtime (Broadcast signals + RLS-guarded Postgres Changes).
 */

export interface PaymentSseMessage {
  type:
    | 'connected'
    | 'pending_purchase_created'
    | 'manual_case_created'
    | 'manual_case_resolved'
    | 'payment_approved'
    | 'payment_rejected'
    | 'user_notification'
    | 'wallet_updated'
    | 'user_deleted'
    | 'payments_updated'
    | 'system_settings_updated';
  mode?: 'stream' | 'serverless';
  [key: string]: unknown;
}

interface ListenerEntry {
  id: number;
  onMessage?: (event: PaymentSseMessage) => void;
  onEvent?: (event: PaymentSseMessage) => void;
  onConnectionChange?: (connected: boolean) => void;
}

let nextListenerId = 1;
const listeners = new Map<number, ListenerEntry>();
let activeKey = '';
let activeAccessToken = '';
let activeUserEmail = '';
let activeAdminCode = '';
let activeUserId = '';
let activeIsAdmin = false;

let sseAbortController: AbortController | null = null;
let sseRetryTimer: number | null = null;
let sseRetryAttempt = 0;
let sseDisabledServerless = false;
let sseConnected = false;
let realtimeConnected = false;
let realtimeChannels: RealtimeChannel[] = [];
const recentEventKeys = new Map<string, number>();

function notifyConnectionChange(): void {
  const connected = sseConnected || realtimeConnected;
  for (const entry of listeners.values()) {
    entry.onConnectionChange?.(connected);
  }
}

function buildDedupeKey(msg: PaymentSseMessage): string | null {
  if (msg.type === 'connected') return null;
  const primaryId = String(
    msg.tranId ?? msg.caseId ?? msg.id ?? msg.userId ?? msg.scope ?? ''
  ).trim();
  const action = String(msg.action ?? msg.status ?? '').trim();
  if (!primaryId && msg.type !== 'system_settings_updated') return null;
  return `${msg.type}:${primaryId}:${action}`;
}

function dispatchToListeners(msg: PaymentSseMessage): void {
  const dedupeKey = buildDedupeKey(msg);
  if (dedupeKey) {
    const now = Date.now();
    const prevTs = recentEventKeys.get(dedupeKey);
    if (prevTs !== undefined && now - prevTs < 1_500) {
      return;
    }
    recentEventKeys.set(dedupeKey, now);
    if (recentEventKeys.size > 150) {
      for (const [k, ts] of recentEventKeys.entries()) {
        if (now - ts > 10_000) recentEventKeys.delete(k);
      }
    }
  }

  for (const entry of listeners.values()) {
    try {
      entry.onMessage?.(msg);
      entry.onEvent?.(msg);
    } catch {
      // Isolate listener errors
    }
  }
}

function stopSseTransport(): void {
  if (sseRetryTimer !== null) {
    window.clearTimeout(sseRetryTimer);
    sseRetryTimer = null;
  }
  sseAbortController?.abort();
  sseAbortController = null;
  sseConnected = false;
}

function stopRealtimeTransport(): void {
  for (const ch of realtimeChannels) {
    try {
      void supabase.removeChannel(ch);
    } catch {
      // Ignore cleanup errors
    }
  }
  realtimeChannels = [];
  realtimeConnected = false;
}

function scheduleSseReconnect(generationKey: string): void {
  if (listeners.size === 0 || activeKey !== generationKey || sseDisabledServerless) return;
  const delay = Math.min(30_000, 1_500 * Math.pow(1.7, sseRetryAttempt));
  sseRetryAttempt = Math.min(sseRetryAttempt + 1, 6);
  if (sseRetryTimer !== null) window.clearTimeout(sseRetryTimer);
  sseRetryTimer = window.setTimeout(() => {
    void connectSseTransport(generationKey);
  }, delay);
}

async function connectSseTransport(generationKey: string): Promise<void> {
  if (listeners.size === 0 || activeKey !== generationKey || !activeAccessToken || sseDisabledServerless) {
    return;
  }

  sseAbortController?.abort();
  const controller = new AbortController();
  sseAbortController = controller;

  try {
    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
      'Cache-Control': 'no-cache',
      Authorization: `Bearer ${activeAccessToken}`,
    };
    if (activeUserEmail) headers['x-user-email'] = activeUserEmail;
    if (activeAdminCode) headers['x-admin-code'] = activeAdminCode;

    const resp = await fetch(`/api/payments/events?_=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      headers,
      signal: controller.signal,
    });

    if (!resp.ok || !resp.body) {
      sseConnected = false;
      notifyConnectionChange();
      if (resp.status === 401 || resp.status === 403) return;
      scheduleSseReconnect(generationKey);
      return;
    }

    sseRetryAttempt = 0;
    sseConnected = true;
    notifyConnectionChange();

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (listeners.size > 0 && activeKey === generationKey) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let splitIdx = buffer.indexOf('\n\n');
      while (splitIdx !== -1) {
        const chunk = buffer.slice(0, splitIdx);
        buffer = buffer.slice(splitIdx + 2);
        for (const line of chunk.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const jsonText = trimmed.slice(5).trim();
          if (!jsonText) continue;
          try {
            const parsed = JSON.parse(jsonText) as PaymentSseMessage;
            if (parsed && typeof parsed.type === 'string') {
              if (parsed.type === 'connected' && parsed.mode === 'serverless' && isSupabaseConfigured) {
                sseDisabledServerless = true;
                sseConnected = false;
                notifyConnectionChange();
                controller.abort();
                return;
              }
              dispatchToListeners(parsed);
            }
          } catch {
            // Ignore malformed SSE payload
          }
        }
        splitIdx = buffer.indexOf('\n\n');
      }
    }
  } catch {
    // Aborted or network disconnected
  } finally {
    if (activeKey === generationKey) {
      sseConnected = false;
      notifyConnectionChange();
      if (listeners.size > 0 && !sseDisabledServerless) {
        scheduleSseReconnect(generationKey);
      }
    }
  }
}

function handleBroadcastSignal(payload: Record<string, unknown> | undefined): void {
  if (!payload || typeof payload.type !== 'string') return;
  dispatchToListeners({
    ...(payload as PaymentSseMessage),
    fromRealtimeSignal: true,
  });
}

function startRealtimeTransport(generationKey: string): void {
  stopRealtimeTransport();
  if (!isSupabaseConfigured || typeof window === 'undefined') return;

  const markStatus = (status: string) => {
    if (activeKey !== generationKey) return;
    if (status === 'SUBSCRIBED') {
      realtimeConnected = true;
      notifyConnectionChange();
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      realtimeConnected = false;
      notifyConnectionChange();
    }
  };

  if (activeUserId) {
    const userSignalCh = supabase
      .channel(`edu-user-signal:${activeUserId}`)
      .on('broadcast', { event: 'payment_signal' }, ({ payload }) => {
        handleBroadcastSignal(payload as Record<string, unknown> | undefined);
      })
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'payments',
          filter: `user_id=eq.${activeUserId}`,
        },
        (pg) => {
          const row = ((pg.new && Object.keys(pg.new).length > 0 ? pg.new : pg.old) ||
            {}) as Record<string, unknown>;
          const tranId = String(row.tran_id || row.unique_payment_id || row.id || '');
          if (!tranId) return;
          const status = String(row.status || '').toLowerCase();
          if (status === 'paid' || status === 'credited') {
            dispatchToListeners({
              type: 'payment_approved',
              userId: String(row.user_id || activeUserId),
              tranId,
              amountUsd: Number(row.amount_usd ?? 0),
              currency: String(row.currency || 'USD').toUpperCase() === 'KHR' ? 'KHR' : 'USD',
              credits: Number(row.credits ?? 0),
              creditsAdded: Number(row.credits ?? 0),
              verifiedBy: typeof row.verified_by === 'string' ? row.verified_by : null,
              updatedAt: typeof row.updated_at === 'string' ? row.updated_at : new Date().toISOString(),
              fromRealtimeDb: true,
            });
          } else if (status === 'failed') {
            dispatchToListeners({
              type: 'payment_rejected',
              userId: String(row.user_id || activeUserId),
              tranId,
              amountUsd: Number(row.amount_usd ?? 0),
              currency: String(row.currency || 'USD').toUpperCase() === 'KHR' ? 'KHR' : 'USD',
              credits: Number(row.credits ?? 0),
              rejectedReason: 'Payment not approved',
              updatedAt: typeof row.updated_at === 'string' ? row.updated_at : new Date().toISOString(),
              fromRealtimeDb: true,
            });
          }
        }
      )
      .subscribe((status) => markStatus(status));

    realtimeChannels.push(userSignalCh);
  }

  if (activeIsAdmin) {
    const adminSignalCh = supabase
      .channel('edu-admin-signals')
      .on('broadcast', { event: 'payment_signal' }, ({ payload }) => {
        handleBroadcastSignal(payload as Record<string, unknown> | undefined);
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'payments' },
        (pg) => {
          const row = ((pg.new && Object.keys(pg.new).length > 0 ? pg.new : pg.old) ||
            {}) as Record<string, unknown>;
          const tranId = String(row.tran_id || row.unique_payment_id || row.id || '');
          const userId = typeof row.user_id === 'string' ? row.user_id : undefined;
          if (pg.eventType === 'DELETE') {
            dispatchToListeners({
              type: 'payments_updated',
              action: 'deleted',
              tranId,
              ids: [row.id, row.unique_payment_id, row.tran_id]
                .filter((v): v is string => typeof v === 'string' && v.length > 0),
              userId,
              updatedAt: new Date().toISOString(),
              fromRealtimeDb: true,
            });
          } else if (tranId) {
            const status = String(row.status || '').toLowerCase();
            dispatchToListeners({
              type:
                pg.eventType === 'INSERT' && status === 'pending'
                  ? 'pending_purchase_created'
                  : 'payments_updated',
              action: 'updated',
              tranId,
              userId,
              updatedAt: typeof row.updated_at === 'string' ? row.updated_at : new Date().toISOString(),
              fromRealtimeDb: true,
            });
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'manual_verification_cases' },
        (pg) => {
          const row = ((pg.new && Object.keys(pg.new).length > 0 ? pg.new : pg.old) ||
            {}) as Record<string, unknown>;
          const caseId = typeof row.case_id === 'string' ? row.case_id : '';
          const tranId = typeof row.tran_id === 'string' ? row.tran_id : '';
          const userId = typeof row.user_id === 'string' ? row.user_id : undefined;
          const status = String(row.status || 'open').toLowerCase();
          if (pg.eventType === 'INSERT' && caseId) {
            dispatchToListeners({
              type: 'manual_case_created',
              caseId,
              tranId,
              userId,
              referenceCode: typeof row.reference_code === 'string' ? row.reference_code : null,
              notes: typeof row.notes === 'string' ? row.notes : null,
              hasReceiptImage: Boolean(row.receipt_url),
              createdAt: typeof row.created_at === 'string' ? row.created_at : new Date().toISOString(),
              fromRealtimeDb: true,
            });
          } else if (caseId && (status === 'approved' || status === 'rejected')) {
            dispatchToListeners({
              type: 'manual_case_resolved',
              caseId,
              tranId,
              status,
              resolvedAt: typeof row.updated_at === 'string' ? row.updated_at : new Date().toISOString(),
              fromRealtimeDb: true,
            });
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'admin_alerts' },
        (pg) => {
          const row = (pg.new || {}) as Record<string, unknown>;
          const tranId = typeof row.payment_id === 'string' ? row.payment_id : '';
          if (tranId) {
            dispatchToListeners({
              type: 'payments_updated',
              action: 'updated',
              tranId,
              userId: typeof row.user_id === 'string' ? row.user_id : undefined,
              updatedAt: typeof row.created_at === 'string' ? row.created_at : new Date().toISOString(),
              fromRealtimeDb: true,
            });
          }
        }
      )
      .subscribe((status) => markStatus(status));

    realtimeChannels.push(adminSignalCh);
  }
}

function ensureTransport(params: {
  accessToken: string;
  userEmail?: string | null;
  adminCode?: string | null;
  userId?: string | null;
  isAdmin?: boolean;
}): void {
  const token = params.accessToken.trim();
  const email = typeof params.userEmail === 'string' ? params.userEmail.trim() : '';
  const adminCode = typeof params.adminCode === 'string' ? params.adminCode.trim() : '';
  const uid = typeof params.userId === 'string' ? params.userId.trim() : '';
  const isAdmin = Boolean(params.isAdmin);
  const nextKey = `${token}|${uid}|${isAdmin ? 'admin' : 'user'}|${adminCode}`;

  if (nextKey === activeKey && (sseAbortController || realtimeChannels.length > 0)) {
    return;
  }

  activeKey = nextKey;
  activeAccessToken = token;
  activeUserEmail = email;
  activeAdminCode = adminCode;
  activeUserId = uid;
  activeIsAdmin = isAdmin;
  sseRetryAttempt = 0;

  stopSseTransport();
  startRealtimeTransport(nextKey);
  if (!sseDisabledServerless) {
    void connectSseTransport(nextKey);
  }
}

export function subscribePaymentEventsStream(params: {
  accessToken: string;
  userEmail?: string | null;
  adminCode?: string | null;
  userId?: string | null;
  isAdmin?: boolean;
  onMessage?: (event: PaymentSseMessage) => void;
  onEvent?: (event: PaymentSseMessage) => void;
  onConnectionChange?: (connected: boolean) => void;
}): () => void {
  const id = nextListenerId++;
  listeners.set(id, {
    id,
    onMessage: params.onMessage,
    onEvent: params.onEvent,
    onConnectionChange: params.onConnectionChange,
  });

  ensureTransport(params);

  return () => {
    listeners.delete(id);
    if (listeners.size === 0) {
      activeKey = '';
      stopSseTransport();
      stopRealtimeTransport();
    }
  };
}
