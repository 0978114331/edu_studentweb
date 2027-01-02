import { useNavigate } from 'react-router-dom';
import FloatingWorkspaceBar from '@/components/FloatingWorkspaceBar';
import HomeEverydayTool from '@/components/HomeEverydayTools';
import QRCodeStudio from '@/components/QRCodeStudio';
import { useLang } from '@/context/LanguageContext';
import { useToolPermissions } from '@/lib/useToolPermissions';
import { useWindowFloatingBar } from '@/lib/useWindowFloatingBar';

export default function ToolMore() {
  const navigate = useNavigate();
  const { lang } = useLang();
  const { isVisibleInCatalog } = useToolPermissions();
  const isKm = lang === 'km';
  const floatingVisible = useWindowFloatingBar(true);

  return (
    <div className="pt-16 pb-20 md:pb-10 min-h-screen bg-transparent">
      <FloatingWorkspaceBar
        visible={floatingVisible}
        onBack={() => {
          const histIdx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
          if (histIdx > 0) {
            navigate(-1);
          } else {
            navigate('/');
          }
        }}
        backLabel={isKm ? 'ត្រឡប់' : 'Back'}
        backAriaLabel={isKm ? 'ត្រឡប់ក្រោយ' : 'Go back'}
      />
      <section className="section pt-14 sm:pt-16 pb-8 sm:pb-12 space-y-6">
        <HomeEverydayTool />
        {isVisibleInCatalog('qr-code') && (
          <div id="qr-code-studio" className="scroll-mt-20">
            <QRCodeStudio />
          </div>
        )}
      </section>
    </div>
  );
}
