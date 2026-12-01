import type { HomePageProps, ThemeForumNode } from '@moiradi/theme-sdk';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n.js';

function BoardRow({
  board,
  onNavigate,
}: {
  readonly board: ThemeForumNode;
  readonly onNavigate: (path: string) => void;
}) {
  const { t } = useI18n();
  return (
    <a
      href={`/f/${board.id}`}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onNavigate(`/f/${board.id}`);
      }}
      className="flex items-center justify-between gap-4 px-5 py-4 hover:bg-base-200/60 transition-colors"
    >
      <div className="flex items-start gap-3.5 min-w-0">
        <div
          aria-hidden="true"
          className="w-10 h-10 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            className="w-5 h-5"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
        </div>

        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-semibold text-[0.95rem] text-base-content truncate">
              {board.name}
            </h3>
            {board.todayPostsCount > 0 && (
              <span className="badge badge-primary badge-soft badge-xs font-medium">
                +{board.todayPostsCount} {t('common.today')}
              </span>
            )}
          </div>
          {board.description && (
            <p className="text-sm text-base-content/65 line-clamp-1 mt-0.5">{board.description}</p>
          )}
        </div>
      </div>

      <div className="hidden sm:flex items-center gap-6 shrink-0 text-right">
        <div className="w-16">
          <div className="text-sm font-semibold tabular-nums">{board.threadsCount}</div>
          <div className="text-xs text-base-content/55">{t('common.topics')}</div>
        </div>
        <div className="w-16">
          <div className="text-sm font-semibold tabular-nums">{board.postsCount}</div>
          <div className="text-xs text-base-content/55">{t('common.posts')}</div>
        </div>
      </div>
    </a>
  );
}

export function HomePage({
  forums,
  announcements = [],
  loading,
  error,
  onNavigate,
  onRetry,
  renderSlot,
}: HomePageProps<ReactNode>) {
  const { t } = useI18n();
  const categories = forums.filter((f) => f.isCategory);
  const standaloneBoards = forums.filter((f) => !f.isCategory);

  return (
    <div className="space-y-6">
      {renderSlot('forum.top')}

      {announcements.length > 0 && (
        <div className="space-y-2">
          {announcements.map((a) => (
            <div
              key={a.id}
              className="alert alert-info alert-soft border border-info/20 py-2.5 px-4 text-sm flex items-start gap-2"
            >
              <span className="badge badge-info badge-xs mt-0.5 shrink-0">
                {t('common.notice')}
              </span>
              <div className="min-w-0">
                <span className="font-semibold">{a.title}</span>
                {a.content && <span className="text-base-content/80"> — {a.content}</span>}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold tracking-tight">{t('home.title')}</h1>
      </div>

      {error && (
        <div role="alert" className="alert alert-error alert-soft">
          <span>{error}</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onRetry}>
            {t('common.retry')}
          </button>
        </div>
      )}

      {loading && forums.length === 0 ? (
        <div className="space-y-4">
          {[1, 2].map((n) => (
            <div key={n} className="card bg-base-100 border border-base-300 p-5 space-y-3">
              <div className="skeleton h-4 w-36" />
              <div className="skeleton h-12 w-full" />
              <div className="skeleton h-12 w-full" />
            </div>
          ))}
        </div>
      ) : forums.length === 0 && !error ? (
        <div className="card bg-base-100 border border-base-300 p-10 text-center text-base-content/60">
          {t('home.empty')}
        </div>
      ) : (
        <div className="space-y-5">
          {standaloneBoards.length > 0 && (
            <section className="card bg-base-100 border border-base-300 overflow-hidden">
              <div className="divide-y divide-base-200">
                {standaloneBoards.map((board) => (
                  <BoardRow key={board.id} board={board} onNavigate={onNavigate} />
                ))}
              </div>
            </section>
          )}

          {categories.map((category) => (
            <section
              key={category.id}
              className="card bg-base-100 border border-base-300 overflow-hidden"
            >
              <div className="px-5 py-3 bg-base-200/50 border-b border-base-300 flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-base-content/65">
                  {category.name}
                </h2>
              </div>
              {category.children.length > 0 ? (
                <div className="divide-y divide-base-200">
                  {category.children.map((board) => (
                    <BoardRow key={board.id} board={board} onNavigate={onNavigate} />
                  ))}
                </div>
              ) : (
                <div className="px-5 py-6 text-sm text-base-content/55">
                  {t('home.categoryEmpty')}
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
