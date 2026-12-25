import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { LanguageProvider } from '@/context/LanguageContext';
import { SiteContentProvider } from '@/context/SiteContentContext';
import { EducationProvider } from '@/context/EducationContext';
import { ToastProvider } from '@/components/ToastProvider';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import BottomNav from '@/components/BottomNav';
import FloatingAiTutor from '@/components/FloatingAiTutor';
import PullToRefresh from '@/components/PullToRefresh';
import { PWAConnectivityAndUpdate } from '@/components/PWAControls';
import { AdminReviewAlertWatcher, UserPaymentAlertWatcher } from '@/components/PaymentAlertCenter';
import SpaceBackground from '@/components/SpaceBackground';
import { isAdminRole } from '@/lib/rbac';
import { sanitizeInternalRedirect } from '@/lib/pricingConfig';
import LandingPage from '@/pages/LandingPage';
import CoursesPage from '@/pages/CoursesPage';
import CourseDetailPage from '@/pages/CourseDetailPage';
import CommunityPage from './pages/Community';
import ToolMore from '@/pages/ToolMore';
import TeacherPortalPage from '@/pages/TeacherPortalPage';
import ToolsPage from '@/pages/ToolsPage';
import ToolDetailPage from '@/pages/ToolDetailPage';
import ResourcesPage from '@/pages/ResourcesPage';
import ResourceDetailPage from '@/pages/ResourceDetailPage';
import AssistantPage from '@/pages/AssistantPage';
import PhotoStudioPage from '@/pages/PhotoStudioPage';
import PricingPage from '@/pages/PricingPage';
import AuthPage from '@/pages/AuthPage';
import DashboardPage from '@/pages/DashboardPage';
import AdminDashboardPage from '@/pages/AdminDashboardPage';
import AnalyticsPage from '@/pages/AnalyticsPage';
import TelegramBotPage from '@/pages/TelegramBotPage';
import VideoDownloaderPage from '@/pages/VideoDownloaderPage';

function ScrollToTop() {
  const { pathname, search, hash } = useLocation();

  useEffect(() => {
    if (hash) {
      const targetId = hash.slice(1);
      const scrollIfReady = () => {
        const target = document.getElementById(targetId);
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return true;
        }
        return false;
      };
      if (scrollIfReady()) return;
      const rafId = window.requestAnimationFrame(() => {
        scrollIfReady();
      });
      return () => window.cancelAnimationFrame(rafId);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [pathname, search, hash]);

  return null;
}

function AppShell() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { session, profile } = useAuth();
  const isAdminUser = Boolean(session && isAdminRole(profile?.role));
  const isWorkspaceRoute = pathname === '/assistant' || pathname.startsWith('/tools/');
  const isDashboardRoute = pathname === '/dashboard' || pathname.startsWith('/dashboard/');
  const isAnalyticsRoute = pathname === '/analytics' || pathname.startsWith('/analytics/');
  const isTelegramRoute = pathname === '/telegram-bot' || pathname.startsWith('/telegram-bot/');
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');
  const hideGlobalNavbar = isDashboardRoute || isAnalyticsRoute;

  useEffect(() => {
    if (!session || pathname === '/login' || pathname === '/signup') return;
    try {
      const pendingRedirect = sanitizeInternalRedirect(sessionStorage.getItem('edu_post_login_redirect'));
      if (pendingRedirect) {
        sessionStorage.removeItem('edu_post_login_redirect');
        navigate(pendingRedirect, { replace: true });
      }
    } catch {
      // ignore storage errors
    }
  }, [session, pathname, navigate]);

  return (
    <div className="relative min-h-screen flex flex-col">
      <SpaceBackground />
      <div className="relative z-10 min-h-screen flex flex-col flex-1">
        <ScrollToTop />
        {!hideGlobalNavbar && !isAdminRoute && <PullToRefresh />}
        {!hideGlobalNavbar && <Navbar />}
      <main
        className={`flex-1 flex flex-col ${
          !hideGlobalNavbar && !isWorkspaceRoute ? 'pt-[env(safe-area-inset-top,0px)]' : ''
        }`}
      >
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/courses" element={<CoursesPage />} />
          <Route path="/courses/:id" element={<CourseDetailPage />} />
          <Route path="/community" element={<CommunityPage />} />
          <Route path="/community/" element={<CommunityPage />} />
          <Route path="/toolmore" element={<ToolMore />} />
          <Route path="/teacher" element={<TeacherPortalPage />} />
          <Route path="/tools" element={<ToolsPage />} />
          <Route path="/toolai" element={<ToolsPage />} />
          <Route path="/tools/:slug" element={<ToolDetailPage />} />
          <Route path="/resources" element={<ResourcesPage />} />
          <Route path="/resources/:id" element={<ResourceDetailPage />} />
          <Route path="/assistant" element={<AssistantPage />} />
          <Route path="/photo-studio" element={<PhotoStudioPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/signup" element={<AuthPage mode="signup" />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/telegram-bot" element={<TelegramBotPage />} />
          <Route path="/video-downloader" element={<VideoDownloaderPage />} />
          <Route path="/admin" element={<AdminDashboardPage />} />
        </Routes>
      </main>
      {!isWorkspaceRoute && !hideGlobalNavbar && !isAdminRoute && !isTelegramRoute && <Footer />}
      {!hideGlobalNavbar && !isTelegramRoute && <FloatingAiTutor />}
        <BottomNav />
        <PWAConnectivityAndUpdate />
        <UserPaymentAlertWatcher />
        {isAdminUser && (
          <AdminReviewAlertWatcher
            onOpenQueue={() => navigate('/admin?tab=payments')}
          />
        )}
      </div>
    </div>
  );
}

function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <SiteContentProvider>
          <AuthProvider>
            <EducationProvider>
              <ToastProvider>
                <BrowserRouter>
                  <AppShell />
                </BrowserRouter>
              </ToastProvider>
            </EducationProvider>
          </AuthProvider>
        </SiteContentProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
}

export default App;

