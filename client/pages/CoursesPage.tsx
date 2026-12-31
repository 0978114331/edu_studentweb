import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Search,
  BookOpen,
  Bookmark,
  CheckCircle2,
  Lock,
  ArrowRight,
  Star,
} from 'lucide-react';
import { SUBJECTS } from '@/data/lmsCatalog';
import { computeCourseProgress, filterCourses, type GradeLevel } from '@/lib/lmsEngine';
import { checkCourseAccess } from '@/lib/rbac';
import { useEducation } from '@/context/EducationContext';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { translateCourseLevel, translateGradeLevel } from '@/lib/i18nCatalog';

const GRADE_LEVELS: GradeLevel[] = [7, 8, 9, 10, 11, 12];

export default function CoursesPage() {
  const { lang, t } = useLang();
  const { profile } = useAuth();
  const { courses, userProgress, enrollCourse, toggleSaveCourse } = useEducation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tier, setTier] = useState<'all' | 'free' | 'premium'>('all');
  const [grade, setGrade] = useState<GradeLevel | 'all'>('all');

  const isKm = lang === 'km';
  const q = searchParams.get('q') ?? '';
  const subject = searchParams.get('subject') ?? 'all';

  const filtered = useMemo(
    () => filterCourses(courses, { query: q, subject, tier, grade }),
    [courses, q, subject, tier, grade]
  );

  function setSubjectFilter(slug: string) {
    const next = new URLSearchParams(searchParams);
    if (slug && slug !== 'all') next.set('subject', slug);
    else next.delete('subject');
    setSearchParams(next);
  }

  return (
    <div className="pt-16 pb-20 md:pb-8 min-h-screen">
      <div className="section py-8 sm:py-10">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-brand-600 dark:text-brand-400">
              {isKm ? 'ប្រព័ន្ធសិក្សា EDU' : 'EDU LMS'}
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold mt-1">
              {t('courses.title')}
            </h1>
            <p className="text-sm sm:text-base text-slate-500 dark:text-slate-400 mt-1.5">
              {t('courses.subtitle')}
            </p>
          </div>
          <Link to="/dashboard" className="btn-outline !py-2 !px-4 text-xs sm:text-sm self-start md:self-auto">
            {t('nav.dashboard')}
          </Link>
        </div>

        {/* Search & Plan Filters */}
        <div className="mt-6 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              value={q}
              onChange={(e) => {
                const next = new URLSearchParams(searchParams);
                if (e.target.value) next.set('q', e.target.value);
                else next.delete('q');
                setSearchParams(next);
              }}
              placeholder={t('courses.searchPlaceholder')}
              className="input !pl-10"
            />
          </div>
          <select
            value={tier}
            onChange={(e) => setTier(e.target.value as 'all' | 'free' | 'premium')}
            className="input sm:!w-44"
            aria-label={isKm ? 'ត្រងកម្រិតវគ្គសិក្សា' : 'Filter course plan'}
          >
            <option value="all">{t('tools.allPlans')}</option>
            <option value="free">{t('common.free')}</option>
            <option value="premium">{t('common.pro')}</option>
          </select>
        </div>

        {/* Interactive Subject Filter Buttons */}
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSubjectFilter('all')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition ${
              subject === 'all'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-brand-400'
            }`}
          >
            {t('courses.allSubjects')}
          </button>
          {SUBJECTS.map((s) => (
            <button
              key={s.slug}
              type="button"
              onClick={() => setSubjectFilter(s.slug)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition ${
                subject === s.slug
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-brand-400'
              }`}
            >
              {isKm ? s.nameKm : s.nameEn}
            </button>
          ))}
        </div>

        {/* Interactive Grade 7-12 Filter Strip */}
        <div className="mt-3 flex items-center gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setGrade('all')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 transition ${
              grade === 'all'
                ? 'bg-accent-600 text-white shadow-sm'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-accent-400'
            }`}
          >
            {t('courses.allGrades')}
          </button>
          {GRADE_LEVELS.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGrade(g)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 transition ${
                grade === g
                  ? 'bg-accent-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-accent-400'
              }`}
            >
              {translateGradeLevel(g, lang)}
            </button>
          ))}
        </div>

        {/* Course Grid — 2 columns on mobile */}
        {filtered.length === 0 ? (
          <div className="card p-10 text-center mt-8 text-slate-500 dark:text-slate-400">
            <BookOpen className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="text-sm">{t('tools.noResults')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-6 mt-6">
            {filtered.map((course) => {
              const isEnrolled = userProgress.enrolledCourseIds.includes(course.id);
              const isSaved = userProgress.savedCourseIds.includes(course.id);
              const progress = computeCourseProgress(course.lessons, userProgress.completedLessonIds);
              const hasAccess = checkCourseAccess({
                isPremium: course.isPremium,
                userPlan: profile?.plan,
                isOwnerOrAdmin: profile?.role === 'admin' || profile?.id === course.teacherId,
              });

              return (
                <article key={course.id} className="card overflow-hidden flex flex-col">
                  <div className="relative h-28 sm:h-44 bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    {course.coverUrl ? (
                      <img
                        src={course.coverUrl}
                        alt={isKm ? course.titleKm : course.titleEn}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-brand-500/20 to-accent-500/20" />
                    )}
                    {course.gradeLevel && (
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-lg bg-slate-900/75 text-white text-[10px] font-bold">
                        {translateGradeLevel(course.gradeLevel, lang)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleSaveCourse(course.id)}
                      aria-label={
                        isSaved
                          ? isKm
                            ? 'ដកចេញពីវគ្គដែលបានរក្សាទុក'
                            : 'Unsave course'
                          : isKm
                            ? 'រក្សាទុកវគ្គសិក្សា'
                            : 'Save course'
                      }
                      className="absolute top-2 right-2 sm:top-3 sm:right-3 w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 grid place-items-center shadow-sm hover:scale-105 transition"
                    >
                      <Bookmark
                        className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${
                          isSaved ? 'fill-brand-600 text-brand-600' : 'text-slate-500'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="p-3 sm:p-5 flex-1 flex flex-col">
                    <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-slate-500 dark:text-slate-400 gap-1">
                      <span className="text-brand-600 dark:text-brand-400 truncate">
                        {translateCourseLevel(course.level, lang)} · {course.lessons.length} {t('courses.lessonsCount')}
                      </span>
                      <span className="inline-flex items-center gap-0.5 shrink-0">
                        <Star className="w-3 h-3 sm:w-3.5 sm:h-3.5 fill-amber-400 text-amber-400" />
                        {course.rating.toFixed(1)}
                      </span>
                    </div>

                    <h2 className="font-bold text-sm sm:text-lg text-slate-900 dark:text-slate-100 mt-1 line-clamp-2">
                      {isKm ? course.titleKm : course.titleEn}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 flex-1">
                      {isKm ? course.descriptionKm : course.descriptionEn}
                    </p>

                    <div className="mt-2.5 sm:mt-4 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1">
                      <span className="truncate">{course.teacherName}</span>
                      <span className="font-semibold shrink-0">
                        {course.isPremium ? t('common.pro') : t('common.free')}
                      </span>
                    </div>

                    {isEnrolled && (
                      <div className="mt-2.5">
                        <div className="flex justify-between text-[10px] sm:text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          <span>{t('courses.enrolled')}</span>
                          <span>{progress.percentage}%</span>
                        </div>
                        <div className="h-1.5 sm:h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-brand-600 rounded-full"
                            style={{ width: `${progress.percentage}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="mt-3 sm:mt-4 flex items-center gap-2">
                      <Link
                        to={`/courses/${course.id}`}
                        onClick={() => {
                          if (hasAccess && !isEnrolled) enrollCourse(course.id);
                        }}
                        className="btn-primary flex-1 !py-2 !px-2.5 sm:!py-2.5 text-[11px] sm:text-xs min-h-[38px]"
                      >
                        {!hasAccess ? (
                          <>
                            <Lock className="w-3.5 h-3.5" />
                            {t('courses.lockedPro')}
                          </>
                        ) : isEnrolled ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {t('courses.continue')}
                          </>
                        ) : (
                          <>
                            {t('courses.enrollNow')}
                            <ArrowRight className="w-3.5 h-3.5" />
                          </>
                        )}
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
