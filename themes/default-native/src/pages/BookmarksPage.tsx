import type { BookmarksPageProps } from '@moiradi/theme-sdk';
import { Pagination } from '../components/Pagination.js';
import { TimeLabel } from '../components/TimeLabel.js';
import { useI18n } from '../i18n.js';

export function BookmarksPage({
  authenticated,
  threads,
  pagination,
  loading,
  error,
  onRemoveBookmark,
  onPageChange,
  onNavigate,
}: BookmarksPageProps) {
  const { t } = useI18n();
  if (!authenticated) {
    return (
      <div className="card bg-base-100 border border-base-300 p-8 text-center space-y-3">
        <p className="text-sm text-base-content/70">{t('bookmarks.empty')}</p>
        <div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onNavigate('/login')}
          >
            {t('common.signIn')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold tracking-tight">{t('bookmarks.title')}</h1>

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
          {t('bookmarks.empty')}
        </div>
      ) : (
        <div className="card bg-base-100 border border-base-300 overflow-hidden">
          <div className="divide-y divide-base-200">
            {threads.map((thread) => (
              <div
                key={thread.id}
                className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-base-200/40"
              >
                <a
                  href={`/t/${thread.id}`}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    onNavigate(`/t/${thread.id}`);
                  }}
                  className="min-w-0 flex-1"
                >
                  <div className="font-medium text-[0.95rem] text-base-content truncate">
                    {thread.subject}
                  </div>
                  <div className="text-xs text-base-content/55 mt-0.5 flex items-center gap-2">
                    <span>
                      {thread.repliesCount} {t('common.replies')}
                    </span>
                    <span>·</span>
                    <TimeLabel iso={thread.lastPostAt} />
                  </div>
                </a>
                <button
                  type="button"
                  onClick={() => void onRemoveBookmark(thread.id)}
                  className="btn btn-ghost btn-xs shrink-0"
                >
                  {t('common.remove')}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <Pagination pagination={pagination} onPageChange={onPageChange} />
    </div>
  );
}
