import type { ForumPageProps } from '@moiradi/theme-sdk';
import type { ReactNode } from 'react';
import { Pagination } from '../components/Pagination.js';
import { TimeLabel } from '../components/TimeLabel.js';
import { useI18n } from '../i18n.js';

export function ForumPage({
  forumId,
  forum,
  parentForum,
  threads,
  pagination,
  loading,
  error,
  canCreateThread,
  onNavigate,
  onPageChange,
  onRetry,
  renderSlot,
}: ForumPageProps<ReactNode>) {
  const { t } = useI18n();
  const handleLink = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <div className="space-y-5">
      {renderSlot('forum.top')}

      <div className="breadcrumbs text-xs text-base-content/65 py-0">
        <ul>
          <li>
            <a href="/" onClick={handleLink('/')}>
              {t('nav.boards')}
            </a>
          </li>
          {parentForum && (
            <li>
              {parentForum.isCategory ? (
                parentForum.name
              ) : (
                <a href={`/f/${parentForum.id}`} onClick={handleLink(`/f/${parentForum.id}`)}>
                  {parentForum.name}
                </a>
              )}
            </li>
          )}
          <li className="text-base-content font-medium">{forum?.name ?? `Board #${forumId}`}</li>
        </ul>
      </div>

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight truncate">
            {forum?.name ?? `Board #${forumId}`}
          </h1>
          {forum?.description && (
            <p className="text-sm text-base-content/65 mt-1">{forum.description}</p>
          )}
        </div>

        {canCreateThread && (
          <a
            href={`/f/${forumId}/new`}
            onClick={handleLink(`/f/${forumId}/new`)}
            className="btn btn-primary btn-sm shrink-0"
          >
            {t('forum.newTopic')}
          </a>
        )}
      </div>

      {forum && forum.children.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {forum.children.map((sub) => (
            <a
              key={sub.id}
              href={`/f/${sub.id}`}
              onClick={handleLink(`/f/${sub.id}`)}
              className="btn btn-sm btn-ghost bg-base-100 border border-base-300 font-medium"
            >
              {sub.name}
              <span className="badge badge-ghost badge-xs">{sub.threadsCount}</span>
            </a>
          ))}
        </div>
      )}

      {error && (
        <div role="alert" className="alert alert-error alert-soft">
          <span>{error}</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onRetry}>
            {t('common.retry')}
          </button>
        </div>
      )}

      {loading && threads.length === 0 ? (
        <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="skeleton h-12 w-full" />
          ))}
        </div>
      ) : threads.length === 0 && !error ? (
        <div className="card bg-base-100 border border-base-300 p-10 text-center space-y-3">
          <p className="text-base-content/65 text-sm">{t('forum.boardEmpty')}</p>
          {canCreateThread && (
            <div>
              <a
                href={`/f/${forumId}/new`}
                onClick={handleLink(`/f/${forumId}/new`)}
                className="btn btn-primary btn-sm"
              >
                {t('forum.startFirstTopic')}
              </a>
            </div>
          )}
        </div>
      ) : (
        <div className="card bg-base-100 border border-base-300 overflow-hidden">
          <div className="divide-y divide-base-200">
            {threads.map((thread) => (
              <a
                key={thread.id}
                href={`/t/${thread.id}`}
                onClick={handleLink(`/t/${thread.id}`)}
                className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-base-200/60 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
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
                      <span className="badge badge-ghost badge-xs font-medium">
                        {t('forum.locked')}
                      </span>
                    )}
                    <span className="font-medium text-[0.95rem] text-base-content truncate">
                      {thread.subject}
                    </span>
                  </div>
                  <div className="text-xs text-base-content/55 mt-1 flex items-center gap-3">
                    <span>
                      {thread.author?.displayName ??
                        thread.author?.username ??
                        (thread.authorId !== null
                          ? `${t('common.member')} #${thread.authorId}`
                          : t('common.guest'))}
                    </span>
                    <span className="sm:hidden">
                      {thread.repliesCount} {t('common.replies')} · {thread.viewsCount}{' '}
                      {t('common.views')}
                    </span>
                    <TimeLabel iso={thread.lastPostAt} className="sm:hidden" />
                  </div>
                </div>

                <div className="hidden sm:flex items-center gap-6 shrink-0 text-right">
                  <div className="w-14">
                    <div className="text-sm font-medium tabular-nums">{thread.repliesCount}</div>
                    <div className="text-xs text-base-content/55">{t('common.repliesLabel')}</div>
                  </div>
                  <div className="w-14">
                    <div className="text-sm font-medium tabular-nums">{thread.viewsCount}</div>
                    <div className="text-xs text-base-content/55">{t('common.viewsLabel')}</div>
                  </div>
                  <div className="w-20 text-xs text-base-content/60">
                    <TimeLabel iso={thread.lastPostAt} />
                  </div>
                </div>
              </a>
            ))}
          </div>
        </div>
      )}

      <Pagination pagination={pagination} onPageChange={onPageChange} />
    </div>
  );
}
