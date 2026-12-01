import type { ComposerPageProps } from '@moiradi/theme-sdk';
import { type ReactNode, useState } from 'react';
import { Composer } from '../components/Composer.js';
import { useI18n } from '../i18n.js';

export function ComposerPage({
  forumId,
  forum,
  parentForum,
  availableTags = [],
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
  const { t } = useI18n();
  const [selectedTagIds, setSelectedTagIds] = useState<readonly number[]>([]);

  const toggleTag = (tagId: number) => {
    setSelectedTagIds((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId],
    );
  };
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
              {t('nav.boards')}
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
          <li className="text-base-content font-medium">{t('forum.newTopic')}</li>
        </ul>
      </div>

      <h1 className="text-xl font-bold tracking-tight">{t('forum.newTopic')}</h1>

      {!canCreateThread ? (
        <div className="card bg-base-100 border border-base-300 p-8 text-center space-y-3">
          <p className="text-sm text-base-content/70">{t('thread.signInToReply')}</p>
          <div>
            <a href="/login" onClick={handleLink('/login')} className="btn btn-primary btn-sm">
              {t('common.signIn')}
            </a>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {availableTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-base-content/65">
                {t('composer.tags')}:
              </span>
              {availableTags.map((tag) => {
                const active = selectedTagIds.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleTag(tag.id)}
                    className={`badge badge-sm cursor-pointer transition-colors ${
                      active ? 'badge-primary' : 'badge-outline hover:badge-primary'
                    }`}
                  >
                    #{tag.name}
                  </button>
                );
              })}
            </div>
          )}

          <Composer
            mode="thread"
            submitting={submitting}
            error={error}
            onSubmit={(input) =>
              onSubmit({
                subject: input.subject ?? '',
                contentRaw: input.contentRaw,
                contentFormat: input.contentFormat,
                ...(selectedTagIds.length > 0 ? { tagIds: selectedTagIds } : {}),
              })
            }
            onPreview={onPreview}
            onConvertBbcode={onConvertBbcode}
            onUploadAttachment={onUploadAttachment}
            {...(onDeleteAttachment ? { onDeleteAttachment } : {})}
            onCancel={() => onNavigate(`/f/${forumId}`)}
            renderSlot={renderSlot}
          />
        </div>
      )}
    </div>
  );
}
