import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { LanguageProvider } from '@/context/LanguageContext';
import { SiteContentProvider } from '@/context/SiteContentContext';
import { EducationProvider } from '@/context/EducationContext';
import { ToastProvider } from '@/components/ToastProvider';
import Navbar from '@/components/Navbar';
import BottomNav from '@/components/BottomNav';
import { isAdminRole } from '@/lib/rbac';
import { sanitizeInternalRedirect } from '@/lib/pricingConfig';
import { ChunkErrorBoundary, importWithRetry } from '@/lib/lazyWithRetry';
import LandingPage from '@/pages/LandingPage';

const Footer = lazy(() => importWithRetry(() => import('@/components/Footer')));
const FloatingAiTutor = lazy(() => importWithRetry(() => import('@/components/FloatingAiTutor')));
const PullToRefresh = lazy(() => importWithRetry(() => import('@/components/PullToRefresh')));
const PWAConnectivityAndUpdate = lazy(() =>
  importWithRetry(() => import('@/components/PWAControls').then((m) => ({ default: m.PWAConnectivityAndUpdate })))
);
const AdminReviewAlertWatcher = lazy(() =>
  importWithRetry(() => import('@/components/PaymentAlertCenter').then((m) => ({ default: m.AdminReviewAlertWatcher })))
);
const UserPaymentAlertWatcher = lazy(() =>
  importWithRetry(() => import('@/components/PaymentAlertCenter').then((m) => ({ default: m.UserPaymentAlertWatcher })))
);
const HomeAnimatedBackground = lazy(() => importWithRetry(() => import('@/components/HomeAnimatedBackground')));

const CoursesPage = lazy(() => importWithRetry(() => import('@/pages/CoursesPage')));
const CourseDetailPage = lazy(() => importWithRetry(() => import('@/pages/CourseDetailPage')));
const CommunityPage = lazy(() => importWithRetry(() => import('./pages/Community')));
const ToolMore = lazy(() => importWithRetry(() => import('@/pages/ToolMore')));
const TeacherPortalPage = lazy(() => importWithRetry(() => import('@/pages/TeacherPortalPage')));
const ToolsPage = lazy(() => importWithRetry(() => import('@/pages/ToolsPage')));
const ToolDetailPage = lazy(() => importWithRetry(() => import('@/pages/ToolDetailPage')));
const ResourcesPage = lazy(() => importWithRetry(() => import('@/pages/ResourcesPage')));
const ResourceDetailPage = lazy(() => importWithRetry(() => import('@/pages/ResourceDetailPage')));
const AssistantPage = lazy(() => importWithRetry(() => import('@/pages/AssistantPage')));
const PhotoStudioPage = lazy(() => importWithRetry(() => import('@/pages/PhotoStudioPage')));
const CVBuilderPage = lazy(() => importWithRetry(() => import('@/pages/CVBuilderPage')));
const PricingPage = lazy(() => importWithRetry(() => import('@/pages/PricingPage')));
const AuthPage = lazy(() => importWithRetry(() => import('@/pages/AuthPage')));
const DashboardPage = lazy(() => importWithRetry(() => import('@/pages/DashboardPage')));
const AdminDashboardPage = lazy(() => importWithRetry(() => import('@/pages/AdminDashboardPage')));
const AnalyticsPage = lazy(() => importWithRetry(() => import('@/pages/AnalyticsPage')));
const TelegramBotPage = lazy(() => importWithRetry(() => import('@/pages/TelegramBotPage')));
const VideoDownloaderPage = lazy(() => importWithRetry(() => import('@/pages/VideoDownloaderPage')));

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
  const isAuthenticatedUser = Boolean(session?.user?.id);
  const isAdminUser = Boolean(session && isAdminRole(profile?.role));
  const isWorkspaceRoute = pathname === '/assistant' || pathname.startsWith('/tools/');
  const isCvBuilderRoute =
    pathname === '/cv-builder' || pathname === '/tools/ai-resume-builder';
  const isDashboardRoute = pathname === '/dashboard' || pathname.startsWith('/dashboard/');
  const isAnalyticsRoute = pathname === '/analytics' || pathname.startsWith('/analytics/');
  const isTelegramRoute = pathname === '/telegram-bot' || pathname.startsWith('/telegram-bot/');
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');
  const hideGlobalNavbar = isDashboardRoute || isAnalyticsRoute || isCvBuilderRoute;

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
      <ChunkErrorBoundary fallback={null}>
        <Suspense fallback={null}>
          <HomeAnimatedBackground />
        </Suspense>
      </ChunkErrorBoundary>
      <div className="relative z-10 min-h-screen flex flex-col flex-1">
        <ScrollToTop />
        {!hideGlobalNavbar && !isAdminRoute && (
          <ChunkErrorBoundary fallback={null}>
            <Suspense fallback={null}>
              <PullToRefresh />
            </Suspense>
          </ChunkErrorBoundary>
        )}
        {!hideGlobalNavbar && <Navbar />}
      <main
        className={`flex-1 flex flex-col ${
          !hideGlobalNavbar && !isWorkspaceRoute ? 'pt-[env(safe-area-inset-top,0px)]' : ''
        }`}
      >
        <ChunkErrorBoundary
          fallback={
            <div className="min-h-[60vh] flex items-center justify-center p-6 text-center text-sm text-slate-500 dark:text-slate-300">
              Unable to load this page right now. Please refresh to try again.
            </div>
          }
        >
          <Suspense fallback={<div className="min-h-[60vh]" aria-hidden="true" />}>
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
              <Route path="/tools/ai-resume-builder" element={<CVBuilderPage />} />
              <Route path="/tools/:slug" element={<ToolDetailPage />} />
              <Route path="/resources" element={<ResourcesPage />} />
              <Route path="/resources/:id" element={<ResourceDetailPage />} />
              <Route path="/assistant" element={<AssistantPage />} />
              <Route path="/photo-studio" element={<PhotoStudioPage />} />
              <Route path="/cv-builder" element={<CVBuilderPage />} />
              <Route path="/pricing" element={<PricingPage />} />
              <Route path="/login" element={<AuthPage mode="login" />} />
              <Route path="/signup" element={<AuthPage mode="signup" />} />
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/analytics" element={<AnalyticsPage />} />
              <Route path="/telegram-bot" element={<TelegramBotPage />} />
              <Route path="/video-downloader" element={<VideoDownloaderPage />} />
              <Route path="/admin" element={<AdminDashboardPage />} />
            </Routes>
          </Suspense>
        </ChunkErrorBoundary>
      </main>
      {!isWorkspaceRoute && !hideGlobalNavbar && !isAdminRoute && !isTelegramRoute && (
        <ChunkErrorBoundary fallback={null}>
          <Suspense fallback={null}>
            <Footer />
          </Suspense>
        </ChunkErrorBoundary>
      )}
      {!hideGlobalNavbar && !isTelegramRoute && !isCvBuilderRoute && (
        <ChunkErrorBoundary fallback={null}>
          <Suspense fallback={null}>
            <FloatingAiTutor />
          </Suspense>
        </ChunkErrorBoundary>
      )}
        <BottomNav />
        <ChunkErrorBoundary fallback={null}>
          <Suspense fallback={null}>
            <PWAConnectivityAndUpdate />
          </Suspense>
        </ChunkErrorBoundary>
        {isAuthenticatedUser && (
          <ChunkErrorBoundary fallback={null}>
            <Suspense fallback={null}>
              <UserPaymentAlertWatcher />
            </Suspense>
          </ChunkErrorBoundary>
        )}
        {isAdminUser && (
          <ChunkErrorBoundary fallback={null}>
            <Suspense fallback={null}>
              <AdminReviewAlertWatcher
                onOpenQueue={() => navigate('/admin?tab=payments')}
              />
            </Suspense>
          </ChunkErrorBoundary>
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

