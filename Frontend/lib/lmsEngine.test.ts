import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateStudyStreak,
  computeAchievements,
  computeCourseProgress,
  filterCommunityPosts,
  filterCourses,
  gradeQuiz,
  mergeDefaultCourses,
  type CommunityPost,
  type CourseItem,
  type QuizQuestion,
} from './lmsEngine';

const SAMPLE_QUESTIONS: QuizQuestion[] = [
  {
    id: 'q1',
    type: 'mcq',
    questionEn: 'What is 2x = 10?',
    questionKm: 'តើ x ស្មើប៉ុន្មាន?',
    optionsEn: ['3', '5', '8'],
    optionsKm: ['៣', '៥', '៨'],
    correctAnswer: '5',
    explanationEn: 'Divide both sides by 2: 10 / 2 = 5.',
    explanationKm: 'ចែកសងខាងនឹង ២ យើងបាន ៥។',
  },
  {
    id: 'q2',
    type: 'tf',
    questionEn: 'Water boils at 100C at sea level.',
    questionKm: 'ទឹកពុះនៅ ១០០ អង្សាសេ។',
    correctAnswer: 'true',
    explanationEn: 'Standard boiling point at 1 atm is 100C.',
    explanationKm: 'ទឹកពុះនៅ ១០០C។',
  },
  {
    id: 'q3',
    type: 'fill',
    questionEn: 'Keyword in Python to define a function is ____.',
    questionKm: 'ពាក្យគន្លឹះក្នុង Python គឺ ____។',
    correctAnswer: 'def|define',
    explanationEn: 'Python uses def my_func():',
    explanationKm: 'Python ប្រើពាក្យ def។',
  },
];

test('gradeQuiz grades mcq, true/false, and fill-in-the-blank accurately', () => {
  const full = gradeQuiz(SAMPLE_QUESTIONS, {
    q1: '5',
    q2: 'true',
    q3: ' DEF ',
  });
  assert.equal(full.score, 3);
  assert.equal(full.total, 3);
  assert.equal(full.percentage, 100);
  assert.equal(full.passed, true);

  const partial = gradeQuiz(SAMPLE_QUESTIONS, {
    q1: '3',
    q2: 'true',
    q3: 'func',
  });
  assert.equal(partial.score, 1);
  assert.equal(partial.percentage, 33);
  assert.equal(partial.passed, false);
});

test('computeCourseProgress calculates exact percentages and completion', () => {
  const lessons = [{ id: 'l1' }, { id: 'l2' }, { id: 'l3' }, { id: 'l4' }];
  assert.deepEqual(computeCourseProgress(lessons, ['l1', 'l3']), {
    completedCount: 2,
    totalCount: 4,
    percentage: 50,
    isCompleted: false,
  });
  assert.deepEqual(computeCourseProgress(lessons, ['l1', 'l2', 'l3', 'l4']), {
    completedCount: 4,
    totalCount: 4,
    percentage: 100,
    isCompleted: true,
  });
});

test('calculateStudyStreak counts consecutive activity days cleanly', () => {
  const streak = calculateStudyStreak(
    ['2026-12-10T09:00:00Z', '2026-12-09T14:00:00Z', '2026-12-08T08:00:00Z', '2026-12-05T10:00:00Z'],
    '2026-12-10T18:00:00Z'
  );
  assert.equal(streak, 3);
});

test('computeAchievements unlocks earned badges accurately', () => {
  const badges = computeAchievements({
    completedLessonsCount: 2,
    completedCoursesCount: 1,
    passedQuizzesCount: 1,
    communityPostsCount: 0,
  });
  assert.equal(badges.find((b) => b.id === 'first-lesson')?.unlocked, true);
  assert.equal(badges.find((b) => b.id === 'course-graduate')?.unlocked, true);
  assert.equal(badges.find((b) => b.id === 'community-helper')?.unlocked, false);
});

test('filterCourses and filterCommunityPosts hide moderated posts and filter cleanly', () => {
  const courses: CourseItem[] = [
    {
      id: 'c1',
      slug: 'algebra',
      titleEn: 'Algebra Core',
      titleKm: 'ពិជគណិត',
      descriptionEn: 'Linear equations',
      descriptionKm: 'សមីការដឺក្រេទី១',
      subject: 'math',
      level: 'Beginner',
      isPremium: false,
      teacherId: 't1',
      teacherName: 'Sokha',
      rating: 4.9,
      enrolledCount: 120,
      lessons: [],
      quiz: [],
    },
    {
      id: 'c2',
      slug: 'python-pro',
      titleEn: 'Python AI Lab',
      titleKm: 'Python កម្រិតខ្ពស់',
      descriptionEn: 'ML fundamentals',
      descriptionKm: 'មូលដ្ឋាន AI',
      subject: 'cs',
      level: 'Intermediate',
      isPremium: true,
      teacherId: 't1',
      teacherName: 'Sokha',
      rating: 4.8,
      enrolledCount: 80,
      lessons: [],
      quiz: [],
    },
  ];
  assert.equal(filterCourses(courses, { subject: 'math' }).length, 1);
  assert.equal(filterCourses(courses, { tier: 'free' }).length, 1);
  assert.equal(filterCourses(courses, { query: 'python' }).length, 1);

  const posts: CommunityPost[] = [
    {
      id: 'p1',
      authorId: 'u1',
      authorName: 'Dara',
      authorRole: 'user',
      type: 'question',
      subject: 'math',
      title: 'How to factor x^2 - 9?',
      content: 'Need step by step explanation.',
      likes: [],
      savedBy: [],
      comments: [],
      reportsCount: 0,
      status: 'active',
      createdAt: '2026-12-10T00:00:00Z',
    },
    {
      id: 'p2',
      authorId: 'u2',
      authorName: 'Spam',
      authorRole: 'user',
      type: 'question',
      subject: 'general',
      title: 'Hidden post',
      content: 'Spam link',
      likes: [],
      savedBy: [],
      comments: [],
      reportsCount: 3,
      status: 'hidden',
      createdAt: '2026-12-10T00:00:00Z',
    },
  ];
  assert.equal(filterCommunityPosts(posts, {}).length, 1);
  assert.equal(filterCommunityPosts(posts, { includeHidden: true }).length, 2);
});

test('filterCourses filters by gradeLevel 7-12 and mergeDefaultCourses backfills new defaults safely', () => {
  const existing: CourseItem[] = [
    {
      id: 'c1',
      slug: 'grade7-math',
      titleEn: 'Custom Edited Grade 7 Math',
      titleKm: 'គណិតថ្នាក់ទី ៧ កែសម្រួល',
      descriptionEn: 'Numbers',
      descriptionKm: 'ចំនួន',
      subject: 'math',
      level: 'Beginner',
      isPremium: false,
      teacherId: 't1',
      teacherName: 'Sokha',
      rating: 4.9,
      enrolledCount: 50,
      lessons: [
        {
          id: 'l1',
          courseId: 'c1',
          order: 1,
          titleEn: 'Integers',
          titleKm: 'ចំនួនគត់រ៉ឺឡាទីប',
          type: 'text',
          durationMinutes: 10,
          objectivesEn: [],
          objectivesKm: [],
          contentEn: 'Body',
          contentKm: 'ខ្លឹមសារ',
        },
      ],
      quiz: [],
    },
  ];
  const defaults: CourseItem[] = [
    {
      ...existing[0],
      titleEn: 'Default Title',
      gradeLevel: 7,
      lessons: [
        {
          ...existing[0].lessons[0],
          exercises: [
            {
              id: 'ex1',
              questionEn: 'Compute -3 + 7',
              questionKm: 'គណនា -3 + 7',
              answerEn: '4',
              answerKm: '៤',
            },
          ],
        },
      ],
    },
    {
      ...existing[0],
      id: 'c12',
      slug: 'grade12-calc',
      titleEn: 'Grade 12 Calculus',
      titleKm: 'កាល់គុលថ្នាក់ទី ១២',
      gradeLevel: 12,
      lessons: [],
    },
  ];

  const merged = mergeDefaultCourses(existing, defaults);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].titleEn, 'Custom Edited Grade 7 Math');
  assert.equal(merged[0].gradeLevel, 7);
  assert.equal(merged[0].lessons[0].exercises?.length, 1);
  assert.equal(filterCourses(merged, { grade: 12 }).length, 1);
  assert.equal(filterCourses(merged, { grade: 7 }).length, 1);
});
