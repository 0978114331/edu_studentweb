import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { AlertTriangle, CheckCircle2, Clock, ExternalLink, Loader2, RefreshCw, X, XCircle } from 'lucide-react';
import { useLang } from '@/context/LanguageContext';
import { formatTemplate, getDashboardDict } from '@/lib/dashboardI18n';
import { checkBakongPaymentStatus, fetchPaymentStatus, type PendingPayment } from '@/lib/walletApi';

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
  const dict = getDashboardDict(lang);

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<
    'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'PARTIAL' | 'UNDER_REVIEW'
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
  const paidNotifiedRef = useRef<string | null>(null);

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
    setStatus(payment.status === 'paid' ? 'PAID' : payment.status === 'failed' ? 'FAILED' : 'PENDING');
    setPollError(null);
    setDiagnosticCode(null);
    setDiagnosticMessage(null);
    setMismatchReason(null);
    setEdgeAmounts(null);
    setUpdatedWallet(null);
    paidNotifiedRef.current = payment.status === 'paid' ? tranId : null;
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

  // Poll backend verification immediately on open, every 2.5s while PENDING/PARTIAL/UNDER_REVIEW,
  // and during a 2-minute grace window every 10s if the client timer hits EXPIRED.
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
    const graceStartedAt = status === 'EXPIRED' ? Date.now() : null;
    const intervalMs = status === 'EXPIRED' ? 10_000 : 2500;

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

          <div className="flex flex-wrap items-center justify-center gap-2">
            {(status === 'PENDING' ||
              status === 'EXPIRED' ||
              status === 'PARTIAL' ||
              status === 'UNDER_REVIEW') &&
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
