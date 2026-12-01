import type { ModQueuePageProps } from '@moiradi/theme-sdk';
import { useState } from 'react';
import { TimeLabel } from '../components/TimeLabel.js';
import { useI18n } from '../i18n.js';

export function ModQueuePage({
  isModerator,
  tab,
  loading,
  error,
  reports,
  reportFilter,
  pendingThreads,
  deletedThreads,
  announcements,
  filters,
  onTabChange,
  onReportFilterChange,
  onResolveReport,
  onApproveThread,
  onRejectThread,
  onRestoreThread,
  onCreateAnnouncement,
  onDeleteAnnouncement,
  onCreateFilter,
  onToggleFilter,
  onDeleteFilter,
  onNavigate,
}: ModQueuePageProps) {
  const { t } = useI18n();
  const [noteByReport, setNoteByReport] = useState<Readonly<Record<number, string>>>({});
  const [annTitle, setAnnTitle] = useState('');
  const [annContent, setAnnContent] = useState('');
  const [filterPattern, setFilterPattern] = useState('');
  const [filterMatchType, setFilterMatchType] = useState<'literal' | 'regex'>('literal');
  const [filterAction, setFilterAction] = useState<'replace' | 'moderate' | 'block'>('replace');
  const [filterReplacement, setFilterReplacement] = useState('***');

  if (!isModerator) {
    return (
      <div className="card bg-base-100 border border-base-300 p-8 text-center space-y-3">
        <p className="text-sm text-base-content/70">{t('mod.requiresMod')}</p>
        <div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('/')}>
            {t('common.backToBoards')}
          </button>
        </div>
      </div>
    );
  }

  const handleLink = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold tracking-tight">{t('mod.title')}</h1>
        <div role="tablist" className="tabs tabs-box tabs-sm">
          {(
            [
              { id: 'reports', label: t('mod.reports') },
              { id: 'pending', label: t('mod.pending') },
              { id: 'recycle', label: t('mod.recycleBin') },
              { id: 'manage', label: t('mod.wordFilters') },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => onTabChange(item.id)}
              className={`tab ${tab === item.id ? 'tab-active font-medium' : ''}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="alert alert-error alert-soft text-sm">
          <span>{error}</span>
        </div>
      )}

      {tab === 'reports' && (
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            {(['open', 'resolved', 'dismissed'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => onReportFilterChange(status)}
                className={`btn btn-xs capitalize ${
                  reportFilter === status ? 'btn-primary' : 'btn-ghost border border-base-300'
                }`}
              >
                {status}
              </button>
            ))}
          </div>

          {loading && reports.length === 0 ? (
            <div className="skeleton h-24 w-full" />
          ) : reports.length === 0 ? (
            <div className="card bg-base-100 border border-base-300 p-8 text-center text-sm text-base-content/60">
              {t('mod.noReportsStatus', { status: reportFilter })}
            </div>
          ) : (
            <div className="space-y-3">
              {reports.map((r) => {
                const targetHref =
                  r.threadId != null
                    ? r.targetType === 'post'
                      ? `/t/${r.threadId}#post-${r.targetId}`
                      : `/t/${r.threadId}`
                    : null;
                return (
                  <div key={r.id} className="card bg-base-100 border border-base-300 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="badge badge-outline badge-xs uppercase">
                          {r.targetType}
                        </span>
                        {targetHref ? (
                          <a
                            href={targetHref}
                            onClick={handleLink(targetHref)}
                            className="font-semibold text-primary hover:underline"
                          >
                            {r.targetTitle
                              ? `${r.targetTitle} (#${r.targetId})`
                              : `${t('common.topicNum', { id: r.threadId ?? 0 })} · #${r.targetId}`}
                          </a>
                        ) : (
                          <span className="font-semibold">#{r.targetId}</span>
                        )}
                        <span className="text-base-content/60">
                          {t('mod.reportedBy')}{' '}
                          {r.reporterName ?? `${t('common.member')} #${r.reporterId}`} ·{' '}
                          <TimeLabel iso={r.createdAt} />
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {targetHref && (
                          <a
                            href={targetHref}
                            onClick={handleLink(targetHref)}
                            className="btn btn-ghost btn-xs border border-base-300"
                          >
                            {t('mod.viewTopic')}
                          </a>
                        )}
                        <span
                          className={`badge badge-xs capitalize ${
                            r.status === 'open'
                              ? 'badge-warning badge-soft'
                              : r.status === 'resolved'
                                ? 'badge-success badge-soft'
                                : 'badge-ghost'
                          }`}
                        >
                          {r.status}
                        </span>
                      </div>
                    </div>

                    {r.targetExcerpt && (
                      <blockquote className="text-xs text-base-content/70 bg-base-200/50 border-l-2 border-base-300 px-3 py-2 rounded-r">
                        {r.targetExcerpt}
                      </blockquote>
                    )}

                    <p className="text-sm text-base-content/90">
                      <span className="text-xs font-medium text-base-content/60 mr-1.5">
                        {t('mod.reasonLabel')}
                      </span>
                      {r.reason}
                    </p>

                    {r.status === 'open' ? (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="text"
                          placeholder={t('mod.resolutionNotePlaceholder')}
                          value={noteByReport[r.id] ?? ''}
                          onChange={(e) =>
                            setNoteByReport((prev) => ({ ...prev, [r.id]: e.target.value }))
                          }
                          className="input input-bordered input-xs flex-1 min-w-48"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            void onResolveReport(r.id, 'resolved', noteByReport[r.id] ?? '')
                          }
                          className="btn btn-success btn-xs"
                        >
                          {t('mod.resolve')}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void onResolveReport(r.id, 'dismissed', noteByReport[r.id] ?? '')
                          }
                          className="btn btn-ghost btn-xs border border-base-300"
                        >
                          {t('mod.dismiss')}
                        </button>
                      </div>
                    ) : (
                      r.resolutionNote && (
                        <div className="text-xs text-base-content/60">
                          {t('mod.noteLabel')} {r.resolutionNote}
                        </div>
                      )
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {tab === 'pending' && (
        <section className="space-y-3">
          {loading && pendingThreads.length === 0 ? (
            <div className="skeleton h-24 w-full" />
          ) : pendingThreads.length === 0 ? (
            <div className="card bg-base-100 border border-base-300 p-8 text-center text-sm text-base-content/60">
              {t('mod.noPendingTopics')}
            </div>
          ) : (
            <div className="card bg-base-100 border border-base-300 divide-y divide-base-200">
              {pendingThreads.map((thread) => (
                <div key={thread.id} className="px-4 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <a
                      href={`/t/${thread.id}`}
                      onClick={handleLink(`/t/${thread.id}`)}
                      className="text-sm font-semibold text-primary hover:underline truncate block"
                    >
                      {thread.subject}
                    </a>
                    <div className="text-xs text-base-content/60">
                      {thread.author?.displayName ??
                        thread.author?.username ??
                        `${t('common.member')} #${thread.authorId ?? 0}`}{' '}
                      · <TimeLabel iso={thread.lastPostAt} />
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onApproveThread(thread.id)}
                      className="btn btn-success btn-xs"
                    >
                      {t('mod.approve')}
                    </button>
                    {onRejectThread && (
                      <button
                        type="button"
                        onClick={() => void onRejectThread(thread.id)}
                        className="btn btn-ghost btn-xs border border-error/40 text-error"
                      >
                        {t('mod.reject')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'recycle' && (
        <section className="space-y-3">
          {loading && deletedThreads.length === 0 ? (
            <div className="skeleton h-24 w-full" />
          ) : deletedThreads.length === 0 ? (
            <div className="card bg-base-100 border border-base-300 p-8 text-center text-sm text-base-content/60">
              {t('mod.recycleBinEmpty')}
            </div>
          ) : (
            <div className="card bg-base-100 border border-base-300 divide-y divide-base-200">
              {deletedThreads.map((thread) => (
                <div key={thread.id} className="px-4 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{thread.subject}</div>
                    <div className="text-xs text-base-content/60">
                      {thread.author?.displayName ??
                        thread.author?.username ??
                        `${t('common.member')} #${thread.authorId ?? 0}`}{' '}
                      · <TimeLabel iso={thread.lastPostAt} />
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={`/f/${thread.forumId}`}
                      onClick={handleLink(`/f/${thread.forumId}`)}
                      className="btn btn-ghost btn-xs"
                    >
                      {t('common.boardNum', { id: thread.forumId })}
                    </a>
                    <button
                      type="button"
                      onClick={() => void onRestoreThread(thread.id)}
                      className="btn btn-primary btn-xs"
                    >
                      {t('mod.restore')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'manage' && (
        <div className="space-y-6">
          <section className="card bg-base-100 border border-base-300">
            <div className="card-body p-5 space-y-4">
              <h2 className="text-base font-semibold">{t('mod.siteAnnouncements')}</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!annTitle.trim() || !annContent.trim()) return;
                  void onCreateAnnouncement({ title: annTitle.trim(), content: annContent.trim() });
                  setAnnTitle('');
                  setAnnContent('');
                }}
                className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
              >
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-base-content/75">
                    {t('admin.ann.title')}
                  </span>
                  <input
                    type="text"
                    required
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    placeholder={t('admin.ann.titlePlaceholder')}
                    className="input input-bordered input-sm w-full"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-base-content/75">
                    {t('admin.ann.message')}
                  </span>
                  <input
                    type="text"
                    required
                    value={annContent}
                    onChange={(e) => setAnnContent(e.target.value)}
                    placeholder={t('mod.shortBannerPlaceholder')}
                    className="input input-bordered input-sm w-full"
                  />
                </label>
                <button type="submit" className="btn btn-primary btn-sm">
                  {t('mod.publishAnnouncement')}
                </button>
              </form>

              {announcements.length === 0 ? (
                <p className="text-xs text-base-content/60">{t('admin.ann.empty')}</p>
              ) : (
                <ul className="divide-y divide-base-200">
                  {announcements.map((a) => (
                    <li
                      key={a.id}
                      className="py-2.5 flex items-center justify-between gap-3 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate">{a.title}</div>
                        <div className="text-xs text-base-content/65 truncate">{a.content}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onDeleteAnnouncement(a.id)}
                        className="btn btn-ghost btn-xs text-error shrink-0"
                      >
                        {t('common.delete')}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="card bg-base-100 border border-base-300">
            <div className="card-body p-5 space-y-4">
              <h2 className="text-base font-semibold">{t('mod.contentFilters')}</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!filterPattern.trim()) return;
                  void onCreateFilter({
                    pattern: filterPattern.trim(),
                    matchType: filterMatchType,
                    action: filterAction,
                    replacement: filterReplacement,
                  });
                  setFilterPattern('');
                }}
                className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
              >
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-base-content/75">
                    {t('mod.pattern')}
                  </span>
                  <input
                    type="text"
                    required
                    value={filterPattern}
                    onChange={(e) => setFilterPattern(e.target.value)}
                    placeholder={t('mod.patternPlaceholder')}
                    className="input input-bordered input-sm w-full"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-base-content/75">{t('mod.match')}</span>
                  <select
                    value={filterMatchType}
                    onChange={(e) => setFilterMatchType(e.target.value as 'literal' | 'regex')}
                    className="select select-bordered select-sm w-full"
                  >
                    <option value="literal">{t('mod.exactText')}</option>
                    <option value="regex">{t('mod.regex')}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-base-content/75">
                    {t('mod.action')}
                  </span>
                  <select
                    value={filterAction}
                    onChange={(e) =>
                      setFilterAction(e.target.value as 'replace' | 'moderate' | 'block')
                    }
                    className="select select-bordered select-sm w-full"
                  >
                    <option value="replace">{t('mod.replace')}</option>
                    <option value="moderate">{t('mod.holdForReview')}</option>
                    <option value="block">{t('mod.block')}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-base-content/75">
                    {t('mod.replacement')}
                  </span>
                  <input
                    type="text"
                    value={filterReplacement}
                    onChange={(e) => setFilterReplacement(e.target.value)}
                    className="input input-bordered input-sm w-full"
                  />
                </label>
                <button type="submit" className="btn btn-primary btn-sm">
                  {t('mod.addFilter')}
                </button>
              </form>

              {filters.length === 0 ? (
                <p className="text-xs text-base-content/60">{t('mod.noFilters')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="table table-sm">
                    <thead>
                      <tr>
                        <th>{t('mod.pattern')}</th>
                        <th>{t('mod.match')}</th>
                        <th>{t('mod.action')}</th>
                        <th>{t('mod.replacement')}</th>
                        <th>{t('mod.enabled')}</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {filters.map((f) => (
                        <tr key={f.id}>
                          <td className="font-mono text-xs">{f.pattern}</td>
                          <td className="text-xs">{f.matchType}</td>
                          <td className="text-xs capitalize">{f.action}</td>
                          <td className="font-mono text-xs">{f.replacement}</td>
                          <td>
                            <input
                              type="checkbox"
                              checked={f.isEnabled}
                              onChange={(e) => void onToggleFilter(f.id, e.target.checked)}
                              className="toggle toggle-primary toggle-xs"
                            />
                          </td>
                          <td className="text-right">
                            <button
                              type="button"
                              onClick={() => void onDeleteFilter(f.id)}
                              className="btn btn-ghost btn-xs text-error"
                            >
                              {t('common.delete')}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
