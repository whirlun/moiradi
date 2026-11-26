import type { ComposerPageProps } from '@moiradi/theme-sdk';
import type { ReactNode } from 'react';
import { Composer } from '../components/Composer.js';

export function ComposerPage({
  forumId,
  forum,
  parentForum,
  canCreateThread,
  submitting,
  error,
  onNavigate,
  onSubmit,
  onPreview,
  onConvertBbcode,
  onUploadAttachment,
  onDeleteAttachment,
  renderSlot,
}: ComposerPageProps<ReactNode>) {
  const handleLink = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <div className="space-y-5">
      <div className="breadcrumbs text-xs text-base-content/65 py-0">
        <ul>
          <li>
            <a href="/" onClick={handleLink('/')}>
              Boards
            </a>
          </li>
          {parentForum && (
            <li>
              {parentForum.isCategory ? (
                parentForum.name
              ) : (
                <a href={`/f/${parentForum.id}`} onClick={handleLink(`/f/${parentForum.id}`)}>
                  {parentForum.name}
                </a>
              )}
            </li>
          )}
          <li>
            <a href={`/f/${forumId}`} onClick={handleLink(`/f/${forumId}`)}>
              {forum?.name ?? `Board #${forumId}`}
            </a>
          </li>
          <li className="text-base-content font-medium">New topic</li>
        </ul>
      </div>

      <h1 className="text-xl font-bold tracking-tight">New topic</h1>

      {!canCreateThread ? (
        <div className="card bg-base-100 border border-base-300 p-8 text-center space-y-3">
          <p className="text-sm text-base-content/70">Sign in to start a new topic.</p>
          <div>
            <a href="/login" onClick={handleLink('/login')} className="btn btn-primary btn-sm">
              Sign in
            </a>
          </div>
        </div>
      ) : (
        <Composer
          mode="thread"
          submitting={submitting}
          error={error}
          onSubmit={(input) =>
            onSubmit({
              subject: input.subject ?? '',
              contentRaw: input.contentRaw,
              contentFormat: input.contentFormat,
            })
          }
          onPreview={onPreview}
          onConvertBbcode={onConvertBbcode}
          onUploadAttachment={onUploadAttachment}
          {...(onDeleteAttachment ? { onDeleteAttachment } : {})}
          onCancel={() => onNavigate(`/f/${forumId}`)}
          renderSlot={renderSlot}
        />
      )}
    </div>
  );
}
