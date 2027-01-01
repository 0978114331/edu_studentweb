/**
 * Loud Web Audio payment alert synthesizer + pure event-transition detectors + audio unlock state.
 * - Admin alert: urgent ascending brass/bell double chime at full volume (repeats every 5s while pending).
 * - User success alert: bright celebratory major-chord chime at full volume.
 * - User reject alert: distinct louder descending warning tone.
 */

export const ADMIN_SOUND_STORAGE_KEY = 'edu-admin-payment-chime';
export const USER_SOUND_STORAGE_KEY = 'edu-user-payment-sound';
export const USER_PAYMENT_SUBMITTED_EVENT = 'edu-payment-submitted';
export const PAYMENT_RESOLVED_EVENT = 'edu-payment-resolved';
export const WALLET_UPDATED_EVENT = 'edu-wallet-updated';

export type PaymentAlertKind = 'admin_review' | 'admin_new_payment' | 'user_confirmed' | 'user_rejected';
export type PaymentAudioState = 'running' | 'suspended' | 'unavailable';

export interface PaymentResolvedEventDetail {
  tranId: string;
  caseId?: string | null;
  status: 'approved' | 'rejected';
  amountUsd?: number;
  currency?: 'USD' | 'KHR';
  creditsAdded?: number;
  newBalance?: number;
  newCredit?: number;
  plan?: 'free' | 'pro';
  proExpiresAt?: string | null;
  rejectedReason?: string | null;
}

export interface WalletUpdatedEventDetail {
  balance?: number;
  credit?: number;
  plan?: 'free' | 'pro';
  proExpiresAt?: string | null;
}

export interface AdminSnapshotLike {
  payments: Array<{
    id: string;
    uniquePaymentId?: string;
    status: string;
    userName?: string;
    amountUsd?: number;
    currency?: string;
    credits?: number;
  }>;
  manualCases?: Array<{
    caseId: string;
    tranId: string;
    status: string;
    userName?: string;
    userEmail?: string;
    amountUsd?: number;
    currency?: string;
    credits?: number;
    receiptImageData?: string | null;
    hasReceiptImage?: boolean;
    referenceCode?: string | null;
    notes?: string | null;
    createdAt?: string;
  }>;
}

export interface AdminIncomingAlertEvent {
  eventKey: string;
  kind: 'manual_case_submitted' | 'new_payment';
  id: string;
  tranId: string;
  userName: string;
  amountUsd: number;
  currency: 'USD' | 'KHR';
  credits: number;
  hasReceiptImage: boolean;
  receiptImageData: string | null;
  referenceCode?: string | null;
  notes?: string | null;
  createdAt?: string | null;
}

export interface UserPaymentSnapshotItem {
  tranId: string;
  status: string;
  amountUsd: number;
  currency?: string;
  credits: number;
  verifiedBy?: string | null;
  rejectedReason?: string | null;
  manualCaseId?: string | null;
  updatedAt?: string | null;
  newBalance?: number;
  newCredit?: number;
  plan?: 'free' | 'pro';
  proExpiresAt?: string | null;
}

export interface UserPaymentTransitionEvent {
  eventKey: string;
  kind: 'confirmed' | 'rejected';
  tranId: string;
  amountUsd: number;
  currency: 'USD' | 'KHR';
  credits: number;
  verifiedBy: string | null;
  rejectedReason: string | null;
  newBalance?: number;
  newCredit?: number;
  plan?: 'free' | 'pro';
  proExpiresAt?: string | null;
  updatedAt?: string | null;
}

export interface AdminSnapshotState {
  paymentStatuses: Record<string, string>;
  openCaseIds: string[];
  initialized: boolean;
}

export function createEmptyAdminSnapshotState(): AdminSnapshotState {
  return { paymentStatuses: {}, openCaseIds: [], initialized: false };
}

/**
 * Pure detector for incoming Admin alerts.
 * On first hydration it records existing IDs without firing alerts.
 * On subsequent polls it emits:
 * - `manual_case_submitted` for any new `open` manual review case OR payment entering `verifying_manual`
 * - `new_payment` for any brand-new payment record (excluding ones already covered by a manual case)
 */
export function detectAdminIncomingEvents(
  prevState: AdminSnapshotState,
  next: AdminSnapshotLike
): { nextState: AdminSnapshotState; events: AdminIncomingAlertEvent[] } {
  const nextPaymentStatuses: Record<string, string> = {};
  for (const p of next.payments) {
    const key = p.uniquePaymentId || p.id;
    nextPaymentStatuses[key] = String(p.status || '').toLowerCase();
  }
  const openCases = (next.manualCases ?? []).filter((c) => c.status === 'open');
  const nextOpenCaseIds = openCases.map((c) => c.caseId);

  if (!prevState.initialized) {
    return {
      nextState: {
        paymentStatuses: nextPaymentStatuses,
        openCaseIds: nextOpenCaseIds,
        initialized: true,
      },
      events: [],
    };
  }

  const prevOpenSet = new Set(prevState.openCaseIds);
  const events: AdminIncomingAlertEvent[] = [];
  const coveredTranIds = new Set<string>();

  for (const c of openCases) {
    if (!prevOpenSet.has(c.caseId)) {
      coveredTranIds.add(c.tranId);
      events.push({
        eventKey: `admin-case:${c.caseId}`,
        kind: 'manual_case_submitted',
        id: c.caseId,
        tranId: c.tranId,
        userName: c.userName || c.userEmail || 'Student',
        amountUsd: Number(c.amountUsd ?? 0),
        currency: String(c.currency || 'USD').toUpperCase() === 'KHR' ? 'KHR' : 'USD',
        credits: Number(c.credits ?? 0),
        hasReceiptImage: Boolean(c.hasReceiptImage || c.receiptImageData),
        receiptImageData: c.receiptImageData ?? null,
        referenceCode: c.referenceCode ?? null,
        notes: c.notes ?? null,
        createdAt: c.createdAt ?? null,
      });
    }
  }

  for (const p of next.payments) {
    const key = p.uniquePaymentId || p.id;
    const status = String(p.status || '').toLowerCase();
    const prevStatus = prevState.paymentStatuses[key];
    if (coveredTranIds.has(key)) continue;

    if (status === 'verifying_manual' && prevStatus !== 'verifying_manual') {
      events.push({
        eventKey: `admin-verifying:${key}`,
        kind: 'manual_case_submitted',
        id: key,
        tranId: key,
        userName: p.userName || 'Student',
        amountUsd: Number(p.amountUsd ?? 0),
        currency: String(p.currency || 'USD').toUpperCase() === 'KHR' ? 'KHR' : 'USD',
        credits: Number(p.credits ?? 0),
        hasReceiptImage: false,
        receiptImageData: null,
      });
    } else if (prevStatus === undefined && (status === 'pending' || status === 'paid' || status === 'credited')) {
      events.push({
        eventKey: `admin-new:${key}`,
        kind: 'new_payment',
        id: key,
        tranId: key,
        userName: p.userName || 'Student',
        amountUsd: Number(p.amountUsd ?? 0),
        currency: String(p.currency || 'USD').toUpperCase() === 'KHR' ? 'KHR' : 'USD',
        credits: Number(p.credits ?? 0),
        hasReceiptImage: false,
        receiptImageData: null,
      });
    }
  }

  return {
    nextState: {
      paymentStatuses: nextPaymentStatuses,
      openCaseIds: nextOpenCaseIds,
      initialized: true,
    },
    events,
  };
}

/**
 * Pure detector for User payment status transitions (confirmed / rejected).
 * Only fires when a payment moves FROM `pending`/`verifying_manual` TO `paid`/`credited` or `failed`.
 * Also handles offline return when `prevStatuses` was loaded from localStorage before closing the tab.
 */
export function detectUserPaymentTransitions(
  prevStatuses: Record<string, string> | null,
  nextItems: UserPaymentSnapshotItem[]
): { nextStatuses: Record<string, string>; events: UserPaymentTransitionEvent[] } {
  const nextStatuses: Record<string, string> = {};
  for (const item of nextItems) {
    nextStatuses[item.tranId] = String(item.status || '').toLowerCase();
  }

  if (prevStatuses === null) {
    return { nextStatuses, events: [] };
  }

  const events: UserPaymentTransitionEvent[] = [];
  for (const item of nextItems) {
    const prev = prevStatuses[item.tranId];
    const curr = String(item.status || '').toLowerCase();
    const wasWaiting = prev === 'pending' || prev === 'verifying_manual';
    if (!wasWaiting) continue;

    if (curr === 'paid' || curr === 'credited') {
      events.push({
        eventKey: `user-confirmed:${item.tranId}`,
        kind: 'confirmed',
        tranId: item.tranId,
        amountUsd: Number(item.amountUsd ?? 0),
        currency: String(item.currency || 'USD').toUpperCase() === 'KHR' ? 'KHR' : 'USD',
        credits: Number(item.credits ?? 0),
        verifiedBy: item.verifiedBy ?? null,
        rejectedReason: null,
        newBalance: typeof item.newBalance === 'number' ? item.newBalance : undefined,
        newCredit: typeof item.newCredit === 'number' ? item.newCredit : undefined,
        plan: item.plan,
        proExpiresAt: item.proExpiresAt,
        updatedAt: item.updatedAt ?? null,
      });
    } else if (curr === 'failed' && item.rejectedReason) {
      events.push({
        eventKey: `user-rejected:${item.tranId}:${item.rejectedReason.slice(0, 24)}`,
        kind: 'rejected',
        tranId: item.tranId,
        amountUsd: Number(item.amountUsd ?? 0),
        currency: String(item.currency || 'USD').toUpperCase() === 'KHR' ? 'KHR' : 'USD',
        credits: Number(item.credits ?? 0),
        verifiedBy: item.verifiedBy ?? null,
        rejectedReason: item.rejectedReason,
        updatedAt: item.updatedAt ?? null,
      });
    }
  }

  return { nextStatuses, events };
}

const notifiedEventKeys = new Set<string>();
const MAX_NOTIFIED_KEYS = 250;
const NOTIFIED_STORAGE_PREFIX = 'edu-notified-payment-events:';

export function shouldNotifyPaymentEvent(eventKey: string): boolean {
  if (!eventKey) return false;
  if (notifiedEventKeys.has(eventKey)) return false;
  notifiedEventKeys.add(eventKey);
  if (notifiedEventKeys.size > MAX_NOTIFIED_KEYS) {
    const first = notifiedEventKeys.values().next().value;
    if (first) notifiedEventKeys.delete(first);
  }
  return true;
}

/**
 * Persistent (localStorage) event deduplication per user so offline users
 * see their confirmation/rejection card exactly ONCE when they next open the site.
 */
export function claimPersistedUserPaymentEvent(userId: string, eventKey: string): boolean {
  if (!userId || !eventKey) return false;
  if (typeof window === 'undefined') return shouldNotifyPaymentEvent(eventKey);
  const storageKey = `${NOTIFIED_STORAGE_PREFIX}${userId}`;
  try {
    const raw = window.localStorage.getItem(storageKey);
    const list: string[] = raw ? (JSON.parse(raw) as string[]) : [];
    const safeList = Array.isArray(list) ? list : [];
    if (safeList.includes(eventKey)) return false;
    const next = [...safeList, eventKey].slice(-MAX_NOTIFIED_KEYS);
    window.localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    // Fallback to in-memory dedupe
  }
  return shouldNotifyPaymentEvent(`${userId}:${eventKey}`);
}

export function resetNotifiedPaymentEventsForTests(): void {
  notifiedEventKeys.clear();
}

export function formatAlertAmount(amount: number, currency: 'USD' | 'KHR' = 'USD'): string {
  if (currency === 'KHR') {
    return `${Math.round(amount).toLocaleString()} KHR`;
  }
  return `$${Number(amount || 0).toFixed(2)}`;
}

export function isSoundAlertEnabled(storageKey: string): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const saved = window.localStorage.getItem(storageKey);
    if (saved === 'off' || saved === 'false') return false;
    if (saved === 'on' || saved === 'true') return true;
  } catch {
    // Ignore storage access errors
  }
  return true;
}

export function setSoundAlertEnabled(storageKey: string, enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, enabled ? 'on' : 'off');
  } catch {
    // Ignore storage write errors
  }
}

export function dispatchUserPaymentSubmitted(tranId?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(USER_PAYMENT_SUBMITTED_EVENT, { detail: { tranId } }));
}

export function dispatchPaymentResolved(detail: PaymentResolvedEventDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<PaymentResolvedEventDetail>(PAYMENT_RESOLVED_EVENT, { detail }));
}

export function dispatchWalletUpdated(detail?: WalletUpdatedEventDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<WalletUpdatedEventDetail>(WALLET_UPDATED_EVENT, { detail }));
}

// ---------------------------------------------------------------------------
// Shared loud Web Audio synthesizer with full-volume DynamicsCompressor
// ---------------------------------------------------------------------------

let sharedAudioCtx: AudioContext | null = null;
let audioUnlockInstalled = false;
const audioStateListeners = new Set<(state: PaymentAudioState) => void>();

function resolveAudioState(): PaymentAudioState {
  if (typeof window === 'undefined') return 'unavailable';
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return 'unavailable';
  if (!sharedAudioCtx) return 'suspended';
  if (sharedAudioCtx.state === 'running') return 'running';
  return 'suspended';
}

function notifyAudioStateListeners(): void {
  const state = resolveAudioState();
  for (const listener of audioStateListeners) {
    try {
      listener(state);
    } catch {
      // Ignore listener errors
    }
  }
}

export function getPaymentAudioState(): PaymentAudioState {
  return resolveAudioState();
}

export function subscribePaymentAudioState(listener: (state: PaymentAudioState) => void): () => void {
  audioStateListeners.add(listener);
  listener(resolveAudioState());
  return () => {
    audioStateListeners.delete(listener);
  };
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
    sharedAudioCtx.addEventListener?.('statechange', notifyAudioStateListeners);
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx
      .resume()
      .then(() => notifyAudioStateListeners())
      .catch(() => notifyAudioStateListeners());
  }
  return sharedAudioCtx;
}

/**
 * Explicitly unlock audio during a direct user gesture (login, Top up, Enable sound).
 * Returns true if the AudioContext is actively running.
 */
export async function forceUnlockPaymentAlertAudio(): Promise<boolean> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) {
    notifyAudioStateListeners();
    return false;
  }
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state === 'running') {
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    }
  } catch {
    // Ignore autoplay errors
  }
  notifyAudioStateListeners();
  return ctx.state === 'running';
}

export function unlockPaymentAlertAudio(): void {
  if (typeof window === 'undefined' || audioUnlockInstalled) return;
  audioUnlockInstalled = true;
  const unlock = () => {
    const ctx = getOrCreateAudioContext();
    if (ctx && ctx.state === 'running') {
      try {
        const buf = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.start(0);
      } catch {
        // Ignore unlock quirks
      }
      notifyAudioStateListeners();
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      window.removeEventListener('touchstart', unlock, true);
    } else {
      notifyAudioStateListeners();
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true, capture: true });
  window.addEventListener('keydown', unlock, { passive: true, capture: true });
  window.addEventListener('touchstart', unlock, { passive: true, capture: true });
}

interface ToneSpec {
  freq: number;
  start: number;
  duration: number;
  gain: number;
  type: OscillatorType;
  harmonicFreq?: number;
}

function playCompressedTones(tones: ToneSpec[], masterGain = 1.0): void {
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;
    notifyAudioStateListeners();

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-18, ctx.currentTime);
    compressor.knee.setValueAtTime(10, ctx.currentTime);
    compressor.ratio.setValueAtTime(10, ctx.currentTime);
    compressor.attack.setValueAtTime(0.002, ctx.currentTime);
    compressor.release.setValueAtTime(0.14, ctx.currentTime);

    const output = ctx.createGain();
    output.gain.setValueAtTime(masterGain, ctx.currentTime);
    compressor.connect(output);
    output.connect(ctx.destination);

    const now = ctx.currentTime;
    for (const tone of tones) {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = tone.type;
      osc.frequency.setValueAtTime(tone.freq, now + tone.start);

      env.gain.setValueAtTime(0.0001, now + tone.start);
      env.gain.linearRampToValueAtTime(tone.gain, now + tone.start + 0.01);
      env.gain.exponentialRampToValueAtTime(0.0001, now + tone.start + tone.duration);

      osc.connect(env);
      env.connect(compressor);
      osc.start(now + tone.start);
      osc.stop(now + tone.start + tone.duration + 0.03);

      if (tone.harmonicFreq) {
        const over = ctx.createOscillator();
        const overEnv = ctx.createGain();
        over.type = 'sine';
        over.frequency.setValueAtTime(tone.harmonicFreq, now + tone.start);
        overEnv.gain.setValueAtTime(0.0001, now + tone.start);
        overEnv.gain.linearRampToValueAtTime(tone.gain * 0.5, now + tone.start + 0.01);
        overEnv.gain.exponentialRampToValueAtTime(0.0001, now + tone.start + tone.duration * 0.78);
        over.connect(overEnv);
        overEnv.connect(compressor);
        over.start(now + tone.start);
        over.stop(now + tone.start + tone.duration + 0.03);
      }
    }
  } catch {
    // Sound playback must never break UI state transitions
  }
}

/**
 * LOUD, urgent double doorbell chime for Admin at full volume (1.0).
 * Repeats every 5 seconds while any pending proof case remains unhandled.
 */
export function playAdminReviewAlertSound(options?: { force?: boolean }): void {
  if (!options?.force && !isSoundAlertEnabled(ADMIN_SOUND_STORAGE_KEY)) return;
  const burst: ToneSpec[] = [
    { freq: 1046.5, harmonicFreq: 2093.0, start: 0.0, duration: 0.18, gain: 0.75, type: 'triangle' },
    { freq: 1318.5, harmonicFreq: 2637.0, start: 0.11, duration: 0.22, gain: 0.82, type: 'triangle' },
    { freq: 1568.0, harmonicFreq: 3136.0, start: 0.22, duration: 0.34, gain: 0.88, type: 'triangle' },
  ];
  const repeatOffset = 0.54;
  const secondBurst = burst.map((t) => ({ ...t, start: t.start + repeatOffset }));
  playCompressedTones([...burst, ...secondBurst], 1.0);
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([180, 80, 240]);
    } catch {
      // Ignore vibration blocks
    }
  }
}

/**
 * LOUD celebratory chime for Users at full volume (1.0) on top-up approval.
 */
export function playUserConfirmedSound(options?: { force?: boolean }): void {
  if (!options?.force && !isSoundAlertEnabled(USER_SOUND_STORAGE_KEY)) return;
  playCompressedTones(
    [
      { freq: 659.25, harmonicFreq: 1318.5, start: 0.0, duration: 0.22, gain: 0.72, type: 'triangle' },
      { freq: 830.61, harmonicFreq: 1661.2, start: 0.11, duration: 0.24, gain: 0.78, type: 'triangle' },
      { freq: 987.77, harmonicFreq: 1975.5, start: 0.22, duration: 0.28, gain: 0.84, type: 'triangle' },
      { freq: 1318.5, harmonicFreq: 2637.0, start: 0.34, duration: 0.65, gain: 0.92, type: 'triangle' },
    ],
    1.0
  );
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([140, 60, 220]);
    } catch {
      // Ignore vibration blocks
    }
  }
}

/**
 * DISTINCT LOUD descending warning alert tone for Users at full volume (1.0) when rejected.
 */
export function playUserRejectedSound(options?: { force?: boolean }): void {
  if (!options?.force && !isSoundAlertEnabled(USER_SOUND_STORAGE_KEY)) return;
  playCompressedTones(
    [
      { freq: 587.33, harmonicFreq: 293.66, start: 0.0, duration: 0.22, gain: 0.8, type: 'sawtooth' },
      { freq: 440.0, harmonicFreq: 220.0, start: 0.2, duration: 0.24, gain: 0.82, type: 'sawtooth' },
      { freq: 329.63, harmonicFreq: 164.81, start: 0.42, duration: 0.44, gain: 0.85, type: 'sawtooth' },
    ],
    1.0
  );
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([260, 100, 260]);
    } catch {
      // Ignore vibration blocks
    }
  }
}

export function showBrowserNotificationIfAllowed(title: string, body: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body, tag: `edu-payment-${Date.now()}` });
  } catch {
    // Ignore browser notification errors inside iframes
  }
}
