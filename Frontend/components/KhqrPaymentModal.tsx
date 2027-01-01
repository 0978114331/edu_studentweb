import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  MessageCircle,
  Phone,
  RefreshCw,
  Send,
  
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useLang } from '@/context/LanguageContext';
import { useSiteContent } from '@/context/SiteContentContext';
import { formatTemplate, getDashboardDict } from '@/lib/dashboardI18n';
import {
  PAYMENT_RESOLVED_EVENT,
  dispatchUserPaymentSubmitted,
  type PaymentResolvedEventDetail,
} from '@/lib/paymentSoundAlerts';
import {
  checkBakongPaymentStatus,
  fetchPaymentStatus,
  submitManualVerification,
  type PendingPayment,
} from '@/lib/walletApi';

const ALLOWED_RECEIPT_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
const DEFAULT_ADMIN_PHONE = '+855 97 8114 331';
const DEFAULT_TELEGRAM_USERNAME = 'edukh_ai_bot';

interface KhqrPaymentModalProps {
  payment: PendingPayment | null;
  authHeaders: {
    accessToken?: string | null;
    userName?: string | null;
    userEmail?: string | null;
  };
  sandboxAvailable: boolean;
  verifyingSandbox: boolean;
  onVerifySandbox: (tranId: string) => void;
  onPaid: (result: {
    balance?: number;
    balanceUsd?: number;
    credit?: number;
    credits?: number;
    creditsAdded?: number;
    plan?: 'free' | 'pro';
    proExpiresAt?: string | null;
  }) => void;
  onClose: () => void;
}

function formatCountdown(secondsLeft: number): string {
  const safe = Math.max(0, Math.floor(secondsLeft));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function KhqrPaymentModal({
  payment,
  authHeaders,
  sandboxAvailable,
  verifyingSandbox,
  onVerifySandbox,
  onPaid,
  onClose,
}: KhqrPaymentModalProps) {
  const { lang } = useLang();
  const isKm = lang === 'km';
  const navigate = useNavigate();
  const { get: c } = useSiteContent();
  const dict = getDashboardDict(lang);

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<
    'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'PARTIAL' | 'UNDER_REVIEW' | 'VERIFYING_MANUAL'
  >('PENDING');
  const [secondsLeft, setSecondsLeft] = useState<number>(600);
  const [configNotice, setConfigNotice] = useState<{
    message: string | null;
    missingEnvVars: string[];
  } | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [diagnosticCode, setDiagnosticCode] = useState<string | null>(null);
  const [diagnosticMessage, setDiagnosticMessage] = useState<string | null>(null);
  const [mismatchReason, setMismatchReason] = useState<string | null>(null);
  const [edgeAmounts, setEdgeAmounts] = useState<{
    paid?: number;
    expected?: number;
    remaining?: number;
    excess?: number;
  } | null>(null);
  const [updatedWallet, setUpdatedWallet] = useState<{ balanceUsd: number; credits: number } | null>(null);
  const [checkingManual, setCheckingManual] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [receiptFile, setReceiptFile] = useState<{
    dataUrl: string;
    name: string;
    mime: string;
    size: number;
  } | null>(null);
  const [referenceCode, setReferenceCode] = useState('');
  const [reportNotes, setReportNotes] = useState('');
  const [reportError, setReportError] = useState<string | null>(null);
  const [submittingReport, setSubmittingReport] = useState(false);
  const [submittedCaseId, setSubmittedCaseId] = useState<string | null>(null);
  const [telegramUsername, setTelegramUsername] = useState(DEFAULT_TELEGRAM_USERNAME);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const paidNotifiedRef = useRef<string | null>(null);

  const adminPhoneDisplay = (c('contact', 'phone', DEFAULT_ADMIN_PHONE) || DEFAULT_ADMIN_PHONE).trim();
  const adminPhoneHref = `tel:${adminPhoneDisplay.replace(/[^\d+]/g, '') || '+855978114331'}`;
  const telegramUrl = `https://t.me/${telegramUsername.replace(/^@/, '') || DEFAULT_TELEGRAM_USERNAME}`;

  const tranId = payment?.tran_id || payment?.uniquePaymentId || '';
  const qrMd5 = payment?.qr_md5 ? payment.qr_md5.trim().toLowerCase() : null;
  const qrString = payment?.qr_string || '';
  const expiresAtIso = payment?.expires_at || '';
  const isGatewayUnconfigured = payment?.gatewayConfigured === false || Boolean(configNotice);
  const isSubDollarUsd = Boolean(payment && payment.currency !== 'KHR' && payment.amountUsd < 1);

  // Render scannable KHQR code via qrcode library
  useEffect(() => {
    if (!payment || !qrString) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(qrString, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0B1220', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [payment, qrString]);

  // Reset status and run 1-second expiration countdown timer
  useEffect(() => {
    if (!payment) return;
    setStatus(
      payment.status === 'paid' || payment.status === 'credited'
        ? 'PAID'
        : payment.status === 'verifying_manual'
          ? 'VERIFYING_MANUAL'
          : payment.status === 'failed'
            ? 'FAILED'
            : 'PENDING'
    );
    setPollError(null);
    setDiagnosticCode(null);
    setDiagnosticMessage(null);
    setMismatchReason(null);
    setEdgeAmounts(null);
    setUpdatedWallet(null);
    setReportOpen(false);
    setReceiptFile(null);
    setReferenceCode('');
    setReportNotes('');
    setReportError(null);
    setSubmittedCaseId(payment.case_id ?? null);
    paidNotifiedRef.current = payment.status === 'paid' || payment.status === 'credited' ? tranId : null;
    if (payment.gatewayConfigured === false) {
      setConfigNotice({
        message: payment.gatewayMessage ?? null,
        missingEnvVars: payment.missingEnvVars ?? [],
      });
    } else {
      setConfigNotice(null);
    }

    const computeRemaining = () => {
      if (!expiresAtIso) return 600;
      return Math.max(0, Math.floor((Date.parse(expiresAtIso) - Date.now()) / 1000));
    };
    setSecondsLeft(computeRemaining());

    const timer = window.setInterval(() => {
      const next = computeRemaining();
      setSecondsLeft(next);
      if (next <= 0) {
        setStatus((curr) => (curr === 'PENDING' ? 'EXPIRED' : curr));
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [payment, expiresAtIso, tranId]);

  // Load live Telegram bot username for fast Admin contact link
  useEffect(() => {
    if (!payment) return;
    let cancelled = false;
    fetch('/api/telegram/config', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { config?: { botUsername?: string } } | null) => {
        const raw = data?.config?.botUsername?.trim().replace(/^@/, '');
        if (!cancelled && raw) setTelegramUsername(raw);
      })
      .catch(() => {
        // Keep default username fallback
      });
    return () => {
      cancelled = true;
    };
  }, [payment]);

  // Auto-open receipt upload panel when Bakong/gateway check returns an error (e.g. HTTP 503)
  useEffect(() => {
    if (pollError && status === 'PENDING' && !submittedCaseId) {
      setReportOpen(true);
    }
  }, [pollError, status, submittedCaseId]);

  // Listen for instant Admin approval/rejection while modal is open
  useEffect(() => {
    if (!payment || !tranId) return;
    const onResolved = (ev: Event) => {
      const detail = (ev as CustomEvent<PaymentResolvedEventDetail>).detail;
      if (!detail || detail.tranId !== tranId) return;
      if (detail.status === 'approved') {
        setPollError(null);
        setDiagnosticMessage(null);
        setStatus('PAID');
        if (typeof detail.newBalance === 'number' && typeof detail.newCredit === 'number') {
          setUpdatedWallet({ balanceUsd: detail.newBalance, credits: detail.newCredit });
        }
        if (paidNotifiedRef.current !== tranId) {
          paidNotifiedRef.current = tranId;
          onPaid({
            balance: detail.newBalance,
            balanceUsd: detail.newBalance,
            credit: detail.newCredit,
            credits: detail.newCredit,
            creditsAdded: detail.creditsAdded,
            plan: detail.plan,
            proExpiresAt: detail.proExpiresAt,
          });
        }
      } else if (detail.status === 'rejected') {
        setDiagnosticMessage(detail.rejectedReason ?? null);
        setStatus('FAILED');
      }
    };
    window.addEventListener(PAYMENT_RESOLVED_EVENT, onResolved);
    return () => window.removeEventListener(PAYMENT_RESOLVED_EVENT, onResolved);
  }, [payment, tranId, onPaid]);

  const runStatusCheck = useCallback(
    async (isCancelled?: () => boolean): Promise<number | null> => {
      if ((!tranId && !qrMd5) || !authHeaders.accessToken) return null;
      const res =
        payment?.provider === 'bakong' && qrMd5
          ? await checkBakongPaymentStatus(authHeaders, { md5: qrMd5, tranId })
          : await fetchPaymentStatus(authHeaders, tranId, qrMd5);
      if (isCancelled?.()) return null;
      const nextDiagnosticCode = res.diagnosticCode ?? res.code ?? res.paymentStatus ?? null;
      setDiagnosticCode(nextDiagnosticCode);
      if (res.code === 'GATEWAY_NOT_CONFIGURED') {
        setPollError(null);
        setDiagnosticMessage(null);
        setConfigNotice({
          message: res.message ?? res.error ?? null,
          missingEnvVars: res.missingEnvVars ?? [],
        });
        return null;
      }
      const resolvedStatus =
        typeof res.status === 'string' ? res.status : res.paymentStatus;
      if (resolvedStatus === 'PAID') {
        setPollError(null);
        setDiagnosticMessage(null);
        setMismatchReason(null);
        setEdgeAmounts(null);
        setStatus('PAID');
        const nextBalance = typeof res.balanceUsd === 'number' ? res.balanceUsd : res.balance;
        const nextCredits = typeof res.credits === 'number' ? res.credits : res.credit;
        if (typeof nextBalance === 'number' && typeof nextCredits === 'number') {
          setUpdatedWallet({ balanceUsd: nextBalance, credits: nextCredits });
        }
        if (paidNotifiedRef.current !== tranId) {
          paidNotifiedRef.current = tranId;
          onPaid({
            balance: nextBalance,
            balanceUsd: nextBalance,
            credit: nextCredits,
            credits: nextCredits,
            creditsAdded: res.creditsAdded,
            plan: res.plan,
            proExpiresAt: res.proExpiresAt,
          });
        }
      } else if (resolvedStatus === 'PARTIAL' || res.code === 'UNDERPAYMENT') {
        setPollError(null);
        setDiagnosticMessage(res.message ?? null);
        setMismatchReason(res.mismatchReason ?? 'amount_mismatch');
        setEdgeAmounts({
          paid: res.paidAmountUsd,
          expected: res.expectedAmountUsd,
          remaining: res.remainingAmountUsd,
        });
        setStatus('PARTIAL');
      } else if (resolvedStatus === 'UNDER_REVIEW' || res.code === 'OVERPAYMENT_REVIEW') {
        setPollError(null);
        setDiagnosticMessage(res.message ?? null);
        setMismatchReason(res.mismatchReason ?? null);
        setEdgeAmounts({
          paid: res.paidAmountUsd,
          expected: res.expectedAmountUsd,
          excess: res.excessAmountUsd,
        });
        setStatus('UNDER_REVIEW');
      } else if (resolvedStatus === 'EXPIRED') {
        setPollError(null);
        setDiagnosticMessage(null);
        setStatus('EXPIRED');
      } else if (resolvedStatus === 'FAILED') {
        setPollError(null);
        setDiagnosticMessage(null);
        setMismatchReason(res.mismatchReason ?? null);
        setStatus('FAILED');
      } else if (res.verificationError) {
        setPollError(res.verificationError);
        setDiagnosticMessage(null);
        const suggested =
          typeof res.retryAfterMs === 'number' && Number.isFinite(res.retryAfterMs) && res.retryAfterMs > 0
            ? res.retryAfterMs
            : res.unavailable
              ? 60_000
              : 15_000;
        return Math.min(60_000, Math.max(10_000, suggested));
      } else if (
        (nextDiagnosticCode === 'RECORD_NOT_FOUND' ||
          nextDiagnosticCode === 'BAKONG_NOT_FOUND' ||
          nextDiagnosticCode === 'NOT_FOUND') &&
        res.message
      ) {
        setPollError(null);
        setDiagnosticMessage(res.message);
      } else {
        setPollError(null);
        setDiagnosticMessage(null);
      }
      return typeof res.retryAfterMs === 'number' && res.retryAfterMs > 0
        ? Math.min(60_000, Math.max(3_000, res.retryAfterMs))
        : null;
    },
    [tranId, qrMd5, payment?.provider, authHeaders, onPaid]
  );

  // Poll backend verification immediately on open, using adaptive backoff (3s healthy, up to 60s on
  // upstream 503/429 outages), and during a 2-minute grace window every 10s if the client timer hits EXPIRED.
  useEffect(() => {
    if (
      !payment ||
      (!tranId && !qrMd5) ||
      !authHeaders.accessToken ||
      (status !== 'PENDING' &&
        status !== 'EXPIRED' &&
        status !== 'PARTIAL' &&
        status !== 'UNDER_REVIEW') ||
      isGatewayUnconfigured
    ) {
      return;
    }

    let cancelled = false;
    let inFlight = false;
    let timeoutId: number | null = null;
    const graceStartedAt = status === 'EXPIRED' ? Date.now() : null;
    const baseIntervalMs = status === 'EXPIRED' ? 10_000 : 3_000;

    const scheduleNext = (delayMs: number) => {
      if (cancelled) return;
      if (graceStartedAt !== null && Date.now() - graceStartedAt > 120_000) {
        return;
      }
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => {
        timeoutId = null;
        void pollOnce();
      }, delayMs);
    };

    const pollOnce = async () => {
      if (cancelled || inFlight) return;
      if (graceStartedAt !== null && Date.now() - graceStartedAt > 120_000) {
        return;
      }
      if (typeof document !== 'undefined' && document.hidden) {
        scheduleNext(Math.max(baseIntervalMs, 10_000));
        return;
      }
      inFlight = true;
      let nextDelay = baseIntervalMs;
      try {
        const suggested = await runStatusCheck(() => cancelled);
        if (typeof suggested === 'number' && Number.isFinite(suggested) && suggested > 0) {
          nextDelay = Math.max(baseIntervalMs, suggested);
        }
      } catch {
        nextDelay = 15_000;
        if (!cancelled && status === 'PENDING') {
          setPollError(dict.topup.modalTimeoutNotice);
        }
      } finally {
        inFlight = false;
        scheduleNext(nextDelay);
      }
    };

    const handleVisibilityChange = () => {
      if (!cancelled && typeof document !== 'undefined' && !document.hidden) {
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
          timeoutId = null;
        }
        void pollOnce();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    void pollOnce();
    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [payment, tranId, qrMd5, authHeaders, status, isGatewayUnconfigured, runStatusCheck, dict.topup.modalTimeoutNotice]);

  async function handleManualCheck() {
    if ((!tranId && !qrMd5) || checkingManual || isGatewayUnconfigured) return;
    setCheckingManual(true);
    try {
      await runStatusCheck();
    } catch {
      setPollError(dict.topup.modalTimeoutNotice);
    } finally {
      setCheckingManual(false);
    }
  }

  function handleSelectReceiptFile(e: React.ChangeEvent<HTMLInputElement>) {
    setReportError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const mime = (file.type || '').toLowerCase();
    if (!ALLOWED_RECEIPT_TYPES.has(mime)) {
      setReportError(
        isKm
          ? 'សូមជ្រើសរើសរូបភាព PNG, JPEG, WEBP ឬ GIF ប៉ុណ្ណោះ។'
          : 'Please choose a PNG, JPEG, WEBP, or GIF image.'
      );
      e.target.value = '';
      return;
    }
    if (file.size <= 0 || file.size > MAX_RECEIPT_BYTES) {
      setReportError(
        isKm
          ? 'ទំហំរូបវិក្កយបត្រត្រូវតូចជាង 5 MB។'
          : 'Receipt image must be 5 MB or smaller.'
      );
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        setReportError(isKm ? 'មិនអាចអានរូបភាពបានទេ។' : 'Could not read image file.');
        return;
      }
      setReceiptFile({
        dataUrl,
        name: file.name,
        mime: mime === 'image/jpg' ? 'image/jpeg' : mime,
        size: file.size,
      });
    };
    reader.onerror = () => {
      setReportError(isKm ? 'មិនអាចអានរូបភាពបានទេ។' : 'Could not read image file.');
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmitReceiptReport(e: React.FormEvent) {
    e.preventDefault();
    if (!tranId || submittingReport) return;
    const cleanRef = referenceCode.trim();
    const cleanNotes = reportNotes.trim();
    if (!receiptFile && !cleanRef) {
      setReportError(
        isKm
          ? 'សូមបញ្ចូលរូបវិក្កយបត្រ ឬលេខយោងធនាគារ (Reference Code)។'
          : 'Please upload a receipt screenshot or enter your bank reference code.'
      );
      return;
    }
    setReportError(null);
    setSubmittingReport(true);
    try {
      const res = await submitManualVerification(authHeaders, tranId, {
        reference_code: cleanRef || undefined,
        receipt_image_data: receiptFile?.dataUrl || undefined,
        receipt_file_name: receiptFile?.name || undefined,
        receipt_mime: receiptFile?.mime || undefined,
        receipt_size: receiptFile?.size || undefined,
        notes: cleanNotes || undefined,
      });
      setSubmittedCaseId(res.case_id || 'SENT');
      setStatus('VERIFYING_MANUAL');
      setPollError(null);
      dispatchUserPaymentSubmitted(tranId);
    } catch (err) {
      setReportError(
        err instanceof Error
          ? err.message
          : isKm
            ? 'ផ្ញើរបាយការណ៍បង់ប្រាក់មិនបានសម្រេច សូមព្យាយាមម្ដងទៀត។'
            : 'Failed to submit payment report. Please try again.'
      );
    } finally {
      setSubmittingReport(false);
    }
  }

  useEffect(() => {
    if (!payment) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [payment, onClose]);

  if (!payment) return null;

  const amountLabel =
    payment.currency === 'KHR'
      ? `${payment.amountUsd.toLocaleString()} KHR`
      : `$${payment.amountUsd.toFixed(2)}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/70 p-3 sm:p-5 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="khqr-modal-title"
      onClick={onClose}
    >
      <div
        data-testid="khqr-modal-card"
        className="w-full max-w-[380px] sm:max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-[#111A2E]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* KHQR Header Bar */}
        <div className="flex shrink-0 items-center justify-between bg-[#E1232E] px-4 py-2.5 sm:px-5 sm:py-3 text-white">
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-white px-2 py-0.5 text-xs font-extrabold tracking-wide text-[#E1232E]">
              KHQR
            </span>
            <h2 id="khqr-modal-title" className="text-sm font-bold">
              {dict.topup.modalTitle}
            </h2>
          </div>
          <button
            type="button"
            aria-label={dict.topup.modalClose}
            onClick={onClose}
            className="rounded-lg p-1 text-white/85 hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-3 p-4 sm:p-5 text-center">
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {dict.topup.modalSubtitle}
          </p>

          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-[#0B1220]">
            <p className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">{amountLabel}</p>
            <p className="mt-0.5 text-xs font-semibold text-amber-600 dark:text-amber-300">
              +{payment.credits.toLocaleString()} {dict.header.creditUnit} · {payment.method}
            </p>
          </div>

          {status === 'PAID' ? (
            <div className="rounded-2xl border border-emerald-500/40 bg-emerald-50 p-6 dark:bg-emerald-500/10">
              <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
              <p className="mt-2.5 text-base font-extrabold text-emerald-700 dark:text-emerald-300">
                {dict.topup.modalPaidTitle}
              </p>
              <p className="mt-1 text-xs font-medium text-emerald-800/90 dark:text-emerald-200/90">
                {isKm
                  ? 'Admin បានបញ្ជាក់ការទូទាត់រួចរាល់។ សូមពិនិត្យ Credit ក្នុងគណនីរបស់អ្នក!'
                  : 'Payment confirmed! Please check your credited balance in your account.'}
              </p>
              {updatedWallet && (
                <p className="mt-2 font-mono text-xs font-bold text-emerald-800 dark:text-emerald-200">
                  ${updatedWallet.balanceUsd.toFixed(2)} · {updatedWallet.credits.toLocaleString()} {dict.header.creditUnit}
                </p>
              )}
              {diagnosticCode && (
                <p className="mt-1 font-mono text-[10px] font-semibold uppercase tracking-wide text-emerald-600/80 dark:text-emerald-300/80">
                  {diagnosticCode}
                </p>
              )}
            </div>
          ) : status === 'VERIFYING_MANUAL' ? (
            <div className="rounded-2xl border border-sky-500/40 bg-sky-50 p-5 dark:bg-sky-500/10">
              <Clock className="mx-auto h-11 w-11 text-[#0088FF]" />
              <p className="mt-2 text-sm font-extrabold text-sky-900 dark:text-sky-200">
                {isKm
                  ? 'បានផ្ញើរបាយការណ៍បង់ប្រាក់ទៅ Admin រួចរាល់!'
                  : 'Payment report sent to Admin!'}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-sky-800/90 dark:text-sky-200/85">
                {isKm
                  ? 'ប្រព័ន្ធបានជូនដំណឹងទៅ Admin ភ្លាមៗ។ ពេល Admin បញ្ជាក់ អ្នកនឹងទទួលសំឡេង & សារជូនដំណឹងឱ្យពិនិត្យ Credit របស់អ្នក។'
                  : 'Admin has been alerted loudly to verify your payment. You will get an alert as soon as your credits are approved.'}
              </p>
              {submittedCaseId && (
                <p className="mt-2 font-mono text-[11px] font-bold text-sky-700 dark:text-sky-300">
                  Case ID: {submittedCaseId}
                </p>
              )}
            </div>
          ) : status === 'PARTIAL' ? (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-50 p-5 dark:bg-amber-500/10">
              <AlertTriangle className="mx-auto h-11 w-11 text-amber-500" />
              <p className="mt-2 text-sm font-extrabold text-amber-800 dark:text-amber-300">
                {dict.topup.modalPartialTitle}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-amber-800/90 dark:text-amber-200/85">
                {diagnosticMessage ||
                  formatTemplate(dict.topup.modalPartialBody, {
                    paid: (edgeAmounts?.paid ?? 0).toFixed(2),
                    expected: (edgeAmounts?.expected ?? payment.amountUsd).toFixed(2),
                    remaining: (edgeAmounts?.remaining ?? payment.amountUsd).toFixed(2),
                  })}
              </p>
              <p className="mt-1.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-amber-700/80 dark:text-amber-300/80">
                {diagnosticCode || 'UNDERPAYMENT'}
              </p>
            </div>
          ) : status === 'UNDER_REVIEW' ? (
            <div className="rounded-2xl border border-sky-500/40 bg-sky-50 p-5 dark:bg-sky-500/10">
              <Clock className="mx-auto h-11 w-11 text-[#0088FF]" />
              <p className="mt-2 text-sm font-extrabold text-sky-800 dark:text-sky-300">
                {dict.topup.modalReviewTitle}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-sky-800/90 dark:text-sky-200/85">
                {diagnosticMessage ||
                  formatTemplate(dict.topup.modalReviewBody, {
                    paid: (edgeAmounts?.paid ?? payment.amountUsd).toFixed(2),
                    expected: (edgeAmounts?.expected ?? payment.amountUsd).toFixed(2),
                    excess: (edgeAmounts?.excess ?? 0).toFixed(2),
                  })}
              </p>
              <p className="mt-1.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-sky-700/80 dark:text-sky-300/80">
                {diagnosticCode || 'OVERPAYMENT_REVIEW'}
              </p>
            </div>
          ) : status === 'FAILED' ? (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-50 p-5 dark:bg-rose-500/10">
              <XCircle className="mx-auto h-11 w-11 text-rose-500" />
              <p className="mt-2 text-sm font-extrabold text-rose-700 dark:text-rose-300">
                {dict.topup.modalFailedTitle}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-rose-700/90 dark:text-rose-200/85">
                {dict.topup.modalMismatchBody}
              </p>
              {(diagnosticCode || mismatchReason) && (
                <p className="mt-1.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-rose-600/80 dark:text-rose-300/80">
                  {diagnosticCode || mismatchReason?.replace('_', ' ')}
                </p>
              )}
            </div>
          ) : (
            <div className="flex flex-col items-center">
              {isSubDollarUsd && !isGatewayUnconfigured && (
                <div className="mb-3 w-full rounded-xl border border-amber-400/40 bg-amber-50 px-3 py-2 text-left text-[11px] leading-relaxed text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                  <span className="inline-flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                    <span>{dict.topup.modalSubDollarWarning}</span>
                  </span>
                </div>
              )}
              {isGatewayUnconfigured ? (
                <div className="w-full rounded-2xl border border-amber-400/40 bg-amber-50 p-4 text-left dark:bg-amber-500/10">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                        {dict.topup.modalConfigTitle}
                      </p>
                      <p className="text-[11px] leading-relaxed text-amber-800/90 dark:text-amber-100/80">
                        {configNotice?.message || dict.topup.modalConfigBody}
                      </p>
                      {(configNotice?.missingEnvVars?.length ?? 0) > 0 && (
                        <p className="font-mono text-[10px] font-semibold text-amber-900 dark:text-amber-300">
                          {formatTemplate(dict.topup.modalMissingVars, {
                            vars: configNotice!.missingEnvVars.join(', '),
                          })}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-200 bg-white p-2.5 shadow-sm">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`KHQR ${tranId}`}
                      className={`h-40 w-40 sm:h-48 sm:w-48 object-contain ${status === 'EXPIRED' ? 'opacity-30 grayscale' : ''}`}
                    />
                  ) : (
                    <div className="flex h-40 w-40 sm:h-48 sm:w-48 items-center justify-center">
                      <Loader2 className="h-8 w-8 animate-spin text-[#0088FF]" />
                    </div>
                  )}
                </div>
              )}

              <div className="mt-3 flex items-center justify-center gap-2 text-xs font-semibold">
                {status === 'EXPIRED' ? (
                  <span className="text-rose-500">{dict.topup.modalExpired}</span>
                ) : (
                  <>
                    <Clock className="h-3.5 w-3.5 text-amber-500" />
                    <span className="text-slate-700 dark:text-slate-200">
                      {formatTemplate(dict.topup.modalExpiresIn, {
                        time: formatCountdown(secondsLeft),
                      })}
                    </span>
                  </>
                )}
              </div>

              {status === 'PENDING' && !isGatewayUnconfigured && (
                <div className="mt-2 space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <Loader2 className="h-3 w-3 animate-spin text-[#0088FF]" />
                    <span>
                      {dict.topup.modalChecking}
                      {diagnosticCode ? ` · ${diagnosticCode}` : ''}
                    </span>
                  </div>
                  {pollError && (
                    <p className="rounded-lg border border-amber-400/30 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                      {pollError}
                    </p>
                  )}
                  {!pollError && diagnosticMessage && (
                    <p className="max-w-sm rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-600 dark:border-slate-700/80 dark:bg-[#0B1220] dark:text-slate-300">
                      {diagnosticMessage}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-[#0B1220] dark:text-slate-400">
            <span className="font-semibold">{dict.topup.modalTranId}: </span>
            <span className="font-mono text-slate-800 dark:text-slate-200">{tranId}</span>
          </div>

          {/* Upload Payment Proof / Report Payment to Admin */}
          {status !== 'PAID' && status !== 'VERIFYING_MANUAL' && authHeaders.accessToken && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-50/70 p-3 text-left dark:border-amber-400/30 dark:bg-amber-500/10">
              <button
                type="button"
                onClick={() => setReportOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-2 text-xs font-bold text-amber-900 dark:text-amber-200"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Upload className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  {isKm
                    ? 'បានបង់ប្រាក់រួច? អាប់ឡូតវិក្កយបត្រផ្ញើ Admin បញ្ជាក់'
                    : 'Already paid? Upload receipt for Admin review'}
                </span>
                <span className="text-[11px] font-semibold underline underline-offset-2">
                  {reportOpen ? (isKm ? 'លាក់' : 'Hide') : isKm ? 'បើក' : 'Upload'}
                </span>
              </button>

              {reportOpen && (
                <form onSubmit={handleSubmitReceiptReport} className="mt-2.5 space-y-2.5 border-t border-amber-400/25 pt-2.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={handleSelectReceiptFile}
                    className="hidden"
                  />

                  {receiptFile ? (
                    <div className="flex items-center gap-2.5 rounded-lg border border-amber-400/40 bg-white/90 p-2 dark:bg-[#0B1220]">
                      <img
                        src={receiptFile.dataUrl}
                        alt={receiptFile.name}
                        className="h-12 w-12 shrink-0 rounded-md object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                          {receiptFile.name}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          {(receiptFile.size / 1024).toFixed(0)} KB
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setReceiptFile(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        aria-label={isKm ? 'លុបរូបភាព' : 'Remove image'}
                        className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-amber-500/60 bg-white/75 px-3 py-2.5 text-xs font-semibold text-amber-900 transition hover:bg-white dark:bg-[#0B1220]/80 dark:text-amber-200 dark:hover:bg-[#0B1220]"
                    >
                      <Upload className="h-4 w-4" />
                      <span>
                        {isKm
                          ? 'ជ្រើសរើសរូបវិក្កយបត្រ (PNG/JPG ≤ 5MB)'
                          : 'Choose receipt screenshot (PNG/JPG ≤ 5MB)'}
                      </span>
                    </button>
                  )}

                  <input
                    type="text"
                    value={referenceCode}
                    onChange={(e) => setReferenceCode(e.target.value)}
                    placeholder={
                      isKm
                        ? 'លេខយោងធនាគារ (Reference Code - មិនបង្ខំ)'
                        : 'Bank reference code (optional)'
                    }
                    maxLength={100}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0088FF] focus:outline-none dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
                  />

                  <input
                    type="text"
                    value={reportNotes}
                    onChange={(e) => setReportNotes(e.target.value)}
                    placeholder={
                      isKm
                        ? 'កំណត់ចំណាំខ្លីៗ (ឧ. ផ្ញើពី ABA ...)'
                        : 'Short note (optional)'
                    }
                    maxLength={300}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0088FF] focus:outline-none dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
                  />

                  {reportError && (
                    <p className="rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-medium text-rose-600 dark:text-rose-300">
                      {reportError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={submittingReport}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-amber-500 disabled:opacity-60"
                  >
                    {submittingReport ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    {submittingReport
                      ? isKm
                        ? 'កំពុងផ្ញើទៅ Admin...'
                        : 'Sending to Admin...'
                      : isKm
                        ? 'ផ្ញើរបាយការណ៍ទៅ Admin បញ្ជាក់'
                        : 'Send Payment Report to Admin'}
                  </button>
                </form>
              )}
            </div>
          )}

          {/* Direct Admin Contact Strip (Telegram / Bot Chat / Call Phone) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-2.5 text-left dark:border-slate-800 dark:bg-[#0B1220]">
            <p className="mb-2 text-center text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              {isKm
                ? 'ត្រូវការបញ្ជាក់លឿន? ទាក់ទង Admin ផ្ទាល់៖'
                : 'Need fast confirmation? Contact Admin directly:'}
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              <a
                href={telegramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2 py-2 text-[11px] font-bold text-sky-600 transition hover:bg-sky-500/20 dark:text-sky-300"
              >
                <Send className="h-3.5 w-3.5 shrink-0" />
                <span>Telegram</span>
              </a>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate('/telegram-bot');
                }}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2 py-2 text-[11px] font-bold text-indigo-600 transition hover:bg-indigo-500/20 dark:text-indigo-300"
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{isKm ? 'ឆាត Bot' : 'Bot Chat'}</span>
              </button>
              <a
                href={adminPhoneHref}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-2 text-[11px] font-bold text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
                title={adminPhoneDisplay}
              >
                <Phone className="h-3.5 w-3.5 shrink-0" />
                <span>{isKm ? 'តេ Admin' : 'Call'}</span>
              </a>
            </div>
            <p className="mt-1.5 text-center font-mono text-[10px] text-slate-500 dark:text-slate-400">
              {adminPhoneDisplay} · @{telegramUsername.replace(/^@/, '')}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            {(status === 'PENDING' ||
              status === 'EXPIRED' ||
              status === 'PARTIAL' ||
              status === 'UNDER_REVIEW' ||
              status === 'VERIFYING_MANUAL') &&
              !isGatewayUnconfigured &&
              authHeaders.accessToken && (
              <button
                type="button"
                disabled={checkingManual}
                onClick={handleManualCheck}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#0088FF]/40 bg-[#0088FF]/10 px-4 py-2 text-xs font-bold text-[#0088FF] transition hover:bg-[#0088FF]/20 disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checkingManual ? 'animate-spin' : ''}`} />
                {checkingManual ? dict.topup.modalCheckingNow : dict.topup.modalCheckNow}
              </button>
            )}
            {payment.checkout_url && status === 'PENDING' && (
              <a
                href={payment.checkout_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0088FF] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#0286F9]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {dict.topup.openCheckout}
              </a>
            )}
            {sandboxAvailable && status === 'PENDING' && (
              <button
                type="button"
                disabled={verifyingSandbox}
                onClick={() => onVerifySandbox(tranId)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-500 disabled:opacity-60"
              >
                {verifyingSandbox ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                {verifyingSandbox ? dict.topup.verifying : dict.topup.verifySandbox}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {dict.topup.modalClose}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
