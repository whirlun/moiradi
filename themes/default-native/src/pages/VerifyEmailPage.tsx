import type { VerifyEmailPageProps } from '@moiradi/theme-sdk';
import { useState } from 'react';

export function VerifyEmailPage({
  siteName,
  initialToken = '',
  submitting,
  verified,
  error,
  onVerify,
  onNavigate,
}: VerifyEmailPageProps) {
  const [token, setToken] = useState(initialToken);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!token.trim()) return;
    void onVerify(token.trim());
  };

  return (
    <div className="max-w-sm mx-auto my-8">
      <div className="card bg-base-100 border border-base-300">
        <div className="card-body p-6 space-y-4">
          <div className="space-y-1">
            <h1 className="text-xl font-bold tracking-tight">Verify email</h1>
            <p className="text-xs text-base-content/60">{siteName}</p>
          </div>

          {verified ? (
            <div className="space-y-3">
              <output className="alert alert-success alert-soft text-xs">
                <span>Your email address has been verified.</span>
              </output>
              <button
                type="button"
                className="btn btn-primary btn-sm w-full"
                onClick={() => onNavigate('/')}
              >
                Continue to Boards
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-base-content/75">Verification token</span>
                <input
                  type="text"
                  required
                  disabled={submitting}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className="input input-bordered input-sm w-full font-mono text-xs"
                />
              </label>

              {error && (
                <div role="alert" className="alert alert-error alert-soft py-2 text-xs">
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !token.trim()}
                className="btn btn-primary btn-sm w-full"
              >
                {submitting ? 'Verifying…' : 'Verify email'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
