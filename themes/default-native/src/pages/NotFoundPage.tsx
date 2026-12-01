import type { NotFoundPageProps } from '@moiradi/theme-sdk';
import { useI18n } from '../i18n.js';

export function NotFoundPage({ path, onNavigate }: NotFoundPageProps) {
  const { t } = useI18n();
  return (
    <div className="card bg-base-100 border border-base-300 p-10 text-center max-w-md mx-auto my-8 space-y-4">
      <div className="text-4xl font-bold text-base-content/30">404</div>
      <h1 className="text-lg font-semibold">404</h1>
      <p className="text-sm text-base-content/65 break-all">{path}</p>
      <div>
        <a
          href="/"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            onNavigate('/');
          }}
          className="btn btn-primary btn-sm"
        >
          {t('common.backToForum')}
        </a>
      </div>
    </div>
  );
}
