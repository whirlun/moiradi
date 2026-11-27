import type { SettingsPageProps } from '@moiradi/theme-sdk';
import { useState } from 'react';

interface SettingsNavItem {
  readonly id: string;
  readonly label: string;
  readonly path: string;
}

const SETTINGS_NAV: readonly SettingsNavItem[] = [
  { id: 'appearance', label: 'Appearance', path: '/settings/appearance' },
];

export function SettingsPage({
  authenticated,
  availableThemes,
  activeThemeId,
  colorScheme,
  appearance,
  saving,
  error,
  onSaveAppearance,
  onNavigate,
}: SettingsPageProps) {
  const [draft, setDraft] = useState<{
    readonly colorScheme?: string;
    readonly desktopThemeId?: string;
    readonly mobileThemeId?: string;
  }>({});

  const selectedScheme = draft.colorScheme ?? appearance?.colorScheme ?? colorScheme;
  const desktopThemeId = draft.desktopThemeId ?? appearance?.desktopThemeId ?? '';
  const mobileThemeId = draft.mobileThemeId ?? appearance?.mobileThemeId ?? '';

  if (!authenticated) {
    return (
      <div className="card bg-base-100 border border-base-300 p-8 text-center space-y-3">
        <p className="text-sm text-base-content/70">Sign in to manage your settings.</p>
        <div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onNavigate('/login')}
          >
            Sign in
          </button>
        </div>
      </div>
    );
  }

  const desktopThemes = availableThemes.filter((t) => t.supportsDesktop);
  const mobileThemes = availableThemes.filter((t) => t.supportsMobile);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    await onSaveAppearance({
      colorScheme: selectedScheme,
      desktopThemeId: desktopThemeId || null,
      mobileThemeId: mobileThemeId || null,
    });
    setDraft({});
  };

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold tracking-tight">Settings</h1>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-6 items-start">
        <aside aria-label="Settings sections" className="md:col-span-1">
          <ul className="menu bg-base-100 border border-base-300 rounded-box p-2 w-full">
            {SETTINGS_NAV.map((item) => (
              <li key={item.id}>
                <a
                  href={item.path}
                  aria-current={item.id === 'appearance' ? 'page' : undefined}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    onNavigate(item.path);
                  }}
                  className={item.id === 'appearance' ? 'menu-active font-medium' : ''}
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </aside>

        <section className="md:col-span-3">
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="card bg-base-100 border border-base-300"
          >
            <div className="card-body p-6 space-y-5">
              <h2 className="text-base font-semibold tracking-tight">Appearance</h2>

              <div className="space-y-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-base-content/60 block">
                  Color scheme
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    { id: 'light', label: 'Light', swatch: '#ffffff' },
                    { id: 'dark', label: 'Dark', swatch: '#0f172a' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, colorScheme: opt.id }))}
                      className={`flex items-center gap-3 p-3 rounded-box border text-left transition-colors ${
                        selectedScheme === opt.id
                          ? 'border-primary bg-primary/5 font-semibold'
                          : 'border-base-300 hover:bg-base-200/60'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="w-5 h-5 rounded-full border border-base-300 shrink-0"
                        style={{ backgroundColor: opt.swatch }}
                      />
                      <span className="text-sm">{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-base-content/75">Desktop theme</span>
                  <select
                    value={desktopThemeId}
                    disabled={saving}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, desktopThemeId: e.target.value }))
                    }
                    className="select select-bordered select-sm w-full"
                  >
                    <option value="">Site default ({activeThemeId})</option>
                    {desktopThemes.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.version})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-base-content/75">Mobile theme</span>
                  <select
                    value={mobileThemeId}
                    disabled={saving}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, mobileThemeId: e.target.value }))
                    }
                    className="select select-bordered select-sm w-full"
                  >
                    <option value="">Site default ({activeThemeId})</option>
                    {mobileThemes.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.version})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {error && (
                <div role="alert" className="alert alert-error alert-soft py-2 text-xs">
                  <span>{error}</span>
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button type="submit" disabled={saving} className="btn btn-primary btn-sm">
                  {saving ? 'Saving…' : 'Save preferences'}
                </button>
              </div>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
