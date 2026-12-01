import type { SearchPageProps } from '@moiradi/theme-sdk';
import { useState } from 'react';
import { Pagination } from '../components/Pagination.js';
import { TimeLabel } from '../components/TimeLabel.js';
import { useI18n } from '../i18n.js';

export function SearchPage({
  query,
  items,
  pagination,
  loading,
  error,
  onSearch,
  onPageChange,
  onNavigate,
}: SearchPageProps) {
  const { t } = useI18n();
  const [draftQuery, setDraftQuery] = useState<string | null>(null);
  const inputValue = draftQuery ?? query;

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed) return;
    setDraftQuery(null);
    onSearch(trimmed);
  };

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold tracking-tight">{t('search.title')}</h1>

      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <input
          type="search"
          value={inputValue}
          onChange={(e) => setDraftQuery(e.target.value)}
          placeholder={t('search.placeholder')}
          aria-label={t('search.ariaLabel')}
          className="input input-bordered input-sm flex-1 bg-base-100"
        />
        <button
          type="submit"
          disabled={!inputValue.trim() || loading}
          className="btn btn-primary btn-sm"
        >
          {t('common.search')}
        </button>
      </form>

      {error && (
        <div role="alert" className="alert alert-error alert-soft py-2.5 text-sm">
          <span>{error}</span>
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
          <div className="skeleton h-12 w-full" />
          <div className="skeleton h-12 w-full" />
        </div>
      ) : query && items.length === 0 && !error ? (
        <div className="card bg-base-100 border border-base-300 p-10 text-center text-sm text-base-content/60">
          {t('search.noResultsFor', { query })}
        </div>
      ) : items.length > 0 ? (
        <div className="card bg-base-100 border border-base-300 overflow-hidden">
          <div className="divide-y divide-base-200">
            {items.map((hit) => (
              <a
                key={hit.threadId}
                href={`/t/${hit.threadId}`}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  onNavigate(`/t/${hit.threadId}`);
                }}
                className="block px-5 py-4 hover:bg-base-200/60 transition-colors space-y-1"
              >
                <div className="font-semibold text-[0.95rem] text-base-content">{hit.subject}</div>
                {hit.snippet && (
                  <p className="text-sm text-base-content/70 line-clamp-2">{hit.snippet}</p>
                )}
                <div className="text-xs text-base-content/55 flex items-center gap-2 pt-0.5">
                  <span>
                    {hit.repliesCount} {t('common.replies')}
                  </span>
                  <span>·</span>
                  <span>
                    {hit.viewsCount} {t('common.views')}
                  </span>
                  <span>·</span>
                  <TimeLabel iso={hit.lastPostAt} />
                </div>
              </a>
            ))}
          </div>
        </div>
      ) : null}

      <Pagination pagination={pagination} onPageChange={onPageChange} />
    </div>
  );
}
