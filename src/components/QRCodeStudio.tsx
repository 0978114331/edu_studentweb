import { useEffect, useMemo, useState } from 'react';
import { Download, Link2, QrCode, Type, Wifi } from 'lucide-react';
import QRCode from 'qrcode';
import { useLang } from '@/context/LanguageContext';

type ContentMode = 'link' | 'text' | 'wifi';
type WifiSecurity = 'WPA' | 'WEP' | 'nopass';

const SIZE_OPTIONS = [180, 240, 320] as const;
const COLOR_PRESETS = [
  { name: 'Ocean', foreground: '#1d4ed8', background: '#ffffff' },
  { name: 'Midnight', foreground: '#0f172a', background: '#f8fafc' },
  { name: 'Forest', foreground: '#166534', background: '#f0fdf4' },
  { name: 'Berry', foreground: '#7e22ce', background: '#faf5ff' },
];

function escapeWifiValue(value: string) {
  return value.replace(/([\\;,:"])/g, '\\$1');
}

export default function QRCodeStudio() {
  const { lang } = useLang();
  const isKm = lang === 'km';
  const [mode, setMode] = useState<ContentMode>('link');
  const [link, setLink] = useState('');
  const [text, setText] = useState('');
  const [networkName, setNetworkName] = useState('');
  const [password, setPassword] = useState('');
  const [security, setSecurity] = useState<WifiSecurity>('WPA');
  const [hiddenNetwork, setHiddenNetwork] = useState(false);
  const [foreground, setForeground] = useState(COLOR_PRESETS[0].foreground);
  const [background, setBackground] = useState(COLOR_PRESETS[0].background);
  const [size, setSize] = useState<(typeof SIZE_OPTIONS)[number]>(240);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrError, setQrError] = useState('');
  const [copied, setCopied] = useState(false);

  const content = useMemo(() => {
    if (mode === 'link') return link.trim();
    if (mode === 'text') return text.trim();
    if (!networkName.trim()) return '';
    const encryption = `T:${security};`;
    const passwordValue = security === 'nopass' ? '' : `P:${escapeWifiValue(password)};`;
    return `WIFI:${encryption}S:${escapeWifiValue(networkName)};${passwordValue}H:${hiddenNetwork ? 'true' : 'false'};;`;
  }, [hiddenNetwork, link, mode, networkName, password, security, text]);

  useEffect(() => {
    let cancelled = false;
    if (!content) {
      setQrDataUrl('');
      setQrError('');
      return;
    }

    setQrError('');
    QRCode.toDataURL(content, {
      width: size,
      margin: 2,
      errorCorrectionLevel: 'H',
      color: { dark: foreground, light: background },
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setQrDataUrl('');
          setQrError(
            error instanceof Error
              ? error.message
              : isKm
                ? 'មិនអាចបង្កើត QR code បានទេ។'
                : 'Could not generate this QR code.'
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [background, content, foreground, isKm, size]);

  function downloadQr() {
    if (!qrDataUrl) return;
    const anchor = document.createElement('a');
    anchor.href = qrDataUrl;
    anchor.download = 'edu-qr-code.png';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  async function copyContent() {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setQrError(isKm ? 'មិនអាចចម្លងមាតិកាបានទេ។' : 'Could not copy the QR content.');
    }
  }

  const modes: { key: ContentMode; label: string; icon: typeof Link2 }[] = [
    { key: 'link', label: isKm ? 'តំណភ្ជាប់' : 'Link', icon: Link2 },
    { key: 'text', label: isKm ? 'អត្ថបទ' : 'Text', icon: Type },
    { key: 'wifi', label: 'Wi-Fi', icon: Wifi },
  ];

  return (
    <section id="qr-studio" className="section py-10 scroll-mt-20">
      <div className="relative overflow-hidden rounded-3xl border border-brand-100 dark:border-brand-900/60 bg-gradient-to-br from-brand-50 via-white to-indigo-50 dark:from-brand-950/40 dark:via-slate-900 dark:to-indigo-950/30 p-5 sm:p-8 lg:p-10">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-brand-300/20 blur-3xl"
        />
        <div className="relative">
          <div className="max-w-2xl mb-7">
            <div className="inline-flex items-center gap-2 rounded-full bg-brand-100/80 dark:bg-brand-900/50 px-3 py-1 text-xs font-bold uppercase tracking-wide text-brand-700 dark:text-brand-300">
              <QrCode className="h-4 w-4" />
              {isKm ? 'ឧបករណ៍ឥតគិតថ្លៃ' : 'Free online tool'}
            </div>
            <h2 className="mt-3 text-2xl sm:text-3xl font-extrabold tracking-tight">
              {isKm ? 'បង្កើត QR Code ផ្ទាល់ខ្លួន' : 'Create a QR code that stands out'}
            </h2>
            <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-300">
              {isKm
                ? 'បង្កើតតំណភ្ជាប់ អត្ថបទ ឬ Wi-Fi QR code ហើយកែពណ៌តាមចិត្ត។'
                : 'Make a QR code for a link, a message, or Wi-Fi. Customize the colors and download it as a PNG.'}
            </p>
          </div>

          <div className="grid lg:grid-cols-[1fr_320px] gap-5 lg:gap-7 items-stretch">
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 p-4 sm:p-6 shadow-sm">
              <div className="flex flex-wrap gap-2 mb-5" role="tablist" aria-label={isKm ? 'ប្រភេទ QR code' : 'QR code type'}>
                {modes.map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={mode === key}
                    onClick={() => setMode(key)}
                    className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
                      mode === key
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {label}
                  </button>
                ))}
              </div>

              {mode === 'link' && (
                <label className="block">
                  <span className="text-sm font-semibold">{isKm ? 'តំណភ្ជាប់គេហទំព័រ' : 'Website URL'}</span>
                  <input
                    type="url"
                    value={link}
                    onChange={(event) => setLink(event.target.value)}
                    placeholder="https://example.com"
                    maxLength={1500}
                    className="input mt-1.5"
                  />
                </label>
              )}

              {mode === 'text' && (
                <label className="block">
                  <span className="text-sm font-semibold">{isKm ? 'សាររបស់អ្នក' : 'Your message'}</span>
                  <textarea
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    placeholder={isKm ? 'វាយបញ្ចូលអត្ថបទ...' : 'Type anything you want to share...'}
                    maxLength={1500}
                    rows={3}
                    className="input mt-1.5 resize-y"
                  />
                </label>
              )}

              {mode === 'wifi' && (
                <div className="grid sm:grid-cols-2 gap-3">
                  <label className="block sm:col-span-2">
                    <span className="text-sm font-semibold">{isKm ? 'ឈ្មោះបណ្តាញ' : 'Network name'}</span>
                    <input
                      value={networkName}
                      onChange={(event) => setNetworkName(event.target.value)}
                      placeholder="Wi-Fi name"
                      maxLength={100}
                      className="input mt-1.5"
                    />
                  </label>
                  <label className="block">
                    <span className="text-sm font-semibold">{isKm ? 'សុវត្ថិភាព' : 'Security'}</span>
                    <select
                      value={security}
                      onChange={(event) => setSecurity(event.target.value as WifiSecurity)}
                      className="input mt-1.5"
                    >
                      <option value="WPA">WPA / WPA2</option>
                      <option value="WEP">WEP</option>
                      <option value="nopass">{isKm ? 'គ្មាន' : 'None'}</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-sm font-semibold">{isKm ? 'ពាក្យសម្ងាត់' : 'Password'}</span>
                    <input
                      type="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      disabled={security === 'nopass'}
                      placeholder={isKm ? 'បញ្ចូលពាក្យសម្ងាត់' : 'Enter password'}
                      maxLength={100}
                      className="input mt-1.5 disabled:opacity-50"
                    />
                  </label>
                  <label className="sm:col-span-2 inline-flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={hiddenNetwork}
                      onChange={(event) => setHiddenNetwork(event.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                    />
                    {isKm ? 'បណ្តាញ Wi-Fi លាក់' : 'Hidden Wi-Fi network'}
                  </label>
                </div>
              )}

              <div className="mt-6 border-t border-slate-100 dark:border-slate-800 pt-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-sm font-semibold">{isKm ? 'ជ្រើសរើសពណ៌' : 'Choose a color'}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {COLOR_PRESETS.map((preset) => (
                      <button
                        key={preset.name}
                        type="button"
                        aria-label={`${preset.name} color palette`}
                        onClick={() => {
                          setForeground(preset.foreground);
                          setBackground(preset.background);
                        }}
                        className={`h-7 w-7 rounded-full border-2 transition ${
                          foreground === preset.foreground && background === preset.background
                            ? 'border-brand-500 ring-2 ring-brand-500/20'
                            : 'border-white dark:border-slate-700'
                        }`}
                        style={{ background: `linear-gradient(135deg, ${preset.foreground} 50%, ${preset.background} 50%)` }}
                      />
                    ))}
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <label className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">{isKm ? 'QR' : 'Code'}</span>
                    <input
                      type="color"
                      value={foreground}
                      onChange={(event) => setForeground(event.target.value)}
                      aria-label={isKm ? 'ពណ៌ QR code' : 'QR code color'}
                      className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">{isKm ? 'ផ្ទៃខាងក្រោយ' : 'Background'}</span>
                    <input
                      type="color"
                      value={background}
                      onChange={(event) => setBackground(event.target.value)}
                      aria-label={isKm ? 'ពណ៌ផ្ទៃខាងក្រោយ' : 'Background color'}
                      className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                  </label>
                </div>
              </div>

              <div className="mt-5">
                <span className="text-sm font-semibold">{isKm ? 'ទំហំរូបភាព' : 'Image size'}</span>
                <div className="mt-2 flex gap-2">
                  {SIZE_OPTIONS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setSize(option)}
                      aria-pressed={size === option}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                        size === option
                          ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-300 dark:bg-brand-950/50 dark:text-brand-300 dark:ring-brand-800'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                      }`}
                    >
                      {option}px
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200/80 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 p-5 sm:p-6 shadow-sm">
              <div className="flex items-center gap-2 self-start text-sm font-semibold">
                <QrCode className="h-4 w-4 text-brand-600 dark:text-brand-400" />
                {isKm ? 'មើលជាមុន' : 'Live preview'}
              </div>
              <div className="my-5 grid min-h-[240px] w-full place-items-center rounded-2xl bg-slate-50 dark:bg-slate-800/70 p-4">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={isKm ? 'QR code ដែលបានបង្កើត' : 'Generated QR code preview'}
                    width={size}
                    height={size}
                    className="max-w-full rounded-lg shadow-sm"
                  />
                ) : (
                  <div className="max-w-[200px] text-center text-sm text-slate-400">
                    <QrCode className="mx-auto mb-2 h-10 w-10 opacity-50" />
                    {isKm ? 'បញ្ចូលមាតិកា ដើម្បីមើល QR code' : 'Add content to preview your QR code'}
                  </div>
                )}
              </div>
              {qrError && (
                <p role="alert" className="mb-3 w-full text-sm text-rose-600 dark:text-rose-400">
                  {qrError}
                </p>
              )}
              <div className="grid w-full grid-cols-2 gap-2">
                <button type="button" onClick={downloadQr} disabled={!qrDataUrl} className="btn-primary !px-3 text-xs">
                  <Download className="h-4 w-4" />
                  {isKm ? 'ទាញយក PNG' : 'Download PNG'}
                </button>
                <button type="button" onClick={copyContent} disabled={!content} className="btn-outline !px-3 text-xs">
                  {copied ? (isKm ? 'បានចម្លង!' : 'Copied!') : isKm ? 'ចម្លងមាតិកា' : 'Copy content'}
                </button>
              </div>
              <p className="mt-3 text-center text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                {isKm
                  ? 'ការបង្កើតធ្វើឡើងនៅលើឧបករណ៍របស់អ្នក។ ពាក្យសម្ងាត់ Wi-Fi មិនត្រូវបានផ្ញើទៅម៉ាស៊ីនមេទេ។'
                  : 'Generated on your device. Wi-Fi passwords are not sent to a server.'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
