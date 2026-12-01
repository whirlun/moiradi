import type { RegisterPageProps } from '@moiradi/theme-sdk';
import { useState } from 'react';
import { useI18n } from '../i18n.js';

export function RegisterPage({
  siteName,
  authenticated,
  submitting,
  error,
  verificationNotice,
  onSubmit,
  onNavigate,
}: RegisterPageProps) {
  const { t } = useI18n();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  if (authenticated) {
    return (
      <div className="card bg-base-100 border border-base-300 max-w-sm mx-auto my-10 p-6 text-center space-y-4">
        <h1 className="text-lg font-semibold">{t('auth.alreadySignedIn')}</h1>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('/')}>
          {t('common.backToBoards')}
        </button>
      </div>
    );
  }

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (password.length < 8) {
      setLocalError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setLocalError('Passwords do not match.');
      return;
    }
    setLocalError(null);
    void onSubmit({
      username: username.trim(),
      email: email.trim(),
      password,
      ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
    });
  };

  return (
    <div className="max-w-sm mx-auto my-8">
      <div className="card bg-base-100 border border-base-300">
        <form onSubmit={handleSubmit} className="card-body p-6 space-y-4">
          <div className="space-y-1">
            <h1 className="text-xl font-bold tracking-tight">{t('auth.registerTitle')}</h1>
            <p className="text-xs text-base-content/60">{siteName}</p>
          </div>

          {verificationNotice ? (
            <div className="space-y-3">
              <output className="alert alert-success alert-soft text-xs">
                <span>{verificationNotice}</span>
              </output>
              <button
                type="button"
                className="btn btn-primary btn-sm w-full"
                onClick={() => onNavigate('/login')}
              >
                {t('auth.goToSignIn')}
              </button>
            </div>
          ) : (
            <>
              <div className="space-y-3">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-base-content/75">
                    {t('auth.username')}
                  </span>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={32}
                    autoComplete="username"
                    disabled={submitting}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={t('auth.usernamePlaceholder')}
                    className="input input-bordered w-full input-sm"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-base-content/75">
                    {t('auth.email')}
                  </span>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    disabled={submitting}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="input input-bordered w-full input-sm"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-base-content/75">
                    {t('auth.displayName')}
                  </span>
                  <input
                    type="text"
                    maxLength={64}
                    disabled={submitting}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="input input-bordered w-full input-sm"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-base-content/75">
                    {t('auth.password')}
                  </span>
                  <input
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    disabled={submitting}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="input input-bordered w-full input-sm"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-base-content/75">
                    {t('auth.confirmPassword')}
                  </span>
                  <input
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    disabled={submitting}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="input input-bordered w-full input-sm"
                  />
                </label>
              </div>

              {(localError || error) && (
                <div role="alert" className="alert alert-error alert-soft py-2 text-xs">
                  <span>{localError ?? error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !username.trim() || !email.trim() || !password}
                className="btn btn-primary btn-sm w-full"
              >
                {submitting ? t('auth.creatingAccount') : t('auth.createAccount')}
              </button>

              <p className="text-center text-xs text-base-content/65 pt-1">
                {t('auth.alreadyHaveAccount')}{' '}
                <a
                  href="/login"
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    onNavigate('/login');
                  }}
                  className="link link-primary font-medium"
                >
                  {t('common.signIn')}
                </a>
              </p>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
