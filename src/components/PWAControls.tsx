import { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, WifiOff, X } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useLang } from '@/context/LanguageContext';
import {
  PWA_RELOAD_STORAGE_KEY,
  PWA_UPDATE_POLL_INTERVAL_MS,
  shouldAllowPwaReload,
  shouldCheckForPwaUpdate,
  shouldClearRuntimeCacheKey,
} from '@/lib/pwaUpdatePolicy';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  async function install() {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  }

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    install,
  };
}

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const { lang } = useLang();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const isKm = lang === 'km';

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`btn-primary ${compact ? '!px-3 !py-2 !min-h-[38px] text-xs' : 'text-sm'}`}
      >
        <Download className="w-4 h-4" />
        <span>{isKm ? 'ដំឡើងកម្មវិធី EDU' : 'Install App'}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`btn-outline ${compact ? '!px-3 !py-2 !min-h-[38px] text-xs' : 'text-sm'}`}
        >
          <Download className="w-4 h-4 text-brand-600" />
          <span>{isKm ? 'ដំឡើងលើ iPhone' : 'Install on iOS'}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4">
            <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-bold">
                  {isKm ? 'ដំឡើង EDU លើ iPhone / iPad' : 'Install EDU on iPhone / iPad'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-sm text-slate-600 dark:text-slate-300 space-y-2 list-decimal pl-5">
                <li>
                  {isKm
                    ? 'ចុចប៊ូតុង Share នៅខាងក្រោម Safari'
                    : 'Tap the Share button in the Safari toolbar'}
                </li>
                <li>
                  {isKm
                    ? 'អូសចុះក្រោម រួចចុច "Add to Home Screen"'
                    : 'Scroll down and tap "Add to Home Screen"'}
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="btn-primary w-full mt-5"
              >
                {isKm ? 'យល់ព្រម' : 'Got it'}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

function extractEntryModulePath(html: string): string | null {
  const scriptTags = html.match(/<script\b[^>]*>/gi);
  if (!scriptTags) return null;
  for (const tag of scriptTags) {
    if (!/\btype\s*=\s*["']module["']/i.test(tag)) continue;
    const srcMatch = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (!srcMatch?.[1]) continue;
    try {
      const pathname = new URL(srcMatch[1], window.location.origin).pathname;
      if (pathname.startsWith('/assets/') && pathname.endsWith('.js')) {
        return pathname;
      }
    } catch {
      // Ignore malformed script URLs
    }
  }
  return null;
}

function getCurrentEntryModulePath(): string | null {
  if (typeof document === 'undefined') return null;
  const scripts = document.querySelectorAll('script[type="module"][src]');
  for (const script of Array.from(scripts)) {
    const src = script.getAttribute('src');
    if (!src) continue;
    try {
      const pathname = new URL(src, window.location.origin).pathname;
      if (pathname.startsWith('/assets/') && pathname.endsWith('.js')) {
        return pathname;
      }
    } catch {
      // Ignore malformed script URLs
    }
  }
  return null;
}

async function clearRuntimeCaches() {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const keys = await window.caches.keys();
    await Promise.all(
      keys.filter(shouldClearRuntimeCacheKey).map((key) => window.caches.delete(key))
    );
  } catch {
    // Best-effort cache cleanup
  }
}

function reloadOnceSafely(): boolean {
  if (typeof window === 'undefined') return false;
  const now = Date.now();
  try {
    const lastReload = window.sessionStorage.getItem(PWA_RELOAD_STORAGE_KEY);
    if (!shouldAllowPwaReload(now, lastReload)) {
      return false;
    }
    window.sessionStorage.setItem(PWA_RELOAD_STORAGE_KEY, String(now));
  } catch {
    // Proceed cleanly if sessionStorage is unavailable
  }
  window.location.reload();
  return true;
}

export function PWAConnectivityAndUpdate() {
  const { lang } = useLang();
  const isKm = lang === 'km';
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [swRegistration, setSwRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [hasNewBundle, setHasNewBundle] = useState(false);
  const [remoteBundlePath, setRemoteBundlePath] = useState<string | null>(null);
  const [dismissedBundlePath, setDismissedBundlePath] = useState<string | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const lastCheckAtRef = useRef<number | null>(null);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        setSwRegistration(registration);
      }
    },
  });

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    const checkForUpdates = async (force = false) => {
      if (!navigator.onLine) return;
      const now = Date.now();
      if (!force && !shouldCheckForPwaUpdate(now, lastCheckAtRef.current)) {
        return;
      }
      lastCheckAtRef.current = now;

      if (swRegistration) {
        try {
          await swRegistration.update();
        } catch {
          // Ignore transient SW check failures
        }
      }

      if (import.meta.env.DEV) return;

      const currentEntry = getCurrentEntryModulePath();
      if (!currentEntry) return;

      try {
        const res = await fetch('/index.html', {
          cache: 'no-cache',
          headers: { Accept: 'text/html' },
        });
        if (!res.ok) return;
        const html = await res.text();
        const latestEntry = extractEntryModulePath(html);
        if (latestEntry && latestEntry !== currentEntry) {
          setRemoteBundlePath(latestEntry);
          setHasNewBundle(true);
        }
      } catch {
        // Ignore offline/network errors during version polling
      }
    };

    const initialTimer = window.setTimeout(() => {
      void checkForUpdates(lastCheckAtRef.current === null);
    }, 4000);
    const intervalId = window.setInterval(() => {
      void checkForUpdates();
    }, PWA_UPDATE_POLL_INTERVAL_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates();
      }
    };
    const onOnlineCheck = () => {
      void checkForUpdates();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('online', onOnlineCheck);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', onOnlineCheck);
    };
  }, [swRegistration]);

  const bundleAlertVisible = hasNewBundle && remoteBundlePath !== dismissedBundlePath;
  const showUpdateAlert = needRefresh || bundleAlertVisible;

  const handleApplyUpdate = async () => {
    if (isUpdating) return;
    setIsUpdating(true);

    if (needRefresh) {
      let reloaded = false;
      const onControllerChange = () => {
        if (reloaded) return;
        reloaded = true;
        if (!reloadOnceSafely()) {
          setIsUpdating(false);
        }
      };
      navigator.serviceWorker?.addEventListener('controllerchange', onControllerChange, {
        once: true,
      });

      window.setTimeout(async () => {
        if (reloaded) return;
        reloaded = true;
        await clearRuntimeCaches();
        if (!reloadOnceSafely()) {
          setIsUpdating(false);
        }
      }, 1500);

      try {
        await updateServiceWorker(true);
      } catch {
        if (!reloaded) {
          reloaded = true;
          await clearRuntimeCaches();
          if (!reloadOnceSafely()) {
            setIsUpdating(false);
          }
        }
      }
      return;
    }

    await clearRuntimeCaches();
    if (!reloadOnceSafely()) {
      setIsUpdating(false);
    }
  };

  const handleDismissUpdate = () => {
    setNeedRefresh(false);
    if (remoteBundlePath) {
      setDismissedBundlePath(remoteBundlePath);
    }
    setHasNewBundle(false);
  };

  return (
    <>
      {!isOnline && (
        <div
          role="status"
          className="fixed bottom-20 md:bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            {isKm
              ? 'គ្មានអ៊ីនធឺណិត — កំពុងបង្ហាញមេរៀនដែលបានរក្សាទុក'
              : 'Offline Mode — Showing cached lessons'}
          </span>
        </div>
      )}

      {showUpdateAlert && (
        <div
          role="status"
          data-testid="pwa-update-banner"
          className="fixed bottom-20 md:bottom-4 right-4 z-50 flex items-center gap-3 rounded-2xl bg-white dark:bg-slate-900 border border-brand-200 dark:border-brand-800 px-4 py-3 text-xs shadow-xl"
        >
          <span className="font-semibold text-slate-800 dark:text-slate-100">
            {isKm ? 'មានកំណែថ្មីសម្រាប់ EDU!' : 'New EDU version available!'}
          </span>
          <button
            type="button"
            onClick={() => void handleApplyUpdate()}
            disabled={isUpdating}
            className="btn-primary !px-3 !py-1.5 !min-h-[34px] text-xs disabled:opacity-70"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isUpdating ? 'animate-spin' : ''}`} />
            {isKm ? 'អាប់ដេត' : 'Update'}
          </button>
          <button
            type="button"
            onClick={handleDismissUpdate}
            className="p-1 text-slate-400 hover:text-slate-600"
            aria-label="Dismiss update"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </>
  );
}
