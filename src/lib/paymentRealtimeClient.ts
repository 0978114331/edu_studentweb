/**
 * Reusable authenticated Server-Sent Events (SSE) client for real-time payment alerts.
 * Sends Authorization Bearer token in headers (never in URL query strings) and reconnects
 * with bounded exponential backoff while letting callers keep a polling fallback.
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
  [key: string]: unknown;
}

export function subscribePaymentEventsStream(params: {
  accessToken: string;
  userEmail?: string | null;
  adminCode?: string | null;
  onMessage?: (event: PaymentSseMessage) => void;
  onEvent?: (event: PaymentSseMessage) => void;
  onConnectionChange?: (connected: boolean) => void;
}): () => void {
  let closed = false;
  let retryAttempt = 0;
  let abortController: AbortController | null = null;
  let retryTimer: number | null = null;

  const scheduleReconnect = () => {
    if (closed) return;
    const delay = Math.min(30_000, 1_500 * Math.pow(1.7, retryAttempt));
    retryAttempt = Math.min(retryAttempt + 1, 6);
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    retryTimer = window.setTimeout(() => {
      void connect();
    }, delay);
  };

  const connect = async () => {
    if (closed) return;
    abortController?.abort();
    const controller = new AbortController();
    abortController = controller;

    try {
      const headers: Record<string, string> = {
        Accept: 'text/event-stream',
        'Cache-Control': 'no-cache',
        Authorization: `Bearer ${params.accessToken}`,
      };
      if (params.userEmail && params.userEmail.trim()) {
        headers['x-user-email'] = params.userEmail.trim();
      }
      if (params.adminCode && params.adminCode.trim()) {
        headers['x-admin-code'] = params.adminCode.trim();
      }
      const resp = await fetch(`/api/payments/events?_=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        headers,
        signal: controller.signal,
      });

      if (!resp.ok || !resp.body) {
        params.onConnectionChange?.(false);
        // Stop aggressive retries on permanent auth failure
        if (resp.status === 401 || resp.status === 403) return;
        scheduleReconnect();
        return;
      }

      retryAttempt = 0;
      params.onConnectionChange?.(true);

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!closed) {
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
                params.onMessage?.(parsed);
                params.onEvent?.(parsed);
              }
            } catch {
              // Ignore malformed SSE payload
            }
          }
          splitIdx = buffer.indexOf('\n\n');
        }
      }
    } catch {
      // Aborted or network disconnected — handled below
    } finally {
      params.onConnectionChange?.(false);
      if (!closed) {
        scheduleReconnect();
      }
    }
  };

  void connect();

  return () => {
    closed = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    abortController?.abort();
  };
}
