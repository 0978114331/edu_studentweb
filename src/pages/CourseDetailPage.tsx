import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  EyeOff,
  FileDown,
  FileText,
  Image as ImageIcon,
  Lightbulb,
  Loader2,
  Lock,
  PlayCircle,
  Send,
  X,
} from 'lucide-react';
import { useEducation } from '@/context/EducationContext';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { computeCourseProgress, gradeQuiz } from '@/lib/lmsEngine';
import { checkCourseAccess } from '@/lib/rbac';
import FormattedMessage from '@/components/FormattedMessage';
import { AttachmentPreviewList, AttachmentTriggerButton } from '@/components/AttachmentBar';
import CameraCaptureButton from '@/components/CameraCaptureButton';
import VoiceInputButton from '@/components/VoiceInputButton';
import { formatFileSize, type ChatAttachment } from '@/lib/fileAttachments';
import { exportMarkdownAsPdf } from '@/lib/pdfExport';
import { translateCourseLevel, translateGradeLevel, translateLessonType } from '@/lib/i18nCatalog';
import { streamAssistantChat } from '@/lib/aiClient';
import { formatFriendlyAiError } from '@/lib/toolPrompts';

export default function CourseDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { lang, t } = useLang();
  const { session, profile } = useAuth();
  const {
    courses,
    assignments,
    submissions,
    userProgress,
    enrollCourse,
    toggleSaveCourse,
    toggleLessonComplete,
    recordQuizAttempt,
    submitAssignment,
  } = useEducation();

  const isKm = lang === 'km';
  const course = courses.find((c) => c.id === id);

  const [activeLessonIndex, setActiveLessonIndex] = useState(0);
  const [activeTab, setActiveTab] = useState<'lesson' | 'quiz' | 'assignments'>('lesson');
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string>>({});
  const [quizResult, setQuizResult] = useState<ReturnType<typeof gradeQuiz> | null>(null);
  const [assignmentAnswers, setAssignmentAnswers] = useState<Record<string, string>>({});
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);
  const [revealedExerciseIds, setRevealedExerciseIds] = useState<Record<string, boolean>>({});
  const [inlineAiOpen, setInlineAiOpen] = useState(false);
  const [inlineAiMessages, setInlineAiMessages] = useState<
    { id: string; role: 'user' | 'assistant'; content: string; attachments?: ChatAttachment[] }[]
  >([]);
  const [inlineAiInput, setInlineAiInput] = useState('');
  const [inlineAiAttachments, setInlineAiAttachments] = useState<ChatAttachment[]>([]);
  const [inlineAiError, setInlineAiError] = useState<string | null>(null);
  const [inlineAiStreaming, setInlineAiStreaming] = useState(false);

  useEffect(() => {
    setActiveLessonIndex(0);
    setQuizAnswers({});
    setQuizResult(null);
    setActiveTab('lesson');
    setRevealedExerciseIds({});
    setInlineAiOpen(false);
    setInlineAiMessages([]);
    setInlineAiAttachments([]);
    setInlineAiError(null);
  }, [id]);

  if (!course) {
    return (
      <div className="pt-20 pb-20 section text-center">
        <h1 className="text-xl font-bold">
          {isKm ? 'រកមិនឃើញវគ្គសិក្សា' : 'Course not found'}
        </h1>
        <Link to="/courses" className="btn-primary mt-4">
          {t('courses.title')}
        </Link>
      </div>
    );
  }

  const isEnrolled = userProgress.enrolledCourseIds.includes(course.id);
  const isSaved = userProgress.savedCourseIds.includes(course.id);
  const hasAccess = checkCourseAccess({
    isPremium: course.isPremium,
    userPlan: profile?.plan,
    isOwnerOrAdmin: profile?.role === 'admin' || profile?.id === course.teacherId,
  });

  const progress = computeCourseProgress(course.lessons, userProgress.completedLessonIds);
  const currentLesson = course.lessons[activeLessonIndex] ?? course.lessons[0];
  const courseAssignments = assignments.filter((a) => a.courseId === course.id);
  const lessonDone = currentLesson
    ? userProgress.completedLessonIds.includes(currentLesson.id)
    : false;

  function handleSubmitQuiz(e: React.FormEvent) {
    e.preventDefault();
    if (!course) return;
    const res = gradeQuiz(course.quiz, quizAnswers);
    setQuizResult(res);
    recordQuizAttempt({
      courseId: course.id,
      courseTitle: isKm ? course.titleKm : course.titleEn,
      score: res.score,
      total: res.total,
      percentage: res.percentage,
      passed: res.passed,
    });
  }

  async function handleExportLessonPdf() {
    if (!course || !currentLesson) return;
    const title = isKm ? currentLesson.titleKm : currentLesson.titleEn;
    const body = isKm ? currentLesson.contentKm : currentLesson.contentEn;
    await exportMarkdownAsPdf(title, body);
  }

  function handleAssignmentSubmit(assignmentId: string) {
    if (!course) return;
    const text = (assignmentAnswers[assignmentId] ?? '').trim();
    if (!text) return;
    submitAssignment({
      assignmentId,
      courseId: course.id,
      studentId: session?.user?.id ?? 'guest',
      studentName: profile?.full_name || session?.user?.email?.split('@')[0] || 'Student',
      answerText: text,
    });
    setAssignmentAnswers((prev) => ({ ...prev, [assignmentId]: '' }));
    setSubmittedNotice(assignmentId);
    setTimeout(() => setSubmittedNotice(null), 3500);
  }

  function toggleExerciseAnswer(exId: string) {
    setRevealedExerciseIds((prev) => ({ ...prev, [exId]: !prev[exId] }));
  }

  async function askInlineCourseAi(promptText: string, explicitAttachments?: ChatAttachment[]) {
    if (!course || !currentLesson || inlineAiStreaming) return;
    const activeAttachments = explicitAttachments ?? inlineAiAttachments;
    const trimmed = promptText.trim();
    if (!trimmed && activeAttachments.length === 0) return;

    const effectivePrompt =
      trimmed ||
      (isKm
        ? 'សូមពិនិត្យមើលរូបភាព ឬឯកសារនេះ ហើយជួយពន្យល់ឱ្យច្បាស់លាស់តាមមេរៀន។'
        : 'Please inspect the attached photo or file and explain it clearly for this lesson.');

    setInlineAiOpen(true);
    setInlineAiInput('');
    setInlineAiAttachments([]);
    setInlineAiError(null);

    const userMsg = {
      id: `u-${Date.now()}`,
      role: 'user' as const,
      content: effectivePrompt,
      attachments: activeAttachments.length > 0 ? activeAttachments : undefined,
    };
    const botId = `a-${Date.now() + 1}`;
    const lessonTitle = isKm ? currentLesson.titleKm : currentLesson.titleEn;
    const lessonBody = (isKm ? currentLesson.contentKm : currentLesson.contentEn).slice(0, 1400);
    const courseTitle = isKm ? course.titleKm : course.titleEn;

    const historyForApi = [
      ...inlineAiMessages.slice(-4).map((m) => ({
        role: m.role,
        content: m.content,
        attachments: m.attachments?.map(({ name, mimeType, kind, data }) => ({
          name,
          mimeType,
          kind,
          data,
        })),
      })),
      {
        role: 'user' as const,
        content: `[Course Context: ${courseTitle} | Lesson: ${lessonTitle}]\n${lessonBody}\n\nStudent Question: ${effectivePrompt}`,
        attachments:
          activeAttachments.length > 0
            ? activeAttachments.map(({ name, mimeType, kind, data }) => ({
                name,
                mimeType,
                kind,
                data,
              }))
            : undefined,
      },
    ];

    setInlineAiMessages((prev) => [...prev, userMsg, { id: botId, role: 'assistant', content: '' }]);
    setInlineAiStreaming(true);

    try {
      await streamAssistantChat({
        messages: historyForApi,
        lang,
        onChunk: (chunk) => {
          setInlineAiMessages((prev) =>
            prev.map((m) => (m.id === botId ? { ...m, content: m.content + chunk } : m))
          );
        },
      });
    } catch (err) {
      const errCode =
        err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
          ? (err as { code: string }).code
          : '';
      const msg =
        errCode === 'TOOL_DISABLED' || errCode === 'INSUFFICIENT_CREDIT' || errCode === 'DAILY_LIMIT_REACHED'
          ? formatFriendlyAiError(err instanceof Error ? err.message : '', isKm, err)
          : `${t('toolStatus.aiError.title')}: ${t('toolStatus.aiError.message')}`;
      setInlineAiMessages((prev) =>
        prev.map((m) => (m.id === botId ? { ...m, content: msg } : m))
      );
    } finally {
      setInlineAiStreaming(false);
    }
  }

  return (
    <div className="pt-16 pb-20 md:pb-10 min-h-screen">
      <div className="section py-7 sm:py-9">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <Link to="/courses" className="btn-ghost !pl-0 text-sm">
            <ArrowLeft className="w-4 h-4" />
            {t('courses.title')}
          </Link>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => toggleSaveCourse(course.id)}
              className="btn-outline !py-2 !px-3.5 text-xs"
            >
              <Bookmark className={`w-4 h-4 ${isSaved ? 'fill-brand-600 text-brand-600' : ''}`} />
              {isSaved ? (isKm ? 'បានរក្សាទុក' : 'Saved') : t('common.save')}
            </button>
            {!isEnrolled && hasAccess && (
              <button
                type="button"
                onClick={() => enrollCourse(course.id)}
                className="btn-primary !py-2 !px-4 text-xs"
              >
                {t('courses.enrollNow')}
              </button>
            )}
          </div>
        </div>

        {/* Course Header Card */}
        <div className="card p-5 sm:p-6 mb-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-brand-600 dark:text-brand-400">
                {course.gradeLevel ? `${translateGradeLevel(course.gradeLevel, lang)} · ` : ''}
                {translateCourseLevel(course.level, lang)} · {course.teacherName} · {course.isPremium ? t('common.pro') : t('common.free')}
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-slate-100 mt-1">
                {isKm ? course.titleKm : course.titleEn}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 max-w-3xl">
                {isKm ? course.descriptionKm : course.descriptionEn}
              </p>
            </div>
            <div className="w-full lg:w-64 shrink-0 rounded-2xl bg-slate-50 dark:bg-slate-800/70 p-4 border border-slate-200/80 dark:border-slate-700/70">
              <div className="flex items-center justify-between text-xs font-bold">
                <span>{isKm ? 'វឌ្ឍនភាពសិក្សា' : 'Course Progress'}</span>
                <span className="text-brand-600 dark:text-brand-400 tabular-nums">
                  {progress.percentage}%
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden mt-2">
                <div
                  className="h-full bg-brand-600 rounded-full transition-all"
                  style={{ width: `${progress.percentage}%` }}
                />
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-2">
                {progress.completedCount} / {progress.totalCount} {t('courses.lessonsCount')}
              </div>
            </div>
          </div>

          {/* Sub-navigation Tabs */}
          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('lesson')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition ${
                activeTab === 'lesson'
                  ? 'bg-brand-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {isKm ? 'មេរៀន' : 'Lessons'} ({course.lessons.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('quiz')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition ${
                activeTab === 'quiz'
                  ? 'bg-brand-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('courses.takeQuiz')} ({course.quiz.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('assignments')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition ${
                activeTab === 'assignments'
                  ? 'bg-brand-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('courses.assignments')} ({courseAssignments.length})
            </button>
          </div>
        </div>

        {/* Pro Gate */}
        {!hasAccess ? (
          <div className="card p-8 text-center max-w-xl mx-auto">
            <Lock className="w-12 h-12 text-amber-500 mx-auto mb-3" />
            <h2 className="text-xl font-extrabold">{t('courses.lockedPro')}</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">
              {isKm
                ? 'វគ្គសិក្សាកម្រិតខ្ពស់នេះសម្រាប់សមាជិក Pro។ សូមអាន់គ្រេតដើម្បីបើកមេរៀន និងតេស្តទាំងអស់។'
                : 'This premium course requires an active EDU Pro membership to unlock all lessons, PDFs, and quizzes.'}
            </p>
            <Link to="/pricing" className="btn-primary mt-5">
              {t('tool.upgradeToPro')}
            </Link>
          </div>
        ) : activeTab === 'lesson' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Syllabus list */}
            <aside className="lg:col-span-4 space-y-2">
              {course.lessons.map((lesson, idx) => {
                const isDone = userProgress.completedLessonIds.includes(lesson.id);
                const isCurrent = idx === activeLessonIndex;
                return (
                  <button
                    key={lesson.id}
                    type="button"
                    onClick={() => setActiveLessonIndex(idx)}
                    className={`w-full text-left p-4 rounded-2xl border transition flex items-start gap-3 ${
                      isCurrent
                        ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-500'
                        : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-brand-300'
                    }`}
                  >
                    <div className="mt-0.5 shrink-0">
                      {isDone ? (
                        <CheckCircle2 className="w-5 h-5 text-accent-600" />
                      ) : lesson.type === 'video' ? (
                        <PlayCircle className="w-5 h-5 text-brand-600" />
                      ) : (
                        <FileText className="w-5 h-5 text-slate-400" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        {lesson.order}. {translateLessonType(lesson.type, lang)} · {lesson.durationMinutes} {isKm ? 'នាទី' : 'min'}
                      </div>
                      <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                        {isKm ? lesson.titleKm : lesson.titleEn}
                      </div>
                    </div>
                  </button>
                );
              })}
            </aside>

            {/* Active Lesson Player */}
            <div className="lg:col-span-8">
              {currentLesson ? (
                <div className="card p-5 sm:p-7">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <div className="text-xs font-bold uppercase text-brand-600 dark:text-brand-400">
                        {translateLessonType(currentLesson.type, lang)} · {currentLesson.durationMinutes} {isKm ? 'នាទី' : 'min'}
                      </div>
                      <h2 className="text-xl sm:text-2xl font-extrabold mt-0.5">
                        {isKm ? currentLesson.titleKm : currentLesson.titleEn}
                      </h2>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleExportLessonPdf}
                        className="btn-outline !py-2 !px-3 text-xs"
                      >
                        <FileDown className="w-4 h-4" />
                        {t('courses.exportNotes')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setInlineAiOpen((o) => !o);
                          if (inlineAiMessages.length === 0) {
                            askInlineCourseAi(
                              isKm
                                ? `ពន្យល់មេរៀន «${currentLesson.titleKm}» ឱ្យសង្ខេប និងងាយយល់`
                                : `Explain the key concepts of "${currentLesson.titleEn}" clearly`
                            );
                          }
                        }}
                        className="btn-outline !py-2 !px-3 text-xs"
                      >
                        <Bot className="w-4 h-4 text-brand-600" />
                        {t('courses.askAiLesson')}
                      </button>
                    </div>
                  </div>

                  {/* Interactive Video / Study Visual Frame */}
                  {currentLesson.type === 'video' && (
                    <div className="mt-5 rounded-2xl bg-gradient-to-br from-slate-900 to-brand-950 text-white p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
                      <div>
                        <div className="text-xs font-semibold text-blue-300 uppercase">
                          {isKm ? 'វគ្គវីដេអូសិក្សា' : 'Interactive Concept Walkthrough'}
                        </div>
                        <h3 className="text-lg font-bold mt-1">
                          {isKm ? currentLesson.titleKm : currentLesson.titleEn}
                        </h3>
                        <p className="text-xs text-slate-300 mt-1">
                          {isKm
                            ? 'អានជំហានលម្អិតខាងក្រោម ហើយសួរ AI Tutor ក្នុងទំព័រនេះផ្ទាល់ប្រសិនបើមានចម្ងល់។'
                            : 'Study the worked steps below or ask the embedded AI Helper right inside this lesson.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          askInlineCourseAi(
                            isKm
                              ? `សូមបង្ហាញឧទាហរណ៍ និងដំណោះស្រាយតាមជំហានសម្រាប់មេរៀន «${currentLesson.titleKm}»`
                              : `Give me an interactive walkthrough with an example for "${currentLesson.titleEn}"`
                          )
                        }
                        className="btn-primary !bg-white !text-brand-700 shrink-0 text-xs"
                      >
                        <PlayCircle className="w-4 h-4" />
                        {isKm ? 'ពន្យល់ជាមួយ AI' : 'AI Walkthrough'}
                      </button>
                    </div>
                  )}

                  {/* Embedded Inline AI Study Helper (stays inside Course page) */}
                  {inlineAiOpen && (
                    <section
                      aria-label={t('courses.inlineAiTitle')}
                      className="mt-5 rounded-2xl border border-brand-200 dark:border-brand-800/70 bg-brand-50/40 dark:bg-brand-950/25 p-3.5 sm:p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-extrabold text-brand-700 dark:text-brand-300">
                          <Bot className="w-4 h-4" />
                          <span>{t('courses.inlineAiTitle')}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setInlineAiOpen(false)}
                          aria-label={t('courses.inlineAiClose')}
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-white dark:hover:bg-slate-800"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      {inlineAiMessages.length > 0 && (
                        <div className="space-y-2.5 max-h-72 overflow-y-auto overflow-x-hidden min-w-0 max-w-full">
                          {inlineAiMessages.map((msg) => (
                            <div
                              key={msg.id}
                              className={`rounded-xl p-3 text-xs sm:text-sm min-w-0 overflow-hidden [overflow-wrap:anywhere] ${
                                msg.role === 'user'
                                  ? 'bg-brand-600 text-white ml-auto max-w-[90%] sm:max-w-[80%]'
                                  : 'w-full max-w-full bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800'
                              }`}
                            >
                              {msg.role === 'user' ? (
                                <div className="space-y-2">
                                  {msg.attachments && msg.attachments.length > 0 && (
                                    <div className="flex flex-wrap gap-2">
                                      {msg.attachments.map((att) =>
                                        att.kind === 'image' && att.previewUrl ? (
                                          <img
                                            key={att.id}
                                            src={att.previewUrl}
                                            alt={att.name}
                                            className="w-24 h-20 rounded-lg object-cover border border-white/25"
                                          />
                                        ) : (
                                          <span
                                            key={att.id}
                                            className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2 py-1 text-[11px]"
                                          >
                                            {att.kind === 'image' ? (
                                              <ImageIcon className="w-3 h-3" />
                                            ) : (
                                              <FileText className="w-3 h-3" />
                                            )}
                                            <span className="truncate max-w-[120px]">{att.name}</span>
                                            <span>({formatFileSize(att.size)})</span>
                                          </span>
                                        )
                                      )}
                                    </div>
                                  )}
                                  <p className="whitespace-pre-wrap">{msg.content}</p>
                                </div>
                              ) : msg.content ? (
                                <FormattedMessage content={msg.content} />
                              ) : (
                                <span className="inline-flex items-center gap-1.5 text-slate-400 text-xs">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  {isKm ? 'AI កំពុងគិត...' : 'AI is thinking...'}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {inlineAiError && (
                        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
                          {inlineAiError}
                        </div>
                      )}

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          askInlineCourseAi(inlineAiInput);
                        }}
                        className="rounded-2xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 space-y-1.5"
                      >
                        <AttachmentPreviewList
                          attachments={inlineAiAttachments}
                          onRemove={(attId) =>
                            setInlineAiAttachments((prev) => prev.filter((a) => a.id !== attId))
                          }
                          isKm={isKm}
                        />
                        <div className="flex items-center gap-1.5">
                          <AttachmentTriggerButton
                            variant="composer"
                            disabled={inlineAiStreaming}
                            count={inlineAiAttachments.length}
                            onFilesAdded={(items) => {
                              setInlineAiError(null);
                              setInlineAiAttachments((prev) => [...prev, ...items]);
                            }}
                            onError={(msg) => setInlineAiError(msg)}
                            isKm={isKm}
                          />
                          <CameraCaptureButton
                            variant="composer"
                            disabled={inlineAiStreaming}
                            count={inlineAiAttachments.length}
                            onCapture={(items) => {
                              setInlineAiError(null);
                              setInlineAiAttachments((prev) => [...prev, ...items]);
                            }}
                            onError={(msg) => setInlineAiError(msg)}
                            isKm={isKm}
                          />
                          <VoiceInputButton
                            disabled={inlineAiStreaming}
                            isKm={isKm}
                            onAppendTranscript={(spoken) =>
                              setInlineAiInput((prev) =>
                                prev.trim() ? `${prev.trimEnd()} ${spoken}` : spoken
                              )
                            }
                            onError={(msg) => setInlineAiError(msg)}
                          />
                          <input
                            value={inlineAiInput}
                            onChange={(e) => setInlineAiInput(e.target.value)}
                            placeholder={t('courses.inlineAiPlaceholder')}
                            className="flex-1 min-w-0 bg-transparent px-2 py-1.5 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={
                              inlineAiStreaming ||
                              (!inlineAiInput.trim() && inlineAiAttachments.length === 0)
                            }
                            aria-label={isKm ? 'ផ្ញើសំណួរទៅ AI' : 'Send question to AI'}
                            className="btn-primary !py-2 !px-3.5 !min-h-[38px] text-xs shrink-0"
                          >
                            {inlineAiStreaming ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Send className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </form>
                    </section>
                  )}

                  {/* Learning Objectives */}
                  <div className="mt-5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-4">
                    <div className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">
                      {isKm ? 'គោលបំណងមេរៀន' : 'Learning Objectives'}
                    </div>
                    <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-200">
                      {(isKm ? currentLesson.objectivesKm : currentLesson.objectivesEn).map((obj) => (
                        <li key={obj} className="flex items-start gap-2">
                          <CheckCircle2 className="w-4 h-4 text-accent-600 mt-0.5 shrink-0" />
                          <span>{obj}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Lesson Content Blocks */}
                  <div className="mt-5 min-w-0 max-w-full overflow-hidden">
                    <FormattedMessage
                      content={isKm ? currentLesson.contentKm : currentLesson.contentEn}
                    />
                  </div>

                  {/* Interactive Practice Exercises with Show Answer / Solution Toggle */}
                  {currentLesson.exercises && currentLesson.exercises.length > 0 && (
                    <section className="mt-6 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 sm:p-5 space-y-3">
                      <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-slate-100">
                        <Lightbulb className="w-4 h-4 text-amber-500" />
                        <span>{t('courses.exercisesTitle')}</span>
                      </div>
                      <div className="space-y-3">
                        {currentLesson.exercises.map((ex, exIdx) => {
                          const revealed = Boolean(revealedExerciseIds[ex.id]);
                          return (
                            <div
                              key={ex.id}
                              className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-4"
                            >
                              <div className="text-xs font-bold text-brand-600 dark:text-brand-400">
                                {isKm ? `លំហាត់ទី ${exIdx + 1}` : `Exercise ${exIdx + 1}`}
                              </div>
                              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1">
                                {isKm ? ex.questionKm : ex.questionEn}
                              </p>
                              {(ex.hintKm || ex.hintEn) && (
                                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                                  {t('courses.hint')}: {isKm ? ex.hintKm ?? ex.hintEn : ex.hintEn ?? ex.hintKm}
                                </p>
                              )}

                              <div className="mt-3 flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => toggleExerciseAnswer(ex.id)}
                                  className="btn-outline !py-1.5 !px-3 !min-h-[36px] text-xs"
                                >
                                  {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                  {revealed ? t('courses.hideAnswer') : t('courses.showAnswer')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    askInlineCourseAi(
                                      isKm
                                        ? `ជួយពន្យល់លំហាត់នេះតាមជំហាន៖ ${ex.questionKm}`
                                        : `Explain this practice exercise step by step: ${ex.questionEn}`
                                    )
                                  }
                                  className="btn-ghost !py-1.5 !px-2.5 !min-h-[36px] text-xs text-brand-600 dark:text-brand-400"
                                >
                                  <Bot className="w-3.5 h-3.5" />
                                  {isKm ? 'សួរ AI ពីលំហាត់នេះ' : 'Ask AI'}
                                </button>
                              </div>

                              {revealed && (
                                <div className="mt-3 rounded-xl bg-accent-50 dark:bg-accent-950/40 border border-accent-200/80 dark:border-accent-800/60 p-3 text-xs sm:text-sm text-accent-900 dark:text-accent-200 font-medium">
                                  {isKm ? ex.answerKm : ex.answerEn}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Complete & Previous/Next Controls */}
                  <div className="mt-8 pt-5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => toggleLessonComplete(course.id, currentLesson.id)}
                      className={lessonDone ? 'btn-accent !py-2.5 text-xs' : 'btn-primary !py-2.5 text-xs'}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {lessonDone ? t('courses.completed') : t('courses.completeLesson')}
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={activeLessonIndex === 0}
                        onClick={() => setActiveLessonIndex((i) => Math.max(0, i - 1))}
                        className="btn-outline !py-2 !px-3.5 text-xs disabled:opacity-40"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        {isKm ? 'មុន' : 'Prev'}
                      </button>
                      {activeLessonIndex < course.lessons.length - 1 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setActiveLessonIndex((i) =>
                              Math.min(course.lessons.length - 1, i + 1)
                            )
                          }
                          className="btn-outline !py-2 !px-3.5 text-xs"
                        >
                          {isKm ? 'បន្ទាប់' : 'Next'}
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setActiveTab('quiz')}
                          className="btn-primary !py-2 !px-3.5 text-xs"
                        >
                          {t('courses.takeQuiz')}
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="card p-8 text-center text-sm text-slate-500">
                  {isKm ? 'មិនទាន់មានមេរៀនទេ។' : 'No lessons published yet.'}
                </div>
              )}
            </div>
          </div>
        ) : activeTab === 'quiz' ? (
          /* Multi-Type Quiz Tab */
          <div className="card p-5 sm:p-8 max-w-3xl mx-auto">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 className="text-xl font-extrabold flex items-center gap-2">
                  <ClipboardCheck className="w-5 h-5 text-brand-600" />
                  {t('courses.takeQuiz')}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  {isKm ? 'សំណួរ MCQ, ពិត/មិនពិត និងបំពេញចន្លោះ' : 'Includes Multiple Choice, True/False & Fill-in-the-blank'}
                </p>
              </div>
              {quizResult && (
                <div
                  className={`text-sm font-extrabold px-3.5 py-2 rounded-xl ${
                    quizResult.passed
                      ? 'bg-accent-50 text-accent-700 dark:bg-accent-950/50 dark:text-accent-300'
                      : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                  }`}
                >
                  {quizResult.score}/{quizResult.total} ({quizResult.percentage}%)
                </div>
              )}
            </div>

            {course.quiz.length === 0 ? (
              <p className="text-sm text-slate-500">
                {isKm ? 'មិនទាន់មានសំណួរសម្រាប់វគ្គនេះទេ។' : 'No quiz questions added yet.'}
              </p>
            ) : (
              <form onSubmit={handleSubmitQuiz} className="space-y-6">
                {course.quiz.map((q, idx) => {
                  const breakdown = quizResult?.breakdown.find((b) => b.questionId === q.id);
                  const options =
                    q.type === 'tf'
                      ? [
                          { value: 'true', label: isKm ? 'ពិត (True)' : 'True' },
                          { value: 'false', label: isKm ? 'មិនពិត (False)' : 'False' },
                        ]
                      : (isKm ? q.optionsKm ?? q.optionsEn ?? [] : q.optionsEn ?? []).map(
                          (opt) => ({ value: opt, label: opt })
                        );

                  return (
                    <div
                      key={q.id}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5"
                    >
                      <div className="text-xs font-semibold uppercase text-brand-600 dark:text-brand-400">
                        {isKm ? `សំណួរទី ${idx + 1}` : `Question ${idx + 1}`} · {q.type.toUpperCase()}
                      </div>
                      <h3 className="font-bold text-base text-slate-900 dark:text-slate-100 mt-1">
                        {isKm ? q.questionKm : q.questionEn}
                      </h3>

                      {q.type === 'fill' ? (
                        <input
                          value={quizAnswers[q.id] ?? ''}
                          onChange={(e) =>
                            setQuizAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                          }
                          placeholder={isKm ? 'វាយចម្លើយរបស់អ្នក...' : 'Type your answer...'}
                          className="input mt-3"
                        />
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-3">
                          {options.map((opt) => {
                            const selected = quizAnswers[q.id] === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() =>
                                  setQuizAnswers((prev) => ({ ...prev, [q.id]: opt.value }))
                                }
                                className={`text-left px-4 py-3 rounded-xl border text-sm font-medium transition ${
                                  selected
                                    ? 'bg-brand-600 text-white border-brand-600'
                                    : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 hover:border-brand-400'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {breakdown && (
                        <div
                          className={`mt-3 rounded-xl p-3 text-xs ${
                            breakdown.isCorrect
                              ? 'bg-accent-50 text-accent-800 dark:bg-accent-950/40 dark:text-accent-300'
                              : 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300'
                          }`}
                        >
                          <div className="font-bold">
                            {breakdown.isCorrect
                              ? isKm
                                ? 'ត្រឹមត្រូវ!'
                                : 'Correct!'
                              : `${isKm ? 'ចម្លើយត្រឹមត្រូវ៖' : 'Expected:'} ${breakdown.expectedAnswer}`}
                          </div>
                          <p className="mt-1">{isKm ? q.explanationKm : q.explanationEn}</p>
                        </div>
                      )}
                    </div>
                  );
                })}

                <div className="flex flex-wrap gap-3">
                  <button type="submit" className="btn-primary">
                    {t('courses.submitQuiz')}
                  </button>
                  {quizResult && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuizAnswers({});
                        setQuizResult(null);
                      }}
                      className="btn-outline"
                    >
                      {t('courses.retakeQuiz')}
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        ) : (
          /* Assignments Tab */
          <div className="space-y-4 max-w-3xl mx-auto">
            {courseAssignments.length === 0 ? (
              <div className="card p-8 text-center text-sm text-slate-500">
                {isKm ? 'មិនមានកិច្ចការសម្រាប់វគ្គនេះទេ។' : 'No assignments for this course yet.'}
              </div>
            ) : (
              courseAssignments.map((assign) => {
                const mySubs = submissions.filter(
                  (s) =>
                    s.assignmentId === assign.id &&
                    s.studentId === (session?.user?.id ?? 'guest')
                );
                return (
                  <div key={assign.id} className="card p-5 sm:p-6">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span className="font-bold text-brand-600 dark:text-brand-400">
                        {t('courses.assignments')}
                      </span>
                      <span>{isKm ? 'កាលបរិច្ឆេទផុតកំណត់៖' : 'Due:'} {assign.dueDate}</span>
                    </div>
                    <h3 className="text-lg font-extrabold mt-1">
                      {isKm ? assign.titleKm : assign.titleEn}
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5">
                      {isKm ? assign.promptKm : assign.promptEn}
                    </p>

                    <div className="mt-4 space-y-2">
                      <textarea
                        rows={3}
                        value={assignmentAnswers[assign.id] ?? ''}
                        onChange={(e) =>
                          setAssignmentAnswers((prev) => ({
                            ...prev,
                            [assign.id]: e.target.value,
                          }))
                        }
                        placeholder={isKm ? 'សរសេរចម្លើយកិច្ចការរបស់អ្នកនៅទីនេះ...' : 'Write your assignment solution...'}
                        className="input resize-none"
                      />
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => handleAssignmentSubmit(assign.id)}
                          className="btn-primary !py-2 !px-4 text-xs"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {t('courses.submitWork')}
                        </button>
                        {submittedNotice === assign.id && (
                          <span className="text-xs font-semibold text-accent-600">
                            {isKm ? 'បានផ្ញើកិច្ចការជោគជ័យ!' : 'Submitted!'}
                          </span>
                        )}
                      </div>
                    </div>

                    {mySubs.length > 0 && (
                      <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
                        {mySubs.map((sub) => (
                          <div key={sub.id} className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 text-xs">
                            <div className="flex items-center justify-between font-bold">
                              <span>
                                {sub.status === 'graded'
                                  ? `${isKm ? 'ពិន្ទុ៖' : 'Score:'} ${sub.score}/100`
                                  : isKm
                                    ? 'កំពុងរង់ចាំគ្រូពិនិត្យ'
                                    : 'Pending review'}
                              </span>
                              <span className="text-slate-400">
                                {new Date(sub.submittedAt).toLocaleDateString()}
                              </span>
                            </div>
                            <p className="text-slate-600 dark:text-slate-300 mt-1">{sub.answerText}</p>
                            {sub.feedback && (
                              <p className="text-accent-700 dark:text-accent-300 font-medium mt-1">
                                {isKm ? 'មតិយោបល់របស់គ្រូ៖' : 'Teacher Feedback:'} {sub.feedback}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}
