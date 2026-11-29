import type { PasswordResetPageProps } from '@moiradi/theme-sdk';
import { useState } from 'react';

export function PasswordResetPage({
  siteName,
  initialToken = '',
  submitting,
  error,
  requestSent,
  devResetToken,
  resetCompleted,
  onRequestReset,
  onConfirmReset,
  onNavigate,
}: PasswordResetPageProps) {
  const [identifier, setIdentifier] = useState('');
  const [tokenDraft, setTokenDraft] = useState(initialToken);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const effectiveToken = tokenDraft || initialToken;
  const isConfirmMode = Boolean(initialToken) || Boolean(devResetToken && requestSent);

  const handleRequestSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!identifier.trim()) return;
    setLocalError(null);
    void onRequestReset({ identifier: identifier.trim() });
  };

  const handleConfirmSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const token = (effectiveToken || devResetToken || '').trim();
    if (!token) {
      setLocalError('Reset token is required.');
      return;
    }
    if (newPassword.length < 8) {
      setLocalError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setLocalError('New passwords do not match.');
      return;
    }
    setLocalError(null);
    void onConfirmReset({ token, newPassword });
  };

  return (
    <div className="max-w-sm mx-auto my-8">
      <div className="card bg-base-100 border border-base-300">
        <div className="card-body p-6 space-y-4">
          <div className="space-y-1">
            <h1 className="text-xl font-bold tracking-tight">Reset password</h1>
            <p className="text-xs text-base-content/60">{siteName}</p>
          </div>

          {resetCompleted ? (
            <div className="space-y-3">
              <output className="alert alert-success alert-soft text-xs">
                <span>Your password has been updated. Please sign in with your new password.</span>
              </output>
              <button
                type="button"
                className="btn btn-primary btn-sm w-full"
                onClick={() => onNavigate('/login')}
              >
                Sign in
              </button>
            </div>
          ) : isConfirmMode ? (
            <form onSubmit={handleConfirmSubmit} className="space-y-3">
              {devResetToken && requestSent && (
                <div className="alert alert-info alert-soft text-xs">
                  <span>Dev preview: reset token generated and pre-filled below.</span>
                </div>
              )}

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-base-content/75">Reset token</span>
                <input
                  type="text"
                  required
                  disabled={submitting}
                  value={effectiveToken || devResetToken || ''}
                  onChange={(e) => setTokenDraft(e.target.value)}
                  className="input input-bordered input-sm w-full font-mono text-xs"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-base-content/75">New password</span>
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  disabled={submitting}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="input input-bordered input-sm w-full"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-base-content/75">
                  Confirm new password
                </span>
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  disabled={submitting}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="input input-bordered input-sm w-full"
                />
              </label>

              {(localError || error) && (
                <div role="alert" className="alert alert-error alert-soft py-2 text-xs">
                  <span>{localError ?? error}</span>
                </div>
              )}

              <button type="submit" disabled={submitting} className="btn btn-primary btn-sm w-full">
                {submitting ? 'Resetting…' : 'Set new password'}
              </button>
            </form>
          ) : requestSent ? (
            <div className="space-y-3">
              <output className="alert alert-success alert-soft text-xs">
                <span>
                  If an account matches that username or email, password reset instructions have
                  been sent.
                </span>
              </output>
              <button
                type="button"
                className="btn btn-ghost btn-sm w-full border border-base-300"
                onClick={() => onNavigate('/login')}
              >
                Back to Sign in
              </button>
            </div>
          ) : (
            <form onSubmit={handleRequestSubmit} className="space-y-3">
              <p className="text-xs text-base-content/70">
                Enter your username or email address to receive a single-use password reset link.
              </p>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-base-content/75">Username or email</span>
                <input
                  type="text"
                  required
                  disabled={submitting}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="input input-bordered input-sm w-full"
                />
              </label>

              {error && (
                <div role="alert" className="alert alert-error alert-soft py-2 text-xs">
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !identifier.trim()}
                className="btn btn-primary btn-sm w-full"
              >
                {submitting ? 'Sending…' : 'Send reset link'}
              </button>

              <p className="text-center text-xs text-base-content/65 pt-1">
                Remembered it?{' '}
                <a
                  href="/login"
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    onNavigate('/login');
                  }}
                  className="link link-primary font-medium"
                >
                  Sign in
                </a>
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
