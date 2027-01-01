import { Check, Download, Smartphone, X } from 'lucide-react';
import { useState } from 'react';
import { downloadImageFile } from '@/lib/downloadImage';

interface ImageSaveModalProps {
  open: boolean;
  imageUrl: string | null;
  filename: string;
  isKm: boolean;
  onClose: () => void;
}

export default function ImageSaveModal({
  open,
  imageUrl,
  filename,
  isKm,
  onClose,
}: ImageSaveModalProps) {
  const [retrying, setRetrying] = useState(false);
  const [downloadedNotice, setDownloadedNotice] = useState(false);

  if (!open || !imageUrl) return null;

  async function handleRetryDownload() {
    if (!imageUrl || retrying) return;
    setRetrying(true);
    try {
      await downloadImageFile({
        url: imageUrl,
        filename,
        title: filename,
      });
      setDownloadedNotice(true);
      setTimeout(() => setDownloadedNotice(false), 2500);
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div
      data-testid="image-save-modal"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={isKm ? 'រក្សាទុករូបភាព' : 'Save Image'}
    >
      <div
        className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4 opacity-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Smartphone className="w-4 h-4 text-brand-500" />
            <span>{isKm ? 'រក្សាទុករូបភាពចូលទូរស័ព្ទ / កុំព្យូទ័រ' : 'Save Image to Device'}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isKm ? 'បិទ' : 'Close'}
            className="grid place-items-center w-8 h-8 rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-center max-h-[54vh]">
          <img
            src={imageUrl}
            alt={filename}
            className="max-h-[52vh] w-auto object-contain select-auto"
          />
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed text-center">
          {isKm
            ? 'នៅលើទូរស័ព្ទ iPhone ឬ Android៖ ប្រសិនបើមិនលោតផ្ទាំង Save ស្វ័យប្រវត្តិទេ សូមយកម្រាមដៃសង្កត់ជាប់លើរូបភាពខាងលើ រួចជ្រើស "Save to Photos / Download Image"។'
            : 'On iPhone or Android: if automatic download was blocked, press and hold the image above and tap "Save to Photos / Download Image".'}
        </p>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRetryDownload}
            disabled={retrying}
            className="btn-primary flex-1 text-xs sm:text-sm"
          >
            {downloadedNotice ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
            {downloadedNotice
              ? isKm
                ? 'បានផ្ញើទៅកម្មវិធីទាញយក!'
                : 'Sent to Downloader!'
              : isKm
                ? 'ទាញយកម្តងទៀត'
                : 'Download Again'}
          </button>
          <button type="button" onClick={onClose} className="btn-outline text-xs sm:text-sm">
            {isKm ? 'បិទ' : 'Done'}
          </button>
        </div>
      </div>
    </div>
  );
}
