import { useEffect, useState } from 'react';
import { Check, Copy, Download, FileImage, Files, Image, Type, X } from 'lucide-react';
import { useLang } from '@/context/LanguageContext';

export type EverydayToolId = 'image-to-pdf' | 'merge-pdf' | 'image-compressor' | 'word-counter';

interface EverydayToolDialogProps {
  tool: EverydayToolId;
  onClose: () => void;
}

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;

function safeFilename(value: string, extension: string) {
  const clean = value
    .trim()
    .replace(new RegExp(`\\.${extension}$`, 'i'), '')
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/\.+$/g, '')
    .trim();
  return `${clean || 'document'}.${extension}`;
}

function downloadPdf(bytes: Uint8Array, filename: string) {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  downloadBlob(new Blob([buffer], { type: 'application/pdf' }), filename);
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type WordSegment = { segment: string; isWordLike?: boolean };
type WordSegmenter = new (locales: string, options: { granularity: 'word' }) => {
  segment: (value: string) => Iterable<WordSegment>;
};

function countWords(value: string, locale: string) {
  if (!value.trim()) return 0;
  const Segmenter = (Intl as typeof Intl & { Segmenter?: WordSegmenter }).Segmenter;
  if (Segmenter) {
    return Array.from(new Segmenter(locale, { granularity: 'word' }).segment(value))
      .filter((part) => part.isWordLike).length;
  }
  return value.trim().split(/\s+/u).length;
}

async function imageFileToJpeg(file: File): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new window.Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error(`Could not read "${file.name}" as an image.`));
      element.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image processing is unavailable in this browser.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0);
    const jpeg = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error(`Could not convert "${file.name}" to PDF.`))),
        'image/jpeg',
        0.92
      );
    });
    return { bytes: new Uint8Array(await jpeg.arrayBuffer()), width: canvas.width, height: canvas.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function ToolTitle({ tool }: { tool: EverydayToolId }) {
  const { lang } = useLang();
  const isKm = lang === 'km';
  const titles: Record<EverydayToolId, [string, string, typeof FileImage]> = {
    'image-to-pdf': ['Image to PDF', 'រូបភាពទៅជា PDF', FileImage],
    'merge-pdf': ['Merge PDF Files', 'បញ្ចូលឯកសារ PDF', Files],
    'image-compressor': ['Image Compressor', 'បង្រួមទំហំរូបភាព', Image],
    'word-counter': ['Word Counter', 'រាប់ចំនួនពាក្យ', Type],
  };
  const [titleEn, titleKm, Icon] = titles[tool];
  return (
    <div className="flex items-center gap-3">
      <div className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400">
        <Icon className="h-5 w-5" />
      </div>
      <h2 id="everyday-tool-title" className="text-xl font-extrabold text-slate-900 dark:text-white">
        {isKm ? titleKm : titleEn}
      </h2>
    </div>
  );
}

function ImageToPdfTool() {
  const { lang } = useLang();
  const isKm = lang === 'km';
  const [files, setFiles] = useState<File[]>([]);
  const [filename, setFilename] = useState('my-images.pdf');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  async function createPdf() {
    if (!files.length) {
      setError(isKm ? 'សូមជ្រើសរើសរូបភាពជាមុនសិន។' : 'Choose at least one image first.');
      return;
    }
    setError('');
    setWorking(true);
    try {
      const { PDFDocument } = await import('pdf-lib');
      const pdf = await PDFDocument.create();
      for (const file of files) {
        const { bytes, width, height } = await imageFileToJpeg(file);
        const image = await pdf.embedJpg(bytes);
        const margin = 24;
        const scale = Math.min((PAGE_WIDTH - margin * 2) / width, (PAGE_HEIGHT - margin * 2) / height);
        const drawWidth = width * scale;
        const drawHeight = height * scale;
        const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
        page.drawImage(image, {
          x: (PAGE_WIDTH - drawWidth) / 2,
          y: (PAGE_HEIGHT - drawHeight) / 2,
          width: drawWidth,
          height: drawHeight,
        });
      }
      downloadPdf(await pdf.save(), safeFilename(filename, 'pdf'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : isKm ? 'មិនអាចបង្កើត PDF បានទេ។' : 'Could not create the PDF.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500 dark:text-slate-400">
        {isKm ? 'ជ្រើសរើសរូបភាពមួយ ឬច្រើន។ រូបភាពនីមួយៗនឹងក្លាយជាទំព័រមួយក្នុង PDF។' : 'Choose one or more images. Each image becomes a page in your PDF.'}
      </p>
      <label className="block text-sm font-semibold">
        {isKm ? 'រូបភាព (PNG ឬ JPG)' : 'Images (PNG or JPG)'}
        <input
          type="file"
          accept="image/png,image/jpeg"
          multiple
          onChange={(event) => {
            setFiles(Array.from(event.target.files ?? []));
            setError('');
          }}
          className="input mt-1.5 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand-700 dark:file:bg-brand-950/50 dark:file:text-brand-300"
        />
      </label>
      {files.length > 0 && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isKm ? `បានជ្រើសរើស ${files.length} រូបភាព` : `${files.length} image${files.length === 1 ? '' : 's'} selected`}
        </p>
      )}
      <label className="block text-sm font-semibold">
        {isKm ? 'ឈ្មោះឯកសារ PDF' : 'PDF file name'}
        <input
          value={filename}
          onChange={(event) => setFilename(event.target.value)}
          maxLength={100}
          className="input mt-1.5"
          placeholder="my-images.pdf"
        />
      </label>
      {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      <button type="button" onClick={createPdf} disabled={working} className="btn-primary w-full disabled:opacity-60">
        <Download className="h-4 w-4" />
        {working ? (isKm ? 'កំពុងបង្កើត...' : 'Creating PDF...') : isKm ? 'បង្កើត និងទាញយក PDF' : 'Create & download PDF'}
      </button>
    </div>
  );
}

function MergePdfTool() {
  const { lang } = useLang();
  const isKm = lang === 'km';
  const [files, setFiles] = useState<File[]>([]);
  const [filename, setFilename] = useState('merged-document.pdf');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  async function mergePdfs() {
    if (files.length < 2) {
      setError(isKm ? 'សូមជ្រើសរើសឯកសារ PDF យ៉ាងតិចពីរ។' : 'Choose at least two PDF files to merge.');
      return;
    }
    setError('');
    setWorking(true);
    try {
      const { PDFDocument } = await import('pdf-lib');
      const merged = await PDFDocument.create();
      for (const file of files) {
        const source = await PDFDocument.load(await file.arrayBuffer());
        const pages = await merged.copyPages(source, source.getPageIndices());
        pages.forEach((page) => merged.addPage(page));
      }
      downloadPdf(await merged.save(), safeFilename(filename, 'pdf'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : isKm ? 'មិនអាចបញ្ចូល PDF បានទេ។' : 'Could not merge these PDF files.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500 dark:text-slate-400">
        {isKm ? 'ជ្រើសរើសឯកសារ PDF ច្រើន។ ទំព័រនឹងបញ្ចូលតាមលំដាប់ដែលបានជ្រើស។' : 'Choose multiple PDFs. Their pages will be combined in the selected order.'}
      </p>
      <label className="block text-sm font-semibold">
        {isKm ? 'ឯកសារ PDF' : 'PDF files'}
        <input
          type="file"
          accept="application/pdf,.pdf"
          multiple
          onChange={(event) => {
            setFiles(Array.from(event.target.files ?? []));
            setError('');
          }}
          className="input mt-1.5 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand-700 dark:file:bg-brand-950/50 dark:file:text-brand-300"
        />
      </label>
      {files.length > 0 && (
        <ul className="max-h-28 space-y-1 overflow-y-auto rounded-xl bg-slate-50 p-3 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {files.map((file, index) => <li key={`${file.name}-${index}`}>{index + 1}. {file.name}</li>)}
        </ul>
      )}
      <label className="block text-sm font-semibold">
        {isKm ? 'ឈ្មោះឯកសារ PDF ថ្មី' : 'New PDF file name'}
        <input value={filename} onChange={(event) => setFilename(event.target.value)} maxLength={100} className="input mt-1.5" />
      </label>
      {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      <button type="button" onClick={mergePdfs} disabled={working} className="btn-primary w-full disabled:opacity-60">
        <Download className="h-4 w-4" />
        {working ? (isKm ? 'កំពុងបញ្ចូល...' : 'Merging PDFs...') : isKm ? 'បញ្ចូល និងទាញយក PDF' : 'Merge & download PDF'}
      </button>
    </div>
  );
}

function ImageCompressorTool() {
  const { lang } = useLang();
  const isKm = lang === 'km';
  const [file, setFile] = useState<File | null>(null);
  const [quality, setQuality] = useState(0.75);
  const [resultSize, setResultSize] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  async function compressImage() {
    if (!file) {
      setError(isKm ? 'សូមជ្រើសរើសរូបភាពជាមុនសិន។' : 'Choose an image first.');
      return;
    }
    setError('');
    setResultSize(null);
    setWorking(true);
    const url = URL.createObjectURL(file);
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new window.Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('Could not read this image file.'));
        element.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Image processing is unavailable in this browser.');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (output) => (output ? resolve(output) : reject(new Error('Could not compress this image.'))),
          'image/jpeg',
          quality
        );
      });
      const base = file.name.replace(/\.[^.]+$/, '') || 'image';
      downloadBlob(blob, safeFilename(`${base}-compressed`, 'jpg'));
      setResultSize(blob.size);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : isKm ? 'មិនអាចបង្រួមរូបភាពបានទេ។' : 'Could not compress this image.');
    } finally {
      URL.revokeObjectURL(url);
      setWorking(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500 dark:text-slate-400">
        {isKm ? 'បង្រួមរូបភាពជាឯកសារ JPG។ គុណភាពខ្ពស់បង្កើតឯកសារធំជាង។' : 'Compress an image to JPG. Higher quality usually creates a larger file.'}
      </p>
      <label className="block text-sm font-semibold">
        {isKm ? 'ជ្រើសរើសរូបភាព' : 'Choose an image'}
        <input
          type="file"
          accept="image/*"
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setResultSize(null);
            setError('');
          }}
          className="input mt-1.5 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand-700 dark:file:bg-brand-950/50 dark:file:text-brand-300"
        />
      </label>
      {file && <p className="text-xs text-slate-500 dark:text-slate-400">{file.name} · {(file.size / 1024).toFixed(1)} KB</p>}
      <label className="block text-sm font-semibold">
        <span className="flex justify-between">
          <span>{isKm ? 'គុណភាពរូបភាព' : 'Image quality'}</span>
          <span>{Math.round(quality * 100)}%</span>
        </span>
        <input
          type="range"
          min="0.2"
          max="0.95"
          step="0.05"
          value={quality}
          onChange={(event) => setQuality(Number(event.target.value))}
          className="mt-2 w-full accent-brand-600"
        />
      </label>
      {resultSize !== null && file && (
        <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-600 dark:text-emerald-400">
          <Check className="h-4 w-4" />
          {isKm ? 'បានទាញយករូបភាពដែលបានបង្រួម' : `Downloaded ${(resultSize / 1024).toFixed(1)} KB JPG`}
        </p>
      )}
      {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      <button type="button" onClick={compressImage} disabled={working} className="btn-primary w-full disabled:opacity-60">
        <Download className="h-4 w-4" />
        {working ? (isKm ? 'កំពុងបង្រួម...' : 'Compressing...') : isKm ? 'បង្រួម និងទាញយក' : 'Compress & download'}
      </button>
    </div>
  );
}

function WordCounterTool() {
  const { lang } = useLang();
  const isKm = lang === 'km';
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const words = countWords(text, lang);
  const characters = Array.from(text).length;
  const charactersWithoutSpaces = Array.from(text.replace(/\s/gu, '')).length;
  const paragraphs = text.trim() ? text.trim().split(/\n\s*\n/u).length : 0;

  async function copyText() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setError('');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError(isKm ? 'មិនអាចចម្លងអត្ថបទបានទេ។' : 'Could not copy the text. Check clipboard permissions.');
    }
  }

  return (
    <div className="space-y-4">
      <label className="block text-sm font-semibold">
        {isKm ? 'បញ្ចូលអត្ថបទរបស់អ្នក' : 'Enter or paste your text'}
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={7}
          maxLength={50000}
          placeholder={isKm ? 'ចាប់ផ្ដើមវាយ ឬបិទភ្ជាប់អត្ថបទ...' : 'Start typing or paste your text here...'}
          className="input mt-1.5 resize-y"
        />
      </label>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          [isKm ? 'ពាក្យ' : 'Words', words],
          [isKm ? 'តួអក្សរ' : 'Characters', characters],
          [isKm ? 'គ្មានចន្លោះ' : 'No spaces', charactersWithoutSpaces],
          [isKm ? 'កថាខណ្ឌ' : 'Paragraphs', paragraphs],
        ].map(([label, count]) => (
          <div key={label} className="rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800">
            <div className="text-xl font-extrabold text-slate-900 dark:text-white">{count}</div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{label}</div>
          </div>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={copyText} disabled={!text} className="btn-primary flex-1 disabled:opacity-50">
          <Copy className="h-4 w-4" />
          {copied ? (isKm ? 'បានចម្លង!' : 'Copied!') : isKm ? 'ចម្លងអត្ថបទ' : 'Copy text'}
        </button>
        <button type="button" onClick={() => { setText(''); setError(''); }} disabled={!text} className="btn-outline disabled:opacity-50">
          {isKm ? 'សម្អាត' : 'Clear'}
        </button>
      </div>
    </div>
  );
}

export default function EverydayToolDialog({ tool, onClose }: EverydayToolDialogProps) {
  const { lang } = useLang();
  const isKm = lang === 'km';

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-sm sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="everyday-tool-title"
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900 sm:p-7"
      >
        <div className="mb-5 flex items-center justify-between gap-4">
          <ToolTitle tool={tool} />
          <button type="button" onClick={onClose} className="btn-ghost !p-2" aria-label={isKm ? 'បិទ' : 'Close'}>
            <X className="h-5 w-5" />
          </button>
        </div>
        {tool === 'image-to-pdf' && <ImageToPdfTool />}
        {tool === 'merge-pdf' && <MergePdfTool />}
        {tool === 'image-compressor' && <ImageCompressorTool />}
        {tool === 'word-counter' && <WordCounterTool />}
        <p className="mt-5 border-t border-slate-100 pt-3 text-center text-[11px] text-slate-400 dark:border-slate-800">
          {isKm ? 'ឯកសាររបស់អ្នកត្រូវបានដំណើរការនៅលើឧបករណ៍នេះ។' : 'Files are processed locally in your browser.'}
        </p>
      </section>
    </div>
  );
}
