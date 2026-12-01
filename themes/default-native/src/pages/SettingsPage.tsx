import type {
  MessageKey,
  SettingsPageProps,
  SettingsSection,
  ThemeNotificationPrefs,
} from '@moiradi/theme-sdk';
import { useState } from 'react';
import { TimeLabel } from '../components/TimeLabel.js';
import { SUPPORTED_LOCALES, useI18n } from '../i18n.js';

interface SettingsNavItem {
  readonly id: SettingsSection;
  readonly labelKey: MessageKey;
  readonly path: string;
}

const SETTINGS_NAV: readonly SettingsNavItem[] = [
  { id: 'profile', labelKey: 'settings.profile', path: '/settings/profile' },
  { id: 'appearance', labelKey: 'settings.appearance', path: '/settings/appearance' },
  { id: 'security', labelKey: 'settings.security', path: '/settings/security' },
  { id: 'credits', labelKey: 'settings.credits', path: '/settings/credits' },
  { id: 'notifications', labelKey: 'settings.notifications', path: '/settings/notifications' },
];

const NOTIF_ITEMS: readonly {
  readonly key: keyof ThemeNotificationPrefs;
  readonly label: string;
  readonly description: string;
}[] = [
  {
    key: 'onReply',
    label: 'Topic replies',
    description: 'Notify me when someone replies to my topics or posts.',
  },
  {
    key: 'onMention',
    label: 'Mentions',
    description: 'Notify me when another member mentions my username.',
  },
  {
    key: 'onDm',
    label: 'Direct messages',
    description: 'Notify me when I receive a new private message.',
  },
  {
    key: 'onFollow',
    label: 'New followers',
    description: 'Notify me when someone starts following my profile.',
  },
  {
    key: 'onSystem',
    label: 'System announcements',
    description: 'Important moderation notices and account alerts.',
  },
];

export function SettingsPage({
  authenticated,
  section = 'appearance',
  availableThemes,
  activeThemeId,
  colorScheme,
  appearance,
  profile = null,
  notificationPrefs = null,
  sessions = [],
  creditsEnabled = true,
  creditBalances = [],
  creditLedger = [],
  loadingSection = false,
  saving,
  error,
  onSaveAppearance,
  onSaveProfile,
  onUploadAvatar,
  onRemoveAvatar,
  onChangePassword,
  onRevokeSession,
  onSaveNotificationPrefs,
  onNavigate,
}: SettingsPageProps) {
  const { locale, t, setLocale } = useI18n();
  // Appearance draft overrides (zero useEffect)
  const [appearanceDraft, setAppearanceDraft] = useState<{
    readonly colorScheme?: string;
    readonly desktopThemeId?: string;
    readonly mobileThemeId?: string;
  }>({});

  // Profile draft overrides
  const [profileDraft, setProfileDraft] = useState<{
    readonly displayName?: string;
    readonly bio?: string;
    readonly location?: string;
    readonly website?: string;
    readonly signatureRaw?: string;
  }>({});
  const [avatarError, setAvatarError] = useState<string | null>(null);

  // Password form state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordMismatch, setPasswordMismatch] = useState<string | null>(null);

  // Notification prefs draft overrides
  const [notifDraft, setNotifDraft] = useState<Partial<ThemeNotificationPrefs>>({});

  if (!authenticated) {
    return (
      <div className="card bg-base-100 border border-base-300 p-8 text-center space-y-3">
        <p className="text-sm text-base-content/70">{t('settings.signInPrompt')}</p>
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

  const selectedScheme = appearanceDraft.colorScheme ?? appearance?.colorScheme ?? colorScheme;
  const desktopThemeId = appearanceDraft.desktopThemeId ?? appearance?.desktopThemeId ?? '';
  const mobileThemeId = appearanceDraft.mobileThemeId ?? appearance?.mobileThemeId ?? '';
  const desktopThemes = availableThemes.filter((t) => t.supportsDesktop);
  const mobileThemes = availableThemes.filter((t) => t.supportsMobile);

  const displayName = profileDraft.displayName ?? profile?.displayName ?? '';
  const bio = profileDraft.bio ?? profile?.bio ?? '';
  const location = profileDraft.location ?? profile?.location ?? '';
  const website = profileDraft.website ?? profile?.website ?? '';
  const signatureRaw = profileDraft.signatureRaw ?? profile?.signatureRaw ?? '';

  const effectiveNotifPrefs: ThemeNotificationPrefs = {
    onReply: notifDraft.onReply ?? notificationPrefs?.onReply ?? true,
    onMention: notifDraft.onMention ?? notificationPrefs?.onMention ?? true,
    onDm: notifDraft.onDm ?? notificationPrefs?.onDm ?? true,
    onFollow: notifDraft.onFollow ?? notificationPrefs?.onFollow ?? true,
    onSystem: notifDraft.onSystem ?? notificationPrefs?.onSystem ?? true,
  };

  const handleAppearanceSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    await onSaveAppearance({
      colorScheme: selectedScheme,
      desktopThemeId: desktopThemeId || null,
      mobileThemeId: mobileThemeId || null,
    });
    setAppearanceDraft({});
  };

  const handleProfileSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!onSaveProfile) return;
    await onSaveProfile({
      displayName: displayName.trim(),
      bio: bio.trim() || null,
      location: location.trim() || null,
      website: website.trim() || null,
      signatureRaw: signatureRaw.trim() || null,
    });
    setProfileDraft({});
  };

  const handleAvatarFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadAvatar) return;
    if (!file.type.startsWith('image/')) {
      setAvatarError('Please choose a PNG, JPEG, GIF, or WebP image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setAvatarError('Avatar image must be 5 MB or smaller.');
      return;
    }
    setAvatarError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : '';
      if (base64) {
        void onUploadAvatar({ filename: file.name, contentBase64: base64 });
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePasswordSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!onChangePassword) return;
    if (newPassword.length < 8) {
      setPasswordMismatch('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMismatch('New passwords do not match.');
      return;
    }
    setPasswordMismatch(null);
    const ok = await onChangePassword({ currentPassword, newPassword });
    if (ok) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    }
  };

  const handleNotifSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!onSaveNotificationPrefs) return;
    await onSaveNotificationPrefs(effectiveNotifPrefs);
    setNotifDraft({});
  };

  const currencyNameById = new Map(creditBalances.map((b) => [b.currencyId, b.currencyName]));

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold tracking-tight">{t('settings.title')}</h1>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-6 items-start">
        <aside aria-label={t('settings.sectionsAria')} className="md:col-span-1">
          <ul className="menu bg-base-100 border border-base-300 rounded-box p-2 w-full">
            {SETTINGS_NAV.map((item) => (
              <li key={item.id}>
                <a
                  href={item.path}
                  aria-current={item.id === section ? 'page' : undefined}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    onNavigate(item.path);
                  }}
                  className={item.id === section ? 'menu-active font-medium' : ''}
                >
                  {t(item.labelKey)}
                </a>
              </li>
            ))}
          </ul>
        </aside>

        <section className="md:col-span-3 space-y-5">
          {section === 'profile' && (
            <form
              onSubmit={(e) => void handleProfileSubmit(e)}
              className="card bg-base-100 border border-base-300"
            >
              <div className="card-body p-6 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-base font-semibold tracking-tight">
                    {t('settings.profile')}
                  </h2>
                  {profile?.username && (
                    <a
                      href={`/u/${encodeURIComponent(profile.username)}`}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                          return;
                        }
                        e.preventDefault();
                        onNavigate(`/u/${encodeURIComponent(profile.username)}`);
                      }}
                      className="link link-primary text-xs"
                    >
                      {t('settings.viewPublicProfile')}
                    </a>
                  )}
                </div>

                {loadingSection && !profile ? (
                  <div className="space-y-3">
                    <div className="skeleton h-9 w-full" />
                    <div className="skeleton h-20 w-full" />
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-4 pb-2 border-b border-base-200">
                      {profile?.avatarUrl ? (
                        <img
                          src={profile.avatarUrl}
                          alt={displayName || 'Avatar'}
                          className="w-16 h-16 rounded-full object-cover border border-base-300 shrink-0"
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="w-16 h-16 rounded-full bg-primary/15 text-primary inline-flex items-center justify-center text-xl font-bold shrink-0"
                        >
                          {(displayName || profile?.username || 'U').slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {onUploadAvatar && (
                            <label className="btn btn-outline btn-xs cursor-pointer">
                              <span>
                                {saving ? t('composer.uploading') : t('settings.uploadAvatar')}
                              </span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/gif,image/webp"
                                disabled={saving}
                                onChange={handleAvatarFileChange}
                                className="hidden"
                              />
                            </label>
                          )}
                          {profile?.avatarUrl && onRemoveAvatar && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void onRemoveAvatar()}
                              className="btn btn-ghost btn-xs text-error"
                            >
                              {t('common.remove')}
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-base-content/60">{t('settings.avatarHelp')}</p>
                        {avatarError && <p className="text-xs text-error">{avatarError}</p>}
                      </div>
                    </div>

                    <label className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium text-base-content/75">
                        {t('settings.displayName')}
                      </span>
                      <input
                        type="text"
                        required
                        maxLength={64}
                        disabled={saving}
                        value={displayName}
                        onChange={(e) =>
                          setProfileDraft((prev) => ({ ...prev, displayName: e.target.value }))
                        }
                        className="input input-bordered input-sm w-full"
                      />
                    </label>

                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-base-content/75">
                        {t('settings.bio')}
                      </span>
                      <textarea
                        rows={3}
                        maxLength={1000}
                        disabled={saving}
                        value={bio}
                        onChange={(e) =>
                          setProfileDraft((prev) => ({ ...prev, bio: e.target.value }))
                        }
                        placeholder={t('settings.bioPlaceholder')}
                        className="textarea textarea-bordered textarea-sm w-full"
                      />
                    </label>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-base-content/75">
                          {t('settings.location')}
                        </span>
                        <input
                          type="text"
                          maxLength={128}
                          disabled={saving}
                          value={location}
                          onChange={(e) =>
                            setProfileDraft((prev) => ({ ...prev, location: e.target.value }))
                          }
                          placeholder={t('settings.locationPlaceholder')}
                          className="input input-bordered input-sm w-full"
                        />
                      </label>

                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-base-content/75">
                          {t('settings.website')}
                        </span>
                        <input
                          type="url"
                          maxLength={255}
                          disabled={saving}
                          value={website}
                          onChange={(e) =>
                            setProfileDraft((prev) => ({ ...prev, website: e.target.value }))
                          }
                          placeholder={t('settings.websitePlaceholder')}
                          className="input input-bordered input-sm w-full"
                        />
                      </label>
                    </div>

                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-base-content/75">
                        {t('settings.signature')}
                      </span>
                      <textarea
                        rows={2}
                        maxLength={500}
                        disabled={saving}
                        value={signatureRaw}
                        onChange={(e) =>
                          setProfileDraft((prev) => ({ ...prev, signatureRaw: e.target.value }))
                        }
                        placeholder={t('settings.signaturePlaceholder')}
                        className="textarea textarea-bordered textarea-sm w-full"
                      />
                    </label>

                    {error && (
                      <div role="alert" className="alert alert-error alert-soft py-2 text-xs">
                        <span>{error}</span>
                      </div>
                    )}

                    <div className="flex justify-end pt-1">
                      <button type="submit" disabled={saving} className="btn btn-primary btn-sm">
                        {saving ? t('common.saving') : t('settings.saveProfile')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </form>
          )}

          {section === 'appearance' && (
            <form
              onSubmit={(e) => void handleAppearanceSubmit(e)}
              className="card bg-base-100 border border-base-300"
            >
              <div className="card-body p-6 space-y-5">
                <h2 className="text-base font-semibold tracking-tight">
                  {t('settings.appearance')}
                </h2>

                {setLocale && (
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-base-content/60 block">
                      {t('settings.language')}
                    </span>
                    <select
                      aria-label={t('settings.language')}
                      value={locale}
                      onChange={(e) => setLocale(e.target.value)}
                      className="select select-bordered select-sm w-full sm:w-64"
                    >
                      {SUPPORTED_LOCALES.map((loc) => (
                        <option key={loc.code} value={loc.code}>
                          {loc.nativeLabel}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <div className="space-y-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-base-content/60 block">
                    {t('settings.colorScheme')}
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {[
                      { id: 'light', label: t('settings.light'), swatch: '#ffffff' },
                      { id: 'dark', label: t('settings.dark'), swatch: '#0f172a' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setAppearanceDraft((prev) => ({ ...prev, colorScheme: opt.id }))
                        }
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
                    <span className="text-xs font-medium text-base-content/75">
                      {t('settings.desktopTheme')}
                    </span>
                    <select
                      value={desktopThemeId}
                      disabled={saving}
                      onChange={(e) =>
                        setAppearanceDraft((prev) => ({ ...prev, desktopThemeId: e.target.value }))
                      }
                      className="select select-bordered select-sm w-full"
                    >
                      <option value="">{t('settings.siteDefault', { name: activeThemeId })}</option>
                      {desktopThemes.map((theme) => (
                        <option key={theme.id} value={theme.id}>
                          {theme.name} ({theme.version})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-base-content/75">
                      {t('settings.mobileTheme')}
                    </span>
                    <select
                      value={mobileThemeId}
                      disabled={saving}
                      onChange={(e) =>
                        setAppearanceDraft((prev) => ({ ...prev, mobileThemeId: e.target.value }))
                      }
                      className="select select-bordered select-sm w-full"
                    >
                      <option value="">{t('settings.siteDefault', { name: activeThemeId })}</option>
                      {mobileThemes.map((theme) => (
                        <option key={theme.id} value={theme.id}>
                          {theme.name} ({theme.version})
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
                    {saving ? t('common.saving') : t('settings.savePreferences')}
                  </button>
                </div>
              </div>
            </form>
          )}

          {section === 'security' && (
            <>
              <form
                onSubmit={(e) => void handlePasswordSubmit(e)}
                className="card bg-base-100 border border-base-300"
              >
                <div className="card-body p-6 space-y-4">
                  <h2 className="text-base font-semibold tracking-tight">
                    {t('settings.changePassword')}
                  </h2>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-base-content/75">
                      {t('settings.currentPassword')}
                    </span>
                    <input
                      type="password"
                      required
                      autoComplete="current-password"
                      disabled={saving}
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="input input-bordered input-sm w-full"
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium text-base-content/75">
                        {t('auth.newPassword')}
                      </span>
                      <input
                        type="password"
                        required
                        minLength={8}
                        autoComplete="new-password"
                        disabled={saving}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="input input-bordered input-sm w-full"
                      />
                    </label>

                    <label className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium text-base-content/75">
                        {t('auth.confirmNewPassword')}
                      </span>
                      <input
                        type="password"
                        required
                        minLength={8}
                        autoComplete="new-password"
                        disabled={saving}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="input input-bordered input-sm w-full"
                      />
                    </label>
                  </div>

                  {(passwordMismatch || error) && (
                    <div role="alert" className="alert alert-error alert-soft py-2 text-xs">
                      <span>{passwordMismatch ?? error}</span>
                    </div>
                  )}

                  <div className="flex justify-end pt-1">
                    <button type="submit" disabled={saving} className="btn btn-primary btn-sm">
                      {saving ? t('settings.updating') : t('settings.updatePassword')}
                    </button>
                  </div>
                </div>
              </form>

              <div className="card bg-base-100 border border-base-300">
                <div className="card-body p-6 space-y-4">
                  <h2 className="text-base font-semibold tracking-tight">
                    {t('settings.activeSessions')}
                  </h2>

                  {loadingSection && sessions.length === 0 ? (
                    <div className="skeleton h-16 w-full" />
                  ) : sessions.length === 0 ? (
                    <p className="text-sm text-base-content/60">{t('settings.noActiveSessions')}</p>
                  ) : (
                    <ul className="divide-y divide-base-200">
                      {sessions.map((s) => (
                        <li
                          key={s.id}
                          className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-sm font-medium">
                              <span className="truncate">
                                {s.deviceLabel || s.userAgent || t('settings.browserSession')}
                              </span>
                              {s.isCurrent && (
                                <span className="badge badge-success badge-soft badge-xs">
                                  {t('settings.current')}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-base-content/60 mt-0.5 flex flex-wrap gap-2">
                              <span>
                                {t('settings.ip')} {s.ip || '—'}
                              </span>
                              <span>·</span>
                              <span>
                                {t('settings.lastActive')} <TimeLabel iso={s.lastActiveAt} />
                              </span>
                            </div>
                          </div>
                          {!s.isCurrent && onRevokeSession && (
                            <button
                              type="button"
                              onClick={() => void onRevokeSession(s.id)}
                              className="btn btn-ghost btn-xs border border-error/40 text-error shrink-0"
                            >
                              {t('settings.revoke')}
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          )}

          {section === 'credits' && (
            <div className="space-y-5">
              <div className="card bg-base-100 border border-base-300">
                <div className="card-body p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold tracking-tight">
                      {t('settings.creditBalances')}
                    </h2>
                    {!creditsEnabled && (
                      <span className="badge badge-ghost badge-sm">
                        {t('settings.creditsDisabled')}
                      </span>
                    )}
                  </div>

                  {loadingSection && creditBalances.length === 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="skeleton h-20 w-full" />
                      <div className="skeleton h-20 w-full" />
                    </div>
                  ) : creditBalances.length === 0 ? (
                    <p className="text-sm text-base-content/60">{t('settings.noCurrencies')}</p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {creditBalances.map((b) => (
                        <div
                          key={b.currencyId}
                          className="rounded-box border border-base-300 bg-base-200/40 p-4"
                        >
                          <div className="text-xs text-base-content/60">{b.currencyName}</div>
                          <div className="text-2xl font-bold tabular-nums mt-1">
                            {b.balance}{' '}
                            <span className="text-xs font-normal text-base-content/60">
                              {b.currencyUnit}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="card bg-base-100 border border-base-300">
                <div className="card-body p-6 space-y-4">
                  <h2 className="text-base font-semibold tracking-tight">
                    {t('settings.transactionLedger')}
                  </h2>

                  {error && (
                    <div role="alert" className="alert alert-error alert-soft py-2 text-xs">
                      <span>{error}</span>
                    </div>
                  )}

                  {creditLedger.length === 0 ? (
                    <p className="text-sm text-base-content/60">{t('settings.noTransactions')}</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="table table-sm">
                        <thead>
                          <tr>
                            <th>{t('settings.when')}</th>
                            <th>{t('settings.currency')}</th>
                            <th>{t('settings.reason')}</th>
                            <th className="text-right">{t('settings.change')}</th>
                            <th className="text-right">{t('settings.balance')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {creditLedger.map((entry) => (
                            <tr key={entry.id}>
                              <td className="whitespace-nowrap text-xs text-base-content/65">
                                <TimeLabel iso={entry.createdAt} />
                              </td>
                              <td className="text-xs font-medium">
                                {currencyNameById.get(entry.currencyId) ?? `#${entry.currencyId}`}
                              </td>
                              <td className="text-xs">{entry.reason || entry.operation}</td>
                              <td
                                className={`text-right font-mono text-xs font-semibold ${
                                  entry.delta >= 0 ? 'text-success' : 'text-error'
                                }`}
                              >
                                {entry.delta >= 0 ? `+${entry.delta}` : entry.delta}
                              </td>
                              <td className="text-right font-mono text-xs tabular-nums">
                                {entry.balanceAfter}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {section === 'notifications' && (
            <form
              onSubmit={(e) => void handleNotifSubmit(e)}
              className="card bg-base-100 border border-base-300"
            >
              <div className="card-body p-6 space-y-5">
                <h2 className="text-base font-semibold tracking-tight">
                  {t('settings.notificationPrefs')}
                </h2>

                {loadingSection && !notificationPrefs ? (
                  <div className="skeleton h-32 w-full" />
                ) : (
                  <div className="divide-y divide-base-200">
                    {NOTIF_ITEMS.map((item) => (
                      <label
                        key={item.key}
                        className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-4 cursor-pointer"
                      >
                        <div>
                          <div className="text-sm font-medium">{item.label}</div>
                          <div className="text-xs text-base-content/60">{item.description}</div>
                        </div>
                        <input
                          type="checkbox"
                          disabled={saving}
                          checked={effectiveNotifPrefs[item.key]}
                          onChange={(e) =>
                            setNotifDraft((prev) => ({ ...prev, [item.key]: e.target.checked }))
                          }
                          className="toggle toggle-primary toggle-sm"
                        />
                      </label>
                    ))}
                  </div>
                )}

                {error && (
                  <div role="alert" className="alert alert-error alert-soft py-2 text-xs">
                    <span>{error}</span>
                  </div>
                )}

                <div className="flex justify-end pt-1">
                  <button type="submit" disabled={saving} className="btn btn-primary btn-sm">
                    {saving ? t('common.saving') : t('settings.savePreferences')}
                  </button>
                </div>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
