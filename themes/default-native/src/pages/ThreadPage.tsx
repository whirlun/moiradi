import type { ThreadPageProps } from '@moiradi/theme-sdk';
import { type ReactNode, useState } from 'react';
import { Composer } from '../components/Composer.js';
import { Pagination } from '../components/Pagination.js';
import { TimeLabel } from '../components/TimeLabel.js';
import { useI18n } from '../i18n.js';

export function ThreadPage({
  threadId,
  thread,
  forum,
  tags,
  posts,
  pagination,
  loading,
  error,
  bookmarked,
  likedPostIds,
  canInteract,
  currentUserId = null,
  isModerator = false,
  replySubmitting = false,
  replyError = null,
  onNavigate,
  onPageChange,
  onToggleBookmark,
  onToggleReaction,
  onEditPost,
  onDeletePost,
  onReportPost,
  onModerateThread,
  onApproveThread,
  onDeleteThread,
  onSubmitReply,
  onPreviewContent,
  onConvertBbcode,
  onUploadAttachment,
  onDeleteAttachment,
  onRetry,
  renderSlot,
}: ThreadPageProps<ReactNode>) {
  const { t } = useI18n();
  const [editingPostId, setEditingPostId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [reportingPostId, setReportingPostId] = useState<number | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [confirmDeleteThread, setConfirmDeleteThread] = useState(false);
  const [deletingThread, setDeletingThread] = useState(false);
  const [quoteSeed, setQuoteSeed] = useState<{ readonly key: number; readonly text: string }>({
    key: 0,
    text: '',
  });

  const handleLink = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(path);
  };

  const handleSaveEdit = async (postId: number) => {
    if (!onEditPost || !editDraft.trim()) return;
    setEditSaving(true);
    try {
      await onEditPost(postId, editDraft);
      setEditingPostId(null);
      setEditDraft('');
    } finally {
      setEditSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="breadcrumbs text-xs text-base-content/65 py-0">
        <ul>
          <li>
            <a href="/" onClick={handleLink('/')}>
              {t('nav.boards')}
            </a>
          </li>
          {forum ? (
            <li>
              <a href={`/f/${forum.id}`} onClick={handleLink(`/f/${forum.id}`)}>
                {forum.name}
              </a>
            </li>
          ) : thread ? (
            <li>
              <a href={`/f/${thread.forumId}`} onClick={handleLink(`/f/${thread.forumId}`)}>
                {t('common.boardNum', { id: thread.forumId })}
              </a>
            </li>
          ) : null}
          <li className="text-base-content font-medium">
            {t('common.topicNum', { id: threadId })}
          </li>
        </ul>
      </div>

      {error && (
        <div role="alert" className="alert alert-error alert-soft">
          <span>{error}</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onRetry}>
            {t('common.retry')}
          </button>
        </div>
      )}

      {thread && thread.status === 'pending_review' && (
        <div className="alert alert-warning alert-soft border border-warning/30 py-3 px-4 flex flex-wrap items-center justify-between gap-3 text-sm">
          <span>
            <strong>{t('thread.pendingTitle')}</strong> — {t('thread.pendingDesc')}
          </span>
          {isModerator && onApproveThread && (
            <button
              type="button"
              onClick={() => void onApproveThread()}
              className="btn btn-success btn-xs shrink-0"
            >
              {t('thread.approveAndPublish')}
            </button>
          )}
        </div>
      )}

      {thread && (
        <header className="space-y-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-base-content leading-snug">
            {thread.subject}
          </h1>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-base-content/65">
            <div className="flex flex-wrap items-center gap-2">
              {thread.status === 'pending_review' && (
                <span className="badge badge-warning badge-xs font-medium">
                  {t('thread.pendingBadge')}
                </span>
              )}
              {thread.pinScope !== 'none' && (
                <span className="badge badge-primary badge-soft badge-xs font-medium">
                  {t('forum.pinned')}
                </span>
              )}
              {thread.isFeatured && (
                <span className="badge badge-warning badge-soft badge-xs font-medium">
                  {t('forum.featured')}
                </span>
              )}
              {thread.isLocked && (
                <span className="badge badge-ghost badge-xs font-medium">{t('forum.locked')}</span>
              )}
              {tags.map((tag) =>
                tag.slug ? (
                  <a
                    key={tag.id}
                    href={`/tags/${encodeURIComponent(tag.slug)}`}
                    onClick={handleLink(`/tags/${encodeURIComponent(tag.slug)}`)}
                    className="badge badge-outline badge-xs hover:badge-primary transition-colors"
                  >
                    #{tag.name}
                  </a>
                ) : (
                  <span key={tag.id} className="badge badge-outline badge-xs">
                    #{tag.name}
                  </span>
                ),
              )}
              <span>
                {thread.repliesCount} {t('common.replies')}
              </span>
              <span>·</span>
              <span>
                {thread.viewsCount} {t('common.views')}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {isModerator && onModerateThread && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void onModerateThread({
                        pinScope: thread.pinScope === 'none' ? 'forum' : 'none',
                      })
                    }
                    className="btn btn-ghost btn-xs border border-base-300"
                  >
                    {thread.pinScope === 'none' ? t('thread.pin') : t('thread.unpin')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onModerateThread({ isFeatured: !thread.isFeatured })}
                    className="btn btn-ghost btn-xs border border-base-300"
                  >
                    {thread.isFeatured ? t('thread.unfeature') : t('thread.feature')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onModerateThread({ isLocked: !thread.isLocked })}
                    className="btn btn-ghost btn-xs border border-base-300"
                  >
                    {thread.isLocked ? t('thread.unlock') : t('thread.lock')}
                  </button>
                </>
              )}

              {(isModerator || (currentUserId !== null && thread.authorId === currentUserId)) &&
                onDeleteThread &&
                (confirmDeleteThread ? (
                  <span className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={deletingThread}
                      onClick={async () => {
                        setDeletingThread(true);
                        try {
                          await onDeleteThread();
                        } finally {
                          setDeletingThread(false);
                          setConfirmDeleteThread(false);
                        }
                      }}
                      className="btn btn-error btn-xs"
                    >
                      {deletingThread ? t('common.deleting') : t('thread.confirmDelete')}
                    </button>
                    <button
                      type="button"
                      disabled={deletingThread}
                      onClick={() => setConfirmDeleteThread(false)}
                      className="btn btn-ghost btn-xs border border-base-300"
                    >
                      {t('common.cancel')}
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteThread(true)}
                    className="btn btn-ghost btn-xs border border-error/40 text-error hover:bg-error/10"
                  >
                    {t('common.delete')}
                  </button>
                ))}

              {canInteract && (
                <button
                  type="button"
                  aria-pressed={bookmarked}
                  onClick={onToggleBookmark}
                  className={`btn btn-xs gap-1.5 ${
                    bookmarked ? 'btn-primary btn-soft' : 'btn-ghost border border-base-300'
                  }`}
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill={bookmarked ? 'currentColor' : 'none'}
                    stroke="currentColor"
                    strokeWidth="2"
                    className="w-3.5 h-3.5"
                  >
                    <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                  </svg>
                  {bookmarked ? t('thread.bookmarked') : t('thread.bookmark')}
                </button>
              )}
            </div>
          </div>
        </header>
      )}

      {renderSlot('thread.above_posts')}

      {loading && posts.length === 0 ? (
        <div className="space-y-4">
          {[1, 2].map((n) => (
            <div key={n} className="card bg-base-100 border border-base-300 p-5 space-y-3">
              <div className="skeleton h-5 w-40" />
              <div className="skeleton h-20 w-full" />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {posts.map(({ post, html }) => {
            const isLiked = likedPostIds.has(post.id);
            const author = post.author;
            const authorLabel =
              author?.displayName ??
              author?.username ??
              (post.authorId !== null
                ? `${t('common.member')} #${post.authorId}`
                : t('common.guest'));
            const monogram = authorLabel.slice(0, 1).toUpperCase();
            const roleBadge = author?.roleSlugs.includes('admin')
              ? t('common.admin')
              : author?.roleSlugs.includes('moderator') ||
                  author?.roleSlugs.includes('super_moderator')
                ? t('common.mod')
                : null;
            const canModify =
              isModerator || (currentUserId !== null && post.authorId === currentUserId);
            const isEditing = editingPostId === post.id;

            return (
              <article
                key={post.id}
                id={`post-${post.id}`}
                className="card bg-base-100 border border-base-300"
              >
                <div className="px-5 py-3.5 border-b border-base-200 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {author?.avatarUrl ? (
                      <img
                        src={author.avatarUrl}
                        alt={authorLabel}
                        className="w-8 h-8 rounded-full object-cover border border-base-300 shrink-0"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="w-8 h-8 rounded-full bg-primary/15 text-primary inline-flex items-center justify-center text-xs font-semibold shrink-0"
                      >
                        {monogram}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {author?.username ? (
                          <a
                            href={`/u/${encodeURIComponent(author.username)}`}
                            onClick={handleLink(`/u/${encodeURIComponent(author.username)}`)}
                            className="text-sm font-semibold text-base-content hover:text-primary truncate"
                          >
                            {authorLabel}
                          </a>
                        ) : (
                          <span className="text-sm font-semibold text-base-content truncate">
                            {authorLabel}
                          </span>
                        )}
                        {roleBadge && (
                          <span className="badge badge-primary badge-soft badge-xs font-medium">
                            {roleBadge}
                          </span>
                        )}
                      </div>
                      <TimeLabel
                        iso={post.createdAt}
                        className="text-xs text-base-content/55 block"
                      />
                    </div>
                  </div>
                  <a
                    href={`#post-${post.id}`}
                    className="text-xs font-mono text-base-content/50 hover:text-primary"
                  >
                    #{post.position}
                  </a>
                </div>

                <div className="px-5 py-4 space-y-3">
                  {isEditing ? (
                    <div className="space-y-2.5">
                      <textarea
                        rows={5}
                        value={editDraft}
                        disabled={editSaving}
                        onChange={(e) => setEditDraft(e.target.value)}
                        aria-label={t('thread.editContentAria')}
                        className="textarea textarea-bordered w-full font-mono text-sm"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={editSaving}
                          onClick={() => {
                            setEditingPostId(null);
                            setEditDraft('');
                          }}
                          className="btn btn-ghost btn-xs"
                        >
                          {t('common.cancel')}
                        </button>
                        <button
                          type="button"
                          disabled={editSaving || !editDraft.trim()}
                          onClick={() => void handleSaveEdit(post.id)}
                          className="btn btn-primary btn-xs"
                        >
                          {editSaving ? t('common.saving') : t('common.save')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div
                        className="mr-prose"
                        // biome-ignore lint/security/noDangerouslySetInnerHtml: server-rendered XSS-safe AST HTML
                        dangerouslySetInnerHTML={{ __html: html }}
                      />
                      {author?.signatureRaw && (
                        <div className="pt-3 border-t border-base-200 text-xs text-base-content/55">
                          {author.signatureRaw}
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="px-5 py-2.5 border-t border-base-200 flex items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canInteract && (
                      <button
                        type="button"
                        aria-pressed={isLiked}
                        onClick={() => onToggleReaction(post.id, 'like')}
                        className={`btn btn-xs gap-1.5 ${
                          isLiked ? 'btn-primary btn-soft' : 'btn-ghost'
                        }`}
                      >
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 24 24"
                          fill={isLiked ? 'currentColor' : 'none'}
                          stroke="currentColor"
                          strokeWidth="2"
                          className="w-3.5 h-3.5"
                        >
                          <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3" />
                        </svg>
                        {isLiked ? t('thread.liked') : t('thread.like')}
                      </button>
                    )}

                    {canInteract && !thread?.isLocked && onSubmitReply && (
                      <button
                        type="button"
                        onClick={() => {
                          const excerpt = post.contentRaw.trim().slice(0, 180).replace(/\n/g, ' ');
                          setQuoteSeed((prev) => ({
                            key: prev.key + 1,
                            text: `> **${authorLabel}** (#${post.position}): ${excerpt}\n\n`,
                          }));
                        }}
                        className="btn btn-ghost btn-xs"
                      >
                        {t('thread.quote')}
                      </button>
                    )}

                    {canModify && onEditPost && !isEditing && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPostId(post.id);
                          setEditDraft(post.contentRaw);
                        }}
                        className="btn btn-ghost btn-xs"
                      >
                        {t('common.edit')}
                      </button>
                    )}

                    {canInteract && onReportPost && reportingPostId !== post.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setReportingPostId(post.id);
                          setReportReason('');
                        }}
                        className="btn btn-ghost btn-xs text-base-content/60"
                      >
                        {t('thread.report')}
                      </button>
                    )}

                    {canModify && onDeletePost && !post.isFirst && (
                      <button
                        type="button"
                        onClick={() => void onDeletePost(post.id)}
                        className="btn btn-ghost btn-xs text-error"
                      >
                        {t('common.delete')}
                      </button>
                    )}
                  </div>
                  <div>{renderSlot('thread.below_post')}</div>
                </div>

                {reportingPostId === post.id && onReportPost && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (reportReason.trim().length < 3) return;
                      setReportSubmitting(true);
                      try {
                        await onReportPost(post.id, reportReason.trim());
                        setReportingPostId(null);
                        setReportReason('');
                      } finally {
                        setReportSubmitting(false);
                      }
                    }}
                    className="px-5 py-3 border-t border-base-200 bg-base-200/40 flex flex-wrap items-center gap-2"
                  >
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={1000}
                      disabled={reportSubmitting}
                      value={reportReason}
                      onChange={(e) => setReportReason(e.target.value)}
                      placeholder={t('thread.reportPlaceholder')}
                      className="input input-bordered input-xs flex-1 min-w-52"
                    />
                    <button
                      type="submit"
                      disabled={reportSubmitting || reportReason.trim().length < 3}
                      className="btn btn-warning btn-xs"
                    >
                      {reportSubmitting ? t('common.sending') : t('thread.submitReport')}
                    </button>
                    <button
                      type="button"
                      disabled={reportSubmitting}
                      onClick={() => setReportingPostId(null)}
                      className="btn btn-ghost btn-xs"
                    >
                      {t('common.cancel')}
                    </button>
                  </form>
                )}
              </article>
            );
          })}
        </div>
      )}

      <Pagination pagination={pagination} onPageChange={onPageChange} />

      {thread?.isLocked ? (
        <div className="card bg-base-100 border border-base-300 px-5 py-4 text-sm text-base-content/60">
          {t('thread.lockedNotice')}
        </div>
      ) : canInteract && thread && onSubmitReply && onPreviewContent ? (
        <section className="space-y-3 pt-2">
          <h2 className="text-base font-semibold tracking-tight">{t('thread.reply')}</h2>
          <Composer
            key={quoteSeed.key}
            mode="reply"
            initialContent={quoteSeed.text}
            submitting={replySubmitting}
            error={replyError}
            onSubmit={(input) =>
              onSubmitReply({
                contentRaw: input.contentRaw,
                contentFormat: input.contentFormat,
              })
            }
            onPreview={onPreviewContent}
            {...(onConvertBbcode ? { onConvertBbcode } : {})}
            {...(onUploadAttachment ? { onUploadAttachment } : {})}
            {...(onDeleteAttachment ? { onDeleteAttachment } : {})}
            renderSlot={renderSlot}
          />
        </section>
      ) : null}
    </div>
  );
}
