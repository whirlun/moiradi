import type { ThemeBootstrapData } from '@moiradi/theme-sdk';
import { useEffect, useMemo } from 'react';
import { MoiradiApiClient } from './api-client.js';
import { StoreProvider, useAppStore, useStoreSelector } from './store-context.js';
import { MoiradiAppStore } from './store.js';
import { ThemeErrorBoundary } from './theme-boundary.js';

export interface AppProps {
  readonly bootstrap: ThemeBootstrapData;
}

function AppShell() {
  const store = useAppStore();
  const siteName = useStoreSelector((s) => s.siteName);
  const route = useStoreSelector((s) => s.route);
  const auth = useStoreSelector((s) => s.auth);
  const unreadNotifications = useStoreSelector((s) => s.unreadNotifications);
  const unreadDms = useStoreSelector((s) => s.unreadDms);
  const colorScheme = useStoreSelector((s) => s.colorScheme);
  const toasts = useStoreSelector((s) => s.toasts);

  useEffect(() => {
    const onPopState = () => {
      store.syncRouteFromUrl(`${window.location.pathname}${window.location.search}`);
    };
    window.addEventListener('popstate', onPopState);
    void store.hydrateSession();
    return () => window.removeEventListener('popstate', onPopState);
  }, [store]);

  return (
    <div className="mr-app" data-route={route.name} data-color-scheme={colorScheme}>
      <header className="mr-header">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            store.navigate('/');
          }}
        >
          {siteName}
        </a>
        <nav>
          {auth?.authenticated ? (
            <>
              <span>Signed in as {auth.username}</span>
              <a
                href="/notifications"
                onClick={(e) => {
                  e.preventDefault();
                  store.navigate('/notifications');
                }}
              >
                Notifications ({unreadNotifications})
              </a>
              <a
                href="/messages"
                onClick={(e) => {
                  e.preventDefault();
                  store.navigate('/messages');
                }}
              >
                Messages ({unreadDms})
              </a>
            </>
          ) : (
            <a
              href="/login"
              onClick={(e) => {
                e.preventDefault();
                store.navigate('/login');
              }}
            >
              Sign in
            </a>
          )}
          <button
            type="button"
            onClick={() => void store.setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')}
          >
            Theme: {colorScheme}
          </button>
        </nav>
      </header>
      {toasts.length > 0 && (
        <aside className="mr-toasts" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`mr-toast mr-toast-${t.kind}`}>
              <span>{t.message}</span>
              <button type="button" onClick={() => store.dismissToast(t.id)}>
                ×
              </button>
            </div>
          ))}
        </aside>
      )}
      <main className="mr-main">
        <p>Active route: {route.name}</p>
      </main>
    </div>
  );
}

export function App({ bootstrap }: AppProps) {
  const store = useMemo(() => {
    const api = new MoiradiApiClient({ baseUrl: bootstrap.apiBaseUrl });
    return new MoiradiAppStore({ api, bootstrap });
  }, [bootstrap]);

  return (
    <StoreProvider store={store}>
      <ThemeErrorBoundary
        fallback={
          <div className="mr-safe-fallback" role="alert">
            <h1>{bootstrap.siteName}</h1>
            <p>Theme failed to render. Reload with ?theme=safe to use the default theme.</p>
          </div>
        }
      >
        <AppShell />
      </ThemeErrorBoundary>
    </StoreProvider>
  );
}
