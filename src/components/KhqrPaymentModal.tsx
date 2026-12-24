import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  ImagePlus,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { useLang } from '@/context/LanguageContext';
import { formatTemplate, getDashboardDict } from '@/lib/dashboardI18n';
import {
  buildBoundedPollSchedule,
  DEFAULT_POLL_MAX_WINDOW_MS,
  normalizePaymentUiState,
  validateReceiptUrlClient,
  type CanonicalPaymentUiState,
} from '@/lib/paymentPolling';
import {
  checkBakongPaymentStatus,
  fetchPaymentStatus,
  submitManualVerification,
  verifyPaymentNow,
  type PaymentStatusResponse,
  type PendingPayment,
} from '@/lib/walletApi';
import {
  PAYMENT_RESOLVED_EVENT,
  USER_SOUND_STORAGE_KEY,
  dispatchUserPaymentSubmitted,
  dispatchWalletUpdated,
  forceUnlockPaymentAlertAudio,
  isSoundAlertEnabled,
  playUserConfirmedSound,
  playUserRejectedSound,
  setSoundAlertEnabled,
  shouldNotifyPaymentEvent,
  unlockPaymentAlertAudio,
  type PaymentResolvedEventDetail,
} from '@/lib/paymentSoundAlerts';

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
  onPaid: (result: { balance?: number; balanceUsd?: number; credit?: number; credits?: number; creditsAdded?: number }) => void;
  onClose: () => void;
}

function formatCountdown(secondsLeft: number): string {
  const safe = Math.max(0, Math.floor(secondsLeft));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const ALLOWED_RECEIPT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_RECEIPT_FILE_BYTES = 5 * 1024 * 1024;
const COMPRESS_THRESHOLD_BYTES = 700 * 1024;
const MAX_RECEIPT_DIMENSION = 1280;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to read image'));
    };
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(file);
  });
}

async function compressReceiptPhotoToDataUrl(
  file: File
): Promise<{ dataUrl: string; mime: string; size: number; fileName: string }> {
  const originalDataUrl = await readFileAsDataUrl(file);
  if (file.size <= COMPRESS_THRESHOLD_BYTES && file.type === 'image/jpeg') {
    return { dataUrl: originalDataUrl, mime: file.type, size: file.size, fileName: file.name };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, MAX_RECEIPT_DIMENSION / Math.max(img.width || 1, img.height || 1));
      const targetW = Math.max(1, Math.round((img.width || 1) * scale));
      const targetH = Math.max(1, Math.round((img.height || 1) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ dataUrl: originalDataUrl, mime: file.type, size: file.size, fileName: file.name });
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const compressed = canvas.toDataURL('image/jpeg', 0.82);
      const b64Len = compressed.split(',')[1]?.length ?? 0;
      const approxBytes = Math.floor((b64Len * 3) / 4);
      if (approxBytes > 0 && approxBytes < file.size) {
        const baseName = file.name.replace(/\.[^.]+$/, '') || 'receipt';
        resolve({
          dataUrl: compressed,
          mime: 'image/jpeg',
          size: approxBytes,
          fileName: `${baseName}.jpg`,
        });
      } else {
        resolve({ dataUrl: originalDataUrl, mime: file.type, size: file.size, fileName: file.name });
      }
    };
    img.onerror = () => {
      resolve({ dataUrl: originalDataUrl, mime: file.type, size: file.size, fileName: file.name });
    };
    img.src = originalDataUrl;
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
  const [status, setStatus] = useState<CanonicalPaymentUiState>('PENDING');
  const [secondsLeft, setSecondsLeft] = useState<number>(600);
  const [pollTimedOut, setPollTimedOut] = useState<boolean>(false);
  const [showManualForm, setShowManualForm] = useState<boolean>(false);
  const [caseId, setCaseId] = useState<string | null>(null);
  const [referenceCode, setReferenceCode] = useState<string>('');
  const [receiptUrl, setReceiptUrl] = useState<string>('');
  const [showLinkInput, setShowLinkInput] = useState<boolean>(false);
  const [receiptPhotoData, setReceiptPhotoData] = useState<string | null>(null);
  const [receiptPhotoName, setReceiptPhotoName] = useState<string>('');
  const [receiptPhotoMime, setReceiptPhotoMime] = useState<string>('');
  const [receiptPhotoSize, setReceiptPhotoSize] = useState<number>(0);
  const [preparingPhoto, setPreparingPhoto] = useState<boolean>(false);
  const [submittedWithPhoto, setSubmittedWithPhoto] = useState<boolean>(false);
  const [rejectedReason, setRejectedReason] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [notes, setNotes] = useState<string>('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [submittingManual, setSubmittingManual] = useState<boolean>(false);
  const [configNotice, setConfigNotice] = useState<{
    message: string | null;
    missingEnvVars: string[];
  } | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [diagnosticCode, setDiagnosticCode] = useState<string | null>(null);
  const [diagnosticMessage, setDiagnosticMessage] = useState<string | null>(null);
  const [mismatchReason, setMismatchReason] = useState<string | null>(null);
  const [updatedWallet, setUpdatedWallet] = useState<{ balanceUsd: number; credits: number } | null>(null);
  const [checkingManual, setCheckingManual] = useState(false);
  const [soundOn, setSoundOn] = useState<boolean>(() => isSoundAlertEnabled(USER_SOUND_STORAGE_KEY));
  const paidNotifiedRef = useRef<string | null>(null);

  useEffect(() => {
    unlockPaymentAlertAudio();
  }, []);

  const toggleSound = () => {
    setSoundOn((prev) => {
      const next = !prev;
      setSoundAlertEnabled(USER_SOUND_STORAGE_KEY, next);
      if (next) playUserConfirmedSound({ force: true });
      return next;
    });
  };

  const tranId = payment?.tran_id || payment?.uniquePaymentId || '';
  const qrMd5 = payment?.qr_md5 ? payment.qr_md5.trim().toLowerCase() : null;
  const qrString = payment?.qr_string || '';
  const expiresAtIso = payment?.expires_at || '';

  // Automatically close the open QR / waiting modal immediately when payment is approved or rejected
  // so the floating "Top-up successful" / "Payment not approved" card displays cleanly first.
  useEffect(() => {
    if (!payment || !tranId) return;
    const handleResolved = (evt: Event) => {
      const detail = (evt as CustomEvent<PaymentResolvedEventDetail | undefined>).detail;
      if (!detail || detail.tranId !== tranId) return;
      if (detail.status === 'approved') {
        paidNotifiedRef.current = tranId;
        onPaid({
          balance: detail.newBalance,
          balanceUsd: detail.newBalance,
          credit: detail.newCredit,
          credits: detail.newCredit,
          creditsAdded: detail.creditsAdded,
        });
      }
      onClose();
    };
    window.addEventListener(PAYMENT_RESOLVED_EVENT, handleResolved);
    return () => window.removeEventListener(PAYMENT_RESOLVED_EVENT, handleResolved);
  }, [payment, tranId, onPaid, onClose]);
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
    const initialState = normalizePaymentUiState(payment.status);
    setStatus(initialState);
    setPollTimedOut(false);
    setShowManualForm(false);
    setCaseId(payment.case_id ?? null);
    setReferenceCode(payment.reference_code ?? '');
    setReceiptUrl('');
    setShowLinkInput(false);
    setReceiptPhotoData(null);
    setReceiptPhotoName('');
    setReceiptPhotoMime('');
    setReceiptPhotoSize(0);
    setPreparingPhoto(false);
    setSubmittedWithPhoto(false);
    setRejectedReason(null);
    setNotes('');
    setManualError(null);
    setSubmittingManual(false);
    setPollError(null);
    setDiagnosticCode(null);
    setDiagnosticMessage(null);
    setMismatchReason(null);
    setUpdatedWallet(null);
    paidNotifiedRef.current = initialState === 'CREDITED' ? tranId : null;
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

  const applyStatusResponse = useCallback(
    (res: PaymentStatusResponse) => {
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

      const rawStatus =
        res.canonicalStatus ??
        (typeof res.status === 'string' ? res.status : res.paymentStatus);
      const nextUiState = normalizePaymentUiState(rawStatus);

      if (nextUiState === 'CREDITED') {
        setPollError(null);
        setDiagnosticMessage(null);
        setMismatchReason(null);
        setShowManualForm(false);
        setPollTimedOut(false);
        setStatus('CREDITED');
        const nextBalance = typeof res.balanceUsd === 'number' ? res.balanceUsd : res.balance;
        const nextCredits = typeof res.credits === 'number' ? res.credits : res.credit;
        if (typeof nextBalance === 'number' && typeof nextCredits === 'number') {
          setUpdatedWallet({ balanceUsd: nextBalance, credits: nextCredits });
        }
        if (paidNotifiedRef.current !== tranId) {
          paidNotifiedRef.current = tranId;
          if (shouldNotifyPaymentEvent(`user-confirmed:${tranId}`)) {
            playUserConfirmedSound();
          }
          dispatchWalletUpdated({ balance: nextBalance, credit: nextCredits });
          onPaid({
            balance: nextBalance,
            balanceUsd: nextBalance,
            credit: nextCredits,
            credits: nextCredits,
            creditsAdded: res.creditsAdded,
          });
          window.setTimeout(() => onClose(), 120);
        }
        return;
      }

      if (nextUiState === 'VERIFYING_MANUAL') {
        setPollError(null);
        setDiagnosticMessage(res.guidance ?? res.message ?? null);
        setShowManualForm(false);
        setPollTimedOut(false);
        setRejectedReason(null);
        if (res.has_receipt_image) setSubmittedWithPhoto(true);
        if (res.case_id) setCaseId(res.case_id);
        setStatus('VERIFYING_MANUAL');
        return;
      }

      if (nextUiState === 'EXPIRED') {
        setPollError(null);
        setDiagnosticMessage(res.guidance ?? null);
        setStatus('EXPIRED');
        return;
      }

      if (nextUiState === 'FAILED') {
        setPollError(null);
        setDiagnosticMessage(null);
        setMismatchReason(res.mismatchReason ?? null);
        setRejectedReason(res.rejectedReason ?? null);
        if (
          res.rejectedReason &&
          shouldNotifyPaymentEvent(`user-rejected:${tranId}:${res.rejectedReason.slice(0, 24)}`)
        ) {
          playUserRejectedSound();
        }
        setStatus('FAILED');
        if (res.rejectedReason) {
          window.setTimeout(() => onClose(), 120);
        }
        return;
      }

      if (res.verificationError) {
        setPollError(res.verificationError);
        setDiagnosticMessage(null);
        if (
          nextDiagnosticCode === 'BAKONG_DAILY_LIMIT' ||
          /daily request limit|errorCode 17/i.test(res.verificationError)
        ) {
          setPollTimedOut(true);
        }
      } else if (res.guidance) {
        setPollError(null);
        setDiagnosticMessage(res.guidance);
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
    [tranId, onPaid, onClose]
  );

  const runPassiveStatusCheck = useCallback(
    async (isCancelled?: () => boolean) => {
      if ((!tranId && !qrMd5) || !authHeaders.accessToken) return;
      const res =
        payment?.provider === 'bakong' && qrMd5
          ? await checkBakongPaymentStatus(authHeaders, { md5: qrMd5, tranId })
          : await fetchPaymentStatus(authHeaders, tranId, qrMd5);
      if (isCancelled?.()) return;
      applyStatusResponse(res);
    },
    [tranId, qrMd5, payment?.provider, authHeaders, applyStatusResponse]
  );

  // Bounded auto-polling (~90s with progressive backoff) while PENDING.
  // Exits automatically on timeout so users are prompted to check again or submit a receipt.
  useEffect(() => {
    if (
      !payment ||
      (!tranId && !qrMd5) ||
      !authHeaders.accessToken ||
      status !== 'PENDING' ||
      pollTimedOut ||
      showManualForm ||
      isGatewayUnconfigured
    ) {
      return;
    }

    let cancelled = false;
    let timeoutId: number | null = null;
    const delays = buildBoundedPollSchedule({ maxWindowMs: DEFAULT_POLL_MAX_WINDOW_MS });
    let attempt = 0;

    const scheduleNext = () => {
      if (cancelled) return;
      if (attempt >= delays.length) {
        setPollTimedOut(true);
        return;
      }
      const delay = delays[attempt];
      attempt += 1;
      timeoutId = window.setTimeout(() => {
        void runCycle();
      }, delay);
    };

    const runCycle = async () => {
      if (cancelled) return;
      try {
        await runPassiveStatusCheck(() => cancelled);
      } catch {
        if (!cancelled) {
          setPollError(dict.topup.modalTimeoutNotice);
        }
      }
      scheduleNext();
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [
    payment,
    tranId,
    qrMd5,
    authHeaders,
    status,
    pollTimedOut,
    showManualForm,
    isGatewayUnconfigured,
    runPassiveStatusCheck,
    dict.topup.modalTimeoutNotice,
  ]);

  async function handleCheckAgain() {
    if (!tranId || checkingManual || isGatewayUnconfigured || !authHeaders.accessToken) return;
    setCheckingManual(true);
    setPollError(null);
    try {
      const res = await verifyPaymentNow(authHeaders, tranId, qrMd5);
      applyStatusResponse(res);
    } catch {
      setPollError(dict.topup.modalTimeoutNotice);
    } finally {
      setCheckingManual(false);
    }
  }

  async function handleReceiptFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!ALLOWED_RECEIPT_TYPES.has(file.type)) {
      setManualError(dict.topup.modalInvalidImageType);
      return;
    }
    if (file.size > MAX_RECEIPT_FILE_BYTES) {
      setManualError(dict.topup.modalImageTooLarge);
      return;
    }
    setManualError(null);
    setPreparingPhoto(true);
    try {
      const processed = await compressReceiptPhotoToDataUrl(file);
      if (processed.size > MAX_RECEIPT_FILE_BYTES) {
        setManualError(dict.topup.modalImageTooLarge);
        return;
      }
      setReceiptPhotoData(processed.dataUrl);
      setReceiptPhotoName(processed.fileName);
      setReceiptPhotoMime(processed.mime);
      setReceiptPhotoSize(processed.size);
    } catch {
      setManualError(dict.topup.modalInvalidImageType);
    } finally {
      setPreparingPhoto(false);
    }
  }

  function clearReceiptPhoto() {
    setReceiptPhotoData(null);
    setReceiptPhotoName('');
    setReceiptPhotoMime('');
    setReceiptPhotoSize(0);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!tranId || submittingManual || preparingPhoto || !authHeaders.accessToken) return;
    const cleanRef = referenceCode.trim();
    const cleanUrl = receiptUrl.trim();
    const cleanNotes = notes.trim();

    if (!receiptPhotoData && !cleanRef && !cleanUrl) {
      setManualError(dict.topup.modalManualNeedInput);
      return;
    }

    if (cleanUrl) {
      const urlCheck = validateReceiptUrlClient(cleanUrl);
      if (!urlCheck.ok) {
        setManualError(dict.topup.modalInvalidReceiptUrl);
        return;
      }
    }

    void forceUnlockPaymentAlertAudio();
    setManualError(null);
    setSubmittingManual(true);
    try {
      const res = await submitManualVerification(authHeaders, tranId, {
        ...(cleanRef ? { reference_code: cleanRef } : {}),
        ...(receiptPhotoData
          ? {
              receipt_image_data: receiptPhotoData,
              receipt_file_name: receiptPhotoName || 'receipt.jpg',
              receipt_mime: receiptPhotoMime || 'image/jpeg',
              receipt_size: receiptPhotoSize || undefined,
            }
          : {}),
        ...(cleanUrl ? { receipt_url: cleanUrl } : {}),
        ...(cleanNotes ? { notes: cleanNotes } : {}),
      });
      if (receiptPhotoData) setSubmittedWithPhoto(true);
      dispatchUserPaymentSubmitted(tranId);
      applyStatusResponse(res);
    } catch (err) {
      setManualError(
        err instanceof Error ? err.message : dict.topup.modalTimeoutNotice
      );
    } finally {
      setSubmittingManual(false);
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

  const canInteractWithBackend = !isGatewayUnconfigured && Boolean(authHeaders.accessToken);
  const canOpenManualFallback =
    canInteractWithBackend &&
    (status === 'PENDING' || status === 'EXPIRED' || (status === 'FAILED' && Boolean(rejectedReason)));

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
              onClick={toggleSound}
              aria-label={soundOn ? 'Mute alert sound' : 'Unmute alert sound'}
              title={soundOn ? 'Alert sound on' : 'Alert sound muted'}
              className="rounded-lg p-1.5 text-white/90 transition hover:bg-white/15 active:scale-95"
            >
              {soundOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 opacity-80" />}
            </button>
            <button
              type="button"
              aria-label={dict.topup.modalClose}
              onClick={onClose}
              className="rounded-lg p-1.5 text-white/90 transition hover:bg-white/15 active:scale-95"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto space-y-3 p-4 sm:p-5 text-center">
          {/* Compact icon-first 3-step visual flow */}
          <div className="flex items-center justify-center gap-2 text-[11px] font-semibold">
            <span
              className={`inline-flex items-center gap-1 transition ${
                status === 'PENDING' && !showManualForm
                  ? 'text-[#0088FF]'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              <QrCode className="h-3.5 w-3.5" />
              <span>{lang === 'km' ? 'ស្កេន' : 'Scan'}</span>
            </span>
            <span className="h-px w-5 bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
            <span
              className={`inline-flex items-center gap-1 transition ${
                showManualForm || status === 'VERIFYING_MANUAL'
                  ? 'text-amber-600 dark:text-amber-400'
                  : status === 'CREDITED'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400'
              }`}
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>{lang === 'km' ? 'វិក្កយបត្រ' : 'Proof'}</span>
            </span>
            <span className="h-px w-5 bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
            <span
              className={`inline-flex items-center gap-1 transition ${
                status === 'CREDITED' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{lang === 'km' ? 'រួចរាល់' : 'Done'}</span>
            </span>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-[#0B1220]">
            <p className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">{amountLabel}</p>
            <p className="mt-0.5 text-xs font-semibold tabular-nums text-amber-600 dark:text-amber-300">
              +{payment.credits.toLocaleString()} {dict.header.creditUnit} · {payment.method}
            </p>
          </div>

          {status === 'CREDITED' ? (
            <div className="animate-edu-alert-in rounded-2xl border border-emerald-500/40 bg-emerald-50 p-6 dark:bg-emerald-500/10">
              <CheckCircle2 className="animate-edu-success-pop mx-auto h-14 w-14 text-emerald-500" />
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
            <div
              data-testid="khqr-verifying-manual"
              className="rounded-2xl border border-amber-400/40 bg-amber-50 p-5 dark:bg-amber-500/10"
            >
              <ShieldCheck className="mx-auto h-11 w-11 text-amber-500" />
              <p className="mt-2 text-sm font-extrabold text-amber-900 dark:text-amber-200">
                {dict.topup.modalVerifyingTitle}
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-amber-900/85 dark:text-amber-100/85">
                {dict.topup.modalVerifyingBody}
              </p>
              {caseId && (
                <div className="mt-3 rounded-xl border border-amber-400/40 bg-white/80 px-3 py-2 text-xs dark:bg-[#0B1220]">
                  <span className="font-semibold text-slate-500 dark:text-slate-400">
                    {dict.topup.modalCaseIdLabel}:{' '}
                  </span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">{caseId}</span>
                </div>
              )}
              {submittedWithPhoto && (
                <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {dict.topup.modalSendingToAdmin}
                </p>
              )}
              <p className="mt-2.5 text-[11px] text-amber-800/80 dark:text-amber-200/75">
                {dict.topup.modalVerifyingHint}
              </p>
            </div>
          ) : status === 'FAILED' ? (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-50 p-5 dark:bg-rose-500/10">
              <XCircle className="mx-auto h-11 w-11 text-rose-500" />
              <p className="mt-2 text-sm font-extrabold text-rose-700 dark:text-rose-300">
                {rejectedReason ? dict.topup.modalRejectedTitle : dict.topup.modalFailedTitle}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-rose-700/90 dark:text-rose-200/85">
                {rejectedReason
                  ? `${dict.topup.modalRejectedReasonLabel}: ${rejectedReason}`
                  : dict.topup.modalMismatchBody}
              </p>
              {(diagnosticCode || mismatchReason) && !rejectedReason && (
                <p className="mt-1.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-rose-600/80 dark:text-rose-300/80">
                  {diagnosticCode || mismatchReason?.replace('_', ' ')}
                </p>
              )}
            </div>
          ) : showManualForm ? (
            <form
              onSubmit={handleManualSubmit}
              data-testid="khqr-manual-form"
              className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left dark:border-slate-700 dark:bg-[#0B1220]"
            >
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                <FileText className="h-4 w-4 text-[#0088FF]" />
                <span>{dict.topup.modalManualTitle}</span>
              </div>

              {/* Primary Receipt Photo Upload Picker */}
              <div>
                <label className="mb-1.5 block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  {dict.topup.modalUploadPhotoLabel}
                </label>
                <input
                  ref={fileInputRef}
                  id="manual-receipt-photo"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleReceiptFileChange}
                  className="sr-only"
                />
                {receiptPhotoData ? (
                  <div className="relative overflow-hidden rounded-xl border border-slate-300 bg-white p-2 dark:border-slate-700 dark:bg-[#111A2E]">
                    <img
                      src={receiptPhotoData}
                      alt={receiptPhotoName || 'Receipt preview'}
                      className="max-h-48 w-full rounded-lg object-contain bg-slate-100 dark:bg-[#0B1220]"
                    />
                    <div className="mt-2 flex items-center justify-between gap-2 px-1">
                      <span className="truncate text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        {receiptPhotoName} ({formatFileSize(receiptPhotoSize)})
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          {dict.topup.modalChangePhoto}
                        </button>
                        <button
                          type="button"
                          onClick={clearReceiptPhoto}
                          aria-label={dict.topup.modalRemovePhoto}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 dark:bg-rose-500/10 dark:text-rose-300"
                        >
                          <Trash2 className="h-3 w-3" />
                          {dict.topup.modalRemovePhoto}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={preparingPhoto}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex w-full flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-300 bg-white px-4 py-6 text-center transition hover:border-[#0088FF] hover:bg-sky-50/40 dark:border-slate-600 dark:bg-[#111A2E] dark:hover:border-[#0088FF] dark:hover:bg-[#0088FF]/5"
                  >
                    {preparingPhoto ? (
                      <Loader2 className="h-7 w-7 animate-spin text-[#0088FF]" />
                    ) : (
                      <ImagePlus className="h-7 w-7 text-[#0088FF]" />
                    )}
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      {dict.topup.modalUploadPhotoLabel}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {dict.topup.modalUploadPhotoHint}
                    </span>
                  </button>
                )}
              </div>

              <div>
                <label
                  htmlFor="manual-ref-code"
                  className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-300"
                >
                  {dict.topup.modalRefLabel}
                </label>
                <input
                  id="manual-ref-code"
                  type="text"
                  value={referenceCode}
                  onChange={(e) => setReferenceCode(e.target.value)}
                  placeholder={dict.topup.modalRefPlaceholder}
                  maxLength={120}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-[#0088FF] dark:border-slate-700 dark:bg-[#111A2E] dark:text-white"
                />
              </div>

              <div>
                <label
                  htmlFor="manual-notes"
                  className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-300"
                >
                  {dict.topup.modalNotesLabel}
                </label>
                <textarea
                  id="manual-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={dict.topup.modalNotesPlaceholder}
                  maxLength={400}
                  className="w-full resize-none rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-[#0088FF] dark:border-slate-700 dark:bg-[#111A2E] dark:text-white"
                />
              </div>

              {/* Optional collapsible URL input preserved for backward compatibility */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowLinkInput((v) => !v)}
                  className="text-[11px] font-semibold text-[#0088FF] hover:underline"
                >
                  {showLinkInput ? '− ' : '+ '}
                  {dict.topup.modalPasteLinkToggle}
                </button>
                {showLinkInput && (
                  <input
                    id="manual-receipt-url"
                    type="url"
                    value={receiptUrl}
                    onChange={(e) => setReceiptUrl(e.target.value)}
                    placeholder={dict.topup.modalReceiptUrlPlaceholder}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-[#0088FF] dark:border-slate-700 dark:bg-[#111A2E] dark:text-white"
                  />
                )}
              </div>

              {manualError && (
                <p className="rounded-lg border border-rose-500/30 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
                  {manualError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setManualError(null);
                    setShowManualForm(false);
                  }}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {dict.topup.modalBackToQr}
                </button>
                <button
                  type="submit"
                  disabled={submittingManual || preparingPhoto}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0088FF] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#0286F9] disabled:opacity-60"
                >
                  {submittingManual && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {submittingManual ? dict.topup.modalSubmittingCase : dict.topup.modalSubmitCase}
                </button>
              </div>
            </form>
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
                <div className="mt-2 w-full space-y-1.5">
                  {pollTimedOut ? (
                    <div
                      data-testid="khqr-poll-timeout"
                      className="rounded-xl border border-amber-400/40 bg-amber-50 px-3 py-2.5 text-left dark:bg-amber-500/10"
                    >
                      <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                        {dict.topup.modalPollTimeoutTitle}
                      </p>
                      <p className="mt-1 text-[11px] leading-relaxed text-amber-800/90 dark:text-amber-100/80">
                        {dict.topup.modalPollTimeoutBody}
                      </p>
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <Loader2 className="h-3 w-3 animate-spin text-[#0088FF]" />
                      <span>
                        {dict.topup.modalCheckingBounded}
                        {diagnosticCode ? ` · ${diagnosticCode}` : ''}
                      </span>
                    </div>
                  )}
                  {pollError && (
                    <p className="rounded-lg border border-amber-400/30 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                      {pollError}
                    </p>
                  )}
                  {!pollError && diagnosticMessage && (
                    <p className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-600 dark:border-slate-700/80 dark:bg-[#0B1220] dark:text-slate-300">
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

          {!showManualForm && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              {canInteractWithBackend &&
                (status === 'PENDING' || status === 'EXPIRED' || status === 'VERIFYING_MANUAL') && (
                  <button
                    type="button"
                    disabled={checkingManual}
                    onClick={handleCheckAgain}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition disabled:opacity-60 ${
                      pollTimedOut
                        ? 'bg-[#0088FF] text-white hover:bg-[#0286F9]'
                        : 'border border-[#0088FF]/40 bg-[#0088FF]/10 text-[#0088FF] hover:bg-[#0088FF]/20'
                    }`}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${checkingManual ? 'animate-spin' : ''}`} />
                    {checkingManual ? dict.topup.modalCheckingNow : dict.topup.modalCheckAgain}
                  </button>
                )}
              {canOpenManualFallback && (
                <button
                  type="button"
                  onClick={() => {
                    setManualError(null);
                    setShowManualForm(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-800 transition hover:bg-amber-100 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/20"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  {rejectedReason ? dict.topup.modalResubmitReceipt : dict.topup.modalSubmitReceipt}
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
          )}
        </div>
      </div>
    </div>
  );
}

