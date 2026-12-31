export type SubjectSlug =
  | 'math'
  | 'english'
  | 'science'
  | 'cs'
  | 'history'
  | 'khmer';

export interface SubjectInfo {
  slug: SubjectSlug;
  nameEn: string;
  nameKm: string;
  descEn: string;
  descKm: string;
  accentBg: string;
  accentText: string;
}

export type LessonType = 'video' | 'text' | 'pdf';

export type GradeLevel = 7 | 8 | 9 | 10 | 11 | 12;

export interface LessonExercise {
  id: string;
  questionEn: string;
  questionKm: string;
  hintEn?: string;
  hintKm?: string;
  answerEn: string;
  answerKm: string;
}

export interface LessonItem {
  id: string;
  courseId: string;
  order: number;
  titleEn: string;
  titleKm: string;
  type: LessonType;
  durationMinutes: number;
  videoUrl?: string;
  objectivesEn: string[];
  objectivesKm: string[];
  contentEn: string;
  contentKm: string;
  pdfTitle?: string;
  exercises?: LessonExercise[];
}

export type QuizQuestionType = 'mcq' | 'tf' | 'fill';

export interface QuizQuestion {
  id: string;
  type: QuizQuestionType;
  questionEn: string;
  questionKm: string;
  optionsEn?: string[];
  optionsKm?: string[];
  correctAnswer: string;
  explanationEn: string;
  explanationKm: string;
}

export interface CourseItem {
  id: string;
  slug: string;
  titleEn: string;
  titleKm: string;
  descriptionEn: string;
  descriptionKm: string;
  subject: SubjectSlug;
  gradeLevel?: GradeLevel;
  level: 'Beginner' | 'Intermediate' | 'Advanced';
  isPremium: boolean;
  teacherId: string;
  teacherName: string;
  coverUrl?: string;
  rating: number;
  enrolledCount: number;
  featured?: boolean;
  lessons: LessonItem[];
  quiz: QuizQuestion[];
}

export interface QuizAttempt {
  id: string;
  userId: string;
  courseId: string;
  courseTitle: string;
  score: number;
  total: number;
  percentage: number;
  passed: boolean;
  completedAt: string;
}

export interface AssignmentItem {
  id: string;
  courseId: string;
  teacherId: string;
  titleEn: string;
  titleKm: string;
  promptEn: string;
  promptKm: string;
  dueDate: string;
}

export interface AssignmentSubmission {
  id: string;
  assignmentId: string;
  courseId: string;
  studentId: string;
  studentName: string;
  answerText: string;
  attachmentName?: string;
  status: 'submitted' | 'graded';
  score?: number;
  feedback?: string;
  submittedAt: string;
}

export interface CommunityComment {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: 'user' | 'teacher' | 'admin';
  content: string;
  contentKm?: string;
  createdAt: string;
}

export interface CommunityPost {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: 'user' | 'teacher' | 'admin';
  type: 'question' | 'knowledge' | 'resource';
  subject: SubjectSlug | 'general';
  title: string;
  titleKm?: string;
  content: string;
  contentKm?: string;
  likes: string[];
  savedBy: string[];
  comments: CommunityComment[];
  reportsCount: number;
  status: 'active' | 'hidden';
  createdAt: string;
}

export interface CommunityReport {
  id: string;
  postId: string;
  postTitle: string;
  reporterId: string;
  reason: string;
  resolved: boolean;
  createdAt: string;
}

export interface EduNotification {
  id: string;
  titleEn: string;
  titleKm: string;
  bodyEn: string;
  bodyKm: string;
  to: string;
  read: boolean;
  createdAt: string;
}

export interface QuizBreakdownItem {
  questionId: string;
  isCorrect: boolean;
  submittedAnswer: string;
  expectedAnswer: string;
}

export function gradeQuiz(
  questions: QuizQuestion[],
  answers: Record<string, string>
): {
  score: number;
  total: number;
  percentage: number;
  passed: boolean;
  breakdown: QuizBreakdownItem[];
} {
  const total = questions.length;
  if (total === 0) {
    return { score: 0, total: 0, percentage: 0, passed: false, breakdown: [] };
  }

  let score = 0;
  const breakdown: QuizBreakdownItem[] = questions.map((q) => {
    const submittedRaw = answers[q.id] ?? '';
    const submitted = submittedRaw.trim().toLowerCase();
    const accepted = q.correctAnswer
      .split('|')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);

    const isCorrect = submitted.length > 0 && accepted.includes(submitted);
    if (isCorrect) score += 1;

    return {
      questionId: q.id,
      isCorrect,
      submittedAnswer: submittedRaw,
      expectedAnswer: q.correctAnswer.split('|')[0]?.trim() ?? q.correctAnswer,
    };
  });

  const percentage = Math.round((score / total) * 100);
  return {
    score,
    total,
    percentage,
    passed: percentage >= 60,
    breakdown,
  };
}

export function computeCourseProgress(
  lessons: Pick<LessonItem, 'id'>[],
  completedLessonIds: string[]
): {
  completedCount: number;
  totalCount: number;
  percentage: number;
  isCompleted: boolean;
} {
  const totalCount = lessons.length;
  if (totalCount === 0) {
    return { completedCount: 0, totalCount: 0, percentage: 0, isCompleted: false };
  }
  const doneSet = new Set(completedLessonIds);
  const completedCount = lessons.filter((l) => doneSet.has(l.id)).length;
  const percentage = Math.round((completedCount / totalCount) * 100);
  return {
    completedCount,
    totalCount,
    percentage,
    isCompleted: completedCount === totalCount,
  };
}

export function calculateStudyStreak(
  isoTimestamps: string[],
  todayIso: string = new Date().toISOString()
): number {
  if (isoTimestamps.length === 0) return 0;
  const daySet = new Set(
    isoTimestamps
      .map((ts) => ts.slice(0, 10))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
  );

  const cursor = new Date(`${todayIso.slice(0, 10)}T00:00:00Z`);
  let streak = 0;

  // Allow today OR yesterday as streak start so users keep momentum
  const todayKey = cursor.toISOString().slice(0, 10);
  if (!daySet.has(todayKey)) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  while (daySet.has(cursor.toISOString().slice(0, 10))) {
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

export interface AchievementBadge {
  id: string;
  titleEn: string;
  titleKm: string;
  descEn: string;
  descKm: string;
  unlocked: boolean;
}

export function computeAchievements(stats: {
  completedLessonsCount: number;
  completedCoursesCount: number;
  passedQuizzesCount: number;
  communityPostsCount: number;
}): AchievementBadge[] {
  return [
    {
      id: 'first-lesson',
      titleEn: 'First Step Learner',
      titleKm: 'អ្នករៀនជំហានដំបូង',
      descEn: 'Complete your first lesson',
      descKm: 'បញ្ចប់មេរៀនដំបូងរបស់អ្នក',
      unlocked: stats.completedLessonsCount >= 1,
    },
    {
      id: 'quiz-achiever',
      titleEn: 'Quiz Achiever',
      titleKm: 'អ្នកប្រឡងឆ្នើម',
      descEn: 'Pass at least 1 course quiz (60%+)',
      descKm: 'ប្រឡងជាប់យ៉ាងតិច ១ វគ្គសិក្សា (៦០%+)',
      unlocked: stats.passedQuizzesCount >= 1,
    },
    {
      id: 'course-graduate',
      titleEn: 'Course Graduate',
      titleKm: 'វិញ្ញាបនបត្របញ្ចប់វគ្គ',
      descEn: 'Finish all lessons in a full course',
      descKm: 'បញ្ចប់មេរៀនទាំងអស់ក្នុងវគ្គសិក្សាមួយ',
      unlocked: stats.completedCoursesCount >= 1,
    },
    {
      id: 'community-helper',
      titleEn: 'Community Helper',
      titleKm: 'អ្នកចែករំលែកសហគមន៍',
      descEn: 'Share a question or study tip in Community',
      descKm: 'ចែករំលែកសំណួរ ឬចំណេះដឹងក្នុងសហគមន៍',
      unlocked: stats.communityPostsCount >= 1,
    },
  ];
}

export function filterCourses(
  courses: CourseItem[],
  opts: { query?: string; subject?: string; tier?: 'all' | 'free' | 'premium'; grade?: GradeLevel | 'all' }
): CourseItem[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  return courses.filter((course) => {
    if (opts.subject && opts.subject !== 'all' && course.subject !== opts.subject) {
      return false;
    }
    if (opts.grade && opts.grade !== 'all' && course.gradeLevel !== opts.grade) {
      return false;
    }
    if (opts.tier === 'free' && course.isPremium) return false;
    if (opts.tier === 'premium' && !course.isPremium) return false;
    if (!q) return true;
    return (
      course.titleEn.toLowerCase().includes(q) ||
      course.titleKm.toLowerCase().includes(q) ||
      course.descriptionEn.toLowerCase().includes(q) ||
      course.descriptionKm.toLowerCase().includes(q) ||
      course.subject.toLowerCase().includes(q)
    );
  });
}

export function mergeDefaultCourses(
  existingCourses: CourseItem[],
  defaultCourses: CourseItem[]
): CourseItem[] {
  const defaultMap = new Map(defaultCourses.map((c) => [c.id, c]));
  const mergedExisting = existingCourses.map((existing) => {
    const def = defaultMap.get(existing.id);
    if (!def) return existing;
    const defLessonsMap = new Map(def.lessons.map((l) => [l.id, l]));
    return {
      ...existing,
      gradeLevel: existing.gradeLevel ?? def.gradeLevel,
      lessons: existing.lessons.map((lesson) => {
        const defLesson = defLessonsMap.get(lesson.id);
        if (!defLesson) return lesson;
        return {
          ...lesson,
          exercises: lesson.exercises && lesson.exercises.length > 0 ? lesson.exercises : defLesson.exercises,
        };
      }),
    };
  });

  const existingIds = new Set(mergedExisting.map((c) => c.id));
  const newlyAdded = defaultCourses.filter((c) => !existingIds.has(c.id));
  return [...mergedExisting, ...newlyAdded];
}

export function filterCommunityPosts(
  posts: CommunityPost[],
  opts: { query?: string; type?: string; includeHidden?: boolean }
): CommunityPost[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  return posts.filter((post) => {
    if (!opts.includeHidden && post.status === 'hidden') return false;
    if (opts.type && opts.type !== 'all' && post.type !== opts.type) return false;
    if (!q) return true;
    return (
      post.title.toLowerCase().includes(q) ||
      (post.titleKm ?? '').toLowerCase().includes(q) ||
      post.content.toLowerCase().includes(q) ||
      (post.contentKm ?? '').toLowerCase().includes(q) ||
      post.authorName.toLowerCase().includes(q)
    );
  });
}
