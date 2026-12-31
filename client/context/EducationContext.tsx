import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  INITIAL_ASSIGNMENTS,
  INITIAL_COMMUNITY_POSTS,
  INITIAL_COURSES,
  INITIAL_NOTIFICATIONS,
} from '@/data/lmsCatalog';
import {
  mergeDefaultCourses,
  type AssignmentItem,
  type AssignmentSubmission,
  type CommunityPost,
  type CommunityReport,
  type CourseItem,
  type EduNotification,
  type GradeLevel,
  type LessonItem,
  type QuizAttempt,
  type QuizQuestion,
  type SubjectSlug,
} from '@/lib/lmsEngine';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';

const LMS_STORAGE_KEY = 'edu_lms_state_v1';

export type SupabaseLmsSyncStatus = 'demo' | 'synced' | 'fallback';

function courseToDbRow(c: CourseItem) {
  return {
    id: c.id,
    slug: c.slug,
    subject: c.subject,
    grade_level: c.gradeLevel ?? null,
    level: c.level,
    title_en: c.titleEn,
    title_km: c.titleKm,
    description_en: c.descriptionEn,
    description_km: c.descriptionKm,
    cover_url: c.coverUrl ?? null,
    teacher_id: c.teacherId,
    teacher_name: c.teacherName,
    is_premium: c.isPremium,
    featured: Boolean(c.featured),
    rating: c.rating,
    enrolled_count: c.enrolledCount,
    lessons: c.lessons,
    quiz: c.quiz,
  };
}

function dbRowToCourse(row: Record<string, unknown>): CourseItem {
  return {
    id: String(row.id),
    slug: String(row.slug ?? row.id),
    subject: (row.subject as SubjectSlug) ?? 'math',
    gradeLevel: typeof row.grade_level === 'number' ? (row.grade_level as GradeLevel) : undefined,
    level: (row.level as CourseItem['level']) ?? 'Beginner',
    titleEn: String(row.title_en ?? ''),
    titleKm: String(row.title_km ?? row.title_en ?? ''),
    descriptionEn: String(row.description_en ?? ''),
    descriptionKm: String(row.description_km ?? row.description_en ?? ''),
    coverUrl: row.cover_url ? String(row.cover_url) : undefined,
    teacherId: String(row.teacher_id ?? 'teacher-1'),
    teacherName: String(row.teacher_name ?? 'EDU Instructor'),
    isPremium: Boolean(row.is_premium),
    featured: Boolean(row.featured),
    rating: Number(row.rating ?? 5),
    enrolledCount: Number(row.enrolled_count ?? 0),
    lessons: Array.isArray(row.lessons) ? (row.lessons as LessonItem[]) : [],
    quiz: Array.isArray(row.quiz) ? (row.quiz as QuizQuestion[]) : [],
  };
}

function postToDbRow(p: CommunityPost) {
  return {
    id: p.id,
    author_id: p.authorId,
    author_name: p.authorName,
    author_role: p.authorRole,
    type: p.type,
    subject: p.subject,
    title: p.title,
    title_km: p.titleKm ?? null,
    content: p.content,
    content_km: p.contentKm ?? null,
    likes: p.likes,
    saved_by: p.savedBy,
    comments: p.comments,
    reports_count: p.reportsCount,
    status: p.status,
    created_at: p.createdAt,
  };
}

function dbRowToPost(row: Record<string, unknown>): CommunityPost {
  return {
    id: String(row.id),
    authorId: String(row.author_id ?? ''),
    authorName: String(row.author_name ?? 'Student'),
    authorRole: (row.author_role as CommunityPost['authorRole']) ?? 'user',
    type: (row.type as CommunityPost['type']) ?? 'question',
    subject: (row.subject as CommunityPost['subject']) ?? 'general',
    title: String(row.title ?? ''),
    titleKm: row.title_km ? String(row.title_km) : undefined,
    content: String(row.content ?? ''),
    contentKm: row.content_km ? String(row.content_km) : undefined,
    likes: Array.isArray(row.likes) ? (row.likes as string[]) : [],
    savedBy: Array.isArray(row.saved_by) ? (row.saved_by as string[]) : [],
    comments: Array.isArray(row.comments) ? (row.comments as CommunityPost['comments']) : [],
    reportsCount: Number(row.reports_count ?? 0),
    status: (row.status as CommunityPost['status']) ?? 'active',
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

interface UserProgressBucket {
  enrolledCourseIds: string[];
  completedLessonIds: string[];
  savedCourseIds: string[];
  savedResourceIds: string[];
  quizAttempts: QuizAttempt[];
  activityTimestamps: string[];
}

interface StoredEducationState {
  courses: CourseItem[];
  assignments: AssignmentItem[];
  submissions: AssignmentSubmission[];
  posts: CommunityPost[];
  reports: CommunityReport[];
  notifications: EduNotification[];
  progressByUser: Record<string, UserProgressBucket>;
}

const DEFAULT_PROGRESS: UserProgressBucket = {
  enrolledCourseIds: ['course-math-101', 'course-cs-101'],
  completedLessonIds: ['l-math-1'],
  savedCourseIds: ['course-en-101'],
  savedResourceIds: [],
  quizAttempts: [],
  activityTimestamps: [new Date().toISOString()],
};

function createDefaultState(): StoredEducationState {
  return {
    courses: INITIAL_COURSES,
    assignments: INITIAL_ASSIGNMENTS,
    submissions: [],
    posts: INITIAL_COMMUNITY_POSTS,
    reports: [],
    notifications: INITIAL_NOTIFICATIONS,
    progressByUser: {
      guest: { ...DEFAULT_PROGRESS },
    },
  };
}

function loadLmsState(): StoredEducationState {
  try {
    const raw = localStorage.getItem(LMS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredEducationState>;
      return {
        courses:
          Array.isArray(parsed.courses) && parsed.courses.length > 0
            ? mergeDefaultCourses(parsed.courses, INITIAL_COURSES)
            : INITIAL_COURSES,
        assignments: Array.isArray(parsed.assignments) ? parsed.assignments : INITIAL_ASSIGNMENTS,
        submissions: Array.isArray(parsed.submissions) ? parsed.submissions : [],
        posts: Array.isArray(parsed.posts) ? parsed.posts : INITIAL_COMMUNITY_POSTS,
        reports: Array.isArray(parsed.reports) ? parsed.reports : [],
        notifications:
          Array.isArray(parsed.notifications) && parsed.notifications.length > 0
            ? parsed.notifications
            : INITIAL_NOTIFICATIONS,
        progressByUser:
          parsed.progressByUser && typeof parsed.progressByUser === 'object'
            ? parsed.progressByUser
            : { guest: { ...DEFAULT_PROGRESS } },
      };
    }
  } catch {
    // ignore storage errors
  }
  return createDefaultState();
}

function saveLmsState(state: StoredEducationState) {
  try {
    localStorage.setItem(LMS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

interface EducationContextValue {
  courses: CourseItem[];
  assignments: AssignmentItem[];
  submissions: AssignmentSubmission[];
  posts: CommunityPost[];
  reports: CommunityReport[];
  notifications: EduNotification[];
  unreadNotificationsCount: number;
  userProgress: UserProgressBucket;
  supabaseSyncStatus: SupabaseLmsSyncStatus;
  markNotificationsRead: () => void;
  enrollCourse: (courseId: string) => void;
  toggleSaveCourse: (courseId: string) => void;
  toggleSaveResource: (resourceId: string) => void;
  toggleLessonComplete: (courseId: string, lessonId: string) => void;
  recordQuizAttempt: (attempt: Omit<QuizAttempt, 'id' | 'userId' | 'completedAt'>) => void;
  createCourse: (course: Omit<CourseItem, 'id' | 'slug' | 'rating' | 'enrolledCount' | 'lessons' | 'quiz'>) => CourseItem;
  updateCourse: (courseId: string, updates: Partial<Omit<CourseItem, 'id' | 'lessons' | 'quiz'>>) => void;
  deleteCourse: (courseId: string) => void;
  addLessonToCourse: (courseId: string, lesson: Omit<LessonItem, 'id' | 'courseId' | 'order'>) => void;
  addQuizQuestionToCourse: (courseId: string, question: Omit<QuizQuestion, 'id'>) => void;
  createAssignment: (assignment: Omit<AssignmentItem, 'id'>) => void;
  submitAssignment: (sub: Omit<AssignmentSubmission, 'id' | 'status' | 'submittedAt'>) => void;
  gradeSubmission: (submissionId: string, score: number, feedback: string) => void;
  createPost: (post: { title: string; content: string; type: 'question' | 'knowledge' | 'resource'; subject: SubjectSlug | 'general' }) => void;
  addComment: (postId: string, content: string) => void;
  toggleLikePost: (postId: string) => void;
  toggleSavePost: (postId: string) => void;
  reportPost: (postId: string, reason: string) => void;
  deletePost: (postId: string) => void;
  setPostStatus: (postId: string, status: 'active' | 'hidden') => void;
  resolveReport: (reportId: string, hidePost?: boolean) => void;
}

const EducationContext = createContext<EducationContextValue | undefined>(undefined);

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function EducationProvider({ children }: { children: ReactNode }) {
  const { session, profile } = useAuth();
  const [state, setState] = useState<StoredEducationState>(() => loadLmsState());
  const [supabaseSyncStatus, setSupabaseSyncStatus] = useState<SupabaseLmsSyncStatus>(
    isSupabaseConfigured ? 'synced' : 'demo'
  );

  useEffect(() => {
    saveLmsState(state);
  }, [state]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let active = true;
    Promise.all([
      supabase.from('edu_courses').select('*').order('created_at', { ascending: false }),
      supabase.from('edu_community_posts').select('*').order('created_at', { ascending: false }),
    ])
      .then(([coursesRes, postsRes]) => {
        if (!active) return;
        if (coursesRes.error || postsRes.error) {
          setSupabaseSyncStatus('fallback');
          return;
        }
        setSupabaseSyncStatus('synced');
        setState((prev) => {
          const remoteCourses = Array.isArray(coursesRes.data)
            ? (coursesRes.data as Record<string, unknown>[]).map(dbRowToCourse)
            : [];
          const remotePosts = Array.isArray(postsRes.data)
            ? (postsRes.data as Record<string, unknown>[]).map(dbRowToPost)
            : [];
          return {
            ...prev,
            courses:
              remoteCourses.length > 0
                ? mergeDefaultCourses(remoteCourses, INITIAL_COURSES)
                : prev.courses,
            posts: remotePosts.length > 0 ? remotePosts : prev.posts,
          };
        });
      })
      .catch(() => {
        if (active) setSupabaseSyncStatus('fallback');
      });

    return () => {
      active = false;
    };
  }, []);

  const userKey = session?.user?.id ?? 'guest';
  const userName = profile?.full_name || session?.user?.email?.split('@')[0] || 'Student';
  const userRole: 'user' | 'teacher' | 'admin' = profile?.role ?? 'user';

  const userProgress: UserProgressBucket = state.progressByUser[userKey] ?? {
    ...DEFAULT_PROGRESS,
    enrolledCourseIds: [...DEFAULT_PROGRESS.enrolledCourseIds],
    completedLessonIds: [...DEFAULT_PROGRESS.completedLessonIds],
    savedCourseIds: [...DEFAULT_PROGRESS.savedCourseIds],
    savedResourceIds: [],
    quizAttempts: [],
    activityTimestamps: [new Date().toISOString()],
  };

  function updateUserBucket(updater: (prev: UserProgressBucket) => UserProgressBucket) {
    setState((prev) => {
      const current = prev.progressByUser[userKey] ?? { ...DEFAULT_PROGRESS };
      return {
        ...prev,
        progressByUser: {
          ...prev.progressByUser,
          [userKey]: updater(current),
        },
      };
    });
  }

  function markNotificationsRead() {
    setState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, read: true })),
    }));
  }

  function enrollCourse(courseId: string) {
    updateUserBucket((prev) => {
      if (prev.enrolledCourseIds.includes(courseId)) return prev;
      return {
        ...prev,
        enrolledCourseIds: [courseId, ...prev.enrolledCourseIds],
        activityTimestamps: [...prev.activityTimestamps, new Date().toISOString()],
      };
    });
  }

  function toggleSaveCourse(courseId: string) {
    updateUserBucket((prev) => {
      const exists = prev.savedCourseIds.includes(courseId);
      return {
        ...prev,
        savedCourseIds: exists
          ? prev.savedCourseIds.filter((id) => id !== courseId)
          : [courseId, ...prev.savedCourseIds],
      };
    });
  }

  function toggleSaveResource(resourceId: string) {
    updateUserBucket((prev) => {
      const exists = prev.savedResourceIds.includes(resourceId);
      return {
        ...prev,
        savedResourceIds: exists
          ? prev.savedResourceIds.filter((id) => id !== resourceId)
          : [resourceId, ...prev.savedResourceIds],
      };
    });
  }

  function toggleLessonComplete(courseId: string, lessonId: string) {
    updateUserBucket((prev) => {
      const enrolled = prev.enrolledCourseIds.includes(courseId)
        ? prev.enrolledCourseIds
        : [courseId, ...prev.enrolledCourseIds];
      const done = prev.completedLessonIds.includes(lessonId);
      return {
        ...prev,
        enrolledCourseIds: enrolled,
        completedLessonIds: done
          ? prev.completedLessonIds.filter((id) => id !== lessonId)
          : [...prev.completedLessonIds, lessonId],
        activityTimestamps: [...prev.activityTimestamps, new Date().toISOString()],
      };
    });
  }

  function recordQuizAttempt(attempt: Omit<QuizAttempt, 'id' | 'userId' | 'completedAt'>) {
    const newAttempt: QuizAttempt = {
      ...attempt,
      id: makeId('qa'),
      userId: userKey,
      completedAt: new Date().toISOString(),
    };
    updateUserBucket((prev) => ({
      ...prev,
      quizAttempts: [newAttempt, ...prev.quizAttempts].slice(0, 30),
      activityTimestamps: [...prev.activityTimestamps, newAttempt.completedAt],
    }));
  }

  function syncCourseUpsert(courseItem: CourseItem) {
    if (!isSupabaseConfigured || supabaseSyncStatus === 'fallback') return;
    void supabase
      .from('edu_courses')
      .upsert(courseToDbRow(courseItem), { onConflict: 'id' })
      .then(({ error }) => {
        if (error) setSupabaseSyncStatus('fallback');
      });
  }

  function syncPostUpsert(postItem: CommunityPost) {
    if (!isSupabaseConfigured || supabaseSyncStatus === 'fallback') return;
    void supabase
      .from('edu_community_posts')
      .upsert(postToDbRow(postItem), { onConflict: 'id' })
      .then(({ error }) => {
        if (error) setSupabaseSyncStatus('fallback');
      });
  }

  function createCourse(
    course: Omit<CourseItem, 'id' | 'slug' | 'rating' | 'enrolledCount' | 'lessons' | 'quiz'>
  ): CourseItem {
    const id = makeId('course');
    const slug =
      course.titleEn
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '') || id;
    const created: CourseItem = {
      ...course,
      id,
      slug,
      rating: 5.0,
      enrolledCount: 1,
      lessons: [],
      quiz: [],
    };
    setState((prev) => ({
      ...prev,
      courses: [created, ...prev.courses],
    }));
    syncCourseUpsert(created);
    return created;
  }

  function updateCourse(
    courseId: string,
    updates: Partial<Omit<CourseItem, 'id' | 'lessons' | 'quiz'>>
  ) {
    let updatedItem: CourseItem | null = null;
    setState((prev) => ({
      ...prev,
      courses: prev.courses.map((c) => {
        if (c.id !== courseId) return c;
        updatedItem = { ...c, ...updates };
        return updatedItem;
      }),
    }));
    if (updatedItem) syncCourseUpsert(updatedItem);
  }

  function deleteCourse(courseId: string) {
    setState((prev) => ({
      ...prev,
      courses: prev.courses.filter((c) => c.id !== courseId),
      assignments: prev.assignments.filter((a) => a.courseId !== courseId),
    }));
    if (isSupabaseConfigured && supabaseSyncStatus !== 'fallback') {
      void supabase.from('edu_courses').delete().eq('id', courseId);
    }
  }

  function addLessonToCourse(
    courseId: string,
    lesson: Omit<LessonItem, 'id' | 'courseId' | 'order'>
  ) {
    let updatedCourse: CourseItem | null = null;
    setState((prev) => ({
      ...prev,
      courses: prev.courses.map((course) => {
        if (course.id !== courseId) return course;
        const nextOrder = course.lessons.length + 1;
        const created: LessonItem = {
          ...lesson,
          id: makeId('lesson'),
          courseId,
          order: nextOrder,
        };
        updatedCourse = { ...course, lessons: [...course.lessons, created] };
        return updatedCourse;
      }),
    }));
    if (updatedCourse) syncCourseUpsert(updatedCourse);
  }

  function addQuizQuestionToCourse(courseId: string, question: Omit<QuizQuestion, 'id'>) {
    let updatedCourse: CourseItem | null = null;
    setState((prev) => ({
      ...prev,
      courses: prev.courses.map((course) => {
        if (course.id !== courseId) return course;
        const created: QuizQuestion = { ...question, id: makeId('qq') };
        updatedCourse = { ...course, quiz: [...course.quiz, created] };
        return updatedCourse;
      }),
    }));
    if (updatedCourse) syncCourseUpsert(updatedCourse);
  }

  function createAssignment(assignment: Omit<AssignmentItem, 'id'>) {
    const created: AssignmentItem = { ...assignment, id: makeId('assign') };
    setState((prev) => ({
      ...prev,
      assignments: [created, ...prev.assignments],
    }));
  }

  function submitAssignment(sub: Omit<AssignmentSubmission, 'id' | 'status' | 'submittedAt'>) {
    const created: AssignmentSubmission = {
      ...sub,
      id: makeId('sub'),
      status: 'submitted',
      submittedAt: new Date().toISOString(),
    };
    setState((prev) => ({
      ...prev,
      submissions: [created, ...prev.submissions],
    }));
  }

  function gradeSubmission(submissionId: string, score: number, feedback: string) {
    setState((prev) => ({
      ...prev,
      submissions: prev.submissions.map((s) =>
        s.id === submissionId
          ? { ...s, status: 'graded', score, feedback }
          : s
      ),
    }));
  }

  function createPost(post: {
    title: string;
    content: string;
    type: 'question' | 'knowledge' | 'resource';
    subject: SubjectSlug | 'general';
  }) {
    const created: CommunityPost = {
      id: makeId('post'),
      authorId: userKey,
      authorName: userName,
      authorRole: userRole,
      type: post.type,
      subject: post.subject,
      title: post.title.trim(),
      content: post.content.trim(),
      likes: [],
      savedBy: [],
      comments: [],
      reportsCount: 0,
      status: 'active',
      createdAt: new Date().toISOString(),
    };
    setState((prev) => ({
      ...prev,
      posts: [created, ...prev.posts],
    }));
    syncPostUpsert(created);
  }

  function addComment(postId: string, content: string) {
    const trimmed = content.trim();
    if (!trimmed) return;
    let updatedPost: CommunityPost | null = null;
    setState((prev) => ({
      ...prev,
      posts: prev.posts.map((p) => {
        if (p.id !== postId) return p;
        updatedPost = {
          ...p,
          comments: [
            ...p.comments,
            {
              id: makeId('cmt'),
              authorId: userKey,
              authorName: userName,
              authorRole: userRole,
              content: trimmed,
              createdAt: new Date().toISOString(),
            },
          ],
        };
        return updatedPost;
      }),
    }));
    if (updatedPost) syncPostUpsert(updatedPost);
  }

  function toggleLikePost(postId: string) {
    let updatedPost: CommunityPost | null = null;
    setState((prev) => ({
      ...prev,
      posts: prev.posts.map((p) => {
        if (p.id !== postId) return p;
        const liked = p.likes.includes(userKey);
        updatedPost = {
          ...p,
          likes: liked ? p.likes.filter((id) => id !== userKey) : [...p.likes, userKey],
        };
        return updatedPost;
      }),
    }));
    if (updatedPost) syncPostUpsert(updatedPost);
  }

  function toggleSavePost(postId: string) {
    let updatedPost: CommunityPost | null = null;
    setState((prev) => ({
      ...prev,
      posts: prev.posts.map((p) => {
        if (p.id !== postId) return p;
        const saved = p.savedBy.includes(userKey);
        updatedPost = {
          ...p,
          savedBy: saved ? p.savedBy.filter((id) => id !== userKey) : [...p.savedBy, userKey],
        };
        return updatedPost;
      }),
    }));
    if (updatedPost) syncPostUpsert(updatedPost);
  }

  function reportPost(postId: string, reason: string) {
    let updatedPost: CommunityPost | null = null;
    setState((prev) => {
      const target = prev.posts.find((p) => p.id === postId);
      if (!target) return prev;
      const report: CommunityReport = {
        id: makeId('rep'),
        postId,
        postTitle: target.title,
        reporterId: userKey,
        reason: reason.trim() || 'Inappropriate content',
        resolved: false,
        createdAt: new Date().toISOString(),
      };
      return {
        ...prev,
        posts: prev.posts.map((p) => {
          if (p.id !== postId) return p;
          updatedPost = { ...p, reportsCount: p.reportsCount + 1 };
          return updatedPost;
        }),
        reports: [report, ...prev.reports],
      };
    });
    if (updatedPost) syncPostUpsert(updatedPost);
  }

  function deletePost(postId: string) {
    setState((prev) => ({
      ...prev,
      posts: prev.posts.filter((p) => p.id !== postId),
      reports: prev.reports.filter((r) => r.postId !== postId),
    }));
    if (isSupabaseConfigured && supabaseSyncStatus !== 'fallback') {
      void supabase.from('edu_community_posts').delete().eq('id', postId);
    }
  }

  function setPostStatus(postId: string, status: 'active' | 'hidden') {
    let updatedPost: CommunityPost | null = null;
    setState((prev) => ({
      ...prev,
      posts: prev.posts.map((p) => {
        if (p.id !== postId) return p;
        updatedPost = { ...p, status };
        return updatedPost;
      }),
    }));
    if (updatedPost) syncPostUpsert(updatedPost);
  }

  function resolveReport(reportId: string, hidePost = false) {
    let updatedPost: CommunityPost | null = null;
    setState((prev) => {
      const target = prev.reports.find((r) => r.id === reportId);
      return {
        ...prev,
        reports: prev.reports.map((r) =>
          r.id === reportId ? { ...r, resolved: true } : r
        ),
        posts:
          hidePost && target
            ? prev.posts.map((p) => {
                if (p.id !== target.postId) return p;
                updatedPost = { ...p, status: 'hidden' };
                return updatedPost;
              })
            : prev.posts,
      };
    });
    if (updatedPost) syncPostUpsert(updatedPost);
  }

  const unreadNotificationsCount = state.notifications.filter((n) => !n.read).length;

  return (
    <EducationContext.Provider
      value={{
        courses: state.courses,
        assignments: state.assignments,
        submissions: state.submissions,
        posts: state.posts,
        reports: state.reports,
        notifications: state.notifications,
        unreadNotificationsCount,
        userProgress,
        supabaseSyncStatus,
        markNotificationsRead,
        enrollCourse,
        toggleSaveCourse,
        toggleSaveResource,
        toggleLessonComplete,
        recordQuizAttempt,
        createCourse,
        updateCourse,
        deleteCourse,
        addLessonToCourse,
        addQuizQuestionToCourse,
        createAssignment,
        submitAssignment,
        gradeSubmission,
        createPost,
        addComment,
        toggleLikePost,
        toggleSavePost,
        reportPost,
        deletePost,
        setPostStatus,
        resolveReport,
      }}
    >
      {children}
    </EducationContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useEducation() {
  const ctx = useContext(EducationContext);
  if (!ctx) throw new Error('useEducation must be used within EducationProvider');
  return ctx;
}
