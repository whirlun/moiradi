import type { ThemeLayoutProps } from '@moiradi/theme-sdk';
import { type ReactNode, useEffect, useRef } from 'react';
import { I18nProvider, SUPPORTED_LOCALES, useI18n } from '../i18n.js';

function LayoutInner({
  siteName,
  activeRoute,
  auth,
  authLoading,
  colorScheme,
  unreadNotifications,
  unreadDms,
  toasts,
  pluginNavItems,
  onNavigate,
  onToggleColorScheme,
  onLogout,
  onDismissToast,
  renderSlot,
  children,
}: ThemeLayoutProps<ReactNode>) {
  const { locale, t, setLocale } = useI18n();
  const isDark = colorScheme === 'dark';
  const daisyTheme = isDark ? 'moiradi-dark' : 'moiradi-light';
  const userMenuRef = useRef<HTMLDetailsElement | null>(null);

  const closeUserMenu = () => {
    if (userMenuRef.current) {
      userMenuRef.current.open = false;
    }
  };

  useEffect(() => {
    const onDocumentClick = (e: MouseEvent) => {
      if (
        userMenuRef.current?.open &&
        e.target instanceof Node &&
        !userMenuRef.current.contains(e.target)
      ) {
        userMenuRef.current.open = false;
      }
    };
    document.addEventListener('click', onDocumentClick);
    return () => document.removeEventListener('click', onDocumentClick);
  }, []);

  const handleLink = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    closeUserMenu();
    onNavigate(path);
  };

  return (
    <div
      data-theme={daisyTheme}
      data-color-scheme={colorScheme}
      data-route={activeRoute}
      className="min-h-screen flex flex-col bg-base-200 text-base-content font-sans antialiased"
    >
      <header className="sticky top-0 z-30 h-14 bg-base-100/90 backdrop-blur border-b border-base-300">
        <div className="max-w-5xl mx-auto h-full px-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-5 min-w-0">
            <a
              href="/"
              onClick={handleLink('/')}
              className="flex items-center gap-2 font-semibold text-base tracking-tight text-base-content hover:text-primary transition-colors truncate"
            >
              <span
                aria-hidden="true"
                className="w-7 h-7 rounded-lg bg-primary text-primary-content inline-flex items-center justify-center text-sm font-bold shrink-0"
              >
                {siteName.slice(0, 1).toUpperCase()}
              </span>
              <span className="truncate">{siteName}</span>
            </a>

            <nav aria-label={t('nav.primaryNav')} className="hidden sm:flex items-center gap-1">
              <a
                href="/"
                onClick={handleLink('/')}
                className={`btn btn-ghost btn-sm font-medium ${
                  activeRoute === 'home' || activeRoute === 'forum' || activeRoute === 'thread'
                    ? 'btn-active'
                    : ''
                }`}
              >
                {t('nav.boards')}
              </a>
              <a
                href="/guide"
                onClick={handleLink('/guide')}
                className={`btn btn-ghost btn-sm font-medium ${
                  activeRoute === 'guide' ? 'btn-active' : ''
                }`}
              >
                {t('nav.guide')}
              </a>
              <a
                href="/tags"
                onClick={handleLink('/tags')}
                className={`btn btn-ghost btn-sm font-medium ${
                  activeRoute === 'tag' ? 'btn-active' : ''
                }`}
              >
                {t('nav.tags')}
              </a>
              {(pluginNavItems ?? []).map((item) => (
                <a
                  key={`${item.pluginId}:${item.id}`}
                  href={item.href}
                  onClick={handleLink(item.href)}
                  className="btn btn-ghost btn-sm font-medium"
                >
                  {item.label}
                </a>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href="/search"
              onClick={handleLink('/search')}
              aria-label={t('nav.search')}
              className={`btn btn-ghost btn-sm btn-square ${
                activeRoute === 'search' ? 'btn-active' : ''
              }`}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="w-4 h-4"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m21 21-4.35-4.35" />
              </svg>
              <span className="sr-only">{t('nav.search')}</span>
            </a>

            {renderSlot('header.actions')}

            {authLoading ? (
              <span
                className="skeleton h-8 w-20 rounded-btn"
                aria-label={t('nav.loadingAccount')}
              />
            ) : auth?.authenticated ? (
              <>
                <a
                  href="/notifications"
                  onClick={handleLink('/notifications')}
                  aria-label={t('nav.notifications')}
                  className={`btn btn-ghost btn-sm gap-1.5 ${
                    activeRoute === 'notifications' ? 'btn-active' : ''
                  }`}
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="w-4 h-4"
                  >
                    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
                    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                  </svg>
                  {unreadNotifications > 0 && (
                    <span className="badge badge-primary badge-xs">{unreadNotifications}</span>
                  )}
                </a>

                <a
                  href="/messages"
                  onClick={handleLink('/messages')}
                  aria-label={t('nav.messages')}
                  className={`btn btn-ghost btn-sm gap-1.5 ${
                    activeRoute === 'messages' ? 'btn-active' : ''
                  }`}
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="w-4 h-4"
                  >
                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                  </svg>
                  {unreadDms > 0 && (
                    <span className="badge badge-primary badge-xs">{unreadDms}</span>
                  )}
                </a>

                <details ref={userMenuRef} className="dropdown dropdown-end">
                  <summary className="btn btn-ghost btn-sm gap-2 font-medium list-none">
                    <span className="w-6 h-6 rounded-full bg-primary/15 text-primary inline-flex items-center justify-center text-xs font-semibold">
                      {(auth.displayName ?? auth.username ?? 'U').slice(0, 1).toUpperCase()}
                    </span>
                    <span className="hidden md:inline max-w-28 truncate">
                      {auth.displayName ?? auth.username}
                    </span>
                  </summary>
                  <ul className="dropdown-content menu bg-base-100 border border-base-300 rounded-box z-40 mt-2 w-48 p-1.5 shadow-sm">
                    {auth.username && (
                      <li>
                        <a
                          href={`/u/${encodeURIComponent(auth.username)}`}
                          onClick={handleLink(`/u/${encodeURIComponent(auth.username)}`)}
                        >
                          {t('nav.profile')}
                        </a>
                      </li>
                    )}
                    <li>
                      <a href="/bookmarks" onClick={handleLink('/bookmarks')}>
                        {t('nav.bookmarks')}
                      </a>
                    </li>
                    {(auth.roleSlugs.includes('admin') ||
                      auth.roleSlugs.includes('super_moderator') ||
                      auth.roleSlugs.includes('moderator')) && (
                      <li>
                        <a href="/mod" onClick={handleLink('/mod')}>
                          {t('nav.modQueue')}
                        </a>
                      </li>
                    )}
                    {auth.roleSlugs.includes('admin') && (
                      <li>
                        <a href="/admin" onClick={handleLink('/admin')}>
                          {t('nav.admin')}
                        </a>
                      </li>
                    )}
                    <li>
                      <a href="/settings/profile" onClick={handleLink('/settings/profile')}>
                        {t('nav.settings')}
                      </a>
                    </li>
                    <li>
                      <button
                        type="button"
                        onClick={() => {
                          closeUserMenu();
                          onLogout();
                        }}
                      >
                        {t('common.signOut')}
                      </button>
                    </li>
                  </ul>
                </details>
              </>
            ) : (
              <a href="/login" onClick={handleLink('/login')} className="btn btn-primary btn-sm">
                {t('common.signIn')}
              </a>
            )}

            <button
              type="button"
              onClick={onToggleColorScheme}
              aria-label={isDark ? t('nav.switchToLight') : t('nav.switchToDark')}
              title={isDark ? t('nav.lightMode') : t('nav.darkMode')}
              className="btn btn-ghost btn-sm btn-square"
            >
              {isDark ? (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className="w-4 h-4"
                >
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                </svg>
              ) : (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className="w-4 h-4"
                >
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </header>

      {toasts.length > 0 && (
        <aside className="toast toast-bottom toast-end z-50" aria-live="polite">
          {toasts.map((toast) => {
            const alertClass =
              toast.kind === 'error'
                ? 'alert-error alert-soft'
                : toast.kind === 'success'
                  ? 'alert-success alert-soft'
                  : 'alert-info alert-soft';
            return (
              <div
                key={toast.id}
                className={`alert ${alertClass} border border-base-300 py-2.5 px-3.5 text-sm shadow-md`}
              >
                <span>{toast.message}</span>
                <button
                  type="button"
                  aria-label={t('nav.dismissNotification')}
                  className="btn btn-ghost btn-xs btn-square"
                  onClick={() => onDismissToast(toast.id)}
                >
                  ×
                </button>
              </div>
            );
          })}
        </aside>
      )}

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 py-6">{children}</main>

      <footer className="border-t border-base-300 bg-base-100/60 mt-8">
        <div className="max-w-5xl mx-auto px-4 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-base-content/60">
          <span>{siteName}</span>
          <div className="flex items-center gap-3">
            {renderSlot('footer')}
            {setLocale && (
              <select
                aria-label={t('nav.language')}
                value={locale}
                onChange={(e) => setLocale(e.target.value)}
                className="select select-ghost select-xs text-xs"
              >
                {SUPPORTED_LOCALES.map((loc) => (
                  <option key={loc.code} value={loc.code}>
                    {loc.nativeLabel}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}

export function DefaultLayout(props: ThemeLayoutProps<ReactNode>) {
  return (
    <I18nProvider
      {...(props.locale !== undefined ? { locale: props.locale } : {})}
      {...(props.onChangeLocale !== undefined ? { onChangeLocale: props.onChangeLocale } : {})}
    >
      <LayoutInner {...props} />
    </I18nProvider>
  );
}
