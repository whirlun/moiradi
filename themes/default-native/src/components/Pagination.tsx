import type { ThemePagination } from '@moiradi/theme-sdk';
import { useI18n } from '../i18n.js';

export interface PaginationProps {
  readonly pagination: ThemePagination;
  readonly onPageChange: (page: number) => void;
}

type PageToken = number | 'ellipsis-start' | 'ellipsis-end';

function buildPageList(current: number, totalPages: number): readonly PageToken[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: PageToken[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);

  if (start > 2) pages.push('ellipsis-start');
  for (let p = start; p <= end; p++) {
    pages.push(p);
  }
  if (end < totalPages - 1) pages.push('ellipsis-end');
  pages.push(totalPages);
  return pages;
}

export function Pagination({ pagination, onPageChange }: PaginationProps) {
  const { t } = useI18n();
  const totalPages = Math.max(1, Math.ceil(pagination.total / Math.max(1, pagination.pageSize)));
  if (totalPages <= 1) {
    return null;
  }

  const pages = buildPageList(pagination.page, totalPages);

  return (
    <nav className="flex justify-center pt-4" aria-label={t('nav.pagination')}>
      <div className="join">
        <button
          type="button"
          className="join-item btn btn-sm btn-ghost border border-base-300"
          disabled={pagination.page <= 1}
          onClick={() => onPageChange(pagination.page - 1)}
        >
          {t('common.previous')}
        </button>
        {pages.map((entry) =>
          typeof entry !== 'number' ? (
            <button
              key={entry}
              type="button"
              className="join-item btn btn-sm btn-disabled border border-base-300"
              disabled
            >
              …
            </button>
          ) : (
            <button
              key={entry}
              type="button"
              aria-current={entry === pagination.page ? 'page' : undefined}
              className={`join-item btn btn-sm border border-base-300 ${
                entry === pagination.page ? 'btn-primary' : 'btn-ghost'
              }`}
              onClick={() => onPageChange(entry)}
            >
              {entry}
            </button>
          ),
        )}
        <button
          type="button"
          className="join-item btn btn-sm btn-ghost border border-base-300"
          disabled={pagination.page >= totalPages}
          onClick={() => onPageChange(pagination.page + 1)}
        >
          {t('common.next')}
        </button>
      </div>
    </nav>
  );
}
