import type { TagPageProps } from '@moiradi/theme-sdk';
import { Pagination } from '../components/Pagination.js';
import { TimeLabel } from '../components/TimeLabel.js';
import { useI18n } from '../i18n.js';

export function TagPage({
  slug,
  tag,
  allTags = [],
  threads,
  pagination,
  loading,
  error,
  onPageChange,
  onNavigate,
}: TagPageProps) {
  const { t } = useI18n();
  const handleLink = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(path);
  };

  if (!slug) {
    return (
      <div className="space-y-5">
        <div className="breadcrumbs text-xs text-base-content/65 py-0">
          <ul>
            <li>
              <a href="/" onClick={handleLink('/')}>
                {t('nav.boards')}
              </a>
            </li>
            <li className="text-base-content/90 font-medium">{t('tags.title')}</li>
          </ul>
        </div>

        <header className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-bold tracking-tight">{t('tags.title')}</h1>
          <span className="text-xs text-base-content/60">{allTags.length}</span>
        </header>

        {error && (
          <div role="alert" className="alert alert-error alert-soft text-sm">
            <span>{error}</span>
          </div>
        )}

        {loading && allTags.length === 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="card bg-base-100 border border-base-300 p-4">
                <div className="skeleton h-5 w-24" />
              </div>
            ))}
          </div>
        ) : allTags.length === 0 ? (
          <div className="card bg-base-100 border border-base-300 p-10 text-center text-sm text-base-content/60">
            {t('tags.empty')}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {allTags.map((item) => {
              const target = `/tags/${encodeURIComponent(item.slug ?? String(item.id))}`;
              return (
                <a
                  key={item.id}
                  href={target}
                  onClick={handleLink(target)}
                  className="card bg-base-100 border border-base-300 hover:border-primary/50 hover:bg-base-200/40 transition-colors p-4 flex flex-row flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-full shrink-0 bg-primary"
                      style={item.color ? { backgroundColor: item.color } : undefined}
                    />
                    <span className="font-semibold text-sm break-words">#{item.name}</span>
                  </div>
                  <span className="text-xs text-base-content/50 font-mono shrink-0">
                    /{item.slug ?? item.id}
                  </span>
                </a>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="breadcrumbs text-xs text-base-content/65 py-0">
        <ul>
          <li>
            <a href="/" onClick={handleLink('/')}>
              {t('nav.boards')}
            </a>
          </li>
          <li>
            <a href="/tags" onClick={handleLink('/tags')}>
              {t('nav.tags')}
            </a>
          </li>
          <li className="text-base-content/90 font-medium">#{tag?.name ?? slug}</li>
        </ul>
      </div>

      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            className="badge badge-outline badge-md font-semibold"
            style={tag?.color ? { borderColor: tag.color, color: tag.color } : undefined}
          >
            #{tag?.name ?? slug}
          </span>
          <span className="text-xs text-base-content/60">
            {pagination.total} {t('common.topics')}
          </span>
        </div>
      </header>

      {error && (
        <div role="alert" className="alert alert-error alert-soft text-sm">
          <span>{error}</span>
        </div>
      )}

      {loading && threads.length === 0 ? (
        <div className="space-y-2.5">
          {[1, 2, 3].map((n) => (
            <div key={n} className="card bg-base-100 border border-base-300 p-4">
              <div className="skeleton h-4 w-2/3" />
            </div>
          ))}
        </div>
      ) : threads.length === 0 ? (
        <div className="card bg-base-100 border border-base-300 p-10 text-center space-y-2">
          <p className="text-sm text-base-content/70">{t('tags.noTopics')}</p>
          <div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('/')}>
              {t('common.backToBoards')}
            </button>
          </div>
        </div>
      ) : (
        <div className="card bg-base-100 border border-base-300 divide-y divide-base-200">
          {threads.map((thread) => {
            const authorName =
              thread.author?.displayName ??
              thread.author?.username ??
              (thread.authorId !== null
                ? `${t('common.member')} #${thread.authorId}`
                : t('common.guest'));
            return (
              <div
                key={thread.id}
                className="px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-base-200/40 transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    {thread.pinScope !== 'none' && (
                      <span className="badge badge-primary badge-soft badge-xs">
                        {t('forum.pinned')}
                      </span>
                    )}
                    {thread.isFeatured && (
                      <span className="badge badge-warning badge-soft badge-xs">
                        {t('forum.featured')}
                      </span>
                    )}
                    <a
                      href={`/t/${thread.id}`}
                      onClick={handleLink(`/t/${thread.id}`)}
                      className="text-sm font-semibold text-base-content hover:text-primary truncate"
                    >
                      {thread.subject}
                    </a>
                  </div>
                  <div className="text-xs text-base-content/60">
                    {authorName} · <TimeLabel iso={thread.lastPostAt} />
                  </div>
                </div>
                <div className="flex items-center gap-5 shrink-0 text-xs text-base-content/60 tabular-nums">
                  <div className="text-right">
                    <div className="font-semibold text-base-content">{thread.repliesCount}</div>
                    <div>{t('common.repliesLabel')}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-semibold text-base-content">{thread.viewsCount}</div>
                    <div>{t('common.viewsLabel')}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Pagination pagination={pagination} onPageChange={onPageChange} />
    </div>
  );
}
