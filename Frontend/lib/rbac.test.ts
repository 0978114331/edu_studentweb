import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canManageCourse,
  canModeratePost,
  checkAiToolAccess,
  checkCourseAccess,
  isAdminRole,
  isTeacherOrAdmin,
} from './rbac';

test('role checks distinguish student, teacher, and admin accurately', () => {
  assert.equal(isAdminRole('admin'), true);
  assert.equal(isAdminRole('teacher'), false);
  assert.equal(isTeacherOrAdmin('teacher'), true);
  assert.equal(isTeacherOrAdmin('admin'), true);
  assert.equal(isTeacherOrAdmin('user'), false);
});

test('teachers manage only their own courses while admins manage any', () => {
  assert.equal(
    canManageCourse({ userId: 't-1', role: 'teacher', courseTeacherId: 't-1' }),
    true
  );
  assert.equal(
    canManageCourse({ userId: 't-1', role: 'teacher', courseTeacherId: 't-2' }),
    false
  );
  assert.equal(
    canManageCourse({ userId: 'a-1', role: 'admin', courseTeacherId: 't-2' }),
    true
  );
  assert.equal(
    canManageCourse({ userId: 'u-1', role: 'user', courseTeacherId: 'u-1' }),
    false
  );
});

test('community moderation allows owners and admins only', () => {
  assert.equal(canModeratePost({ userId: 'u-1', role: 'user', authorId: 'u-1' }), true);
  assert.equal(canModeratePost({ userId: 'u-2', role: 'user', authorId: 'u-1' }), false);
  assert.equal(canModeratePost({ userId: 'a-1', role: 'admin', authorId: 'u-1' }), true);
});

test('plan access enforces free daily quotas and premium content locking', () => {
  assert.deepEqual(
    checkAiToolAccess({ isProTool: false, userPlan: 'free', usedToday: 2, freeLimit: 10 }),
    { allowed: true, reason: 'ok' }
  );
  assert.deepEqual(
    checkAiToolAccess({ isProTool: false, userPlan: 'free', usedToday: 10, freeLimit: 10 }),
    { allowed: false, reason: 'limit_reached' }
  );
  assert.deepEqual(
    checkAiToolAccess({ isProTool: true, userPlan: 'free', usedToday: 3, freeLimit: 3 }),
    { allowed: false, reason: 'pro_required' }
  );
  assert.deepEqual(
    checkAiToolAccess({ isProTool: true, userPlan: 'pro', usedToday: 25, freeLimit: 3 }),
    { allowed: true, reason: 'ok' }
  );

  assert.equal(checkCourseAccess({ isPremium: false, userPlan: 'free' }), true);
  assert.equal(checkCourseAccess({ isPremium: true, userPlan: 'free' }), false);
  assert.equal(checkCourseAccess({ isPremium: true, userPlan: 'pro' }), true);
  assert.equal(
    checkCourseAccess({ isPremium: true, userPlan: 'free', isOwnerOrAdmin: true }),
    true
  );
});
