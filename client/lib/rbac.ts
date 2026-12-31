export type UserRole = 'user' | 'teacher' | 'admin';
export type UserPlan = 'free' | 'pro';

export function isAdminRole(role?: string | null): boolean {
  return role === 'admin';
}

export function isTeacherOrAdmin(role?: string | null): boolean {
  return role === 'teacher' || role === 'admin';
}

export function canManageCourse(params: {
  userId?: string | null;
  role?: string | null;
  courseTeacherId?: string | null;
}): boolean {
  if (!params.userId) return false;
  if (params.role === 'admin') return true;
  if (params.role === 'teacher') {
    return Boolean(params.courseTeacherId && params.courseTeacherId === params.userId);
  }
  return false;
}

export function canModeratePost(params: {
  userId?: string | null;
  role?: string | null;
  authorId?: string | null;
}): boolean {
  if (!params.userId) return false;
  if (params.role === 'admin') return true;
  return Boolean(params.authorId && params.authorId === params.userId);
}

export function checkAiToolAccess(params: {
  isProTool: boolean;
  userPlan?: UserPlan | null;
  hasPurchasedTool?: boolean;
  usedToday: number;
  freeLimit: number;
}): { allowed: boolean; reason: 'ok' | 'pro_required' | 'limit_reached' } {
  if (params.userPlan === 'pro' || params.hasPurchasedTool) {
    return { allowed: true, reason: 'ok' };
  }
  if (params.isProTool && params.usedToday >= params.freeLimit) {
    return { allowed: false, reason: 'pro_required' };
  }
  if (params.usedToday >= params.freeLimit) {
    return { allowed: false, reason: 'limit_reached' };
  }
  return { allowed: true, reason: 'ok' };
}

export function checkCourseAccess(params: {
  isPremium: boolean;
  userPlan?: UserPlan | null;
  isOwnerOrAdmin?: boolean;
}): boolean {
  if (!params.isPremium) return true;
  if (params.isOwnerOrAdmin) return true;
  return params.userPlan === 'pro';
}
