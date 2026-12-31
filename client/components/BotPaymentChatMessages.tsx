import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Coins,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Mail,
  MessageSquareText,
  ReceiptText,
  Send,
  X,
  XCircle,
} from 'lucide-react';
import type { UserNotificationItem } from '@/lib/walletApi';
import {
  formatBotChatTime,
  formatBotPaymentAmount,
  sanitizeSafeHttpUrl,
  type AdminBotPaymentRequestMessage,
} from '@/lib/botPaymentChat';

export function UserPaymentChatBubble({
  item,
  isKm,
}: {
  item: UserNotificationItem;
  isKm: boolean;
}) {
  const isSuccess = item.status === 'success';
  const isFailed = item.status === 'failed';
  const rawTranId = typeof item.tranId === 'string' ? item.tranId : '';
  const isDeletionHistory = rawTranId.startsWith('del:');
  const isEditHistory = rawTranId.startsWith('edit:');
  const isAutoAlert =
    item.status === 'info' && (!rawTranId || rawTranId.startsWith('auto:'));
  const amountText = formatBotPaymentAmount(item.amountUsd, item.currency);
  const timeText = formatBotChatTime(item.createdAt);

  const toneClass = isDeletionHistory
    ? 'border-rose-500/35 bg-rose-50/85 text-slate-900 dark:border-rose-500/30 dark:bg-rose-950/35 dark:text-zinc-100'
    : isEditHistory
      ? 'border-indigo-500/35 bg-indigo-50/85 text-slate-900 dark:border-indigo-500/30 dark:bg-indigo-950/35 dark:text-zinc-100'
      : isSuccess
        ? 'border-emerald-500/35 bg-emerald-50/90 text-slate-900 dark:border-emerald-500/30 dark:bg-emerald-950/45 dark:text-zinc-100'
        : isFailed
          ? 'border-rose-500/35 bg-rose-50/90 text-slate-900 dark:border-rose-500/30 dark:bg-rose-950/45 dark:text-zinc-100'
          : isAutoAlert
            ? 'border-sky-500/35 bg-sky-50/90 text-slate-900 dark:border-sky-500/30 dark:bg-sky-950/40 dark:text-zinc-100'
            : 'border-amber-500/35 bg-amber-50/90 text-slate-900 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-zinc-100';

  const badgeClass = isDeletionHistory
    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
    : isEditHistory
      ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
      : isSuccess
        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
        : isFailed
          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
          : isAutoAlert
            ? 'bg-sky-500/15 text-[#0088FF] dark:text-sky-300'
            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300';

  const badgeLabel = isDeletionHistory
    ? isKm
      ? 'ប្រវត្តិការលុប · Deletion History'
      : 'Deletion History'
    : isEditHistory
      ? isKm
        ? 'ប្រវត្តិកែសម្រួល · Edit History'
        : 'Edit History'
      : isSuccess
        ? isKm
          ? 'បានបញ្ចូល Credit'
          : 'Credit Added'
        : isFailed
          ? isKm
            ? 'មិនបានអនុម័ត'
            : 'Rejected'
          : isAutoAlert
            ? isKm
              ? 'សារស្វ័យប្រវត្តិ · Bot'
              : 'Auto Alert'
            : isKm
              ? 'កំពុងរង់ចាំ Admin'
              : 'Pending Admin';

  return (
    <div
      data-testid={`bot-chat-user-payment-${item.id}`}
      className="flex flex-col items-start"
    >
      <div
        className={`w-full max-w-[92%] rounded-2xl rounded-bl-sm border px-3.5 py-2.5 text-xs shadow-sm ${toneClass}`}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeClass}`}
          >
            {isSuccess ? (
              <CheckCircle2 className="h-3 w-3" />
            ) : isFailed ? (
              <XCircle className="h-3 w-3" />
            ) : isAutoAlert ? (
              <MessageSquareText className="h-3 w-3" />
            ) : (
              <Clock className="h-3 w-3" />
            )}
            <span>{badgeLabel}</span>
          </span>

          {amountText && (
            <span className="rounded-md bg-slate-900/5 px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums dark:bg-white/10">
              {amountText}
            </span>
          )}

          {typeof item.credits === 'number' && item.credits > 0 && (
            <span
              className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                isSuccess
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-sky-500/15 text-[#0088FF] dark:text-sky-300'
              }`}
            >
              <Coins className="h-2.5 w-2.5" />
              <span>{isSuccess ? `+${item.credits.toLocaleString()}` : item.credits.toLocaleString()} CR</span>
            </span>
          )}

          {item.tranId && (
            <span className="font-mono text-[10px] text-slate-500 dark:text-zinc-400">
              #{item.tranId}
            </span>
          )}
        </div>

        {item.userEmail && (
          <div className="mt-1 inline-flex max-w-full items-center gap-1 rounded-md bg-slate-900/5 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:bg-white/10 dark:text-zinc-200">
            <Mail className="h-2.5 w-2.5 shrink-0 text-[#229ED9]" />
            <span className="truncate">{item.userEmail}</span>
          </div>
        )}

        <p className="mt-1.5 font-bold text-slate-900 dark:text-white">{item.title}</p>
        <p className="mt-0.5 whitespace-pre-line leading-relaxed text-slate-700 dark:text-zinc-200">
          {item.message}
        </p>

        <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-zinc-400">
          <span className="inline-flex items-center gap-1 truncate">
            <MessageSquareText className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate">
              {item.senderEmail || item.verifiedBy
                ? isKm
                  ? `ដោយ៖ ${item.senderEmail && item.verifiedBy && item.senderEmail !== item.verifiedBy ? `${item.verifiedBy} (${item.senderEmail})` : item.senderEmail || item.verifiedBy}`
                  : `By: ${item.senderEmail && item.verifiedBy && item.senderEmail !== item.verifiedBy ? `${item.verifiedBy} (${item.senderEmail})` : item.senderEmail || item.verifiedBy}`
                : isKm
                  ? 'សារប្រព័ន្ធ Bot'
                  : 'Bot System Update'}
            </span>
          </span>
          <span className="shrink-0 font-mono tabular-nums">{timeText}</span>
        </div>
      </div>
    </div>
  );
}

function AdminReceiptPreviewButton({
  caseId,
  accessToken,
  isKm,
}: {
  caseId: string;
  accessToken: string;
  isKm: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setError(null);
    fetch(`/api/admin/manual-cases/${encodeURIComponent(caseId)}/receipt`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(isKm ? 'មិនអាចបើករូបវិក្កយបត្របានទេ' : 'Unable to load receipt image');
        const blob = await res.blob();
        createdUrl = URL.createObjectURL(blob);
        if (active) setBlobUrl(createdUrl);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load receipt');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [open, caseId, accessToken, isKm]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2 py-1 text-[10px] font-semibold text-[#0088FF] transition hover:bg-sky-500/20 dark:text-sky-300"
      >
        <ImageIcon className="h-3 w-3" />
        <span>{isKm ? 'មើលរូបវិក្កយបត្រ' : 'View receipt'}</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="relative w-full max-w-lg rounded-2xl border border-white/10 bg-white p-4 shadow-2xl dark:bg-[#17212B]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <ReceiptText className="h-4 w-4 text-[#229ED9]" />
                <span>{isKm ? 'រូបថតវិក្កយបត្រ' : 'Payment Receipt'} ({caseId})</span>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="grid h-8 w-8 place-items-center rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-white/10 dark:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {loading ? (
              <div className="flex h-64 items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-[#229ED9]" />
              </div>
            ) : error ? (
              <p className="py-10 text-center text-xs text-rose-500">{error}</p>
            ) : blobUrl ? (
              <img
                src={blobUrl}
                alt={`Receipt ${caseId}`}
                className="max-h-[70vh] w-full rounded-xl object-contain bg-slate-100 dark:bg-slate-900"
              />
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}

export function AdminPaymentRequestChatBubble({
  item,
  isKm,
  accessToken,
  busyId,
  onApprove,
  onReject,
  onReply,
}: {
  item: AdminBotPaymentRequestMessage;
  isKm: boolean;
  accessToken: string;
  busyId: string | null;
  onApprove: (item: AdminBotPaymentRequestMessage) => Promise<void>;
  onReject: (item: AdminBotPaymentRequestMessage, reason: string) => Promise<void>;
  onReply?: (item: AdminBotPaymentRequestMessage, message: string) => Promise<void>;
}) {
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [showReplyBox, setShowReplyBox] = useState(false);
  const [replyText, setReplyText] = useState('');
  const isBusy = busyId === item.id;
  const isPending = item.status === 'pending';
  const isExpired = item.status === 'expired';
  const isApproved = item.status === 'approved';
  const isRejected = item.status === 'rejected';
  const canConfirmDirectly = isPending || isExpired;
  const amountText = formatBotPaymentAmount(item.amountUsd, item.currency);
  const safeReceiptUrl = sanitizeSafeHttpUrl(item.receiptUrl);
  const timeText = formatBotChatTime(item.createdAt);

  const toneClass = isPending
    ? 'border-sky-500/40 bg-sky-50/90 text-slate-900 dark:border-sky-400/35 dark:bg-[#1C2C3E] dark:text-zinc-100'
    : isExpired
      ? 'border-amber-500/40 bg-amber-50/85 text-slate-900 dark:border-amber-400/35 dark:bg-amber-950/30 dark:text-zinc-100'
      : isApproved
        ? 'border-emerald-500/30 bg-emerald-50/75 text-slate-900 dark:border-emerald-500/25 dark:bg-emerald-950/35 dark:text-zinc-100'
        : 'border-rose-500/30 bg-rose-50/75 text-slate-900 dark:border-rose-500/25 dark:bg-rose-950/35 dark:text-zinc-100';

  const statusBadgeClass = isPending
    ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
    : isExpired
      ? 'bg-amber-500/25 text-amber-900 dark:text-amber-200'
      : isApproved
        ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
        : 'bg-rose-500/20 text-rose-700 dark:text-rose-300';

  const statusLabel = isPending
    ? isKm
      ? 'រង់ចាំបញ្ជាក់'
      : 'Pending Confirm'
    : isExpired
      ? isKm
        ? 'ផុតកំណត់ · អាចបញ្ជាក់បាន'
        : 'Expired · Confirmable'
      : isApproved
        ? isKm
          ? 'បានអនុម័ត'
          : 'Approved'
        : isKm
          ? 'បានបដិសេធ'
          : 'Rejected';

  return (
    <div
      data-testid={`bot-chat-admin-request-${item.tranId || item.id}`}
      className="flex flex-col items-start"
    >
      <div
        className={`w-full max-w-[94%] rounded-2xl rounded-bl-sm border px-3.5 py-2.5 text-xs shadow-sm ${toneClass}`}
      >
        {/* Top Metadata Row */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${statusBadgeClass}`}>
              {isPending || isExpired ? (
                <Clock className="h-3 w-3" />
              ) : isApproved ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : (
                <XCircle className="h-3 w-3" />
              )}
              <span>{statusLabel}</span>
            </span>

            {amountText && (
              <span className="rounded-md bg-slate-900/5 px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums dark:bg-white/10">
                {amountText}
              </span>
            )}

            <span className="inline-flex items-center gap-0.5 rounded-md bg-[#229ED9]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-[#0088FF] dark:text-sky-300">
              <Coins className="h-2.5 w-2.5" />
              <span>+{item.credits.toLocaleString()} CR</span>
            </span>
          </div>

          <span className="font-mono text-[10px] text-slate-500 dark:text-zinc-400 tabular-nums">
            {timeText}
          </span>
        </div>

        {/* Request Details */}
        <div className="mt-1.5 space-y-0.5">
          <p className="font-bold text-slate-900 dark:text-white">
            {isKm ? 'សំណើទូទាត់ពី៖ ' : 'Payment Request: '}
            {item.userName}
          </p>
          {item.userEmail && (
            <p className="inline-flex max-w-full items-center gap-1 rounded-md bg-slate-900/5 px-1.5 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-white/10 dark:text-zinc-200">
              <Mail className="h-3 w-3 shrink-0 text-[#229ED9]" />
              <span className="truncate">{item.userEmail}</span>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pt-0.5 text-[11px] text-slate-600 dark:text-zinc-300">
            <span className="font-mono">#{item.tranId}</span>
            {item.caseId && <span className="font-mono text-[10px] opacity-80">{item.caseId}</span>}
            {item.referenceCode && (
              <span className="font-mono font-semibold text-slate-800 dark:text-zinc-100">
                Ref: {item.referenceCode}
              </span>
            )}
            {item.method && <span>{item.method}</span>}
          </div>
          {item.notes && (
            <p className="mt-1 rounded-lg bg-black/5 px-2 py-1 text-[11px] text-slate-700 dark:bg-white/5 dark:text-zinc-200">
              {item.notes}
            </p>
          )}
          {item.rejectedReason && !isPending && !isApproved && (
            <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-300">
              {isKm ? 'មូលហេតុ៖ ' : 'Reason: '}
              {item.rejectedReason}
            </p>
          )}
        </div>

        {/* Receipt Attachments */}
        {(item.hasReceiptImage && item.caseId) || safeReceiptUrl ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {item.hasReceiptImage && item.caseId && (
              <AdminReceiptPreviewButton
                caseId={item.caseId}
                accessToken={accessToken}
                isKm={isKm}
              />
            )}
            {safeReceiptUrl && (
              <a
                href={safeReceiptUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300/80 bg-white/70 px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-white dark:border-white/15 dark:bg-white/5 dark:text-zinc-200"
              >
                <ExternalLink className="h-3 w-3" />
                <span>{isKm ? 'បើកតំណវិក្កយបត្រ' : 'Receipt link'}</span>
              </a>
            )}
          </div>
        ) : null}

        {/* Action Buttons for Pending or Expired Requests */}
        {canConfirmDirectly && (
          <div className="mt-2.5 space-y-2 border-t border-slate-900/10 pt-2 dark:border-white/10">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid={`bot-admin-approve-${item.tranId || item.id}`}
                disabled={isBusy}
                onClick={() => void onApprove(item)}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-emerald-500 disabled:opacity-50"
              >
                {isBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                <span>{isKm ? 'បញ្ជាក់ & បញ្ចូល Credit' : 'Confirm & Add Credit'}</span>
              </button>

              <button
                type="button"
                data-testid={`bot-admin-reject-toggle-${item.tranId || item.id}`}
                disabled={isBusy}
                onClick={() => setShowRejectBox((v) => !v)}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-bold text-rose-700 transition hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
              >
                <XCircle className="h-3.5 w-3.5" />
                <span>{isKm ? 'បដិសេធ' : 'Reject'}</span>
              </button>
            </div>

            {showRejectBox && (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder={isKm ? 'បញ្ចូលមូលហេតុបដិសេធ...' : 'Enter rejection reason...'}
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-900 focus:border-rose-500 focus:outline-none dark:border-white/15 dark:bg-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  disabled={isBusy || !rejectReason.trim()}
                  onClick={async () => {
                    const clean = rejectReason.trim();
                    if (!clean) return;
                    await onReject(item, clean);
                    setShowRejectBox(false);
                    setRejectReason('');
                  }}
                  className="shrink-0 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-500 disabled:opacity-40"
                >
                  {isKm ? 'ផ្ញើ' : 'Send'}
                </button>
              </div>
            )}
          </div>
        )}

        {isRejected && (
          <div className="mt-2 border-t border-slate-900/10 pt-2 dark:border-white/10">
            <button
              type="button"
              data-testid={`bot-admin-reconfirm-${item.tranId || item.id}`}
              disabled={isBusy}
              onClick={() => void onApprove(item)}
              className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-emerald-500 disabled:opacity-50"
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              <span>{isKm ? 'បញ្ជាក់ការទូទាត់ឡើងវិញ & បញ្ចូល Credit' : 'Confirm Payment & Add Credit'}</span>
            </button>
          </div>
        )}

        {!isPending && !isExpired && item.reviewedBy && (
          <div className="mt-1.5 text-[10px] text-slate-500 dark:text-zinc-400">
            {isKm ? 'ពិនិត្យដោយ៖ ' : 'Reviewed by: '}
            {item.reviewedBy}
          </div>
        )}

        {/* Direct Admin Reply inside Bot Chat Column (attaches customer & admin Email) */}
        {onReply && (
          <div className="mt-2 border-t border-slate-900/10 pt-2 dark:border-white/10">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                data-testid={`bot-admin-reply-toggle-${item.tranId || item.id}`}
                disabled={isBusy}
                onClick={() => setShowReplyBox((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#229ED9]/35 bg-[#229ED9]/10 px-2.5 py-1 text-[10px] font-bold text-[#0088FF] transition hover:bg-[#229ED9]/20 disabled:opacity-50 dark:text-sky-300"
              >
                <MessageSquareText className="h-3 w-3" />
                <span>{isKm ? 'ឆ្លើយតបក្នុង Bot (ភ្ជាប់ Email)' : 'Reply in Bot (with Email)'}</span>
              </button>
              {item.userEmail && (
                <span className="truncate text-[10px] text-slate-500 dark:text-zinc-400">
                  {item.userEmail}
                </span>
              )}
            </div>

            {showReplyBox && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const clean = replyText.trim();
                  if (!clean || isBusy) return;
                  await onReply(item, clean);
                  setReplyText('');
                  setShowReplyBox(false);
                }}
                className="mt-2 flex items-center gap-1.5"
              >
                <input
                  type="text"
                  data-testid={`bot-admin-reply-input-${item.tranId || item.id}`}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder={
                    isKm
                      ? `ឆ្លើយតបជូន ${item.userEmail || item.userName}...`
                      : `Reply to ${item.userEmail || item.userName}...`
                  }
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-900 focus:border-[#229ED9] focus:outline-none dark:border-white/15 dark:bg-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  data-testid={`bot-admin-reply-send-${item.tranId || item.id}`}
                  disabled={isBusy || !replyText.trim()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#229ED9] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#1c8cc2] disabled:opacity-40"
                >
                  {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                  <span>{isKm ? 'ផ្ញើ' : 'Send'}</span>
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
