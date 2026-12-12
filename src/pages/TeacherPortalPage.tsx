import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  ClipboardCheck,
  GraduationCap,
  Lock,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import { SUBJECTS } from '@/data/lmsCatalog';
import type { LessonType, QuizQuestionType, SubjectSlug } from '@/lib/lmsEngine';
import { canManageCourse, isTeacherOrAdmin } from '@/lib/rbac';
import { useEducation } from '@/context/EducationContext';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { translateCourseLevel } from '@/lib/i18nCatalog';

export default function TeacherPortalPage() {
  const { lang, t } = useLang();
  const { session, profile } = useAuth();
  const {
    courses,
    assignments,
    submissions,
    createCourse,
    deleteCourse,
    addLessonToCourse,
    addQuizQuestionToCourse,
    createAssignment,
    gradeSubmission,
  } = useEducation();

  const isKm = lang === 'km';
  const hasTeacherAccess = isTeacherOrAdmin(profile?.role);
  const currentUserId = session?.user?.id ?? '';

  const [tab, setTab] = useState<'courses' | 'submissions' | 'analytics'>('courses');
  const [selectedCourseId, setSelectedCourseId] = useState<string>(courses[0]?.id ?? '');

  // Course creation state
  const [courseTitleEn, setCourseTitleEn] = useState('');
  const [courseTitleKm, setCourseTitleKm] = useState('');
  const [courseDesc, setCourseDesc] = useState('');
  const [courseSubject, setCourseSubject] = useState<SubjectSlug>('math');
  const [courseLevel, setCourseLevel] = useState<'Beginner' | 'Intermediate' | 'Advanced'>('Beginner');
  const [coursePremium, setCoursePremium] = useState(false);

  // Lesson creation state
  const [lessonTitleEn, setLessonTitleEn] = useState('');
  const [lessonType, setLessonType] = useState<LessonType>('text');
  const [lessonContent, setLessonContent] = useState('');

  // Quiz question state
  const [quizType, setQuizType] = useState<QuizQuestionType>('mcq');
  const [quizQuestion, setQuizQuestion] = useState('');
  const [quizOptionsCsv, setQuizOptionsCsv] = useState('Option A, Option B, Option C');
  const [quizAnswer, setQuizAnswer] = useState('Option A');

  // Assignment state
  const [assignTitle, setAssignTitle] = useState('');
  const [assignPrompt, setAssignPrompt] = useState('');
  const [assignDue, setAssignDue] = useState('2026-12-30');

  // Grading state
  const [scoreDrafts, setScoreDrafts] = useState<Record<string, number>>({});
  const [feedbackDrafts, setFeedbackDrafts] = useState<Record<string, string>>({});

  if (!session || !hasTeacherAccess) {
    return (
      <div className="pt-20 pb-20 section flex items-center justify-center">
        <div className="card p-8 max-w-lg text-center">
          <Lock className="w-12 h-12 text-brand-600 mx-auto mb-3" />
          <h1 className="text-xl font-extrabold">{t('teacher.title')}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">
            {isKm
              ? 'ផ្ទាំងនេះសម្រាប់គណនី Teacher ឬ Admin។ សូមចូលដោយប្រើគណនីគ្រូបង្រៀន (ឧ. teacher@edu.app / password123) ដើម្បីបង្កើតមេរៀន និងដាក់ពិន្ទុកិច្ចការសិស្ស។'
              : 'This studio is restricted to Teacher or Admin accounts. Sign in as a Teacher (demo: teacher@edu.app / password123) to create courses and grade submissions.'}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Link to="/login" className="btn-primary text-xs">
              {t('nav.signin')}
            </Link>
            <Link to="/courses" className="btn-outline text-xs">
              {t('courses.title')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const managedCourses = courses.filter((c) =>
    canManageCourse({
      userId: currentUserId,
      role: profile?.role,
      courseTeacherId: c.teacherId,
    })
  );

  const activeCourse =
    managedCourses.find((c) => c.id === selectedCourseId) ?? managedCourses[0] ?? null;

  function handleCreateCourse(e: React.FormEvent) {
    e.preventDefault();
    if (!courseTitleEn.trim()) return;
    const created = createCourse({
      titleEn: courseTitleEn.trim(),
      titleKm: courseTitleKm.trim() || courseTitleEn.trim(),
      descriptionEn: courseDesc.trim() || 'Guided course curriculum',
      descriptionKm: courseDesc.trim() || 'មេរៀនរៀបចំដោយគ្រូបង្រៀន',
      subject: courseSubject,
      level: courseLevel,
      isPremium: coursePremium,
      teacherId: currentUserId,
      teacherName: profile?.full_name || (isKm ? 'គ្រូបង្រៀន EDU' : 'EDU Teacher'),
    });
    setSelectedCourseId(created.id);
    setCourseTitleEn('');
    setCourseTitleKm('');
    setCourseDesc('');
  }

  function handleAddLesson(e: React.FormEvent) {
    e.preventDefault();
    if (!activeCourse || !lessonTitleEn.trim() || !lessonContent.trim()) return;
    addLessonToCourse(activeCourse.id, {
      titleEn: lessonTitleEn.trim(),
      titleKm: lessonTitleEn.trim(),
      type: lessonType,
      durationMinutes: 15,
      objectivesEn: ['Understand the core lesson concept and apply examples'],
      objectivesKm: ['យល់ពីគោលគំនិតសំខាន់ និងអនុវត្តលំហាត់'],
      contentEn: lessonContent.trim(),
      contentKm: lessonContent.trim(),
    });
    setLessonTitleEn('');
    setLessonContent('');
  }

  function handleAddQuiz(e: React.FormEvent) {
    e.preventDefault();
    if (!activeCourse || !quizQuestion.trim() || !quizAnswer.trim()) return;
    const opts =
      quizType === 'mcq'
        ? quizOptionsCsv
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
    addQuizQuestionToCourse(activeCourse.id, {
      type: quizType,
      questionEn: quizQuestion.trim(),
      questionKm: quizQuestion.trim(),
      optionsEn: opts,
      optionsKm: opts,
      correctAnswer: quizAnswer.trim(),
      explanationEn: `Correct answer: ${quizAnswer.trim()}`,
      explanationKm: `ចម្លើយត្រឹមត្រូវ៖ ${quizAnswer.trim()}`,
    });
    setQuizQuestion('');
  }

  function handleAddAssignment(e: React.FormEvent) {
    e.preventDefault();
    if (!activeCourse || !assignTitle.trim() || !assignPrompt.trim()) return;
    createAssignment({
      courseId: activeCourse.id,
      teacherId: currentUserId,
      titleEn: assignTitle.trim(),
      titleKm: assignTitle.trim(),
      promptEn: assignPrompt.trim(),
      promptKm: assignPrompt.trim(),
      dueDate: assignDue,
    });
    setAssignTitle('');
    setAssignPrompt('');
  }

  const managedCourseIds = new Set(managedCourses.map((c) => c.id));
  const teacherSubmissions = submissions.filter((s) => managedCourseIds.has(s.courseId));
  const totalEnrolledStudents = managedCourses.reduce((sum, c) => sum + c.enrolledCount, 0);

  return (
    <div className="pt-16 pb-20 md:pb-10 min-h-screen">
      <div className="section py-8 sm:py-10">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-brand-600 dark:text-brand-400">
              {profile?.role === 'admin'
                ? isKm
                  ? 'អេដមីន · ស្ទូឌីយោគ្រូបង្រៀន'
                  : 'Admin · Teacher Studio'
                : isKm
                  ? 'ស្ទូឌីយោគ្រូបង្រៀន'
                  : 'Teacher Studio'}
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold mt-1 flex items-center gap-2">
              <GraduationCap className="w-7 h-7 text-brand-600" />
              {t('teacher.title')}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              {t('teacher.subtitle')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { key: 'courses', label: t('courses.title') },
                { key: 'submissions', label: `${t('teacher.submissions')} (${teacherSubmissions.length})` },
                { key: 'analytics', label: t('teacher.analytics') },
              ] as const
            ).map((tb) => (
              <button
                key={tb.key}
                type="button"
                onClick={() => setTab(tb.key)}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition ${
                  tab === tb.key
                    ? 'bg-brand-600 text-white'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {tb.label}
              </button>
            ))}
          </div>
        </div>

        {tab === 'analytics' ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="card p-5">
              <BookOpen className="w-6 h-6 text-brand-600 mb-2" />
              <div className="text-2xl font-extrabold tabular-nums">{managedCourses.length}</div>
              <div className="text-xs text-slate-500">{isKm ? 'វគ្គសិក្សារបស់អ្នក' : 'Your Courses'}</div>
            </div>
            <div className="card p-5">
              <Users className="w-6 h-6 text-accent-600 mb-2" />
              <div className="text-2xl font-extrabold tabular-nums">{totalEnrolledStudents}</div>
              <div className="text-xs text-slate-500">{isKm ? 'សិស្សបានចុះឈ្មោះ' : 'Enrolled Learners'}</div>
            </div>
            <div className="card p-5">
              <ClipboardCheck className="w-6 h-6 text-amber-500 mb-2" />
              <div className="text-2xl font-extrabold tabular-nums">
                {teacherSubmissions.filter((s) => s.status === 'graded').length}/{teacherSubmissions.length}
              </div>
              <div className="text-xs text-slate-500">{isKm ? 'កិច្ចការបានដាក់ពិន្ទុ' : 'Graded Submissions'}</div>
            </div>
          </div>
        ) : tab === 'submissions' ? (
          <div className="space-y-4">
            {teacherSubmissions.length === 0 ? (
              <div className="card p-8 text-center text-sm text-slate-500">
                {isKm ? 'មិនទាន់មានកិច្ចការសិស្សផ្ញើមកទេ។' : 'No student submissions to grade yet.'}
              </div>
            ) : (
              teacherSubmissions.map((sub) => {
                const assign = assignments.find((a) => a.id === sub.assignmentId);
                return (
                  <div key={sub.id} className="card p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-bold text-slate-900 dark:text-slate-100">
                        {sub.studentName} ·{' '}
                        {(isKm ? assign?.titleKm : assign?.titleEn) ?? sub.courseId}
                      </span>
                      <span>
                        {sub.status === 'graded'
                          ? isKm
                            ? `ពិន្ទុ៖ ${sub.score}/100`
                            : `Score: ${sub.score}/100`
                          : isKm
                            ? 'រង់ចាំការដាក់ពិន្ទុ'
                            : 'Pending Grade'}
                      </span>
                    </div>
                    <p className="text-sm text-slate-700 dark:text-slate-200 mt-2 bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl">
                      {sub.answerText}
                    </p>
                    <div className="mt-3 flex flex-col sm:flex-row gap-2">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={scoreDrafts[sub.id] ?? sub.score ?? 90}
                        onChange={(e) =>
                          setScoreDrafts((prev) => ({
                            ...prev,
                            [sub.id]: Number(e.target.value),
                          }))
                        }
                        className="input sm:!w-28 text-xs"
                        aria-label={isKm ? 'ពិន្ទុ' : 'Score'}
                      />
                      <input
                        value={feedbackDrafts[sub.id] ?? sub.feedback ?? ''}
                        onChange={(e) =>
                          setFeedbackDrafts((prev) => ({ ...prev, [sub.id]: e.target.value }))
                        }
                        placeholder={isKm ? 'មតិយោបល់ជូនសិស្ស...' : 'Feedback for student...'}
                        className="input flex-1 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          gradeSubmission(
                            sub.id,
                            scoreDrafts[sub.id] ?? 90,
                            feedbackDrafts[sub.id] ?? 'Well done!'
                          )
                        }
                        className="btn-primary !py-2 text-xs shrink-0"
                      >
                        {isKm ? 'រក្សាទុកពិន្ទុ' : 'Save Grade'}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left: Create Course + Course List */}
            <div className="lg:col-span-5 space-y-5">
              <form onSubmit={handleCreateCourse} className="card p-5 space-y-3">
                <h2 className="text-base font-extrabold flex items-center gap-2">
                  <Plus className="w-4 h-4 text-brand-600" />
                  {t('teacher.createCourse')}
                </h2>
                <input
                  required
                  value={courseTitleEn}
                  onChange={(e) => setCourseTitleEn(e.target.value)}
                  placeholder={isKm ? 'ចំណងជើងវគ្គសិក្សា (អង់គ្លេស)' : 'Course title (EN)'}
                  className="input text-sm"
                />
                <input
                  value={courseTitleKm}
                  onChange={(e) => setCourseTitleKm(e.target.value)}
                  placeholder={isKm ? 'ចំណងជើងវគ្គសិក្សា (ខ្មែរ)' : 'Course title (KH)'}
                  className="input text-sm"
                />
                <textarea
                  rows={2}
                  value={courseDesc}
                  onChange={(e) => setCourseDesc(e.target.value)}
                  placeholder={t('common.description')}
                  className="input resize-none text-sm"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={courseSubject}
                    onChange={(e) => setCourseSubject(e.target.value as SubjectSlug)}
                    className="input text-xs"
                  >
                    {SUBJECTS.map((s) => (
                      <option key={s.slug} value={s.slug}>
                        {isKm ? s.nameKm : s.nameEn}
                      </option>
                    ))}
                  </select>
                  <select
                    value={courseLevel}
                    onChange={(e) =>
                      setCourseLevel(
                        e.target.value as 'Beginner' | 'Intermediate' | 'Advanced'
                      )
                    }
                    className="input text-xs"
                  >
                    <option value="Beginner">{translateCourseLevel('Beginner', lang)}</option>
                    <option value="Intermediate">{translateCourseLevel('Intermediate', lang)}</option>
                    <option value="Advanced">{translateCourseLevel('Advanced', lang)}</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={coursePremium}
                    onChange={(e) => setCoursePremium(e.target.checked)}
                  />
                  {isKm ? 'វគ្គសិក្សា Pro' : 'Pro Course'}
                </label>
                <button type="submit" className="btn-primary w-full !py-2.5 text-xs">
                  {t('teacher.createCourse')}
                </button>
              </form>

              <div className="card p-5 space-y-2.5">
                <h2 className="text-sm font-extrabold uppercase tracking-wide text-slate-500">
                  {isKm ? 'វគ្គសិក្សាដែលគ្រប់គ្រង' : 'Managed Courses'} ({managedCourses.length})
                </h2>
                {managedCourses.map((c) => (
                  <div
                    key={c.id}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${
                      activeCourse?.id === c.id
                        ? 'bg-brand-50 dark:bg-brand-950/40 border-brand-500'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedCourseId(c.id)}
                      className="text-left flex-1 min-w-0"
                    >
                      <div className="text-sm font-bold truncate">
                        {isKm ? c.titleKm : c.titleEn}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {c.lessons.length} {t('courses.lessonsCount')} · {c.quiz.length}{' '}
                        {isKm ? 'សំណួរ Quiz' : 'quiz questions'}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteCourse(c.id)}
                      className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                      aria-label={isKm ? 'លុបវគ្គសិក្សា' : 'Delete course'}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Right: Manage Selected Course Lessons, Quiz, Assignments */}
            <div className="lg:col-span-7 space-y-5">
              {activeCourse ? (
                <>
                  <form onSubmit={handleAddLesson} className="card p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-base font-extrabold">{t('teacher.addLesson')}</h2>
                      <span className="text-xs font-semibold text-brand-600">
                        {isKm ? activeCourse.titleKm : activeCourse.titleEn}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        required
                        value={lessonTitleEn}
                        onChange={(e) => setLessonTitleEn(e.target.value)}
                        placeholder={isKm ? 'ចំណងជើងមេរៀន...' : 'Lesson title...'}
                        className="input sm:col-span-2 text-sm"
                      />
                      <select
                        value={lessonType}
                        onChange={(e) => setLessonType(e.target.value as LessonType)}
                        className="input text-xs"
                      >
                        <option value="text">{isKm ? 'មេរៀនអត្ថបទ' : 'Text Notes'}</option>
                        <option value="video">{isKm ? 'មេរៀនវីដេអូ' : 'Video Lesson'}</option>
                        <option value="pdf">{isKm ? 'ឯកសារ PDF' : 'PDF Handout'}</option>
                      </select>
                    </div>
                    <textarea
                      required
                      rows={3}
                      value={lessonContent}
                      onChange={(e) => setLessonContent(e.target.value)}
                      placeholder={
                        isKm
                          ? 'ខ្លឹមសារមេរៀន និងឧទាហរណ៍...'
                          : 'Lesson markdown explanation & examples...'
                      }
                      className="input resize-none text-sm"
                    />
                    <button type="submit" className="btn-primary !py-2 text-xs">
                      {t('teacher.addLesson')}
                    </button>
                  </form>

                  <form onSubmit={handleAddQuiz} className="card p-5 space-y-3">
                    <h2 className="text-base font-extrabold">{t('teacher.addQuiz')}</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={quizType}
                        onChange={(e) => setQuizType(e.target.value as QuizQuestionType)}
                        className="input text-xs"
                      >
                        <option value="mcq">{isKm ? 'ជម្រើសច្រើន (MCQ)' : 'Multiple Choice'}</option>
                        <option value="tf">{isKm ? 'ពិត / មិនពិត' : 'True / False'}</option>
                        <option value="fill">{isKm ? 'បំពេញចន្លោះ' : 'Fill in Blank'}</option>
                      </select>
                      <input
                        required
                        value={quizAnswer}
                        onChange={(e) => setQuizAnswer(e.target.value)}
                        placeholder={
                          quizType === 'tf'
                            ? isKm
                              ? 'true ឬ false'
                              : 'true or false'
                            : isKm
                              ? 'ចម្លើយត្រឹមត្រូវ'
                              : 'Exact correct answer'
                        }
                        className="input sm:col-span-2 text-sm"
                      />
                    </div>
                    <input
                      required
                      value={quizQuestion}
                      onChange={(e) => setQuizQuestion(e.target.value)}
                      placeholder={isKm ? 'សំណួរ Quiz...' : 'Quiz question...'}
                      className="input text-sm"
                    />
                    {quizType === 'mcq' && (
                      <input
                        value={quizOptionsCsv}
                        onChange={(e) => setQuizOptionsCsv(e.target.value)}
                        placeholder={
                          isKm
                            ? 'ជម្រើសបំបែកដោយក្បៀស (ឧ. A, B, C)'
                            : 'Comma-separated options (e.g. A, B, C)'
                        }
                        className="input text-xs"
                      />
                    )}
                    <button type="submit" className="btn-outline !py-2 text-xs">
                      {t('teacher.addQuiz')}
                    </button>
                  </form>

                  <form onSubmit={handleAddAssignment} className="card p-5 space-y-3">
                    <h2 className="text-base font-extrabold">{t('teacher.addAssignment')}</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        required
                        value={assignTitle}
                        onChange={(e) => setAssignTitle(e.target.value)}
                        placeholder={isKm ? 'ចំណងជើងកិច្ចការ...' : 'Assignment title...'}
                        className="input sm:col-span-2 text-sm"
                      />
                      <input
                        type="date"
                        value={assignDue}
                        onChange={(e) => setAssignDue(e.target.value)}
                        className="input text-xs"
                      />
                    </div>
                    <textarea
                      required
                      rows={2}
                      value={assignPrompt}
                      onChange={(e) => setAssignPrompt(e.target.value)}
                      placeholder={isKm ? 'ការណែនាំសម្រាប់សិស្ស...' : 'Instructions for students...'}
                      className="input resize-none text-sm"
                    />
                    <button type="submit" className="btn-outline !py-2 text-xs">
                      {t('teacher.addAssignment')}
                    </button>
                  </form>
                </>
              ) : (
                <div className="card p-8 text-center text-sm text-slate-500">
                  {isKm ? 'បង្កើតវគ្គសិក្សាមួយនៅខាងឆ្វេង ដើម្បីចាប់ផ្តើម។' : 'Create a course on the left to add lessons and quizzes.'}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
