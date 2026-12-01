import type { GuidePageProps } from '@moiradi/theme-sdk';
import { Pagination } from '../components/Pagination.js';
import { TimeLabel } from '../components/TimeLabel.js';
import { useI18n } from '../i18n.js';

export function GuidePage({
  tab,
  threads,
  pagination,
  loading,
  error,
  onTabChange,
  onPageChange,
  onNavigate,
}: GuidePageProps) {
  const { t } = useI18n();
  const handleLink = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold tracking-tight">{t('guide.title')}</h1>
        <div className="join" role="tablist" aria-label={t('guide.feedFilter')}>
          {(
            [
              { id: 'latest', label: t('guide.latest') },
              { id: 'hot', label: t('guide.hot') },
              { id: 'featured', label: t('guide.featured') },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => onTabChange(item.id)}
              className={`join-item btn btn-xs ${
                tab === item.id ? 'btn-neutral' : 'btn-ghost border border-base-300'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="alert alert-error alert-soft py-2.5 text-sm">
          <span>{error}</span>
        </div>
      )}

      {loading && threads.length === 0 ? (
        <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
          <div className="skeleton h-12 w-full" />
          <div className="skeleton h-12 w-full" />
        </div>
      ) : threads.length === 0 ? (
        <div className="card bg-base-100 border border-base-300 p-10 text-center text-sm text-base-content/60">
          {t('guide.empty')}
        </div>
      ) : (
        <div className="card bg-base-100 border border-base-300 overflow-hidden">
          <div className="divide-y divide-base-200">
            {threads.map((thread) => {
              const authorLabel =
                thread.author?.displayName ??
                thread.author?.username ??
                (thread.authorId !== null
                  ? `${t('common.member')} #${thread.authorId}`
                  : t('common.guest'));
              return (
                <a
                  key={thread.id}
                  href={`/t/${thread.id}`}
                  onClick={handleLink(`/t/${thread.id}`)}
                  className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-base-200/60 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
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
                    <div className="text-xs text-base-content/55 mt-1 flex items-center gap-2">
                      <span>{authorLabel}</span>
                      <span>·</span>
                      <TimeLabel iso={thread.lastPostAt} />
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
                  </div>
                </a>
              );
            })}
          </div>
        </div>
      )}

      <Pagination pagination={pagination} onPageChange={onPageChange} />
    </div>
  );
}
