import QRCodeStudio from '@/components/QRCodeStudio';
import HomeEverydayTool from '@/components/HomeEverydayTools';

export default function ToolMore() {
  return (
    <div className="pt-16 pb-20 md:pb-10 min-h-screen">
      <section className="section py-8 sm:py-12 space-y-6">
        <HomeEverydayTool />
        <div id="qr-code-studio" className="scroll-mt-20">
          <QRCodeStudio />
        </div>
      </section>
    </div>
  );
}
