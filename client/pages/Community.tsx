import { useMemo, useState } from 'react';
import {
  Bookmark,
  Flag,
  Heart,
  MessageSquare,
  Plus,
  Search,
  Send,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { SUBJECTS } from '@/data/lmsCatalog';
import { filterCommunityPosts, type CommunityPost, type SubjectSlug } from '@/lib/lmsEngine';
import { canModeratePost, isAdminRole } from '@/lib/rbac';
import { useEducation } from '@/context/EducationContext';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import {
  translateCommunityComment,
  translateCommunityPost,
  translatePostType,
  translateRoleLabel,
  translateSubjectSlug,
} from '@/lib/i18nCatalog';

export default function CommunityPage() {
  const { lang, t } = useLang();
  const { session, profile } = useAuth();
  const {
    posts,
    createPost,
    addComment,
    toggleLikePost,
    toggleSavePost,
    reportPost,
    deletePost,
  } = useEducation();

  const isKm = lang === 'km';
  const currentUserId = session?.user?.id ?? 'guest';
  const isAdmin = isAdminRole(profile?.role);

  const [query, setQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'question' | 'knowledge' | 'resource'>('all');
  const [showComposer, setShowComposer] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [postType, setPostType] = useState<'question' | 'knowledge' | 'resource'>('question');
  const [subject, setSubject] = useState<SubjectSlug | 'general'>('math');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [reportingPost, setReportingPost] = useState<CommunityPost | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [reportSuccess, setReportSuccess] = useState<string | null>(null);
  const [profilePreview, setProfilePreview] = useState<{
    name: string;
    role: string;
    postsCount: number;
  } | null>(null);
  const [expandedPosts, setExpandedPosts] = useState<Record<string, boolean>>({});
  const [expandedComments, setExpandedComments] = useState<Record<string, boolean>>({});
  const [expandedThreads, setExpandedThreads] = useState<Record<string, boolean>>({});

  const visiblePosts = useMemo(
    () =>
      filterCommunityPosts(posts, {
        query,
        type: filterType,
        includeHidden: isAdmin,
      }),
    [posts, query, filterType, isAdmin]
  );

  function handleCreatePost(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    createPost({ title, content, type: postType, subject });
    setTitle('');
    setContent('');
    setShowComposer(false);
  }

  function handleReplySubmit(e: React.FormEvent, postId: string) {
    e.preventDefault();
    const draft = (replyDrafts[postId] ?? '').trim();
    if (!draft) return;
    addComment(postId, draft);
    setReplyDrafts((prev) => ({ ...prev, [postId]: '' }));
  }

  function handleReportSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reportingPost) return;
    reportPost(reportingPost.id, reportReason);
    setReportingPost(null);
    setReportReason('');
    setReportSuccess(
      isKm
        ? 'បានផ្ញើរបាយការណ៍ទៅ Admin ដើម្បីពិនិត្យរួចរាល់។'
        : 'Report submitted for moderation review.'
    );
    setTimeout(() => setReportSuccess(null), 4000);
  }

  return (
    <div className="pt-16 pb-20 md:pb-10 min-h-screen">
      <div className="section py-8 sm:py-10 max-w-4xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-brand-600 dark:text-brand-400">
              {t('nav.community')}
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold mt-1">
              {t('community.title')}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              {t('community.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowComposer((s) => !s)}
            className="btn-primary self-start sm:self-auto text-xs sm:text-sm"
          >
            <Plus className="w-4 h-4" />
            {t('community.newPost')}
          </button>
        </div>

        {reportSuccess && (
          <div className="mt-4 rounded-xl bg-accent-50 dark:bg-accent-950/40 border border-accent-200 dark:border-accent-800 px-4 py-3 text-xs font-semibold text-accent-700 dark:text-accent-300">
            {reportSuccess}
          </div>
        )}

        {/* Post Composer */}
        {showComposer && (
          <form onSubmit={handleCreatePost} className="card p-5 sm:p-6 mt-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold">{t('community.newPost')}</h2>
              <button
                type="button"
                onClick={() => setShowComposer(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label={isKm ? 'បិទប្រអប់សរសេរ' : 'Close composer'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                value={postType}
                onChange={(e) =>
                  setPostType(e.target.value as 'question' | 'knowledge' | 'resource')
                }
                className="input"
                aria-label={isKm ? 'ប្រភេទអត្ថបទ' : 'Post type'}
              >
                <option value="question">{isKm ? 'សំណួរ (Question)' : 'Question'}</option>
                <option value="knowledge">{isKm ? 'ចំណេះដឹង (Study Tip)' : 'Knowledge & Tips'}</option>
                <option value="resource">{isKm ? 'ឯកសារ / ធនធាន' : 'Shared Resource'}</option>
              </select>
              <select
                value={subject}
                onChange={(e) => setSubject(e.target.value as SubjectSlug | 'general')}
                className="input"
                aria-label={isKm ? 'មុខវិជ្ជា' : 'Subject'}
              >
                <option value="general">{isKm ? 'ទូទៅ' : 'General'}</option>
                {SUBJECTS.map((s) => (
                  <option key={s.slug} value={s.slug}>
                    {isKm ? s.nameKm : s.nameEn}
                  </option>
                ))}
              </select>
            </div>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('community.postTitle')}
              className="input"
            />
            <textarea
              required
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={t('community.postContent')}
              className="input resize-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowComposer(false)}
                className="btn-outline !py-2 text-xs"
              >
                {t('common.cancel')}
              </button>
              <button type="submit" className="btn-primary !py-2 text-xs">
                {t('community.publish')}
              </button>
            </div>
          </form>
        )}

        {/* Search & Type Filters */}
        <div className="mt-6 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isKm ? 'ស្វែងរកសំណួរ ឬប្រធានបទ...' : 'Search questions, topics, authors...'}
              className="input !pl-10"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { key: 'all', labelEn: 'All', labelKm: 'ទាំងអស់' },
                { key: 'question', labelEn: 'Questions', labelKm: 'សំណួរ' },
                { key: 'knowledge', labelEn: 'Knowledge', labelKm: 'ចំណេះដឹង' },
                { key: 'resource', labelEn: 'Resources', labelKm: 'ធនធាន' },
              ] as const
            ).map((tb) => (
              <button
                key={tb.key}
                type="button"
                onClick={() => setFilterType(tb.key)}
                className={`px-3 py-2 rounded-xl text-xs font-bold transition ${
                  filterType === tb.key
                    ? 'bg-brand-600 text-white'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {isKm ? tb.labelKm : tb.labelEn}
              </button>
            ))}
          </div>
        </div>

        {/* Feed */}
        <div className="mt-6 space-y-5">
          {visiblePosts.length === 0 ? (
            <div className="card p-8 text-center text-sm text-slate-500">
              {isKm ? 'មិនទាន់មានអត្ថបទត្រូវនឹងការស្វែងរកទេ។' : 'No matching posts found.'}
            </div>
          ) : (
            visiblePosts.map((post) => {
              const liked = post.likes.includes(currentUserId);
              const saved = post.savedBy.includes(currentUserId);
              const trPost = translateCommunityPost(post, lang);
              const canDelete = canModeratePost({
                userId: currentUserId,
                role: profile?.role,
                authorId: post.authorId,
              });

              return (
                <article
                  key={post.id}
                  className={`card p-5 sm:p-6 ${post.status === 'hidden' ? 'opacity-65' : ''}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <button
                        type="button"
                        onClick={() =>
                          setProfilePreview({
                            name: post.authorName,
                            role: post.authorRole,
                            postsCount: posts.filter((p) => p.authorId === post.authorId).length,
                          })
                        }
                        className="inline-flex items-center gap-2 text-left hover:underline"
                      >
                        <span className="w-8 h-8 rounded-full bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-400 font-bold text-xs grid place-items-center">
                          {post.authorName.slice(0, 2).toUpperCase()}
                        </span>
                        <span>
                          <span className="text-sm font-bold text-slate-900 dark:text-slate-100 block leading-tight">
                            {post.authorName}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {translateRoleLabel(post.authorRole, lang)}{' '}
                            · {translateSubjectSlug(post.subject, lang)} · {new Date(post.createdAt).toLocaleDateString()}
                          </span>
                        </span>
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <span className="text-[11px] font-bold uppercase text-brand-600 dark:text-brand-400">
                        {translatePostType(post.type, lang)}
                        {post.status === 'hidden' ? (isKm ? ' · បានលាក់' : ' · Hidden') : ''}
                      </span>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => deletePost(post.id)}
                          aria-label={isKm ? 'លុបអត្ថបទ' : 'Delete post'}
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100 mt-3 leading-snug">
                    {trPost.title}
                  </h2>
                  {(() => {
                    const isLongPost = trPost.content.length > 180 || trPost.content.includes('\n');
                    const isPostExpanded = Boolean(expandedPosts[post.id]);
                    const visibleBody =
                      isLongPost && !isPostExpanded
                        ? `${trPost.content.slice(0, 175).trimEnd()}...`
                        : trPost.content;
                    return (
                      <div className="mt-1.5">
                        <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                          {visibleBody}
                        </p>
                        {isLongPost && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedPosts((prev) => ({
                                ...prev,
                                [post.id]: !prev[post.id],
                              }))
                            }
                            className="mt-1 text-xs font-bold text-brand-600 dark:text-brand-400 hover:underline min-h-[32px]"
                          >
                            {isPostExpanded ? t('community.seeLess') : t('community.seeMore')}
                          </button>
                        )}
                      </div>
                    );
                  })()}

                  {/* Actions */}
                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 sm:gap-3">
                      <button
                        type="button"
                        onClick={() => toggleLikePost(post.id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-semibold transition min-h-[36px] ${
                          liked
                            ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/40'
                            : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Heart className={`w-4 h-4 ${liked ? 'fill-rose-500' : ''}`} />
                        {post.likes.length}
                      </button>
                      <span className="inline-flex items-center gap-1.5 text-slate-500 font-semibold px-1.5">
                        <MessageSquare className="w-4 h-4 text-brand-500" />
                        {post.comments.length}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleSavePost(post.id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold transition min-h-[36px] ${
                          saved
                            ? 'bg-brand-50 text-brand-600 dark:bg-brand-950/40'
                            : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Bookmark className={`w-4 h-4 ${saved ? 'fill-brand-600' : ''}`} />
                        {saved ? (isKm ? 'បានរក្សាទុក' : 'Saved') : t('common.save')}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReportingPost(post)}
                      className="inline-flex items-center gap-1 text-slate-400 hover:text-amber-600 transition min-h-[36px] px-2"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      {t('community.report')}
                    </button>
                  </div>

                  {/* Comments Thread (clean surface without heavy vertical border stripe) */}
                  {post.comments.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-2">
                      {(expandedThreads[post.id] ? post.comments : post.comments.slice(0, 2)).map((cmt) => {
                        const cmtBody = translateCommunityComment(cmt, lang);
                        const isLongCmt = cmtBody.length > 135;
                        const isCmtOpen = Boolean(expandedComments[cmt.id]);
                        const shownCmt =
                          isLongCmt && !isCmtOpen
                            ? `${cmtBody.slice(0, 130).trimEnd()}...`
                            : cmtBody;

                        return (
                          <div
                            key={cmt.id}
                            className="rounded-xl bg-slate-50/90 dark:bg-slate-800/60 p-3 text-xs"
                          >
                            <div className="font-bold text-slate-900 dark:text-slate-100">
                              {cmt.authorName}{' '}
                              <span className="font-normal text-slate-400">
                                · {translateRoleLabel(cmt.authorRole, lang)}
                              </span>
                            </div>
                            <p className="text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                              {shownCmt}
                            </p>
                            {isLongCmt && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedComments((prev) => ({
                                    ...prev,
                                    [cmt.id]: !prev[cmt.id],
                                  }))
                                }
                                className="mt-1 text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline"
                              >
                                {isCmtOpen ? t('community.seeLess') : t('community.seeMore')}
                              </button>
                            )}
                          </div>
                        );
                      })}
                      {post.comments.length > 2 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedThreads((prev) => ({
                              ...prev,
                              [post.id]: !prev[post.id],
                            }))
                          }
                          className="text-xs font-bold text-brand-600 dark:text-brand-400 hover:underline px-1 pt-0.5"
                        >
                          {expandedThreads[post.id]
                            ? t('community.hideComments')
                            : t('community.viewAllComments', { count: post.comments.length })}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Quick Reply Box */}
                  <form onSubmit={(e) => handleReplySubmit(e, post.id)} className="mt-3 flex items-center gap-2">
                    <input
                      value={replyDrafts[post.id] ?? ''}
                      onChange={(e) =>
                        setReplyDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))
                      }
                      placeholder={isKm ? 'សរសេរចម្លើយជួយមិត្តភក្តិ...' : 'Write a helpful reply...'}
                      className="input !py-2 !min-h-[40px] text-xs flex-1 min-w-0"
                    />
                    <button type="submit" className="btn-primary !py-2 !px-3.5 !min-h-[40px] text-xs shrink-0">
                      <Send className="w-3.5 h-3.5" />
                      {t('community.reply')}
                    </button>
                  </form>
                </article>
              );
            })
          )}
        </div>
      </div>

      {/* Report Modal */}
      {reportingPost && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleReportSubmit}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4"
          >
            <h3 className="text-lg font-extrabold">{t('community.report')}</h3>
            <p className="text-xs text-slate-500 line-clamp-1">
              {translateCommunityPost(reportingPost, lang).title}
            </p>
            <textarea
              required
              rows={3}
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder={isKm ? 'មូលហេតុនៃការរាយការណ៍...' : 'Why is this inappropriate or off-topic?'}
              className="input resize-none text-sm"
            />
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setReportingPost(null)}
                className="btn-outline !py-2 text-xs"
              >
                {t('common.cancel')}
              </button>
              <button type="submit" className="btn-primary !py-2 text-xs">
                {t('community.report')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* User Profile Quick Card Modal */}
      {profilePreview && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-xs rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl text-center">
            <div className="w-14 h-14 rounded-2xl bg-brand-50 dark:bg-brand-950/60 text-brand-600 mx-auto grid place-items-center mb-3">
              <User className="w-7 h-7" />
            </div>
            <h3 className="text-lg font-extrabold">{profilePreview.name}</h3>
            <p className="text-xs font-semibold text-brand-600 uppercase mt-0.5">
              EDU · {translateRoleLabel(profilePreview.role, lang)}
            </p>
            <p className="text-xs text-slate-500 mt-2">
              {profilePreview.postsCount} {isKm ? 'អត្ថបទក្នុងសហគមន៍' : 'community posts'}
            </p>
            <button
              type="button"
              onClick={() => setProfilePreview(null)}
              className="btn-primary w-full mt-5 !py-2 text-xs"
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

