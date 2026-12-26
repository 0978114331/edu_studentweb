import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  ImagePlus,
  Loader2,
  RefreshCw,
  Send,
  Trash2,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { useLang } from '@/context/LanguageContext';
import { formatTemplate, getDashboardDict } from '@/lib/dashboardI18n';
import {
  PAYMENT_RESOLVED_EVENT,
  USER_SOUND_STORAGE_KEY,
  dispatchUserPaymentSubmitted,
  forceUnlockPaymentAlertAudio,
  isSoundAlertEnabled,
  playUserConfirmedSound,
  playUserRejectedSound,
  setSoundAlertEnabled,
  type PaymentResolvedEventDetail,
} from '@/lib/paymentSoundAlerts';
import {
  checkBakongPaymentStatus,
  fetchPaymentStatus,
  submitManualVerification,
  type PendingPayment,
} from '@/lib/walletApi';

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

async function compressReceiptImageFile(file: File): Promise<{
  dataUrl: string;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
}> {
  const readRaw = () =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(new Error('Unable to read image file.'));
      reader.readAsDataURL(file);
    });

  const rawDataUrl = await readRaw();
  if (!rawDataUrl) {
    throw new Error('Could not read the selected image.');
  }

  // Keep small files (< 350KB) or GIFs untouched; compress larger PNG/JPEG screenshots via canvas
  if (file.type === 'image/gif' || file.size <= 350_000) {
    return {
      dataUrl: rawDataUrl,
      mimeType: file.type || 'image/png',
      fileName: file.name || 'receipt.png',
      sizeBytes: file.size,
    };
  }

  return await new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1400;
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({
            dataUrl: rawDataUrl,
            mimeType: file.type || 'image/png',
            fileName: file.name || 'receipt.png',
            sizeBytes: file.size,
          });
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const compressedUrl = canvas.toDataURL('image/jpeg', 0.82);
        const approxBytes = Math.round((compressedUrl.length * 3) / 4);
        resolve({
          dataUrl: compressedUrl,
          mimeType: 'image/jpeg',
          fileName: (file.name || 'receipt').replace(/\.[^.]+$/, '') + '.jpg',
          sizeBytes: approxBytes,
        });
      } catch {
        resolve({
          dataUrl: rawDataUrl,
          mimeType: file.type || 'image/png',
          fileName: file.name || 'receipt.png',
          sizeBytes: file.size,
        });
      }
    };
    img.onerror = () => {
      resolve({
        dataUrl: rawDataUrl,
        mimeType: file.type || 'image/png',
        fileName: file.name || 'receipt.png',
        sizeBytes: file.size,
      });
    };
    img.src = rawDataUrl;
  });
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

  // Sound toggle state synced with USER_SOUND_STORAGE_KEY
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    isSoundAlertEnabled(USER_SOUND_STORAGE_KEY)
  );

  // Manual receipt upload form state
  const [showReceiptForm, setShowReceiptForm] = useState(false);
  const [receiptFile, setReceiptFile] = useState<{
    dataUrl: string;
    mimeType: string;
    fileName: string;
    sizeBytes: number;
  } | null>(null);
  const [refCode, setRefCode] = useState('');
  const [notes, setNotes] = useState('');
  const [submittingReceipt, setSubmittingReceipt] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [submittedCaseId, setSubmittedCaseId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const paidNotifiedRef = useRef<string | null>(null);
  const failedSoundRef = useRef<string | null>(null);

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
      width: 176,
      margin: 1,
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
    const initialStatus =
      payment.status === 'paid' || payment.status === 'credited'
        ? 'PAID'
        : payment.status === 'failed'
          ? 'FAILED'
          : payment.status === 'verifying_manual'
            ? 'VERIFYING_MANUAL'
            : 'PENDING';
    setStatus(initialStatus);
    setPollError(null);
    setDiagnosticCode(null);
    setDiagnosticMessage(null);
    setMismatchReason(null);
    setEdgeAmounts(null);
    setUpdatedWallet(null);
    setShowReceiptForm(false);
    setReceiptFile(null);
    setRefCode('');
    setNotes('');
    setReceiptError(null);
    setSubmittedCaseId(payment.case_id ?? null);
    paidNotifiedRef.current =
      payment.status === 'paid' || payment.status === 'credited' ? tranId : null;
    failedSoundRef.current = payment.status === 'failed' ? tranId : null;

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

  // Sync instantly when Admin approves or rejects in real time via UserPaymentAlertWatcher
  useEffect(() => {
    if (!payment || !tranId) return;
    const handleResolved = (ev: Event) => {
      const custom = ev as CustomEvent<PaymentResolvedEventDetail>;
      const detail = custom.detail;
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
        setPollError(null);
        setDiagnosticMessage(detail.rejectedReason ?? null);
        setStatus('FAILED');
        failedSoundRef.current = tranId;
      }
    };
    window.addEventListener(PAYMENT_RESOLVED_EVENT, handleResolved);
    return () => window.removeEventListener(PAYMENT_RESOLVED_EVENT, handleResolved);
  }, [payment, tranId, onPaid]);

  const runStatusCheck = useCallback(
    async (isCancelled?: () => boolean) => {
      if ((!tranId && !qrMd5) || !authHeaders.accessToken) return;
      const res =
        payment?.provider === 'bakong' && qrMd5
          ? await checkBakongPaymentStatus(authHeaders, { md5: qrMd5, tranId })
          : await fetchPaymentStatus(authHeaders, tranId, qrMd5);
      if (isCancelled?.()) return;
      const nextDiagnosticCode = res.diagnosticCode ?? res.code ?? res.paymentStatus ?? null;
      setDiagnosticCode(nextDiagnosticCode);
      if (res.code === 'GATEWAY_NOT_CONFIGURED') {
        setPollError(null);
        setDiagnosticMessage(null);
        setConfigNotice({
          message: res.message ?? res.error ?? null,
          missingEnvVars: res.missingEnvVars ?? [],
        });
        return;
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
          playUserConfirmedSound();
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
        setStatus((curr) => (curr === 'VERIFYING_MANUAL' ? curr : 'EXPIRED'));
      } else if (resolvedStatus === 'FAILED') {
        setPollError(null);
        setDiagnosticMessage(res.message ?? null);
        setMismatchReason(res.mismatchReason ?? null);
        setStatus('FAILED');
        if (failedSoundRef.current !== tranId) {
          failedSoundRef.current = tranId;
          playUserRejectedSound();
        }
      } else if (res.verificationError) {
        setPollError(res.verificationError);
        setDiagnosticMessage(null);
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
    },
    [tranId, qrMd5, payment?.provider, authHeaders, onPaid]
  );

  // Poll backend verification immediately on open, every 2.5s while PENDING/PARTIAL/UNDER_REVIEW/VERIFYING_MANUAL,
  // and during a 2-minute grace window every 10s if the client timer hits EXPIRED.
  useEffect(() => {
    if (
      !payment ||
      (!tranId && !qrMd5) ||
      !authHeaders.accessToken ||
      (status !== 'PENDING' &&
        status !== 'EXPIRED' &&
        status !== 'PARTIAL' &&
        status !== 'UNDER_REVIEW' &&
        status !== 'VERIFYING_MANUAL') ||
      (isGatewayUnconfigured && status !== 'VERIFYING_MANUAL')
    ) {
      return;
    }

    let cancelled = false;
    let inFlight = false;
    const graceStartedAt = status === 'EXPIRED' ? Date.now() : null;
    const intervalMs =
      status === 'EXPIRED' ? 10_000 : status === 'VERIFYING_MANUAL' ? 4_000 : 2_500;

    const pollOnce = async () => {
      if (cancelled || inFlight) return;
      if (graceStartedAt !== null && Date.now() - graceStartedAt > 120_000) {
        return;
      }
      inFlight = true;
      try {
        await runStatusCheck(() => cancelled);
      } catch {
        if (!cancelled && status === 'PENDING') {
          setPollError(dict.topup.modalTimeoutNotice);
        }
      } finally {
        inFlight = false;
      }
    };

    void pollOnce();
    const intervalId = window.setInterval(pollOnce, intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [payment, tranId, qrMd5, authHeaders, status, isGatewayUnconfigured, runStatusCheck, dict.topup.modalTimeoutNotice]);

  async function handleManualCheck() {
    if ((!tranId && !qrMd5) || checkingManual) return;
    if (isGatewayUnconfigured && status !== 'VERIFYING_MANUAL') return;
    void forceUnlockPaymentAlertAudio();
    setCheckingManual(true);
    try {
      await runStatusCheck();
    } catch {
      setPollError(dict.topup.modalTimeoutNotice);
    } finally {
      setCheckingManual(false);
    }
  }

  function handleToggleSound() {
    const next = !soundEnabled;
    setSoundEnabled(next);
    setSoundAlertEnabled(USER_SOUND_STORAGE_KEY, next);
    if (next) {
      void forceUnlockPaymentAlertAudio().then(() => {
        playUserConfirmedSound({ force: true });
      });
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setReceiptError(null);
    try {
      const processed = await compressReceiptImageFile(file);
      setReceiptFile(processed);
    } catch (err) {
      setReceiptError(err instanceof Error ? err.message : 'Unable to read receipt image.');
    }
  }

  async function handleSubmitManualReceipt(e: React.FormEvent) {
    e.preventDefault();
    if (!tranId || !authHeaders.accessToken || submittingReceipt) return;
    if (!receiptFile && !refCode.trim()) {
      setReceiptError(dict.topup.modalReceiptRequired);
      return;
    }
    void forceUnlockPaymentAlertAudio();
    setSubmittingReceipt(true);
    setReceiptError(null);
    try {
      const res = await submitManualVerification(authHeaders, tranId, {
        referenceCode: refCode.trim() || undefined,
        receiptImageData: receiptFile?.dataUrl,
        receiptFileName: receiptFile?.fileName,
        receiptMimeType: receiptFile?.mimeType,
        receiptSizeBytes: receiptFile?.sizeBytes,
        notes: notes.trim() || undefined,
      });
      dispatchUserPaymentSubmitted(tranId);
      setSubmittedCaseId(res.caseId ?? null);
      setShowReceiptForm(false);
      if (res.paymentStatus === 'PAID' || res.credited) {
        const nextBalance = typeof res.balanceUsd === 'number' ? res.balanceUsd : res.balance;
        const nextCredits = typeof res.credits === 'number' ? res.credits : res.credit;
        setStatus('PAID');
        if (typeof nextBalance === 'number' && typeof nextCredits === 'number') {
          setUpdatedWallet({ balanceUsd: nextBalance, credits: nextCredits });
        }
        if (paidNotifiedRef.current !== tranId) {
          paidNotifiedRef.current = tranId;
          playUserConfirmedSound();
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
      } else {
        setStatus('VERIFYING_MANUAL');
      }
    } catch (err) {
      setReceiptError(err instanceof Error ? err.message : 'Failed to submit receipt.');
    } finally {
      setSubmittingReceipt(false);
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

  const canShowReceiptUpload =
    Boolean(authHeaders.accessToken) &&
    (status === 'PENDING' ||
      status === 'EXPIRED' ||
      status === 'PARTIAL' ||
      status === 'UNDER_REVIEW');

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
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleToggleSound}
              aria-pressed={soundEnabled}
              aria-label={soundEnabled ? 'Mute sound alerts' : 'Enable sound alerts'}
              className="rounded-lg p-1.5 text-white/85 transition hover:bg-white/15 hover:text-white"
              title={
                lang === 'km'
                  ? soundEnabled
                    ? 'សំឡេងជូនដំណឹង: បើក'
                    : 'សំឡេងជូនដំណឹង: បិទ'
                  : soundEnabled
                    ? 'Sound alerts: On'
                    : 'Sound alerts: Off'
              }
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>
            <button
              type="button"
              aria-label={dict.topup.modalClose}
              onClick={onClose}
              className="rounded-lg p-1.5 text-white/85 transition hover:bg-white/15 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto space-y-2 p-3.5 sm:p-4 text-center">
          <p className="text-[11px] leading-snug text-slate-600 dark:text-slate-300">
            {dict.topup.modalSubtitle}
          </p>

          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-slate-800 dark:bg-[#0B1220]">
            <p className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">{amountLabel}</p>
            <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-300">
              +{payment.credits.toLocaleString()} {dict.header.creditUnit} · {payment.method}
            </p>
          </div>

          {status === 'PAID' ? (
            <div className="rounded-2xl border border-emerald-500/40 bg-emerald-50 p-6 dark:bg-emerald-500/10">
              <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
              <p className="mt-2.5 text-base font-extrabold text-emerald-700 dark:text-emerald-300">
                {dict.topup.modalPaidTitle}
              </p>
              {updatedWallet && (
                <p className="mt-1.5 font-mono text-xs font-bold text-emerald-800 dark:text-emerald-200">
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
            <div className="rounded-2xl border border-amber-500/40 bg-amber-50 p-5 dark:bg-amber-500/10">
              <Clock className="mx-auto h-11 w-11 text-amber-500" />
              <p className="mt-2.5 text-sm font-extrabold text-amber-800 dark:text-amber-300">
                {dict.topup.modalVerifyingTitle}
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-amber-800/90 dark:text-amber-200/85">
                {dict.topup.modalVerifyingBody}
              </p>
              {submittedCaseId && (
                <p className="mt-2 inline-block rounded-lg border border-amber-500/30 bg-white/80 px-2.5 py-1 font-mono text-[11px] font-bold text-amber-900 dark:bg-[#0B1220] dark:text-amber-200">
                  {dict.topup.modalCaseId}: {submittedCaseId}
                </p>
              )}
              {receiptFile && (
                <div className="mt-3 flex justify-center">
                  <img
                    src={receiptFile.dataUrl}
                    alt={dict.topup.modalReceiptPreview}
                    className="h-24 w-auto rounded-xl border border-amber-400/50 object-contain shadow-sm"
                  />
                </div>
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
                {diagnosticMessage || dict.topup.modalMismatchBody}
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
                <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`KHQR ${tranId}`}
                      className={`h-32 w-32 sm:h-36 sm:w-36 object-contain ${status === 'EXPIRED' ? 'opacity-30 grayscale' : ''}`}
                    />
                  ) : (
                    <div className="flex h-32 w-32 sm:h-36 sm:w-36 items-center justify-center">
                      <Loader2 className="h-7 w-7 animate-spin text-[#0088FF]" />
                    </div>
                  )}
                </div>
              )}

              <div className="mt-2 flex items-center justify-center gap-1.5 text-xs font-semibold">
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
                <div className="mt-1 space-y-1">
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

          {/* Inline Receipt Image Upload & Reference Submission Form */}
          {showReceiptForm && canShowReceiptUpload && (
            <form
              onSubmit={handleSubmitManualReceipt}
              data-testid="khqr-manual-receipt-form"
              className="rounded-2xl border border-amber-400/40 bg-amber-50/70 p-2.5 sm:p-3 text-left space-y-2 dark:border-amber-400/30 dark:bg-amber-500/10"
            >
              <p className="text-[11px] font-semibold leading-snug text-amber-900 dark:text-amber-200">
                {dict.topup.modalManualBankHint}
              </p>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleFileSelect}
                className="hidden"
              />

              {receiptFile ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-white p-1.5 dark:bg-[#0B1220]">
                  <div className="flex items-center gap-2 min-w-0">
                    <img
                      src={receiptFile.dataUrl}
                      alt={dict.topup.modalReceiptPreview}
                      className="h-10 w-10 shrink-0 rounded-lg border border-slate-200 object-cover dark:border-slate-700"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-[11px] font-bold text-slate-800 dark:text-slate-100">
                        {receiptFile.fileName}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        {Math.max(1, Math.round(receiptFile.sizeBytes / 1024))} KB
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setReceiptFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {dict.topup.modalRemoveReceipt}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  data-testid="khqr-upload-receipt-btn"
                  className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-amber-400/60 bg-white/80 px-3 py-2 text-xs font-bold text-amber-800 transition hover:border-amber-500 hover:bg-white dark:bg-[#0B1220] dark:text-amber-200"
                >
                  <ImagePlus className="h-4 w-4 text-amber-500" />
                  <span>{dict.topup.modalUploadReceipt}</span>
                </button>
              )}

              <input
                type="text"
                value={refCode}
                onChange={(e) => setRefCode(e.target.value)}
                placeholder={dict.topup.modalRefCodePlaceholder}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
              />

              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={dict.topup.modalNotesPlaceholder}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
              />

              {receiptError && (
                <p className="rounded-lg border border-rose-500/30 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
                  {receiptError}
                </p>
              )}

              <button
                type="submit"
                data-testid="khqr-send-receipt-submit"
                disabled={submittingReceipt}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 transition hover:bg-amber-400 disabled:opacity-60"
              >
                {submittingReceipt ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>
                  {submittingReceipt ? dict.topup.modalSendingReceipt : dict.topup.modalSendToAdmin}
                </span>
              </button>
            </form>
          )}

          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-[#0B1220] dark:text-slate-400">
            <span className="font-semibold">{dict.topup.modalTranId}: </span>
            <span className="font-mono text-slate-800 dark:text-slate-200">{tranId}</span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            {(status === 'PENDING' ||
              status === 'EXPIRED' ||
              status === 'PARTIAL' ||
              status === 'UNDER_REVIEW' ||
              status === 'VERIFYING_MANUAL') &&
              (!isGatewayUnconfigured || status === 'VERIFYING_MANUAL') &&
              authHeaders.accessToken && (
                <button
                  type="button"
                  disabled={checkingManual}
                  onClick={handleManualCheck}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#0088FF]/40 bg-[#0088FF]/10 px-3.5 py-2 text-xs font-bold text-[#0088FF] transition hover:bg-[#0088FF]/20 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checkingManual ? 'animate-spin' : ''}`} />
                  {checkingManual ? dict.topup.modalCheckingNow : dict.topup.modalCheckNow}
                </button>
              )}

            {canShowReceiptUpload && (
              <button
                type="button"
                data-testid="khqr-toggle-receipt-form-btn"
                onClick={() => {
                  void forceUnlockPaymentAlertAudio();
                  setReceiptError(null);
                  setShowReceiptForm((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/50 bg-amber-500/15 px-3.5 py-2 text-xs font-bold text-amber-700 transition hover:bg-amber-500/25 dark:text-amber-300"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                {showReceiptForm ? dict.topup.modalCloseReceiptForm : dict.topup.modalSubmitReceipt}
              </button>
            )}

            {payment.checkout_url && status === 'PENDING' && (
              <a
                href={payment.checkout_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0088FF] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#0286F9]"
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
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-500 disabled:opacity-60"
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
