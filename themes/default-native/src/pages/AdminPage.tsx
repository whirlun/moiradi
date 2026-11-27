import type { AdminPageProps } from '@moiradi/theme-sdk';
import { useState } from 'react';
import { TimeLabel } from '../components/TimeLabel.js';

type AdminTab = 'themes' | 'plugins' | 'settings' | 'audit';

export function AdminPage({
  isAdmin,
  loading,
  error,
  themes,
  checkpoints,
  plugins,
  settings,
  auditLogs,
  onActivateTheme,
  onCreateCheckpoint,
  onRollbackCheckpoint,
  onUpdateSetting,
  onNavigate,
}: AdminPageProps) {
  const [tab, setTab] = useState<AdminTab>('themes');
  const [settingKey, setSettingKey] = useState('');
  const [settingVal, setSettingVal] = useState('');

  if (!isAdmin) {
    return (
      <div className="card bg-base-100 border border-base-300 p-8 text-center space-y-3">
        <p className="text-sm text-base-content/70">Administrator privileges are required.</p>
        <div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('/')}>
            Back to Boards
          </button>
        </div>
      </div>
    );
  }

  const handleSaveSetting = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const key = settingKey.trim();
    if (!key) return;
    let parsed: unknown = settingVal;
    try {
      parsed = JSON.parse(settingVal);
    } catch {
      parsed = settingVal;
    }
    await onUpdateSetting(key, parsed);
    setSettingKey('');
    setSettingVal('');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold tracking-tight">Admin</h1>
        <div className="join" role="tablist" aria-label="Admin sections">
          {(
            [
              { id: 'themes', label: 'Themes' },
              { id: 'plugins', label: 'Plugins' },
              { id: 'settings', label: 'Settings' },
              { id: 'audit', label: 'Audit Log' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`join-item btn btn-xs ${
                tab === item.id ? 'btn-neutral' : 'btn-ghost border border-base-300'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="alert alert-error alert-soft py-2.5 text-sm">
          <span>{error}</span>
        </div>
      )}

      {loading && themes.length === 0 && plugins.length === 0 ? (
        <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
          <div className="skeleton h-10 w-full" />
          <div className="skeleton h-10 w-full" />
        </div>
      ) : tab === 'themes' ? (
        <div className="space-y-5">
          <section className="card bg-base-100 border border-base-300 overflow-hidden">
            <div className="px-5 py-3 border-b border-base-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Theme Packs</h2>
              <button
                type="button"
                onClick={() => void onCreateCheckpoint()}
                className="btn btn-ghost btn-xs border border-base-300"
              >
                Create checkpoint
              </button>
            </div>
            <div className="divide-y divide-base-200">
              {themes.map((t) => (
                <div
                  key={t.id}
                  className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm">{t.name}</span>
                      <span className="text-xs text-base-content/55">v{t.version}</span>
                      <span
                        className={`badge badge-xs ${
                          t.status === 'active'
                            ? 'badge-success badge-soft'
                            : t.status === 'staged'
                              ? 'badge-warning badge-soft'
                              : 'badge-ghost'
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-base-content/50 mt-0.5">
                      {t.id} · {t.engine}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={`/?previewTheme=${encodeURIComponent(t.id)}`}
                      className="btn btn-ghost btn-xs border border-base-300"
                    >
                      Preview
                    </a>
                    {t.status !== 'active' && (
                      <button
                        type="button"
                        onClick={() => void onActivateTheme(t.id)}
                        className="btn btn-primary btn-xs"
                      >
                        Activate
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {checkpoints.length > 0 && (
            <section className="card bg-base-100 border border-base-300 overflow-hidden">
              <div className="px-5 py-3 border-b border-base-200 text-sm font-semibold">
                Checkpoints
              </div>
              <div className="divide-y divide-base-200">
                {checkpoints.map((cp) => (
                  <div key={cp.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono font-medium">{cp.id}</div>
                      <TimeLabel iso={cp.createdAt} className="text-xs text-base-content/55" />
                    </div>
                    <button
                      type="button"
                      onClick={() => void onRollbackCheckpoint(cp.id)}
                      className="btn btn-ghost btn-xs border border-base-300"
                    >
                      Rollback
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : tab === 'plugins' ? (
        <section className="card bg-base-100 border border-base-300 overflow-hidden">
          <div className="divide-y divide-base-200">
            {plugins.map((p) => (
              <div key={p.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">
                    {p.name} <span className="text-xs text-base-content/55">v{p.version}</span>
                  </div>
                  <div className="text-xs font-mono text-base-content/50">
                    {p.id} · Ring {p.ring}
                  </div>
                </div>
                <span className="badge badge-success badge-soft badge-xs">{p.state}</span>
              </div>
            ))}
          </div>
        </section>
      ) : tab === 'settings' ? (
        <div className="space-y-4">
          <form
            onSubmit={(e) => void handleSaveSetting(e)}
            className="card bg-base-100 border border-base-300 p-4 flex flex-wrap items-center gap-2"
          >
            <input
              type="text"
              value={settingKey}
              onChange={(e) => setSettingKey(e.target.value)}
              placeholder="Setting key (e.g. site.name)"
              className="input input-bordered input-xs flex-1 min-w-40"
            />
            <input
              type="text"
              value={settingVal}
              onChange={(e) => setSettingVal(e.target.value)}
              placeholder="Value"
              className="input input-bordered input-xs flex-1 min-w-40"
            />
            <button type="submit" disabled={!settingKey.trim()} className="btn btn-primary btn-xs">
              Save
            </button>
          </form>

          <section className="card bg-base-100 border border-base-300 overflow-hidden">
            <div className="divide-y divide-base-200">
              {settings.length === 0 ? (
                <div className="p-6 text-center text-xs text-base-content/55">
                  No custom settings saved yet.
                </div>
              ) : (
                settings.map((s) => (
                  <div key={s.key} className="px-5 py-3 flex items-center justify-between gap-3">
                    <span className="text-xs font-mono font-medium">{s.key}</span>
                    <span className="text-xs font-mono text-base-content/70">
                      {JSON.stringify(s.valueJson)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      ) : (
        <section className="card bg-base-100 border border-base-300 overflow-hidden">
          <div className="divide-y divide-base-200">
            {auditLogs.length === 0 ? (
              <div className="p-6 text-center text-xs text-base-content/55">
                No audit log entries yet.
              </div>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium">{log.action}</div>
                    <div className="text-xs text-base-content/55">
                      {log.targetType}:{log.targetId}
                      {log.actorUserId !== null ? ` · Member #${log.actorUserId}` : ''}
                    </div>
                  </div>
                  <TimeLabel iso={log.createdAt} className="text-xs text-base-content/55" />
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </div>
  );
}
