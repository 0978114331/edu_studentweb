import type express from 'express';
import { publishPaymentEvent } from '../paymentEvents.ts';
import type { UserNotificationRecord } from '../walletStore.ts';

export function safeHttpStatus(code: unknown, fallback = 400): number {
  const num = Number(code);
  return Number.isInteger(num) && num >= 100 && num <= 599 ? num : fallback;
}

export function emitUserNotificationEvent(notif: UserNotificationRecord | null): void {
  if (!notif) return;
  try {
    publishPaymentEvent({
      type: 'user_notification',
      id: notif.id,
      userId: notif.userId,
      userEmail: notif.userEmail,
      tranId: notif.tranId,
      status: notif.status,
      amountUsd: notif.amountUsd,
      currency: notif.currency,
      credits: notif.credits,
      title: notif.title,
      message: notif.message,
      senderEmail: notif.senderEmail,
      createdAt: notif.createdAt,
    });
  } catch {
    // Non-blocking SSE emit
  }
}

export function createRequestTimeoutMiddleware(timeoutMs: number): express.RequestHandler {
  return (req, res, next) => {
    // Never abort long-lived SSE or streaming downloads with a tight request timeout
    const fullPath = req.originalUrl || req.path || '';
    if (
      fullPath.startsWith('/api/payments/events') ||
      fullPath.startsWith('/api/media/download') ||
      fullPath.startsWith('/api/ai/') ||
      req.path === '/payments/events' ||
      req.path.startsWith('/media/download') ||
      req.path.startsWith('/ai/')
    ) {
      next();
      return;
    }

    let settled = false;
    const timer = setTimeout(() => {
      if (settled || res.headersSent || res.writableEnded) return;
      settled = true;
      res.status(504).json({
        ok: false,
        code: 'REQUEST_TIMEOUT',
        error: 'The request took too long to complete. Please try again.',
      });
    }, timeoutMs);

    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    const cleanup = () => {
      settled = true;
      clearTimeout(timer);
    };

    res.once('finish', cleanup);
    res.once('close', cleanup);
    next();
  };
}
