import { useRef } from 'react';
import { FileText, Image as ImageIcon, Paperclip, X } from 'lucide-react';
import {
  formatFileSize,
  MAX_ATTACHMENTS,
  readFileAsAttachment,
  type ChatAttachment,
} from '@/lib/fileAttachments';

const ACCEPT_ATTR =
  'image/png,image/jpeg,image/webp,image/gif,.pdf,.txt,.md,.csv,.json,.js,.jsx,.ts,.tsx,.py,.html,.htm,.css,.c,.cpp,.java,.sql,.xml';

export function AttachmentTriggerButton({
  disabled,
  count,
  onFilesAdded,
  onError,
  isKm,
  variant = 'outline',
}: {
  disabled?: boolean;
  count: number;
  onFilesAdded: (items: ChatAttachment[]) => void;
  onError: (msg: string) => void;
  isKm?: boolean;
  variant?: 'outline' | 'composer';
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (fileList.length === 0) return;

    const remaining = MAX_ATTACHMENTS - count;
    if (remaining <= 0) {
      onError(
        isKm
          ? `អាចភ្ជាប់ឯកសារបានច្រើនបំផុត ${MAX_ATTACHMENTS} ឯកសារប៉ុណ្ណោះ។`
          : `You can attach up to ${MAX_ATTACHMENTS} files at once.`
      );
      return;
    }

    const picked = fileList.slice(0, remaining);
    const loaded: ChatAttachment[] = [];
    for (const file of picked) {
      try {
        loaded.push(await readFileAsAttachment(file));
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Unable to attach file.');
      }
    }

    if (loaded.length > 0) {
      onFilesAdded(loaded);
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPT_ATTR}
        onChange={handleChange}
        className="hidden"
        aria-label={isKm ? 'ជ្រើសរើសឯកសារ ឬរូបភាព' : 'Upload file or image'}
      />
      <button
        type="button"
        disabled={disabled || count >= MAX_ATTACHMENTS}
        onClick={() => inputRef.current?.click()}
        className={
          variant === 'composer'
            ? 'grid place-items-center w-9 h-9 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors shrink-0'
            : 'btn-outline !px-3 !py-2.5 shrink-0'
        }
        title={isKm ? 'ភ្ជាប់រូបភាព PDF ឬកូដ' : 'Attach image, PDF, or code file'}
        aria-label={isKm ? 'ភ្ជាប់ឯកសារ ឬរូបភាព' : 'Attach file or image'}
      >
        <Paperclip className="w-4 h-4" />
      </button>
    </>
  );
}

export function AttachmentPreviewList({
  attachments,
  onRemove,
  isKm,
}: {
  attachments: ChatAttachment[];
  onRemove?: (id: string) => void;
  isKm?: boolean;
}) {
  if (attachments.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2 mb-3">
      {attachments.map((att) => (
        <div
          key={att.id}
          className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-2.5 py-1.5 text-xs"
        >
          {att.kind === 'image' && att.previewUrl ? (
            <img
              src={att.previewUrl}
              alt={att.name}
              className="w-8 h-8 rounded-lg object-cover shrink-0"
            />
          ) : att.kind === 'image' ? (
            <ImageIcon className="w-4 h-4 text-brand-500 shrink-0" />
          ) : (
            <FileText className="w-4 h-4 text-brand-500 shrink-0" />
          )}

          <div className="min-w-0 max-w-[170px]">
            <div className="font-medium text-slate-800 dark:text-slate-100 truncate">
              {att.name}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {formatFileSize(att.size)}
            </div>
          </div>

          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(att.id)}
              className="rounded-md p-1 text-slate-400 hover:text-rose-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
              aria-label={isKm ? `ដក ${att.name} ចេញ` : `Remove ${att.name}`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
