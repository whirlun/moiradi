import type {
  AdminPageProps,
  AdminSection,
  MessageKey,
  ThemeAdminAuditItem,
  ThemeAdminPageviewPoint,
  ThemeForumNode,
} from '@moiradi/theme-sdk';
import { useState } from 'react';
import { TimeLabel } from '../components/TimeLabel.js';
import { useI18n } from '../i18n.js';

interface NavGroup {
  readonly headingKey: MessageKey;
  readonly items: readonly { readonly id: AdminSection; readonly labelKey: MessageKey }[];
}

const ADMIN_NAV_GROUPS: readonly NavGroup[] = [
  {
    headingKey: 'admin.group.overview',
    items: [{ id: 'dashboard', labelKey: 'admin.nav.dashboard' }],
  },
  {
    headingKey: 'admin.group.content',
    items: [
      { id: 'boards', labelKey: 'admin.nav.boards' },
      { id: 'tags', labelKey: 'admin.nav.tags' },
      { id: 'announcements', labelKey: 'admin.nav.announcements' },
      { id: 'moderation', labelKey: 'admin.nav.moderation' },
    ],
  },
  { headingKey: 'admin.group.members', items: [{ id: 'users', labelKey: 'admin.nav.users' }] },
  {
    headingKey: 'admin.group.site',
    items: [
      { id: 'settings', labelKey: 'admin.nav.settings' },
      { id: 'themes', labelKey: 'admin.nav.themes' },
      { id: 'plugins', labelKey: 'admin.nav.plugins' },
      { id: 'audit', labelKey: 'admin.nav.audit' },
      { id: 'diagnostics', labelKey: 'admin.nav.diagnostics' },
    ],
  },
];

interface FlatForumItem {
  readonly node: ThemeForumNode;
  readonly depth: number;
}

function flattenForumsWithDepth(nodes: readonly ThemeForumNode[], depth = 0): FlatForumItem[] {
  const out: FlatForumItem[] = [];
  for (const n of nodes) {
    out.push({ node: n, depth });
    if (n.children.length > 0) {
      out.push(...flattenForumsWithDepth(n.children, depth + 1));
    }
  }
  return out;
}

function collectDescendantIds(node: ThemeForumNode): Set<number> {
  const ids = new Set<number>([node.id]);
  for (const child of node.children) {
    for (const cid of collectDescendantIds(child)) {
      ids.add(cid);
    }
  }
  return ids;
}

function formatPluginDisplayName(id: string): string {
  const short = id.replace(/^@moiradi\/plugin-/, '');
  const map: Record<string, string> = {
    forum: 'Forum',
    credits: 'Credits',
    attachments: 'Attachments',
    notifications: 'Notifications',
    dm: 'Direct Messages',
    search: 'Search',
    admin: 'Admin Panel',
    'php-compat': 'Classic Compatibility',
  };
  return map[short] ?? short;
}

const SETTING_LABELS: Record<string, string> = {
  'site.name': 'Site Name',
  'site.description': 'Description',
  'site.locale': 'Default Language',
  'site.renderMode': 'Display Mode',
  'auth.allowRegistration': 'Open Registration',
  'auth.requireEmailVerification': 'Email Verification',
  'credits.enabled': 'Points & Rewards',
  'dm.enabled': 'Direct Messages',
  'analytics.trackPageviews': 'Track Pageviews',
  'analytics.excludeCrawlers': 'Exclude Crawlers',
  'analytics.retentionDays': 'Analytics Retention (days)',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  'setting.update': 'Updated setting',
  'board.create': 'Created board',
  'board.update': 'Updated board',
  'user.role_change': 'Changed member role',
  'user.status_change': 'Updated member status',
  'theme.activate': 'Activated theme',
  'theme.checkpoint': 'Saved snapshot',
  'theme.rollback': 'Restored snapshot',
};

function formatSettingValue(key: string, val: unknown): string {
  if (key === 'site.renderMode') {
    if (val === 'all-native') return 'Modern';
    if (val === 'hybrid') return 'Hybrid';
    if (val === 'all-classic') return 'Classic';
  }
  if (typeof val === 'boolean') return val ? 'Enabled' : 'Disabled';
  if (val === null || val === undefined || val === '') return '(empty)';
  if (typeof val === 'string') return `"${val}"`;
  return JSON.stringify(val);
}

function formatAuditAction(log: ThemeAdminAuditItem): string {
  const { isCategory } = log.metadataJson ?? {};
  if (log.action === 'board.create' && isCategory === true) {
    return 'Created category';
  }
  return AUDIT_ACTION_LABELS[log.action] ?? log.action;
}

function formatAuditDetails(log: ThemeAdminAuditItem): string {
  const meta = log.metadataJson ?? {};
  const {
    key: metaKey,
    value,
    previousValue,
    name: metaName,
    visibility,
    roleSlug,
    status: metaStatus,
    reason: metaReason,
  } = meta;

  if (log.action === 'setting.update') {
    const key = typeof metaKey === 'string' ? metaKey : log.targetId;
    const label = SETTING_LABELS[key] ?? key;
    if ('value' in meta) {
      const next = formatSettingValue(key, value);
      if ('previousValue' in meta && previousValue !== undefined) {
        const prev = formatSettingValue(key, previousValue);
        return `${label}: ${prev} → ${next}`;
      }
      return `${label} → ${next}`;
    }
    return label;
  }
  if (log.action === 'board.create' || log.action === 'board.update') {
    const name = typeof metaName === 'string' ? metaName : `Board #${log.targetId}`;
    const vis = typeof visibility === 'string' ? ` (${visibility})` : '';
    return `${name}${vis}`;
  }
  if (log.action === 'user.role_change') {
    const target = log.targetUsername ? `@${log.targetUsername}` : `User #${log.targetId}`;
    const role =
      typeof roleSlug === 'string' ? roleSlug.charAt(0).toUpperCase() + roleSlug.slice(1) : '';
    return role ? `${target} → ${role}` : target;
  }
  if (log.action === 'user.status_change') {
    const target = log.targetUsername ? `@${log.targetUsername}` : `User #${log.targetId}`;
    const status = typeof metaStatus === 'string' ? metaStatus : '';
    const reason = typeof metaReason === 'string' && metaReason ? ` — ${metaReason}` : '';
    return status ? `${target} → ${status}${reason}` : target;
  }
  if (log.action === 'theme.activate') {
    return `Theme ${log.targetId}`;
  }
  if (log.action === 'theme.checkpoint' || log.action === 'theme.rollback') {
    return `Snapshot ${log.targetId}`;
  }
  return `${log.targetType} ${log.targetId}`;
}

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[1]}/${parts[2]}`;
}

function PageviewsChart({ points }: { readonly points: readonly ThemeAdminPageviewPoint[] }) {
  const width = 680;
  const height = 180;
  const padLeft = 36;
  const padRight = 10;
  const padTop = 12;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const totals = points.map((p) => p.loggedIn + p.anonymous + p.crawlers);
  const maxVal = Math.max(4, ...totals);
  const stepCount = 4;
  const niceMax = Math.ceil(maxVal / stepCount) * stepCount;
  const barSlot = points.length > 0 ? plotW / points.length : plotW;
  const barW = Math.max(4, Math.min(22, barSlot * 0.68));
  const labelEvery = points.length > 14 ? 5 : 1;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-44 select-none"
      role="img"
      aria-label="Consolidated pageviews chart"
    >
      {Array.from({ length: stepCount + 1 }, (_, i) => {
        const val = Math.round((niceMax / stepCount) * i);
        const y = padTop + plotH - (i / stepCount) * plotH;
        return (
          <g key={val}>
            <line
              x1={padLeft}
              y1={y}
              x2={width - padRight}
              y2={y}
              stroke="currentColor"
              strokeOpacity="0.12"
              strokeWidth="1"
            />
            <text
              x={padLeft - 6}
              y={y + 3}
              textAnchor="end"
              fontSize="10"
              fill="currentColor"
              fillOpacity="0.55"
            >
              {val}
            </text>
          </g>
        );
      })}

      {points.map((p, idx) => {
        const x = padLeft + idx * barSlot + (barSlot - barW) / 2;
        const hLogged = (p.loggedIn / niceMax) * plotH;
        const hAnon = (p.anonymous / niceMax) * plotH;
        const hCrawl = (p.crawlers / niceMax) * plotH;
        const yLogged = padTop + plotH - hLogged;
        const yAnon = yLogged - hAnon;
        const yCrawl = yAnon - hCrawl;
        const total = p.loggedIn + p.anonymous + p.crawlers;
        const showLabel = idx % labelEvery === 0 || idx === points.length - 1;

        return (
          <g key={p.date}>
            <title>
              {`${p.date}: ${total} views (${p.loggedIn} logged-in, ${p.anonymous} anonymous, ${p.crawlers} crawlers)`}
            </title>
            {hLogged > 0 && (
              <rect x={x} y={yLogged} width={barW} height={hLogged} fill="#0ea5e9" rx="1" />
            )}
            {hAnon > 0 && (
              <rect x={x} y={yAnon} width={barW} height={hAnon} fill="#84cc16" rx="1" />
            )}
            {hCrawl > 0 && (
              <rect x={x} y={yCrawl} width={barW} height={hCrawl} fill="#9333ea" rx="1" />
            )}
            {total === 0 && (
              <rect
                x={x}
                y={padTop + plotH - 2}
                width={barW}
                height={2}
                fill="currentColor"
                fillOpacity="0.1"
                rx="1"
              />
            )}
            {showLabel && (
              <text
                x={x + barW / 2}
                y={height - 6}
                textAnchor="middle"
                fontSize="9.5"
                fill="currentColor"
                fillOpacity="0.55"
              >
                {formatShortDate(p.date)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function TrendSparklineCard({
  title,
  values,
  dates,
  accent,
}: {
  readonly title: string;
  readonly values: readonly number[];
  readonly dates: readonly string[];
  readonly accent: string;
}) {
  const sum = values.reduce((a, b) => a + b, 0);
  const w = 220;
  const h = 64;
  const padX = 4;
  const padY = 8;
  const maxVal = Math.max(1, ...values);
  const coords = values.map((v, idx) => {
    const x = values.length > 1 ? padX + (idx / (values.length - 1)) * (w - padX * 2) : w / 2;
    const y = padY + (1 - v / maxVal) * (h - padY * 2);
    return { x, y, v, date: dates[idx] ?? '' };
  });
  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    coords.length > 0
      ? `${linePath} L${coords[coords.length - 1]?.x.toFixed(1)},${h - padY} L${coords[0]?.x.toFixed(1)},${h - padY} Z`
      : '';

  return (
    <div className="card bg-base-100 border border-base-300 p-4 space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-base-content/70">{title}</span>
        <span className="text-xl font-bold tabular-nums" style={{ color: accent }}>
          {sum.toLocaleString()}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-16 overflow-visible"
        role="img"
        aria-label={`${title} trend`}
      >
        {areaPath && <path d={areaPath} fill={accent} fillOpacity="0.12" />}
        {linePath && (
          <path d={linePath} fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round" />
        )}
        {coords.map((c) => (
          <circle
            key={c.date}
            cx={c.x}
            cy={c.y}
            r="2.5"
            fill={accent}
            fillOpacity={c.v > 0 ? 0.9 : 0}
          >
            <title>{`${c.date}: ${c.v}`}</title>
          </circle>
        ))}
      </svg>
    </div>
  );
}

export function AdminPage({
  isAdmin,
  currentUserId = null,
  section = 'dashboard',
  loading,
  error,
  forums = [],
  tags = [],
  announcements = [],
  reports = [],
  pendingThreads = [],
  deletedThreads = [],
  filters = [],
  users = [],
  themes,
  checkpoints,
  plugins,
  settings,
  auditLogs,
  dashboardStats = null,
  diagnostics = null,
  onLoadDashboardStats,
  onRefreshDiagnostics,
  onActivateTheme,
  onCreateCheckpoint,
  onRollbackCheckpoint,
  onUpdateSetting,
  onUpdateSettings,
  onCreateForum,
  onUpdateForum,
  onCreateTag,
  onUpdateTag,
  onDeleteTag,
  onCreateAnnouncement,
  onUpdateAnnouncement,
  onDeleteAnnouncement,
  onResolveReport,
  onApproveThread,
  onRejectThread,
  onRestoreThread,
  onCreateFilter,
  onUpdateFilter,
  onToggleFilter,
  onDeleteFilter,
  onSearchUsers,
  onUpdateUserStatus,
  onSetUserRole,
  onFilterAudit,
  onNavigate,
}: AdminPageProps) {
  const { t } = useI18n();
  // Boards form state
  const [boardName, setBoardName] = useState('');
  const [boardSlug, setBoardSlug] = useState('');
  const [boardDesc, setBoardDesc] = useState('');
  const [boardIsCategory, setBoardIsCategory] = useState(false);
  const [boardParentId, setBoardParentId] = useState<string>('');
  const [editingBoardId, setEditingBoardId] = useState<number | null>(null);
  const [editBoardName, setEditBoardName] = useState('');
  const [editBoardSlug, setEditBoardSlug] = useState('');
  const [editBoardDesc, setEditBoardDesc] = useState('');
  const [editBoardParentId, setEditBoardParentId] = useState<string>('');
  const [editBoardIsCategory, setEditBoardIsCategory] = useState(false);
  const [editBoardVisibility, setEditBoardVisibility] = useState<
    'public' | 'unlisted' | 'private' | 'archived'
  >('public');
  const [editBoardOrder, setEditBoardOrder] = useState('0');

  // Tags form state
  const [tagName, setTagName] = useState('');
  const [tagSlug, setTagSlug] = useState('');
  const [tagColor, setTagColor] = useState('#2563eb');
  const [tagForumId, setTagForumId] = useState<string>('');
  const [editingTagId, setEditingTagId] = useState<number | null>(null);
  const [editTagName, setEditTagName] = useState('');
  const [editTagSlug, setEditTagSlug] = useState('');
  const [editTagColor, setEditTagColor] = useState('#2563eb');
  const [editTagForumId, setEditTagForumId] = useState<string>('');

  // Announcements form state
  const [annTitle, setAnnTitle] = useState('');
  const [annContent, setAnnContent] = useState('');
  const [editingAnnId, setEditingAnnId] = useState<number | null>(null);
  const [editAnnTitle, setEditAnnTitle] = useState('');
  const [editAnnContent, setEditAnnContent] = useState('');

  // Moderation sub-tab & filter state
  const [modTab, setModTab] = useState<'reports' | 'pending' | 'recycle' | 'filters'>('reports');
  const [filterPattern, setFilterPattern] = useState('');
  const [filterMatchType, setFilterMatchType] = useState<'literal' | 'regex'>('literal');
  const [filterAction, setFilterAction] = useState<'replace' | 'moderate' | 'block'>('replace');
  const [filterReplacement, setFilterReplacement] = useState('***');
  const [editingFilterId, setEditingFilterId] = useState<number | null>(null);
  const [editFilterPattern, setEditFilterPattern] = useState('');
  const [editFilterMatchType, setEditFilterMatchType] = useState<'literal' | 'regex'>('literal');
  const [editFilterAction, setEditFilterAction] = useState<'replace' | 'moderate' | 'block'>(
    'replace',
  );
  const [editFilterReplacement, setEditFilterReplacement] = useState('');

  // Users search state
  const [userQuery, setUserQuery] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState('');

  // Structured Site Settings draft (zero useEffect)
  const settingsMap = new Map(settings.map((s) => [s.key, s.valueJson]));
  const [settingsDraft, setSettingsDraft] = useState<{
    readonly siteName?: string;
    readonly siteDescription?: string;
    readonly locale?: string;
    readonly renderMode?: string;
    readonly allowRegistration?: boolean;
    readonly requireEmailVerification?: boolean;
    readonly creditsEnabled?: boolean;
    readonly dmEnabled?: boolean;
    readonly trackPageviews?: boolean;
    readonly excludeCrawlers?: boolean;
    readonly retentionDays?: number;
  }>({});

  // Audit filter state
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditTargetFilter, setAuditTargetFilter] = useState('');
  const [statsRangeDays, setStatsRangeDays] = useState<7 | 30>(30);

  if (!isAdmin) {
    return (
      <div className="card bg-base-100 border border-base-300 p-8 text-center space-y-3">
        <p className="text-sm text-base-content/70">{t('admin.requiresAdmin')}</p>
        <div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('/')}>
            {t('common.backToForum')}
          </button>
        </div>
      </div>
    );
  }

  const flatBoards = flattenForumsWithDepth(forums);
  const allBoards = flatBoards.map((f) => f.node);
  const boardNameById = new Map(allBoards.map((b) => [b.id, b.name]));
  const totalTopics = allBoards.reduce((sum, b) => sum + b.threadsCount, 0);
  const totalPosts = allBoards.reduce((sum, b) => sum + b.postsCount, 0);
  const needsAttention = reports.length + pendingThreads.length;

  const savedSiteName =
    typeof settingsMap.get('site.name') === 'string'
      ? (settingsMap.get('site.name') as string)
      : 'Moiradi';
  const savedSiteDesc =
    typeof settingsMap.get('site.description') === 'string'
      ? (settingsMap.get('site.description') as string)
      : '';
  const savedLocale =
    typeof settingsMap.get('site.locale') === 'string'
      ? (settingsMap.get('site.locale') as string)
      : 'en-US';
  const savedRenderMode =
    typeof settingsMap.get('site.renderMode') === 'string'
      ? (settingsMap.get('site.renderMode') as string)
      : 'all-native';
  const savedAllowReg =
    typeof settingsMap.get('auth.allowRegistration') === 'boolean'
      ? (settingsMap.get('auth.allowRegistration') as boolean)
      : true;
  const savedRequireVerify =
    typeof settingsMap.get('auth.requireEmailVerification') === 'boolean'
      ? (settingsMap.get('auth.requireEmailVerification') as boolean)
      : false;
  const savedCreditsEnabled =
    typeof settingsMap.get('credits.enabled') === 'boolean'
      ? (settingsMap.get('credits.enabled') as boolean)
      : true;
  const savedDmEnabled =
    typeof settingsMap.get('dm.enabled') === 'boolean'
      ? (settingsMap.get('dm.enabled') as boolean)
      : true;
  const savedTrackPageviews =
    typeof settingsMap.get('analytics.trackPageviews') === 'boolean'
      ? (settingsMap.get('analytics.trackPageviews') as boolean)
      : true;
  const savedExcludeCrawlers =
    typeof settingsMap.get('analytics.excludeCrawlers') === 'boolean'
      ? (settingsMap.get('analytics.excludeCrawlers') as boolean)
      : false;
  const savedRetentionDays =
    typeof settingsMap.get('analytics.retentionDays') === 'number'
      ? (settingsMap.get('analytics.retentionDays') as number)
      : 90;

  const siteNameVal = settingsDraft.siteName ?? savedSiteName;
  const siteDescVal = settingsDraft.siteDescription ?? savedSiteDesc;
  const localeVal = settingsDraft.locale ?? savedLocale;
  const renderModeVal = settingsDraft.renderMode ?? savedRenderMode;
  const allowRegVal = settingsDraft.allowRegistration ?? savedAllowReg;
  const requireVerifyVal = settingsDraft.requireEmailVerification ?? savedRequireVerify;
  const creditsEnabledVal = settingsDraft.creditsEnabled ?? savedCreditsEnabled;
  const dmEnabledVal = settingsDraft.dmEnabled ?? savedDmEnabled;
  const trackPageviewsVal = settingsDraft.trackPageviews ?? savedTrackPageviews;
  const excludeCrawlersVal = settingsDraft.excludeCrawlers ?? savedExcludeCrawlers;
  const retentionDaysVal = settingsDraft.retentionDays ?? savedRetentionDays;

  const changedSettings: { readonly key: string; readonly value: unknown }[] = [];
  if (siteNameVal !== savedSiteName) {
    changedSettings.push({ key: 'site.name', value: siteNameVal });
  }
  if (siteDescVal !== savedSiteDesc) {
    changedSettings.push({ key: 'site.description', value: siteDescVal });
  }
  if (localeVal !== savedLocale) {
    changedSettings.push({ key: 'site.locale', value: localeVal });
  }
  if (renderModeVal !== savedRenderMode) {
    changedSettings.push({ key: 'site.renderMode', value: renderModeVal });
  }
  if (allowRegVal !== savedAllowReg) {
    changedSettings.push({ key: 'auth.allowRegistration', value: allowRegVal });
  }
  if (requireVerifyVal !== savedRequireVerify) {
    changedSettings.push({ key: 'auth.requireEmailVerification', value: requireVerifyVal });
  }
  if (creditsEnabledVal !== savedCreditsEnabled) {
    changedSettings.push({ key: 'credits.enabled', value: creditsEnabledVal });
  }
  if (dmEnabledVal !== savedDmEnabled) {
    changedSettings.push({ key: 'dm.enabled', value: dmEnabledVal });
  }
  if (trackPageviewsVal !== savedTrackPageviews) {
    changedSettings.push({ key: 'analytics.trackPageviews', value: trackPageviewsVal });
  }
  if (excludeCrawlersVal !== savedExcludeCrawlers) {
    changedSettings.push({ key: 'analytics.excludeCrawlers', value: excludeCrawlersVal });
  }
  if (retentionDaysVal !== savedRetentionDays) {
    changedSettings.push({ key: 'analytics.retentionDays', value: retentionDaysVal });
  }

  const handleLink = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(path);
  };

  const countForSection = (id: AdminSection): number | null => {
    if (id === 'boards') return allBoards.length;
    if (id === 'tags') return tags.length;
    if (id === 'announcements') return announcements.length;
    if (id === 'moderation') return needsAttention;
    if (id === 'users') return users.length;
    if (id === 'themes') return themes.length;
    if (id === 'plugins') return plugins.length;
    return null;
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
      {/* Sidebar */}
      <aside className="lg:col-span-1 card bg-base-100 border border-base-300 p-3 space-y-4">
        <div className="flex items-center justify-between px-2 pb-2 border-b border-base-200">
          <span className="font-bold text-sm tracking-tight">{t('admin.title')}</span>
          <a href="/" onClick={handleLink('/')} className="link link-hover text-xs">
            ← {t('nav.boards')}
          </a>
        </div>

        <nav aria-label="Admin sections" className="space-y-3">
          {ADMIN_NAV_GROUPS.map((group) => (
            <div key={group.headingKey} className="space-y-0.5">
              <div className="px-2 text-[11px] font-semibold uppercase tracking-wider text-base-content/50">
                {t(group.headingKey)}
              </div>
              <ul className="menu menu-sm p-0 w-full">
                {group.items.map((item) => {
                  const count = countForSection(item.id);
                  const path = item.id === 'dashboard' ? '/admin' : `/admin/${item.id}`;
                  const active = section === item.id;
                  return (
                    <li key={item.id}>
                      <a
                        href={path}
                        aria-current={active ? 'page' : undefined}
                        onClick={handleLink(path)}
                        className={`flex items-center justify-between ${
                          active ? 'menu-active font-semibold' : ''
                        }`}
                      >
                        <span>{t(item.labelKey)}</span>
                        {count !== null && count > 0 && (
                          <span
                            className={`badge badge-xs ${
                              item.id === 'moderation' ? 'badge-warning badge-soft' : 'badge-ghost'
                            }`}
                          >
                            {count}
                          </span>
                        )}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </aside>

      {/* Main Content */}
      <div className="lg:col-span-4 space-y-5">
        {error && (
          <div role="alert" className="alert alert-error alert-soft text-sm">
            <span>{error}</span>
          </div>
        )}

        {/* 1. DASHBOARD */}
        {section === 'dashboard' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-xl font-bold tracking-tight">{t('admin.nav.dashboard')}</h1>
              <div className="flex flex-wrap items-center gap-2">
                <div className="join">
                  {([7, 30] as const).map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => {
                        setStatsRangeDays(days);
                        void onLoadDashboardStats?.(days);
                      }}
                      className={`join-item btn btn-xs ${
                        statsRangeDays === days ? 'btn-primary' : 'btn-ghost border border-base-300'
                      }`}
                    >
                      {t('admin.dashboard.lastDays', { days })}
                    </button>
                  ))}
                </div>
                <a
                  href={`/api/v1/admin/stats/export?days=${statsRangeDays}&format=csv`}
                  download
                  className="btn btn-ghost btn-xs border border-base-300"
                >
                  {t('admin.dashboard.exportCsv')}
                </a>
                <a
                  href={`/api/v1/admin/stats/export?days=${statsRangeDays}&format=json`}
                  download
                  className="btn btn-ghost btn-xs border border-base-300"
                >
                  JSON
                </a>
              </div>
            </div>

            {/* Consolidated Pageviews */}
            <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">{t('admin.dashboard.pageviews')}</h2>
                  <div className="text-xs text-base-content/60">
                    {t('admin.dashboard.viewsInRange', {
                      count: (dashboardStats?.pageviews ?? [])
                        .reduce((sum, p) => sum + p.loggedIn + p.anonymous + p.crawlers, 0)
                        .toLocaleString(),
                      days: statsRangeDays,
                    })}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-base-content/75">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#0ea5e9]" />
                    {t('admin.dashboard.loggedIn')}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#84cc16]" />
                    {t('admin.dashboard.anonymous')}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#9333ea]" />
                    {t('admin.dashboard.crawlers')}
                  </span>
                </div>
              </div>
              <PageviewsChart points={dashboardStats?.pageviews ?? []} />
            </div>

            {/* Community Health Sparklines */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <TrendSparklineCard
                title={t('admin.dashboard.newMembers')}
                values={(dashboardStats?.daily ?? []).map((d) => d.newUsers)}
                dates={(dashboardStats?.daily ?? []).map((d) => d.date)}
                accent="#2563eb"
              />
              <TrendSparklineCard
                title={t('admin.dashboard.newTopics')}
                values={(dashboardStats?.daily ?? []).map((d) => d.newTopics)}
                dates={(dashboardStats?.daily ?? []).map((d) => d.date)}
                accent="#16a34a"
              />
              <TrendSparklineCard
                title={t('admin.dashboard.newPosts')}
                values={(dashboardStats?.daily ?? []).map((d) => d.newPosts)}
                dates={(dashboardStats?.daily ?? []).map((d) => d.date)}
                accent="#0891b2"
              />
            </div>

            {/* Activity Metrics, Top Searches & Member Breakdown */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
              <div className="space-y-4">
                <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
                  <h2 className="text-sm font-semibold">{t('admin.dashboard.activityMetrics')}</h2>
                  <div className="overflow-x-auto">
                    <table className="table table-sm">
                      <thead>
                        <tr>
                          <th>{t('admin.dashboard.metric')}</th>
                          <th className="text-right">{t('admin.dashboard.today')}</th>
                          <th className="text-right">{t('admin.dashboard.days7')}</th>
                          <th className="text-right">{t('admin.dashboard.days30')}</th>
                          <th className="text-right">{t('admin.dashboard.total')}</th>
                        </tr>
                      </thead>
                      <tbody className="tabular-nums">
                        <tr>
                          <td className="whitespace-nowrap">Pageviews</td>
                          <td className="text-right">
                            {(dashboardStats?.metrics.pageviews.today ?? 0).toLocaleString()}
                          </td>
                          <td className="text-right">
                            {(dashboardStats?.metrics.pageviews.last7d ?? 0).toLocaleString()}
                          </td>
                          <td className="text-right">
                            {(dashboardStats?.metrics.pageviews.last30d ?? 0).toLocaleString()}
                          </td>
                          <td className="text-right font-medium">
                            {(dashboardStats?.metrics.pageviews.total ?? 0).toLocaleString()}
                          </td>
                        </tr>
                        <tr>
                          <td className="whitespace-nowrap">New members</td>
                          <td className="text-right">
                            {(dashboardStats?.metrics.newUsers.today ?? 0).toLocaleString()}
                          </td>
                          <td className="text-right">
                            {(dashboardStats?.metrics.newUsers.last7d ?? 0).toLocaleString()}
                          </td>
                          <td className="text-right">
                            {(dashboardStats?.metrics.newUsers.last30d ?? 0).toLocaleString()}
                          </td>
                          <td className="text-right font-medium">
                            {(
                              dashboardStats?.metrics.newUsers.total ?? users.length
                            ).toLocaleString()}
                          </td>
                        </tr>
                        <tr>
                          <td className="whitespace-nowrap">New topics</td>
                          <td className="text-right">
                            {(dashboardStats?.metrics.newTopics.today ?? 0).toLocaleString()}
                          </td>
                          <td className="text-right">
                            {(dashboardStats?.metrics.newTopics.last7d ?? 0).toLocaleString()}
                          </td>
                          <td className="text-right">
                            {(dashboardStats?.metrics.newTopics.last30d ?? 0).toLocaleString()}
                          </td>
                          <td className="text-right font-medium">
                            {(
                              dashboardStats?.metrics.newTopics.total ?? totalTopics
                            ).toLocaleString()}
                          </td>
                        </tr>
                        <tr>
                          <td className="whitespace-nowrap">New posts</td>
                          <td className="text-right">
                            {(dashboardStats?.metrics.newPosts.today ?? 0).toLocaleString()}
                          </td>
                          <td className="text-right">
                            {(dashboardStats?.metrics.newPosts.last7d ?? 0).toLocaleString()}
                          </td>
                          <td className="text-right">
                            {(dashboardStats?.metrics.newPosts.last30d ?? 0).toLocaleString()}
                          </td>
                          <td className="text-right font-medium">
                            {(
                              dashboardStats?.metrics.newPosts.total ?? totalPosts
                            ).toLocaleString()}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Top Searches */}
                <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
                  <h2 className="text-sm font-semibold">
                    {t('admin.dashboard.topSearches', { days: statsRangeDays })}
                  </h2>
                  {(dashboardStats?.topSearches ?? []).length === 0 ? (
                    <p className="text-xs text-base-content/60">
                      {t('admin.dashboard.noSearches')}
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="table table-sm">
                        <thead>
                          <tr>
                            <th>Term</th>
                            <th className="text-right">Searches</th>
                            <th className="text-right">Unique</th>
                          </tr>
                        </thead>
                        <tbody className="tabular-nums">
                          {(dashboardStats?.topSearches ?? []).map((row) => (
                            <tr key={row.term}>
                              <td className="font-medium text-xs">{row.term}</td>
                              <td className="text-right text-xs">
                                {row.searches.toLocaleString()}
                              </td>
                              <td className="text-right text-xs text-base-content/70">
                                {row.uniqueUsers.toLocaleString()}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-4">
                <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold">
                      {t('admin.dashboard.memberBreakdown')}
                    </h2>
                    <a
                      href="/admin/users"
                      onClick={handleLink('/admin/users')}
                      className="link link-primary text-xs"
                    >
                      {t('admin.dashboard.manage')}
                    </a>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5 text-center">
                    <div className="rounded-lg bg-base-200/60 py-2.5 px-1">
                      <div className="text-lg font-bold tabular-nums">
                        {dashboardStats?.memberBreakdown.admins ?? 0}
                      </div>
                      <div className="text-[11px] text-base-content/65 truncate">Admins</div>
                    </div>
                    <div className="rounded-lg bg-base-200/60 py-2.5 px-1">
                      <div className="text-lg font-bold tabular-nums">
                        {dashboardStats?.memberBreakdown.moderators ?? 0}
                      </div>
                      <div className="text-[11px] text-base-content/65 truncate">Mods</div>
                    </div>
                    <div className="rounded-lg bg-base-200/60 py-2.5 px-1">
                      <div className="text-lg font-bold tabular-nums text-success">
                        {dashboardStats?.memberBreakdown.active ?? users.length}
                      </div>
                      <div className="text-[11px] text-base-content/65 truncate">Active</div>
                    </div>
                    <div className="rounded-lg bg-base-200/60 py-2.5 px-1">
                      <div className="text-lg font-bold tabular-nums text-warning">
                        {dashboardStats?.memberBreakdown.suspended ?? 0}
                      </div>
                      <div className="text-[11px] text-base-content/65 truncate">Suspended</div>
                    </div>
                    <div className="rounded-lg bg-base-200/60 py-2.5 px-1">
                      <div className="text-lg font-bold tabular-nums text-error">
                        {dashboardStats?.memberBreakdown.banned ?? 0}
                      </div>
                      <div className="text-[11px] text-base-content/65 truncate">Banned</div>
                    </div>
                  </div>
                </div>

                <div className="card flex-row bg-base-100 border border-base-300 p-5 items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold">
                      {t('admin.dashboard.moderationQueue')}
                    </h2>
                    <p className="text-xs text-base-content/65 mt-0.5">
                      {needsAttention === 0
                        ? t('admin.dashboard.allClear')
                        : `${reports.length} open report${reports.length === 1 ? '' : 's'} · ${pendingThreads.length} pending review`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('/admin/moderation')}
                    className={`btn btn-sm shrink-0 ${
                      needsAttention > 0 ? 'btn-warning' : 'btn-ghost border border-base-300'
                    }`}
                  >
                    {needsAttention > 0
                      ? `${t('admin.nav.moderation')} (${needsAttention})`
                      : t('admin.dashboard.openQueue')}
                  </button>
                </div>

                {/* Community Engagement & Storage */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="card bg-base-100 border border-base-300 p-3.5">
                    <div className="text-[11px] text-base-content/60">
                      {t('admin.dashboard.activeDauMau')}
                    </div>
                    <div className="text-base font-bold tabular-nums mt-0.5">
                      {dashboardStats?.communityHealth?.dau ?? 0} /{' '}
                      {dashboardStats?.communityHealth?.mau ?? 0}
                    </div>
                  </div>
                  <div className="card bg-base-100 border border-base-300 p-3.5">
                    <div className="text-[11px] text-base-content/60">
                      {t('admin.dashboard.unanswered')}
                    </div>
                    <div className="text-base font-bold tabular-nums mt-0.5">
                      {dashboardStats?.communityHealth?.unansweredTopics ?? 0}
                    </div>
                  </div>
                  <div className="card bg-base-100 border border-base-300 p-3.5">
                    <div className="text-[11px] text-base-content/60">
                      {t('admin.dashboard.uploads')}
                    </div>
                    <div className="text-base font-bold tabular-nums mt-0.5">
                      {formatBytes(dashboardStats?.communityHealth?.uploadsBytes ?? 0)}
                    </div>
                    <div className="text-[10px] text-base-content/55">
                      {dashboardStats?.communityHealth?.uploadsCount ?? 0} files
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 2. BOARDS */}
        {section === 'boards' && (
          <div className="space-y-5">
            <h1 className="text-xl font-bold tracking-tight">Boards</h1>

            {onCreateForum && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!boardName.trim()) return;
                  const slug =
                    boardSlug.trim() ||
                    boardName
                      .trim()
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, '-')
                      .replace(/^-|-$/g, '') ||
                    'board';
                  void onCreateForum({
                    parentId: boardParentId ? Number(boardParentId) : null,
                    isCategory: boardIsCategory,
                    name: boardName.trim(),
                    slug,
                    description: boardDesc.trim() || null,
                    visibility: 'public',
                  });
                  setBoardName('');
                  setBoardSlug('');
                  setBoardDesc('');
                }}
                className="card bg-base-100 border border-base-300 p-4 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-base-content/75">Name</span>
                    <input
                      type="text"
                      required
                      value={boardName}
                      onChange={(e) => setBoardName(e.target.value)}
                      placeholder="Announcements"
                      className="input input-bordered input-sm w-full"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-base-content/75">Slug</span>
                    <input
                      type="text"
                      value={boardSlug}
                      onChange={(e) => setBoardSlug(e.target.value)}
                      placeholder="announcements"
                      className="input input-bordered input-sm w-full"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-base-content/75">Parent</span>
                    <select
                      value={boardParentId}
                      onChange={(e) => setBoardParentId(e.target.value)}
                      className="select select-bordered select-sm w-full"
                    >
                      <option value="">None (top level)</option>
                      {flatBoards.map(({ node: b, depth }) => (
                        <option key={b.id} value={b.id}>
                          {'\u00A0'.repeat(depth * 3)}
                          {depth > 0 ? '↳ ' : ''}
                          {b.name}
                          {b.isCategory ? ' (Category)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={boardIsCategory}
                        onChange={(e) => setBoardIsCategory(e.target.checked)}
                        className="checkbox checkbox-xs"
                      />
                      <span>Category</span>
                    </label>
                    <button type="submit" className="btn btn-primary btn-sm">
                      Add
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  value={boardDesc}
                  onChange={(e) => setBoardDesc(e.target.value)}
                  placeholder="Optional description"
                  className="input input-bordered input-sm w-full"
                />
              </form>
            )}

            <div className="card bg-base-100 border border-base-300 divide-y divide-base-200 overflow-hidden">
              {flatBoards.length === 0 ? (
                <p className="p-6 text-sm text-base-content/60 text-center">No boards yet.</p>
              ) : (
                flatBoards.map(({ node, depth }) => {
                  const isEditing = editingBoardId === node.id;
                  const vis = node.visibility ?? 'public';
                  const excludedIds = isEditing ? collectDescendantIds(node) : null;
                  return (
                    <div
                      key={node.id}
                      className={node.isCategory && depth === 0 ? 'bg-base-200/45' : ''}
                    >
                      <div
                        className="px-4 py-3 flex items-center justify-between gap-3"
                        style={{ paddingLeft: `${1 + depth * 1.5}rem` }}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            {depth > 0 && (
                              <span aria-hidden="true" className="text-base-content/40 text-xs">
                                ↳
                              </span>
                            )}
                            {node.isCategory ? (
                              <span className="font-semibold text-sm">{node.name}</span>
                            ) : (
                              <a
                                href={`/f/${node.id}`}
                                onClick={handleLink(`/f/${node.id}`)}
                                className="font-medium text-sm hover:text-primary"
                              >
                                {node.name}
                              </a>
                            )}
                            {node.isCategory && (
                              <span className="badge badge-ghost badge-xs">Category</span>
                            )}
                            {vis !== 'public' && (
                              <span className="badge badge-warning badge-outline badge-xs capitalize">
                                {vis}
                              </span>
                            )}
                            <span className="font-mono text-xs text-base-content/50">
                              /{node.slug}
                            </span>
                          </div>
                          <div className="text-xs text-base-content/60 mt-0.5">
                            {node.description ? `${node.description} · ` : ''}
                            {node.threadsCount} topics · {node.postsCount} posts
                          </div>
                        </div>
                        {onUpdateForum && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (isEditing) {
                                  setEditingBoardId(null);
                                  return;
                                }
                                setEditingBoardId(node.id);
                                setEditBoardName(node.name);
                                setEditBoardSlug(node.slug);
                                setEditBoardDesc(node.description ?? '');
                                setEditBoardParentId(
                                  node.parentId !== null ? String(node.parentId) : '',
                                );
                                setEditBoardIsCategory(node.isCategory);
                                setEditBoardVisibility(vis);
                                setEditBoardOrder(String(node.displayOrder ?? 0));
                              }}
                              className="btn btn-ghost btn-xs"
                            >
                              {isEditing ? 'Close' : 'Edit'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateForum(node.id, {
                                  visibility: vis === 'archived' ? 'public' : 'archived',
                                })
                              }
                              className={`btn btn-ghost btn-xs ${vis === 'archived' ? 'text-primary' : 'text-error'}`}
                            >
                              {vis === 'archived' ? 'Restore' : 'Archive'}
                            </button>
                          </div>
                        )}
                      </div>

                      {isEditing && onUpdateForum && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!editBoardName.trim()) return;
                            const nextSlug =
                              editBoardSlug.trim() ||
                              editBoardName
                                .trim()
                                .toLowerCase()
                                .replace(/[^a-z0-9]+/g, '-')
                                .replace(/^-|-$/g, '') ||
                              node.slug;
                            void onUpdateForum(node.id, {
                              name: editBoardName.trim(),
                              slug: nextSlug,
                              description: editBoardDesc.trim() || null,
                              parentId: editBoardParentId ? Number(editBoardParentId) : null,
                              isCategory: editBoardIsCategory,
                              visibility: editBoardVisibility,
                              displayOrder: Number.parseInt(editBoardOrder, 10) || 0,
                            });
                            setEditingBoardId(null);
                          }}
                          className="px-4 pb-4 pt-2 bg-base-200/30 border-t border-base-200 space-y-3"
                          style={{ paddingLeft: `${1 + depth * 1.5}rem` }}
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                            <label className="flex flex-col gap-1">
                              <span className="text-xs font-medium text-base-content/75">Name</span>
                              <input
                                type="text"
                                required
                                value={editBoardName}
                                onChange={(e) => setEditBoardName(e.target.value)}
                                className="input input-bordered input-sm w-full"
                              />
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-xs font-medium text-base-content/75">Slug</span>
                              <input
                                type="text"
                                required
                                value={editBoardSlug}
                                onChange={(e) => setEditBoardSlug(e.target.value)}
                                className="input input-bordered input-sm w-full font-mono"
                              />
                              <span
                                className={`text-[11px] ${
                                  editBoardSlug.trim() !== node.slug
                                    ? 'text-warning'
                                    : 'text-base-content/55'
                                }`}
                              >
                                URL identifier — keep stable to avoid breaking links.
                              </span>
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-xs font-medium text-base-content/75">
                                Parent
                              </span>
                              <select
                                value={editBoardParentId}
                                onChange={(e) => setEditBoardParentId(e.target.value)}
                                className="select select-bordered select-sm w-full"
                              >
                                <option value="">None (top level)</option>
                                {flatBoards
                                  .filter(({ node: cand }) => !excludedIds?.has(cand.id))
                                  .map(({ node: cand, depth: d }) => (
                                    <option key={cand.id} value={cand.id}>
                                      {'\u00A0'.repeat(d * 3)}
                                      {d > 0 ? '↳ ' : ''}
                                      {cand.name}
                                      {cand.isCategory ? ' (Category)' : ''}
                                    </option>
                                  ))}
                              </select>
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-xs font-medium text-base-content/75">
                                Visibility
                              </span>
                              <select
                                value={editBoardVisibility}
                                onChange={(e) =>
                                  setEditBoardVisibility(
                                    e.target.value as
                                      | 'public'
                                      | 'unlisted'
                                      | 'private'
                                      | 'archived',
                                  )
                                }
                                className="select select-bordered select-sm w-full"
                              >
                                <option value="public">Public</option>
                                <option value="unlisted">Unlisted</option>
                                <option value="private">Members only</option>
                                <option value="archived">Archived</option>
                              </select>
                            </label>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                            <label className="flex flex-col gap-1 sm:col-span-2">
                              <span className="text-xs font-medium text-base-content/75">
                                Description
                              </span>
                              <input
                                type="text"
                                value={editBoardDesc}
                                onChange={(e) => setEditBoardDesc(e.target.value)}
                                placeholder="Optional description"
                                className="input input-bordered input-sm w-full"
                              />
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-xs font-medium text-base-content/75">
                                Order
                              </span>
                              <input
                                type="number"
                                value={editBoardOrder}
                                onChange={(e) => setEditBoardOrder(e.target.value)}
                                className="input input-bordered input-sm w-full"
                              />
                            </label>
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editBoardIsCategory}
                                  onChange={(e) => setEditBoardIsCategory(e.target.checked)}
                                  className="checkbox checkbox-xs"
                                />
                                <span>Category</span>
                              </label>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingBoardId(null)}
                                  className="btn btn-ghost btn-xs"
                                >
                                  Cancel
                                </button>
                                <button type="submit" className="btn btn-primary btn-xs">
                                  Save
                                </button>
                              </div>
                            </div>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* 3. TAGS */}
        {section === 'tags' && (
          <div className="space-y-5">
            <h1 className="text-xl font-bold tracking-tight">Tags</h1>

            <div className="card bg-base-100 border border-base-300 p-5 space-y-4">
              {onCreateTag && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!tagName.trim()) return;
                    const slug =
                      tagSlug.trim() ||
                      tagName
                        .trim()
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, '-')
                        .replace(/^-|-$/g, '') ||
                      'tag';
                    void onCreateTag({
                      name: tagName.trim(),
                      slug,
                      forumId: tagForumId ? Number(tagForumId) : null,
                      color: tagColor,
                    });
                    setTagName('');
                    setTagSlug('');
                  }}
                  className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
                >
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-base-content/75">Name</span>
                    <input
                      type="text"
                      required
                      value={tagName}
                      onChange={(e) => setTagName(e.target.value)}
                      placeholder="Release"
                      className="input input-bordered input-sm w-full"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-base-content/75">Slug</span>
                    <input
                      type="text"
                      value={tagSlug}
                      onChange={(e) => setTagSlug(e.target.value)}
                      placeholder="release"
                      className="input input-bordered input-sm w-full"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-base-content/75">Board</span>
                    <select
                      value={tagForumId}
                      onChange={(e) => setTagForumId(e.target.value)}
                      className="select select-bordered select-sm w-full"
                    >
                      <option value="">All boards</option>
                      {allBoards
                        .filter((b) => !b.isCategory)
                        .map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-base-content/75">Color</span>
                    <input
                      type="color"
                      value={tagColor}
                      onChange={(e) => setTagColor(e.target.value)}
                      className="input input-bordered input-sm w-full p-1"
                    />
                  </label>
                  <button type="submit" className="btn btn-primary btn-sm">
                    Add Tag
                  </button>
                </form>
              )}

              <div className="overflow-x-auto">
                <table className="table table-sm">
                  <thead>
                    <tr>
                      <th>Tag</th>
                      <th>Slug</th>
                      <th>Board</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {tags.map((t) => {
                      const isEditing = editingTagId === t.id;
                      if (isEditing && onUpdateTag) {
                        return (
                          <tr key={t.id} className="bg-base-200/35">
                            <td>
                              <div className="flex items-center gap-2">
                                <input
                                  type="color"
                                  aria-label="Tag color"
                                  value={editTagColor}
                                  onChange={(e) => setEditTagColor(e.target.value)}
                                  className="input input-bordered input-xs w-10 p-0.5 shrink-0"
                                />
                                <input
                                  type="text"
                                  aria-label="Tag name"
                                  value={editTagName}
                                  onChange={(e) => setEditTagName(e.target.value)}
                                  className="input input-bordered input-xs w-full min-w-28"
                                />
                              </div>
                            </td>
                            <td>
                              <input
                                type="text"
                                aria-label="Tag slug"
                                value={editTagSlug}
                                onChange={(e) => setEditTagSlug(e.target.value)}
                                className="input input-bordered input-xs font-mono w-full min-w-24"
                              />
                              <div
                                className={`text-[11px] mt-1 ${
                                  editTagSlug.trim() !== (t.slug ?? '')
                                    ? 'text-warning'
                                    : 'text-base-content/55'
                                }`}
                              >
                                Used in /tags/ URLs — keep stable to avoid breaking links.
                              </div>
                            </td>
                            <td>
                              <select
                                aria-label="Tag board"
                                value={editTagForumId}
                                onChange={(e) => setEditTagForumId(e.target.value)}
                                className="select select-bordered select-xs w-full min-w-28"
                              >
                                <option value="">All boards</option>
                                {allBoards
                                  .filter((b) => !b.isCategory)
                                  .map((b) => (
                                    <option key={b.id} value={b.id}>
                                      {b.name}
                                    </option>
                                  ))}
                              </select>
                            </td>
                            <td className="text-right whitespace-nowrap space-x-1">
                              <button
                                type="button"
                                onClick={() => {
                                  if (!editTagName.trim()) return;
                                  const nextSlug =
                                    editTagSlug.trim() ||
                                    editTagName
                                      .trim()
                                      .toLowerCase()
                                      .replace(/[^a-z0-9]+/g, '-')
                                      .replace(/^-|-$/g, '') ||
                                    t.slug ||
                                    'tag';
                                  void onUpdateTag(t.id, {
                                    name: editTagName.trim(),
                                    slug: nextSlug,
                                    forumId: editTagForumId ? Number(editTagForumId) : null,
                                    color: editTagColor,
                                  });
                                  setEditingTagId(null);
                                }}
                                className="btn btn-primary btn-xs"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingTagId(null)}
                                className="btn btn-ghost btn-xs"
                              >
                                Cancel
                              </button>
                            </td>
                          </tr>
                        );
                      }
                      return (
                        <tr key={t.id}>
                          <td className="font-medium">
                            <span
                              aria-hidden="true"
                              className="inline-block w-2.5 h-2.5 rounded-full mr-2"
                              style={{ backgroundColor: t.color || '#2563eb' }}
                            />
                            {t.name}
                          </td>
                          <td className="font-mono text-xs">{t.slug ?? t.id}</td>
                          <td className="text-xs text-base-content/65">
                            {t.forumId != null
                              ? (boardNameById.get(t.forumId) ?? `Board #${t.forumId}`)
                              : 'All boards'}
                          </td>
                          <td className="text-right whitespace-nowrap space-x-1">
                            {onUpdateTag && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTagId(t.id);
                                  setEditTagName(t.name);
                                  setEditTagSlug(t.slug ?? '');
                                  setEditTagColor(t.color || '#2563eb');
                                  setEditTagForumId(t.forumId != null ? String(t.forumId) : '');
                                }}
                                className="btn btn-ghost btn-xs"
                              >
                                Edit
                              </button>
                            )}
                            {onDeleteTag && (
                              <button
                                type="button"
                                onClick={() => void onDeleteTag(t.id)}
                                className="btn btn-ghost btn-xs text-error"
                              >
                                Delete
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* 4. ANNOUNCEMENTS */}
        {section === 'announcements' && (
          <div className="space-y-5">
            <h1 className="text-xl font-bold tracking-tight">Announcements</h1>

            <div className="card bg-base-100 border border-base-300 p-5 space-y-4">
              {onCreateAnnouncement && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!annTitle.trim() || !annContent.trim()) return;
                    void onCreateAnnouncement({
                      title: annTitle.trim(),
                      content: annContent.trim(),
                    });
                    setAnnTitle('');
                    setAnnContent('');
                  }}
                  className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
                >
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-base-content/75">Title</span>
                    <input
                      type="text"
                      required
                      value={annTitle}
                      onChange={(e) => setAnnTitle(e.target.value)}
                      placeholder="Maintenance notice"
                      className="input input-bordered input-sm w-full"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-base-content/75">Message</span>
                    <input
                      type="text"
                      required
                      value={annContent}
                      onChange={(e) => setAnnContent(e.target.value)}
                      placeholder="Banner text shown at the top of the forum"
                      className="input input-bordered input-sm w-full"
                    />
                  </label>
                  <button type="submit" className="btn btn-primary btn-sm">
                    Publish
                  </button>
                </form>
              )}

              {announcements.length === 0 ? (
                <p className="text-xs text-base-content/60">No announcements published.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="table table-sm">
                    <thead>
                      <tr>
                        <th>Title</th>
                        <th>Message</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {announcements.map((a) => {
                        const isEditing = editingAnnId === a.id;
                        if (isEditing && onUpdateAnnouncement) {
                          return (
                            <tr key={a.id} className="bg-base-200/35">
                              <td>
                                <input
                                  type="text"
                                  aria-label="Announcement title"
                                  value={editAnnTitle}
                                  onChange={(e) => setEditAnnTitle(e.target.value)}
                                  className="input input-bordered input-xs w-full min-w-36"
                                />
                              </td>
                              <td>
                                <input
                                  type="text"
                                  aria-label="Announcement message"
                                  value={editAnnContent}
                                  onChange={(e) => setEditAnnContent(e.target.value)}
                                  className="input input-bordered input-xs w-full min-w-52"
                                />
                              </td>
                              <td className="text-right whitespace-nowrap space-x-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!editAnnTitle.trim() || !editAnnContent.trim()) return;
                                    void onUpdateAnnouncement(a.id, {
                                      title: editAnnTitle.trim(),
                                      content: editAnnContent.trim(),
                                    });
                                    setEditingAnnId(null);
                                  }}
                                  className="btn btn-primary btn-xs"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingAnnId(null)}
                                  className="btn btn-ghost btn-xs"
                                >
                                  Cancel
                                </button>
                              </td>
                            </tr>
                          );
                        }
                        return (
                          <tr key={a.id}>
                            <td className="font-medium">{a.title}</td>
                            <td className="text-xs text-base-content/70">{a.content}</td>
                            <td className="text-right whitespace-nowrap space-x-1">
                              {onUpdateAnnouncement && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingAnnId(a.id);
                                    setEditAnnTitle(a.title);
                                    setEditAnnContent(a.content);
                                  }}
                                  className="btn btn-ghost btn-xs"
                                >
                                  Edit
                                </button>
                              )}
                              {onDeleteAnnouncement && (
                                <button
                                  type="button"
                                  onClick={() => void onDeleteAnnouncement(a.id)}
                                  className="btn btn-ghost btn-xs text-error"
                                >
                                  Delete
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 5. MODERATION */}
        {section === 'moderation' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-xl font-bold tracking-tight">Moderation</h1>
              <div role="tablist" className="tabs tabs-box tabs-sm">
                {(
                  [
                    { id: 'reports', label: `Reports (${reports.length})` },
                    { id: 'pending', label: `Pending (${pendingThreads.length})` },
                    { id: 'recycle', label: `Recycle Bin (${deletedThreads.length})` },
                    { id: 'filters', label: 'Word Filters' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={modTab === t.id}
                    onClick={() => setModTab(t.id)}
                    className={`tab ${modTab === t.id ? 'tab-active font-medium' : ''}`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {modTab === 'reports' && (
              <div className="card bg-base-100 border border-base-300 p-4">
                {reports.length === 0 ? (
                  <p className="text-sm text-base-content/60 text-center py-6">No open reports.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="table table-sm">
                      <thead>
                        <tr>
                          <th>Item</th>
                          <th>Reason</th>
                          <th>Reporter</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {reports.map((r) => {
                          const href = r.threadId != null ? `/t/${r.threadId}` : null;
                          return (
                            <tr key={r.id}>
                              <td>
                                {href ? (
                                  <a
                                    href={href}
                                    onClick={handleLink(href)}
                                    className="link link-primary font-medium"
                                  >
                                    {r.targetTitle ?? `Topic #${r.threadId}`}
                                  </a>
                                ) : (
                                  <span>
                                    {r.targetType} #{r.targetId}
                                  </span>
                                )}
                              </td>
                              <td className="text-xs">{r.reason}</td>
                              <td className="text-xs text-base-content/65">
                                {r.reporterName ?? `#${r.reporterId}`}
                              </td>
                              <td className="text-right space-x-1 whitespace-nowrap">
                                {onResolveReport && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => void onResolveReport(r.id, 'resolved', '')}
                                      className="btn btn-success btn-xs"
                                    >
                                      Resolve
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void onResolveReport(r.id, 'dismissed', '')}
                                      className="btn btn-ghost btn-xs"
                                    >
                                      Dismiss
                                    </button>
                                  </>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {modTab === 'pending' && (
              <div className="card bg-base-100 border border-base-300 p-4">
                {pendingThreads.length === 0 ? (
                  <p className="text-sm text-base-content/60 text-center py-6">
                    No topics awaiting review.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="table table-sm">
                      <thead>
                        <tr>
                          <th>Topic</th>
                          <th>Author</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {pendingThreads.map((t) => (
                          <tr key={t.id}>
                            <td>
                              <a
                                href={`/t/${t.id}`}
                                onClick={handleLink(`/t/${t.id}`)}
                                className="link link-primary font-medium"
                              >
                                {t.subject}
                              </a>
                            </td>
                            <td className="text-xs text-base-content/65">
                              {t.author?.displayName ?? t.author?.username ?? `#${t.authorId ?? 0}`}
                            </td>
                            <td className="text-right space-x-1 whitespace-nowrap">
                              {onApproveThread && (
                                <button
                                  type="button"
                                  onClick={() => void onApproveThread(t.id)}
                                  className="btn btn-success btn-xs"
                                >
                                  Approve
                                </button>
                              )}
                              {onRejectThread && (
                                <button
                                  type="button"
                                  onClick={() => void onRejectThread(t.id)}
                                  className="btn btn-ghost btn-xs text-error"
                                >
                                  Reject
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {modTab === 'recycle' && (
              <div className="card bg-base-100 border border-base-300 p-4">
                {deletedThreads.length === 0 ? (
                  <p className="text-sm text-base-content/60 text-center py-6">
                    Recycle bin is empty.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="table table-sm">
                      <thead>
                        <tr>
                          <th>Deleted Topic</th>
                          <th>Board</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {deletedThreads.map((t) => (
                          <tr key={t.id}>
                            <td className="font-medium">{t.subject}</td>
                            <td className="text-xs text-base-content/65">Board #{t.forumId}</td>
                            <td className="text-right">
                              {onRestoreThread && (
                                <button
                                  type="button"
                                  onClick={() => void onRestoreThread(t.id)}
                                  className="btn btn-primary btn-xs"
                                >
                                  Restore
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {modTab === 'filters' && (
              <div className="card bg-base-100 border border-base-300 p-5 space-y-4">
                {onCreateFilter && (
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
                      <span className="text-xs font-medium text-base-content/75">Word</span>
                      <input
                        type="text"
                        required
                        value={filterPattern}
                        onChange={(e) => setFilterPattern(e.target.value)}
                        className="input input-bordered input-sm w-full"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-base-content/75">Match</span>
                      <select
                        value={filterMatchType}
                        onChange={(e) => setFilterMatchType(e.target.value as 'literal' | 'regex')}
                        className="select select-bordered select-sm w-full"
                      >
                        <option value="literal">Exact text</option>
                        <option value="regex">Pattern</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-base-content/75">Action</span>
                      <select
                        value={filterAction}
                        onChange={(e) =>
                          setFilterAction(e.target.value as 'replace' | 'moderate' | 'block')
                        }
                        className="select select-bordered select-sm w-full"
                      >
                        <option value="replace">Replace</option>
                        <option value="moderate">Hold for review</option>
                        <option value="block">Block</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-base-content/75">Replacement</span>
                      <input
                        type="text"
                        value={filterReplacement}
                        onChange={(e) => setFilterReplacement(e.target.value)}
                        className="input input-bordered input-sm w-full"
                      />
                    </label>
                    <button type="submit" className="btn btn-primary btn-sm">
                      Add Rule
                    </button>
                  </form>
                )}

                <div className="overflow-x-auto">
                  <table className="table table-sm">
                    <thead>
                      <tr>
                        <th>Word</th>
                        <th>Match</th>
                        <th>Action</th>
                        <th>Replacement</th>
                        <th>Enabled</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {filters.map((f) => {
                        const isEditing = editingFilterId === f.id;
                        if (isEditing && onUpdateFilter) {
                          return (
                            <tr key={f.id} className="bg-base-200/35">
                              <td>
                                <input
                                  type="text"
                                  aria-label="Filter word"
                                  value={editFilterPattern}
                                  onChange={(e) => setEditFilterPattern(e.target.value)}
                                  className="input input-bordered input-xs font-mono w-full min-w-28"
                                />
                              </td>
                              <td>
                                <select
                                  aria-label="Filter match type"
                                  value={editFilterMatchType}
                                  onChange={(e) =>
                                    setEditFilterMatchType(e.target.value as 'literal' | 'regex')
                                  }
                                  className="select select-bordered select-xs"
                                >
                                  <option value="literal">Exact text</option>
                                  <option value="regex">Pattern</option>
                                </select>
                              </td>
                              <td>
                                <select
                                  aria-label="Filter action"
                                  value={editFilterAction}
                                  onChange={(e) =>
                                    setEditFilterAction(
                                      e.target.value as 'replace' | 'moderate' | 'block',
                                    )
                                  }
                                  className="select select-bordered select-xs"
                                >
                                  <option value="replace">Replace</option>
                                  <option value="moderate">Hold for review</option>
                                  <option value="block">Block</option>
                                </select>
                              </td>
                              <td>
                                <input
                                  type="text"
                                  aria-label="Filter replacement"
                                  value={editFilterReplacement}
                                  onChange={(e) => setEditFilterReplacement(e.target.value)}
                                  className="input input-bordered input-xs w-full min-w-20"
                                />
                              </td>
                              <td>
                                {onToggleFilter && (
                                  <input
                                    type="checkbox"
                                    checked={f.isEnabled}
                                    onChange={(e) => void onToggleFilter(f.id, e.target.checked)}
                                    className="toggle toggle-primary toggle-xs"
                                  />
                                )}
                              </td>
                              <td className="text-right whitespace-nowrap space-x-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!editFilterPattern.trim()) return;
                                    void onUpdateFilter(f.id, {
                                      pattern: editFilterPattern.trim(),
                                      matchType: editFilterMatchType,
                                      action: editFilterAction,
                                      replacement: editFilterReplacement,
                                    });
                                    setEditingFilterId(null);
                                  }}
                                  className="btn btn-primary btn-xs"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingFilterId(null)}
                                  className="btn btn-ghost btn-xs"
                                >
                                  Cancel
                                </button>
                              </td>
                            </tr>
                          );
                        }
                        return (
                          <tr key={f.id}>
                            <td className="font-mono text-xs">{f.pattern}</td>
                            <td className="text-xs text-base-content/70">
                              {f.matchType === 'literal' ? 'Exact text' : 'Pattern'}
                            </td>
                            <td className="text-xs capitalize">
                              {f.action === 'moderate' ? 'Hold for review' : f.action}
                            </td>
                            <td className="font-mono text-xs text-base-content/65">
                              {f.action === 'replace' ? f.replacement : '—'}
                            </td>
                            <td>
                              {onToggleFilter && (
                                <input
                                  type="checkbox"
                                  checked={f.isEnabled}
                                  onChange={(e) => void onToggleFilter(f.id, e.target.checked)}
                                  className="toggle toggle-primary toggle-xs"
                                />
                              )}
                            </td>
                            <td className="text-right whitespace-nowrap space-x-1">
                              {onUpdateFilter && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingFilterId(f.id);
                                    setEditFilterPattern(f.pattern);
                                    setEditFilterMatchType(f.matchType);
                                    setEditFilterAction(f.action);
                                    setEditFilterReplacement(f.replacement);
                                  }}
                                  className="btn btn-ghost btn-xs"
                                >
                                  Edit
                                </button>
                              )}
                              {onDeleteFilter && (
                                <button
                                  type="button"
                                  onClick={() => void onDeleteFilter(f.id)}
                                  className="btn btn-ghost btn-xs text-error"
                                >
                                  Delete
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 6. USERS & ROLES */}
        {section === 'users' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-xl font-bold tracking-tight">Users &amp; Roles</h1>
              {onSearchUsers && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void onSearchUsers(userQuery.trim(), userStatusFilter || undefined);
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    type="search"
                    value={userQuery}
                    onChange={(e) => setUserQuery(e.target.value)}
                    placeholder="Search username or email…"
                    className="input input-bordered input-sm w-48"
                  />
                  <select
                    value={userStatusFilter}
                    onChange={(e) => {
                      setUserStatusFilter(e.target.value);
                      void onSearchUsers(userQuery.trim(), e.target.value || undefined);
                    }}
                    className="select select-bordered select-sm"
                  >
                    <option value="">All statuses</option>
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                    <option value="banned">Banned</option>
                  </select>
                  <button type="submit" className="btn btn-ghost btn-sm border border-base-300">
                    Filter
                  </button>
                </form>
              )}
            </div>

            <div className="card bg-base-100 border border-base-300 overflow-x-auto">
              <table className="table table-sm">
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Email</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => {
                    const currentRole = u.roleSlugs?.includes('admin')
                      ? 'admin'
                      : u.roleSlugs?.includes('moderator')
                        ? 'moderator'
                        : 'member';
                    const isSelf = currentUserId === u.id;
                    return (
                      <tr key={u.id}>
                        <td className="font-medium">
                          <a
                            href={`/u/${encodeURIComponent(u.username)}`}
                            onClick={handleLink(`/u/${encodeURIComponent(u.username)}`)}
                            className="hover:text-primary"
                          >
                            {u.username}
                          </a>
                        </td>
                        <td className="text-xs text-base-content/70">{u.email ?? '—'}</td>
                        <td>
                          {onSetUserRole ? (
                            <select
                              disabled={isSelf}
                              value={currentRole}
                              onChange={(e) =>
                                void onSetUserRole(
                                  u.id,
                                  e.target.value as 'admin' | 'moderator' | 'member',
                                )
                              }
                              className="select select-bordered select-xs"
                            >
                              <option value="member">Member</option>
                              <option value="moderator">Moderator</option>
                              <option value="admin">Admin</option>
                            </select>
                          ) : (
                            <span className="badge badge-ghost badge-xs capitalize">
                              {currentRole}
                            </span>
                          )}
                        </td>
                        <td>
                          <span
                            className={`badge badge-xs capitalize ${
                              u.status === 'active'
                                ? 'badge-success badge-soft'
                                : u.status === 'banned'
                                  ? 'badge-error badge-soft'
                                  : 'badge-warning badge-soft'
                            }`}
                          >
                            {u.status}
                          </span>
                        </td>
                        <td className="text-right">
                          {!isSelf && onUpdateUserStatus && (
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateUserStatus(
                                  u.id,
                                  u.status === 'banned' ? 'active' : 'banned',
                                )
                              }
                              className={`btn btn-ghost btn-xs ${
                                u.status === 'banned' ? 'text-success' : 'text-error'
                              }`}
                            >
                              {u.status === 'banned' ? 'Unban' : 'Ban'}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 7. SETTINGS */}
        {section === 'settings' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (changedSettings.length === 0) return;
              if (onUpdateSettings) {
                await onUpdateSettings(changedSettings);
              } else {
                for (const { key, value } of changedSettings) {
                  await onUpdateSetting(key, value);
                }
              }
              setSettingsDraft({});
            }}
            className="space-y-5"
          >
            <div className="flex items-center justify-between gap-3">
              <h1 className="text-xl font-bold tracking-tight">{t('admin.nav.settings')}</h1>
              <button
                type="submit"
                disabled={changedSettings.length === 0}
                className="btn btn-primary btn-sm"
              >
                {t('common.saveChanges')}
              </button>
            </div>

            <div className="card bg-base-100 border border-base-300 p-5 space-y-4">
              <h2 className="text-sm font-semibold">{t('admin.settings.general')}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-base-content/75">
                    {t('admin.settings.siteName')}
                  </span>
                  <input
                    type="text"
                    value={siteNameVal}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, siteName: e.target.value }))
                    }
                    className="input input-bordered input-sm w-full"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-base-content/75">
                    {t('admin.settings.defaultLanguage')}
                  </span>
                  <select
                    value={localeVal}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, locale: e.target.value }))
                    }
                    className="select select-bordered select-sm w-full"
                  >
                    <option value="en-US">English (en-US)</option>
                    <option value="zh-CN">简体中文 (zh-CN)</option>
                  </select>
                </label>
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-base-content/75">
                  {t('admin.settings.siteDescription')}
                </span>
                <input
                  type="text"
                  value={siteDescVal}
                  onChange={(e) =>
                    setSettingsDraft((prev) => ({ ...prev, siteDescription: e.target.value }))
                  }
                  className="input input-bordered input-sm w-full"
                />
              </label>
            </div>

            <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
              <h2 className="text-sm font-semibold">Display Mode</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {(
                  [
                    {
                      id: 'all-native',
                      label: 'Modern',
                      desc: 'Use Moiradi themes across the forum.',
                    },
                    {
                      id: 'hybrid',
                      label: 'Hybrid',
                      desc: 'Allow both Modern and Classic themes.',
                    },
                    { id: 'all-classic', label: 'Classic', desc: 'Use Classic Discuz! templates.' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setSettingsDraft((prev) => ({ ...prev, renderMode: mode.id }))}
                    className={`p-3 rounded-box border text-left transition-colors ${
                      renderModeVal === mode.id
                        ? 'border-primary bg-primary/5'
                        : 'border-base-300 hover:bg-base-200/50'
                    }`}
                  >
                    <div className="text-sm font-semibold">{mode.label}</div>
                    <div className="text-xs text-base-content/60 mt-0.5">{mode.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
              <h2 className="text-sm font-semibold">Registration &amp; Features</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span>Allow new registrations</span>
                  <input
                    type="checkbox"
                    checked={allowRegVal}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, allowRegistration: e.target.checked }))
                    }
                    className="toggle toggle-primary toggle-sm"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span>Require email verification</span>
                  <input
                    type="checkbox"
                    checked={requireVerifyVal}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        requireEmailVerification: e.target.checked,
                      }))
                    }
                    className="toggle toggle-primary toggle-sm"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span>Enable member credits</span>
                  <input
                    type="checkbox"
                    checked={creditsEnabledVal}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, creditsEnabled: e.target.checked }))
                    }
                    className="toggle toggle-primary toggle-sm"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span>Enable direct messages</span>
                  <input
                    type="checkbox"
                    checked={dmEnabledVal}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, dmEnabled: e.target.checked }))
                    }
                    className="toggle toggle-primary toggle-sm"
                  />
                </label>
              </div>
            </div>

            <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
              <h2 className="text-sm font-semibold">{t('admin.settings.analytics')}</h2>
              <div className="space-y-3 text-sm">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span>{t('admin.settings.trackPageviews')}</span>
                  <input
                    type="checkbox"
                    checked={trackPageviewsVal}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, trackPageviews: e.target.checked }))
                    }
                    className="toggle toggle-primary toggle-sm"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span>{t('admin.settings.excludeCrawlers')}</span>
                  <input
                    type="checkbox"
                    checked={excludeCrawlersVal}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, excludeCrawlers: e.target.checked }))
                    }
                    className="toggle toggle-primary toggle-sm"
                  />
                </label>
                <label className="flex items-center justify-between gap-3">
                  <span>{t('admin.settings.retentionPeriod')}</span>
                  <select
                    value={String(retentionDaysVal)}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        retentionDays: Number.parseInt(e.target.value, 10) || 90,
                      }))
                    }
                    className="select select-bordered select-sm w-36"
                  >
                    <option value="30">30 days</option>
                    <option value="90">90 days</option>
                    <option value="180">180 days</option>
                    <option value="365">365 days</option>
                  </select>
                </label>
              </div>
            </div>
          </form>
        )}

        {/* 8. THEMES */}
        {section === 'themes' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3">
              <h1 className="text-xl font-bold tracking-tight">Themes</h1>
              <button
                type="button"
                onClick={() => void onCreateCheckpoint()}
                className="btn btn-primary btn-sm"
              >
                Save Snapshot
              </button>
            </div>

            <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
              <h2 className="text-sm font-semibold">Installed Themes</h2>
              <div className="overflow-x-auto">
                <table className="table table-sm">
                  <thead>
                    <tr>
                      <th>Theme</th>
                      <th>Version</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {themes.map((t) => (
                      <tr key={t.id}>
                        <td className="font-medium">{t.name}</td>
                        <td className="font-mono text-xs">{t.version}</td>
                        <td>
                          <span
                            className={`badge badge-xs ${
                              t.status === 'active'
                                ? 'badge-success badge-soft'
                                : 'badge-warning badge-soft'
                            }`}
                          >
                            {t.status === 'active' ? 'Active' : 'Ready'}
                          </span>
                        </td>
                        <td className="text-right space-x-1 whitespace-nowrap">
                          <a
                            href={`/?previewTheme=${encodeURIComponent(t.id)}`}
                            target="_blank"
                            rel="noreferrer"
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
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
              <h2 className="text-sm font-semibold">Snapshots &amp; Rollback</h2>
              {checkpoints.length === 0 ? (
                <p className="text-xs text-base-content/60">No snapshots saved yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="table table-sm">
                    <thead>
                      <tr>
                        <th>Snapshot</th>
                        <th>Saved</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {checkpoints.map((c) => (
                        <tr key={c.id}>
                          <td className="font-mono text-xs">{c.id}</td>
                          <td className="text-xs text-base-content/60">
                            <TimeLabel iso={c.createdAt} />
                          </td>
                          <td className="text-right">
                            <button
                              type="button"
                              onClick={() => void onRollbackCheckpoint(c.id)}
                              className="btn btn-ghost btn-xs border border-base-300"
                            >
                              Restore
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 9. PLUGINS */}
        {section === 'plugins' && (
          <div className="space-y-5">
            <h1 className="text-xl font-bold tracking-tight">Plugins</h1>
            <div className="card bg-base-100 border border-base-300 overflow-x-auto">
              <table className="table table-sm">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Type</th>
                    <th>Version</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {plugins.map((p) => (
                    <tr key={p.id}>
                      <td className="font-medium">{formatPluginDisplayName(p.id)}</td>
                      <td>
                        <span className="badge badge-ghost badge-xs">
                          {p.ring <= 1 ? 'Built-in' : 'Extension'}
                        </span>
                      </td>
                      <td className="font-mono text-xs">{p.version}</td>
                      <td>
                        <span className="badge badge-success badge-soft badge-xs capitalize">
                          {p.state}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 10. AUDIT LOG */}
        {section === 'audit' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-xl font-bold tracking-tight">Audit Log</h1>
              {onFilterAudit && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter by action"
                    value={auditActionFilter}
                    onChange={(e) => {
                      setAuditActionFilter(e.target.value);
                      void onFilterAudit(e.target.value, auditTargetFilter);
                    }}
                    className="select select-bordered select-sm"
                  >
                    <option value="">All actions</option>
                    {Object.entries(AUDIT_ACTION_LABELS).map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter by type"
                    value={auditTargetFilter}
                    onChange={(e) => {
                      setAuditTargetFilter(e.target.value);
                      void onFilterAudit(auditActionFilter, e.target.value);
                    }}
                    className="select select-bordered select-sm"
                  >
                    <option value="">All areas</option>
                    <option value="setting">Settings</option>
                    <option value="board">Boards</option>
                    <option value="user">Members</option>
                    <option value="theme">Themes</option>
                  </select>
                </div>
              )}
            </div>

            <div className="card bg-base-100 border border-base-300 overflow-x-auto">
              {loading && auditLogs.length === 0 ? (
                <div className="p-6">
                  <div className="skeleton h-16 w-full" />
                </div>
              ) : auditLogs.length === 0 ? (
                <p className="p-6 text-sm text-base-content/60 text-center">
                  No matching audit entries.
                </p>
              ) : (
                <table className="table table-sm">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Admin</th>
                      <th>Action</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="text-xs text-base-content/60 whitespace-nowrap">
                          <TimeLabel iso={log.createdAt} />
                        </td>
                        <td className="text-xs whitespace-nowrap">
                          {log.actorUsername ? (
                            <a
                              href={`/u/${encodeURIComponent(log.actorUsername)}`}
                              onClick={handleLink(`/u/${encodeURIComponent(log.actorUsername)}`)}
                              className="link link-hover font-medium"
                            >
                              {log.actorUsername}
                            </a>
                          ) : log.actorUserId !== null ? (
                            `#${log.actorUserId}`
                          ) : (
                            'System'
                          )}
                        </td>
                        <td className="text-xs font-medium whitespace-nowrap">
                          {formatAuditAction(log)}
                        </td>
                        <td className="text-xs text-base-content/80">{formatAuditDetails(log)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* 11. SYSTEM HEALTH / DIAGNOSTICS */}
        {section === 'diagnostics' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-xl font-bold tracking-tight">{t('admin.nav.diagnostics')}</h1>
              {onRefreshDiagnostics && (
                <button
                  type="button"
                  onClick={() => void onRefreshDiagnostics()}
                  className="btn btn-ghost btn-sm border border-base-300"
                >
                  {t('common.refresh')}
                </button>
              )}
            </div>

            {!diagnostics ? (
              <div className="card bg-base-100 border border-base-300 p-6 text-sm text-base-content/60">
                Loading system health…
              </div>
            ) : (
              <>
                <div
                  className={`alert ${
                    diagnostics.status === 'healthy' ? 'alert-success' : 'alert-warning'
                  } alert-soft`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 w-full">
                    <div>
                      <div className="font-semibold text-sm">
                        {diagnostics.status === 'healthy'
                          ? 'All systems operational'
                          : 'Some features are unavailable or reported notices'}
                      </div>
                      <div className="text-xs opacity-80">
                        Uptime: {Math.floor(diagnostics.kernel.uptimeSeconds / 60)}m{' '}
                        {diagnostics.kernel.uptimeSeconds % 60}s · {diagnostics.themesCount} theme
                        {diagnostics.themesCount === 1 ? '' : 's'} installed
                      </div>
                    </div>
                  </div>
                </div>

                {/* Feature Readiness */}
                <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
                  <h2 className="text-sm font-semibold">Feature Readiness</h2>
                  <div className="overflow-x-auto">
                    <table className="table table-sm">
                      <thead>
                        <tr>
                          <th>Feature</th>
                          <th>Status</th>
                          <th>Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {diagnostics.features.map((f) => (
                          <tr key={f.id}>
                            <td className="font-medium text-sm">{f.label}</td>
                            <td>
                              <span
                                className={`badge badge-xs ${
                                  f.ready ? 'badge-success badge-soft' : 'badge-warning badge-soft'
                                }`}
                              >
                                {f.ready ? 'Ready' : 'Unavailable'}
                              </span>
                            </td>
                            <td className="text-xs text-base-content/70">
                              {f.reason ?? 'Running normally'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Plugins & Startup */}
                <div className="card bg-base-100 border border-base-300 p-5 space-y-3">
                  <h2 className="text-sm font-semibold">Plugins &amp; Startup</h2>
                  <div className="overflow-x-auto">
                    <table className="table table-sm">
                      <thead>
                        <tr>
                          <th>Plugin</th>
                          <th>Type</th>
                          <th>State</th>
                          <th className="text-right">Boot</th>
                          <th>Notices</th>
                        </tr>
                      </thead>
                      <tbody>
                        {diagnostics.kernel.plugins.map((p) => (
                          <tr key={p.id}>
                            <td className="font-medium text-xs">{formatPluginDisplayName(p.id)}</td>
                            <td>
                              <span className="badge badge-ghost badge-xs">
                                {p.ring <= 1 ? 'Built-in' : 'Extension'}
                              </span>
                            </td>
                            <td>
                              <span
                                className={`badge badge-xs capitalize ${
                                  p.state === 'active'
                                    ? 'badge-success badge-soft'
                                    : 'badge-warning badge-soft'
                                }`}
                              >
                                {p.state}
                              </span>
                            </td>
                            <td className="text-right font-mono text-xs text-base-content/65">
                              {p.bootDurationMs !== null
                                ? `${p.bootDurationMs.toFixed(1)} ms`
                                : '—'}
                            </td>
                            <td className="text-xs">
                              {p.errors.length > 0 ? (
                                <span className="text-error">{p.errors.join('; ')}</span>
                              ) : p.warnings.length > 0 ? (
                                <span className="text-warning">{p.warnings.join('; ')}</span>
                              ) : (
                                <span className="text-base-content/50">None</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Technical Details (collapsible for developers) */}
                <details className="card bg-base-100 border border-base-300 p-4">
                  <summary className="cursor-pointer text-xs font-medium text-base-content/70">
                    Technical Details ({diagnostics.kernel.services.length} services ·{' '}
                    {diagnostics.kernel.hooks.length} hooks · {diagnostics.kernel.events.length}{' '}
                    events · {diagnostics.kernel.slots.length} UI slots)
                  </summary>
                  <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <div className="font-semibold text-base-content/80">Registered Services</div>
                      {diagnostics.kernel.services.length === 0 ? (
                        <p className="text-base-content/50">None</p>
                      ) : (
                        <ul className="space-y-1 font-mono text-[11px]">
                          {diagnostics.kernel.services.map((s) => (
                            <li key={s.token} className="flex justify-between gap-2">
                              <span>{s.token}</span>
                              <span className="text-base-content/55">{s.ownerPluginId}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <div className="font-semibold text-base-content/80">
                        Hooks, Events &amp; Slots
                      </div>
                      <ul className="space-y-1 font-mono text-[11px]">
                        {diagnostics.kernel.hooks.map((h) => (
                          <li key={`h:${h.hookName}`}>
                            hook:{h.hookName} ({h.owners.length})
                          </li>
                        ))}
                        {diagnostics.kernel.events.map((ev) => (
                          <li key={`e:${ev.eventName}`}>
                            event:{ev.eventName} ({ev.listenerPluginIds.length})
                          </li>
                        ))}
                        {diagnostics.kernel.slots.map((sl) => (
                          <li key={`s:${sl.slotName}`}>
                            slot:{sl.slotName} ({sl.owners.length})
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </details>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
