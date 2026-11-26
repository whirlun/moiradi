import type { ThreadPageProps } from '@moiradi/theme-sdk';
import type { ReactNode } from 'react';
import { Composer } from '../components/Composer.js';
import { Pagination } from '../components/Pagination.js';
import { TimeLabel } from '../components/TimeLabel.js';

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
  replySubmitting = false,
  replyError = null,
  onNavigate,
  onPageChange,
  onToggleBookmark,
  onToggleReaction,
  onSubmitReply,
  onPreviewContent,
  onConvertBbcode,
  onUploadAttachment,
  onDeleteAttachment,
  onRetry,
  renderSlot,
}: ThreadPageProps<ReactNode>) {
  const handleLink = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <div className="space-y-5">
      <div className="breadcrumbs text-xs text-base-content/65 py-0">
        <ul>
          <li>
            <a href="/" onClick={handleLink('/')}>
              Boards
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
                Board #{thread.forumId}
              </a>
            </li>
          ) : null}
          <li className="text-base-content font-medium">Topic #{threadId}</li>
        </ul>
      </div>

      {error && (
        <div role="alert" className="alert alert-error alert-soft">
          <span>{error}</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onRetry}>
            Retry
          </button>
        </div>
      )}

      {thread && (
        <header className="space-y-2.5">
          {/* Full-width title — actions live in the metadata strip below so the title never wraps unnecessarily */}
          <h1 className="text-2xl font-bold tracking-tight text-base-content leading-snug">
            {thread.subject}
          </h1>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-base-content/65">
            <div className="flex flex-wrap items-center gap-2">
              {thread.pinScope !== 'none' && (
                <span className="badge badge-primary badge-soft badge-xs font-medium">Pinned</span>
              )}
              {thread.isFeatured && (
                <span className="badge badge-warning badge-soft badge-xs font-medium">
                  Featured
                </span>
              )}
              {thread.isLocked && (
                <span className="badge badge-ghost badge-xs font-medium">Locked</span>
              )}
              {tags.map((tag) => (
                <span key={tag.id} className="badge badge-outline badge-xs">
                  {tag.name}
                </span>
              ))}
              <span>{thread.repliesCount} replies</span>
              <span>·</span>
              <span>{thread.viewsCount} views</span>
            </div>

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
                {bookmarked ? 'Bookmarked' : 'Bookmark'}
              </button>
            )}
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
            const authorLabel = post.authorId !== null ? `Member #${post.authorId}` : 'Guest';
            const monogram = post.authorId !== null ? 'M' : 'G';
            return (
              <article
                key={post.id}
                id={`post-${post.id}`}
                className="card bg-base-100 border border-base-300"
              >
                <div className="px-5 py-3.5 border-b border-base-200 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      aria-hidden="true"
                      className="w-8 h-8 rounded-full bg-primary/15 text-primary inline-flex items-center justify-center text-xs font-semibold shrink-0"
                    >
                      {monogram}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-base-content truncate">
                        {authorLabel}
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

                <div className="px-5 py-4">
                  <div
                    className="mr-prose"
                    // biome-ignore lint/security/noDangerouslySetInnerHtml: server-rendered XSS-safe AST HTML
                    dangerouslySetInnerHTML={{ __html: html }}
                  />
                </div>

                <div className="px-5 py-2.5 border-t border-base-200 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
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
                        {isLiked ? 'Liked' : 'Like'}
                      </button>
                    )}
                  </div>
                  <div>{renderSlot('thread.below_post')}</div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Pagination pagination={pagination} onPageChange={onPageChange} />

      {thread?.isLocked ? (
        <div className="card bg-base-100 border border-base-300 px-5 py-4 text-sm text-base-content/60">
          This topic is locked.
        </div>
      ) : canInteract && thread && onSubmitReply && onPreviewContent ? (
        <section className="space-y-3 pt-2">
          <h2 className="text-base font-semibold tracking-tight">Reply</h2>
          <Composer
            mode="reply"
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
