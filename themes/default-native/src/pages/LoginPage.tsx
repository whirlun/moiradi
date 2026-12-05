import type { LoginPageProps } from '@moiradi/theme-sdk';
import { type ReactNode, useState } from 'react';
import { useI18n } from '../i18n.js';

const SECURITY_QUESTIONS: readonly { readonly id: number; readonly label: string }[] = [
  { id: 1, label: "Mother's name" },
  { id: 2, label: "Grandfather's name" },
  { id: 3, label: "Father's birthplace" },
  { id: 4, label: 'Name of one of your teachers' },
  { id: 5, label: 'Model of your personal computer' },
  { id: 6, label: 'Name of your favorite restaurant' },
  { id: 7, label: 'Last 4 digits of your driver license' },
];

export function LoginPage({
  siteName,
  authenticated,
  submitting,
  error,
  requiresSecques,
  onSubmit,
  onNavigate,
  renderSlot,
}: LoginPageProps<ReactNode>) {
  const { t } = useI18n();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [questionId, setQuestionId] = useState(1);
  const [answer, setAnswer] = useState('');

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
    if (!identifier.trim() || !password) return;
    void onSubmit({
      identifier: identifier.trim(),
      password,
      ...(requiresSecques ? { secques: { questionId, answer } } : {}),
    });
  };

  return (
    <div className="max-w-sm mx-auto my-8">
      <div className="card bg-base-100 border border-base-300">
        <form onSubmit={handleSubmit} className="card-body p-6 space-y-4">
          <div className="space-y-1">
            <h1 className="text-xl font-bold tracking-tight">{t('auth.signInTitle')}</h1>
            <p className="text-xs text-base-content/60">{siteName}</p>
          </div>

          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-base-content/75">
                {t('auth.usernameOrEmail')}
              </span>
              <input
                type="text"
                autoComplete="username"
                required
                disabled={submitting}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="input input-bordered w-full input-sm"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-base-content/75">{t('auth.password')}</span>
              <input
                type="password"
                autoComplete="current-password"
                required
                disabled={submitting}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input input-bordered w-full input-sm"
              />
            </label>

            {requiresSecques && (
              <div className="rounded-box bg-base-200/70 border border-base-300 p-3.5 space-y-3">
                <p className="text-xs font-medium text-base-content/80">
                  {t('auth.secQuestionRequired')}
                </p>
                <label className="block space-y-1">
                  <span className="text-xs text-base-content/70">{t('auth.question')}</span>
                  <select
                    value={questionId}
                    disabled={submitting}
                    onChange={(e) => setQuestionId(Number(e.target.value))}
                    className="select select-bordered select-sm w-full"
                  >
                    {SECURITY_QUESTIONS.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs text-base-content/70">{t('auth.answer')}</span>
                  <input
                    type="text"
                    required
                    disabled={submitting}
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    className="input input-bordered input-sm w-full"
                  />
                </label>
              </div>
            )}
          </div>

          {error && (
            <div role="alert" className="alert alert-error alert-soft py-2 text-xs">
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !identifier.trim() || !password}
            className="btn btn-primary btn-sm w-full"
          >
            {submitting ? t('auth.signingIn') : t('common.signIn')}
          </button>

          {renderSlot && <div className="pt-1">{renderSlot('login.providers')}</div>}

          <div className="flex items-center justify-between text-xs text-base-content/65 pt-1">
            <a
              href="/register"
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                onNavigate('/register');
              }}
              className="link link-primary font-medium"
            >
              {t('auth.createAnAccount')}
            </a>
            <a
              href="/password-reset"
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                onNavigate('/password-reset');
              }}
              className="link link-hover"
            >
              {t('auth.forgotPassword')}
            </a>
          </div>
        </form>
      </div>
    </div>
  );
}
