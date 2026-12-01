import type {
  ComposerWidgetProps,
  ContentFormat,
  ThemeUploadedAttachment,
} from '@moiradi/theme-sdk';
import { type ReactNode, Suspense, lazy, useRef, useState } from 'react';
import { useI18n } from '../i18n.js';
import type { CodeMirrorEditorHandle } from './CodeMirrorEditor.js';

const LazyCodeMirrorEditor = lazy(() => import('./CodeMirrorEditor.js'));

type FormatAction =
  | 'heading'
  | 'bold'
  | 'italic'
  | 'strike'
  | 'code'
  | 'codeblock'
  | 'quote'
  | 'list'
  | 'table'
  | 'link';

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

function isImageFilename(filename: string): boolean {
  return /\.(png|jpe?g|gif|webp)$/i.test(filename);
}

function getFormatSnippet(
  action: FormatAction,
  format: ContentFormat,
): { readonly before: string; readonly after: string; readonly fallback: string } {
  if (format === 'bbcode') {
    switch (action) {
      case 'heading':
        return { before: '[size=5][b]', after: '[/b][/size]', fallback: 'Heading' };
      case 'bold':
        return { before: '[b]', after: '[/b]', fallback: 'bold text' };
      case 'italic':
        return { before: '[i]', after: '[/i]', fallback: 'italic text' };
      case 'strike':
        return { before: '[s]', after: '[/s]', fallback: 'strikethrough' };
      case 'code':
        return { before: '[icode]', after: '[/icode]', fallback: 'code' };
      case 'codeblock':
        return { before: '[code]\n', after: '\n[/code]', fallback: 'code' };
      case 'quote':
        return { before: '[quote]', after: '[/quote]', fallback: 'quote' };
      case 'list':
        return { before: '[list]\n[*]', after: '\n[/list]', fallback: 'item' };
      case 'table':
        return {
          before: '[table]\n[tr][td]',
          after: '[/td][td]Cell 2[/td][/tr]\n[/table]',
          fallback: 'Cell 1',
        };
      case 'link':
        return { before: '[url=https://]', after: '[/url]', fallback: 'link text' };
    }
  }

  switch (action) {
    case 'heading':
      return { before: '## ', after: '', fallback: 'Heading' };
    case 'bold':
      return { before: '**', after: '**', fallback: 'bold text' };
    case 'italic':
      return { before: '*', after: '*', fallback: 'italic text' };
    case 'strike':
      return { before: '~~', after: '~~', fallback: 'strikethrough' };
    case 'code':
      return { before: '`', after: '`', fallback: 'code' };
    case 'codeblock':
      return { before: '```\n', after: '\n```', fallback: 'code' };
    case 'quote':
      return { before: '> ', after: '', fallback: 'quote' };
    case 'list':
      return { before: '- ', after: '', fallback: 'list item' };
    case 'table':
      return {
        before: '| Column 1 | Column 2 |\n| --- | --- |\n| ',
        after: ' | Value 2 |',
        fallback: 'Value 1',
      };
    case 'link':
      return { before: '[', after: '](https://)', fallback: 'link text' };
  }
}

export function Composer({
  mode,
  initialSubject = '',
  initialContent = '',
  initialFormat = 'markdown',
  submitting,
  error,
  onSubmit,
  onPreview,
  onConvertBbcode,
  onUploadAttachment,
  onDeleteAttachment,
  onCancel,
  renderSlot,
}: ComposerWidgetProps<ReactNode>) {
  const { t } = useI18n();
  const [subject, setSubject] = useState(initialSubject);
  const [content, setContent] = useState(initialContent);
  const [format, setFormat] = useState<ContentFormat>(
    initialFormat === 'bbcode' ? 'bbcode' : 'markdown',
  );
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [converting, setConverting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deletingIds, setDeletingIds] = useState<ReadonlySet<number>>(new Set());
  const [localError, setLocalError] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<readonly ThemeUploadedAttachment[]>([]);

  const editorRef = useRef<CodeMirrorEditorHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const insertFormat = (action: FormatAction) => {
    const { before, after, fallback } = getFormatSnippet(action, format);
    if (editorRef.current) {
      editorRef.current.insertWrap(before, after, fallback);
    } else {
      setContent((prev) => `${prev}${before}${fallback}${after}`);
    }
  };

  const handleOpenPreview = async () => {
    setTab('preview');
    setLocalError(null);
    if (!content.trim()) {
      setPreviewHtml('');
      return;
    }
    setPreviewLoading(true);
    try {
      const html = await onPreview(content, format);
      setPreviewHtml(html);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to render preview.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleConvertToMarkdown = async () => {
    if (!onConvertBbcode || !content.trim()) return;
    setConverting(true);
    setLocalError(null);
    try {
      const converted = await onConvertBbcode(content);
      setContent(converted);
      setFormat('markdown');
      if (tab === 'preview') {
        const html = await onPreview(converted, 'markdown');
        setPreviewHtml(html);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to convert BBCode.');
    } finally {
      setConverting(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadAttachment) return;

    setUploading(true);
    setLocalError(null);
    try {
      const contentBase64 = await readFileAsBase64(file);
      const uploaded = await onUploadAttachment({
        filename: file.name,
        contentBase64,
      });
      setAttachments((prev) => [...prev, uploaded]);

      const snippet =
        format === 'bbcode'
          ? `[attach]${uploaded.id}[/attach]`
          : isImageFilename(uploaded.filename)
            ? `![${uploaded.filename}](${uploaded.downloadUrl})`
            : `[${uploaded.filename}](${uploaded.downloadUrl})`;

      if (editorRef.current) {
        editorRef.current.insertText(content ? `\n${snippet}` : snippet);
      } else {
        setContent((prev) => (prev ? `${prev}\n${snippet}` : snippet));
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Attachment upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteAttachment = async (att: ThemeUploadedAttachment) => {
    setLocalError(null);
    setDeletingIds((prev) => new Set(prev).add(att.id));
    try {
      if (onDeleteAttachment) {
        await onDeleteAttachment(att.id);
      }
      setAttachments((prev) => prev.filter((item) => item.id !== att.id));
      const snippets = [
        `[attach]${att.id}[/attach]`,
        `![${att.filename}](${att.downloadUrl})`,
        `[${att.filename}](${att.downloadUrl})`,
      ];
      setContent((prev) => {
        let next = prev;
        for (const s of snippets) {
          next = next.split(s).join('');
        }
        return next.replace(/\n{3,}/g, '\n\n').trim();
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to delete attachment.');
    } finally {
      setDeletingIds((prev) => {
        const next = new Set(prev);
        next.delete(att.id);
        return next;
      });
    }
  };

  const handleFormSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLocalError(null);

    if (mode === 'thread' && !subject.trim()) {
      setLocalError(t('composer.enterTitle'));
      return;
    }
    if (!content.trim()) {
      setLocalError(t('composer.enterBody'));
      return;
    }

    await onSubmit({
      ...(mode === 'thread' ? { subject: subject.trim() } : {}),
      contentRaw: content,
      contentFormat: format,
    });

    if (mode === 'reply') {
      setContent('');
      setAttachments([]);
      setPreviewHtml('');
      setTab('write');
    }
  };

  const displayError = error ?? localError;
  const placeholderText =
    format === 'bbcode' ? t('composer.bbcodePlaceholder') : t('composer.mdPlaceholder');

  const canSubmit =
    !submitting &&
    !uploading &&
    content.trim().length > 0 &&
    (mode === 'reply' || subject.trim().length > 0);

  return (
    <form
      onSubmit={(e) => void handleFormSubmit(e)}
      className="card bg-base-100 border border-base-300 overflow-hidden"
    >
      <div className="p-5 space-y-4">
        {mode === 'thread' && (
          <div>
            <label htmlFor="mr-composer-subject" className="sr-only">
              {t('composer.subjectPlaceholder')}
            </label>
            <input
              id="mr-composer-subject"
              type="text"
              maxLength={255}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={t('composer.subjectPlaceholder')}
              disabled={submitting}
              className="input input-bordered w-full text-base font-medium"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-base-200">
          <div className="join" role="tablist" aria-label={t('composer.editorView')}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'write'}
              onClick={() => setTab('write')}
              className={`join-item btn btn-xs ${tab === 'write' ? 'btn-neutral' : 'btn-ghost'}`}
            >
              {t('composer.write')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'preview'}
              onClick={() => void handleOpenPreview()}
              className={`join-item btn btn-xs ${tab === 'preview' ? 'btn-neutral' : 'btn-ghost'}`}
            >
              {t('composer.preview')}
            </button>
          </div>

          <div className="flex items-center gap-2">
            {format === 'bbcode' && onConvertBbcode && content.trim().length > 0 && (
              <button
                type="button"
                disabled={converting}
                onClick={() => void handleConvertToMarkdown()}
                className="btn btn-ghost btn-xs text-primary"
              >
                {converting ? t('composer.converting') : t('composer.convertToMd')}
              </button>
            )}

            <div className="join" aria-label={t('composer.contentFormat')}>
              <button
                type="button"
                onClick={() => setFormat('markdown')}
                className={`join-item btn btn-xs ${
                  format === 'markdown'
                    ? 'btn-primary btn-soft'
                    : 'btn-ghost border border-base-300'
                }`}
              >
                Markdown
              </button>
              <button
                type="button"
                onClick={() => setFormat('bbcode')}
                className={`join-item btn btn-xs ${
                  format === 'bbcode' ? 'btn-primary btn-soft' : 'btn-ghost border border-base-300'
                }`}
              >
                BBCode
              </button>
            </div>
          </div>
        </div>

        {tab === 'write' ? (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-0.5">
              <button
                type="button"
                title={t('composer.heading')}
                onClick={() => insertFormat('heading')}
                className="btn btn-ghost btn-xs font-semibold"
              >
                H
              </button>
              <button
                type="button"
                title={t('composer.bold')}
                onClick={() => insertFormat('bold')}
                className="btn btn-ghost btn-xs font-bold"
              >
                B
              </button>
              <button
                type="button"
                title={t('composer.italic')}
                onClick={() => insertFormat('italic')}
                className="btn btn-ghost btn-xs italic"
              >
                I
              </button>
              <button
                type="button"
                title={t('composer.strikethrough')}
                onClick={() => insertFormat('strike')}
                className="btn btn-ghost btn-xs line-through"
              >
                S
              </button>
              <span className="w-px h-4 bg-base-300 mx-1" aria-hidden="true" />
              <button
                type="button"
                title={t('composer.inlineCode')}
                onClick={() => insertFormat('code')}
                className="btn btn-ghost btn-xs font-mono"
              >
                {'</>'}
              </button>
              <button
                type="button"
                title={t('composer.code')}
                onClick={() => insertFormat('codeblock')}
                className="btn btn-ghost btn-xs font-mono"
              >
                {t('composer.code')}
              </button>
              <button
                type="button"
                title={t('composer.quote')}
                onClick={() => insertFormat('quote')}
                className="btn btn-ghost btn-xs"
              >
                {t('composer.quote')}
              </button>
              <button
                type="button"
                title={t('composer.list')}
                onClick={() => insertFormat('list')}
                className="btn btn-ghost btn-xs"
              >
                {t('composer.list')}
              </button>
              <button
                type="button"
                title={t('composer.table')}
                onClick={() => insertFormat('table')}
                className="btn btn-ghost btn-xs"
              >
                {t('composer.table')}
              </button>
              <button
                type="button"
                title={t('composer.link')}
                onClick={() => insertFormat('link')}
                className="btn btn-ghost btn-xs"
              >
                {t('composer.link')}
              </button>

              {onUploadAttachment && (
                <>
                  <span className="w-px h-4 bg-base-300 mx-1" aria-hidden="true" />
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => void handleFileChange(e)}
                  />
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="btn btn-ghost btn-xs gap-1"
                  >
                    {uploading ? t('composer.uploading') : t('composer.attachFile')}
                  </button>
                </>
              )}

              {renderSlot('composer.toolbar')}
            </div>

            <Suspense
              fallback={
                <textarea
                  rows={mode === 'thread' ? 10 : 5}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  disabled={submitting}
                  placeholder={placeholderText}
                  aria-label={t('composer.messageBody')}
                  className="textarea textarea-bordered w-full font-mono text-sm leading-relaxed"
                />
              }
            >
              <LazyCodeMirrorEditor
                ref={editorRef}
                value={content}
                format={format}
                placeholder={placeholderText}
                disabled={submitting}
                minHeightPx={mode === 'thread' ? 220 : 120}
                onChange={setContent}
              />
            </Suspense>
          </div>
        ) : (
          <div className="min-h-36 rounded-box border border-base-300 bg-base-200/40 p-4">
            {previewLoading ? (
              <div className="space-y-2">
                <div className="skeleton h-4 w-3/4" />
                <div className="skeleton h-4 w-1/2" />
              </div>
            ) : previewHtml ? (
              <div
                className="mr-prose"
                // biome-ignore lint/security/noDangerouslySetInnerHtml: server-rendered XSS-safe AST HTML
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
            ) : (
              <p className="text-sm text-base-content/55">{t('composer.nothingToPreview')}</p>
            )}
          </div>
        )}

        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {attachments.map((att) => {
              const isDeleting = deletingIds.has(att.id);
              return (
                <span key={att.id} className="badge badge-outline badge-sm gap-1.5 pr-1">
                  <span className="max-w-44 truncate">{att.filename}</span>
                  <button
                    type="button"
                    disabled={isDeleting}
                    aria-label={`Remove ${att.filename}`}
                    onClick={() => void handleDeleteAttachment(att)}
                    className="btn btn-ghost btn-xs btn-circle h-4 w-4 min-h-0 text-xs leading-none"
                  >
                    ×
                  </button>
                </span>
              );
            })}
          </div>
        )}

        {displayError && (
          <div role="alert" className="alert alert-error alert-soft py-2 text-sm">
            <span>{displayError}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          {onCancel && (
            <button
              type="button"
              disabled={submitting}
              onClick={onCancel}
              className="btn btn-ghost btn-sm"
            >
              {t('common.cancel')}
            </button>
          )}
          <button type="submit" disabled={!canSubmit} className="btn btn-primary btn-sm">
            {submitting
              ? mode === 'thread'
                ? t('composer.publishing')
                : t('composer.posting')
              : mode === 'thread'
                ? t('composer.publish')
                : t('thread.postReply')}
          </button>
        </div>
      </div>
    </form>
  );
}
