import { useNavigate } from 'react-router-dom';
import FloatingWorkspaceBar from '@/components/FloatingWorkspaceBar';
import VideoDownloaderStudio from '@/components/VideoDownloaderStudio';
import { useLang } from '@/context/LanguageContext';
import { useWindowFloatingBar } from '@/lib/useWindowFloatingBar';

export default function VideoDownloaderPage() {
  const navigate = useNavigate();
  const { lang } = useLang();
  const isKm = lang === 'km';
  const floatingVisible = useWindowFloatingBar(true);

  return (
    <div className="min-h-screen bg-transparent pt-16 pb-20 md:pb-10">
      <FloatingWorkspaceBar
        visible={floatingVisible}
        onBack={() => {
          const histIdx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
          if (histIdx > 0) {
            navigate(-1);
          } else {
            navigate('/toolmore');
          }
        }}
        backLabel={isKm ? 'ត្រឡប់' : 'Back'}
        backAriaLabel={isKm ? 'ត្រឡប់ក្រោយ' : 'Go back'}
      />
      <section className="section pt-14 pb-10 sm:pt-16 sm:pb-14">
        <VideoDownloaderStudio />
      </section>
    </div>
  );
}
