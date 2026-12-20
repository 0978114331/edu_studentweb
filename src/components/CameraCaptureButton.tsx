import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw, Upload, X } from 'lucide-react';
import {
  MAX_ATTACHMENTS,
  readFileAsAttachment,
  type ChatAttachment,
} from '@/lib/fileAttachments';

interface CameraCaptureButtonProps {
  disabled?: boolean;
  count: number;
  onCapture: (items: ChatAttachment[]) => void;
  onError: (msg: string) => void;
  isKm?: boolean;
  variant?: 'composer' | 'outline';
}

export default function CameraCaptureButton({
  disabled,
  count,
  onCapture,
  onError,
  isKm = false,
  variant = 'composer',
}: CameraCaptureButtonProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopStream();
      setCameraError(null);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          isKm
            ? 'កម្មវិធីរុករកនេះមិនគាំទ្រកាមេរ៉ាផ្ទាល់ទេ។ សូមប្រើប៊ូតុងខាងក្រោមដើម្បីថត ឬជ្រើសរូបភាព។'
            : 'Live camera preview is unavailable here. Use the button below to snap or choose a photo.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
          setCameraReady(true);
        }
      } catch {
        setCameraError(
          isKm
            ? 'មិនអាចបើកកាមេរ៉ាផ្ទាល់បានទេ (ឬមិនទាន់អនុញ្ញាតសិទ្ធិ)។ អ្នកអាចចុច «ថត / ជ្រើសរូបភាព» ខាងក្រោមបាន។'
            : 'Unable to open live camera (permission denied or no camera found). Use "Capture / Choose Photo" below.'
        );
      }
    },
    [isKm, stopStream]
  );

  useEffect(() => {
    if (modalOpen) {
      void startCamera(facingMode);
    } else {
      stopStream();
    }
    return () => {
      stopStream();
    };
  }, [modalOpen, facingMode, startCamera, stopStream]);

  async function processImageFile(file: File) {
    if (count >= MAX_ATTACHMENTS) {
      onError(
        isKm
          ? `អាចភ្ជាប់ឯកសារបានច្រើនបំផុត ${MAX_ATTACHMENTS} ឯកសារប៉ុណ្ណោះ។`
          : `You can attach up to ${MAX_ATTACHMENTS} files at once.`
      );
      return;
    }

    try {
      const att = await readFileAsAttachment(file);
      onCapture([att]);
      setModalOpen(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to attach captured photo.');
    }
  }

  async function handleSnapFromVideo() {
    const video = videoRef.current;
    if (!video || capturing || !cameraReady) return;
    setCapturing(true);
    try {
      const width = video.videoWidth || 1280;
      const height = video.videoHeight || 720;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(video, 0, 0, width, height);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9)
      );
      if (!blob) throw new Error('Failed to capture image.');
      const file = new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' });
      await processImageFile(file);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Capture failed.');
    } finally {
      setCapturing(false);
    }
  }

  async function handleNativeFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processImageFile(file);
  }

  return (
    <>
      <input
        ref={nativeCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleNativeFile}
        className="hidden"
        aria-label={isKm ? 'ថតរូបភាពពីកាមេរ៉ា' : 'Capture photo from camera'}
      />

      <button
        type="button"
        disabled={disabled || count >= MAX_ATTACHMENTS}
        onClick={() => setModalOpen(true)}
        title={isKm ? 'ថតរូបភាពពីកាមេរ៉ា' : 'Take photo with camera'}
        aria-label={isKm ? 'បើកកាមេរ៉ាថតរូប' : 'Open camera'}
        className={
          variant === 'composer'
            ? 'grid place-items-center w-9 h-9 rounded-full text-slate-500 dark:text-slate-400 hover:text-brand-600 dark:hover:text-brand-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors shrink-0'
            : 'btn-outline !py-2 !px-3 !min-h-[40px] text-xs shrink-0'
        }
      >
        <Camera className="w-4 h-4" />
      </button>

      {modalOpen && (
        <div
          className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isKm ? 'កាមេរ៉ាថតរូបសម្រាប់ EDU' : 'EDU Chat Camera'}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-fade-in-up"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Camera className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {isKm ? 'ថតរូបភាពភ្ជាប់ទៅ EDU' : 'Capture Photo for EDU'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label={isKm ? 'បិទកាមេរ៉ា' : 'Close camera'}
                className="grid place-items-center w-8 h-8 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div className="relative aspect-[4/3] w-full rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${cameraReady ? 'opacity-100' : 'opacity-0'}`}
                />
                {!cameraReady && !cameraError && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-300 text-xs gap-2 p-4 text-center">
                    <Camera className="w-7 h-7 animate-pulse text-brand-400" />
                    <span>{isKm ? 'កំពុងបើកកាមេរ៉ា...' : 'Starting camera...'}</span>
                  </div>
                )}
                {cameraError && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-200 text-xs gap-2 p-5 text-center leading-relaxed">
                    <Camera className="w-7 h-7 text-amber-400" />
                    <span>{cameraError}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {cameraReady && (
                  <>
                    <button
                      type="button"
                      disabled={capturing}
                      onClick={handleSnapFromVideo}
                      className="btn-primary flex-1 !min-h-[42px] text-xs"
                    >
                      <Camera className="w-4 h-4" />
                      <span>{isKm ? 'ថតរូបឥឡូវនេះ' : 'Take Photo'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                      }
                      aria-label={isKm ? 'ប្តូរកាមេរ៉ា' : 'Switch camera'}
                      title={isKm ? 'ប្តូរកាមេរ៉ាមុខ/ក្រោយ' : 'Switch front/back camera'}
                      className="btn-outline !px-3 !min-h-[42px]"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => nativeCameraInputRef.current?.click()}
                  className={`btn-outline !min-h-[42px] text-xs ${cameraReady ? '' : 'flex-1'}`}
                >
                  <Upload className="w-4 h-4" />
                  <span>
                    {isKm ? 'កាមេរ៉ាទូរស័ព្ទ / ជ្រើសរូប' : 'Device Camera / Photo'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
