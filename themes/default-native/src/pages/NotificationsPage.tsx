import type { NotificationsPageProps } from '@moiradi/theme-sdk';
import { Pagination } from '../components/Pagination.js';
import { TimeLabel } from '../components/TimeLabel.js';
import { useI18n } from '../i18n.js';

export function NotificationsPage({
  authenticated,
  items,
  unreadCount,
  unreadOnly,
  pagination,
  loading,
  error,
  onToggleUnreadOnly,
  onMarkRead,
  onMarkAllRead,
  onPageChange,
  onRetry,
  onNavigate,
}: NotificationsPageProps) {
  const { t } = useI18n();
  if (!authenticated) {
    return (
      <div className="card bg-base-100 border border-base-300 p-8 text-center space-y-3">
        <p className="text-sm text-base-content/70">{t('notifications.empty')}</p>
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h1 className="text-xl font-bold tracking-tight">{t('notifications.title')}</h1>
          {unreadCount > 0 && (
            <span className="badge badge-primary badge-soft badge-sm">
              {t('notifications.unreadCount', { count: unreadCount })}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="join">
            <button
              type="button"
              onClick={() => onToggleUnreadOnly(false)}
              className={`join-item btn btn-xs ${!unreadOnly ? 'btn-neutral' : 'btn-ghost border border-base-300'}`}
            >
              {t('common.all')}
            </button>
            <button
              type="button"
              onClick={() => onToggleUnreadOnly(true)}
              className={`join-item btn btn-xs ${unreadOnly ? 'btn-neutral' : 'btn-ghost border border-base-300'}`}
            >
              {t('notifications.unreadOnly')}
            </button>
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="btn btn-ghost btn-xs border border-base-300"
            >
              {t('notifications.markAllRead')}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="alert alert-error alert-soft">
          <span>{error}</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onRetry}>
            Retry
          </button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="skeleton h-14 w-full" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="card bg-base-100 border border-base-300 p-10 text-center text-sm text-base-content/60">
          {unreadOnly ? 'No unread notifications.' : 'No notifications yet.'}
        </div>
      ) : (
        <div className="card bg-base-100 border border-base-300 overflow-hidden">
          <div className="divide-y divide-base-200">
            {items.map((item) => {
              const isUnread = item.readAt === null;
              return (
                <div
                  key={item.id}
                  className={`px-5 py-4 flex items-start justify-between gap-4 ${
                    isUnread ? 'bg-primary/5' : ''
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      aria-hidden="true"
                      className={`w-2 h-2 rounded-full mt-2 shrink-0 ${
                        isUnread ? 'bg-primary' : 'bg-transparent'
                      }`}
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-semibold text-base-content">{item.title}</div>
                      {item.body && (
                        <p className="text-sm text-base-content/70 break-words">{item.body}</p>
                      )}
                      <TimeLabel
                        iso={item.createdAt}
                        className="text-xs text-base-content/50 block pt-0.5"
                      />
                    </div>
                  </div>

                  {isUnread && (
                    <button
                      type="button"
                      onClick={() => onMarkRead(item.id)}
                      className="btn btn-ghost btn-xs shrink-0"
                    >
                      Mark read
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <Pagination pagination={pagination} onPageChange={onPageChange} />
    </div>
  );
}
