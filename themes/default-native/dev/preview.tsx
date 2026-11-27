import { bbcodeToMarkdown, renderContent } from '@moiradi/shared';
import type {
  ContentFormat,
  ThemeAppearancePreferences,
  ThemeAuthView,
  ThemeDmConversation,
  ThemeDmMessage,
  ThemeForumNode,
  ThemeNotificationItem,
  ThemePostEntry,
  ThemeThreadSummary,
  ThemeToast,
} from '@moiradi/theme-sdk';
import { StrictMode, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ComposerPage,
  DefaultLayout,
  ForumPage,
  HomePage,
  LoginPage,
  MessagesPage,
  NotFoundPage,
  NotificationsPage,
  SettingsPage,
  ThreadPage,
} from '../src/index.js';

const MOCK_FORUMS: readonly ThemeForumNode[] = [
  {
    id: 1,
    parentId: null,
    isCategory: true,
    name: 'Community',
    slug: 'community',
    description: null,
    threadsCount: 0,
    postsCount: 0,
    todayPostsCount: 0,
    children: [
      {
        id: 2,
        parentId: 1,
        isCategory: false,
        name: 'General Discussion',
        slug: 'general',
        description: 'News, releases, and everyday conversations.',
        threadsCount: 128,
        postsCount: 1420,
        todayPostsCount: 14,
        children: [
          {
            id: 21,
            parentId: 2,
            isCategory: false,
            name: 'Introductions',
            slug: 'introductions',
            description: 'Say hello to the community.',
            threadsCount: 34,
            postsCount: 210,
            todayPostsCount: 2,
            children: [],
          },
        ],
      },
      {
        id: 3,
        parentId: 1,
        isCategory: false,
        name: 'Showcase',
        slug: 'showcase',
        description: 'Share projects, themes, and plugins built with Moiradi.',
        threadsCount: 46,
        postsCount: 389,
        todayPostsCount: 3,
        children: [],
      },
    ],
  },
  {
    id: 4,
    parentId: null,
    isCategory: true,
    name: 'Support & Feedback',
    slug: 'support',
    description: null,
    threadsCount: 0,
    postsCount: 0,
    todayPostsCount: 0,
    children: [
      {
        id: 5,
        parentId: 4,
        isCategory: false,
        name: 'Help Desk',
        slug: 'help-desk',
        description: 'Installation, migration, and troubleshooting.',
        threadsCount: 73,
        postsCount: 512,
        todayPostsCount: 0,
        children: [],
      },
    ],
  },
];

const MOCK_THREADS: readonly ThemeThreadSummary[] = [
  {
    id: 101,
    forumId: 2,
    authorId: 1,
    subject: 'Welcome to Moiradi — Native TypeScript Forum Engine & Theme Pack Preview',
    pinScope: 'forum',
    isFeatured: true,
    isLocked: false,
    viewsCount: 1284,
    repliesCount: 24,
    lastPostAt: new Date(Date.now() - 12 * 60_000).toISOString(),
  },
  {
    id: 102,
    forumId: 2,
    authorId: 4,
    subject: 'Migrating from Discuz! X3.5 in Hybrid Mode: tips and checklist',
    pinScope: 'none',
    isFeatured: false,
    isLocked: false,
    viewsCount: 418,
    repliesCount: 9,
    lastPostAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
  },
  {
    id: 103,
    forumId: 2,
    authorId: 9,
    subject: 'Release notes archive (locked)',
    pinScope: 'none',
    isFeatured: false,
    isLocked: true,
    viewsCount: 902,
    repliesCount: 15,
    lastPostAt: new Date(Date.now() - 5 * 86400_000).toISOString(),
  },
  {
    id: 201,
    forumId: 21,
    authorId: 12,
    subject: 'Hi everyone! Migrating our 10-year community to Moiradi',
    pinScope: 'none',
    isFeatured: false,
    isLocked: false,
    viewsCount: 84,
    repliesCount: 6,
    lastPostAt: new Date(Date.now() - 45 * 60_000).toISOString(),
  },
  {
    id: 301,
    forumId: 3,
    authorId: 5,
    subject: 'Dark minimalist theme pack built with Tailwind v4',
    pinScope: 'none',
    isFeatured: true,
    isLocked: false,
    viewsCount: 310,
    repliesCount: 11,
    lastPostAt: new Date(Date.now() - 6 * 3600_000).toISOString(),
  },
  {
    id: 501,
    forumId: 5,
    authorId: 8,
    subject: 'How to configure PostgreSQL + MySQL dual dialect in local dev?',
    pinScope: 'none',
    isFeatured: false,
    isLocked: false,
    viewsCount: 152,
    repliesCount: 4,
    lastPostAt: new Date(Date.now() - 2 * 86400_000).toISOString(),
  },
];

const MOCK_POSTS: readonly ThemePostEntry[] = [
  {
    post: {
      id: 501,
      threadId: 101,
      authorId: 1,
      isFirst: true,
      position: 1,
      subject: 'Welcome to Moiradi',
      contentRaw: '',
      contentFormat: 'markdown',
      html: `<p>This is a live preview of <strong>@moiradi/theme-default-native</strong> built with Tailwind CSS v4 and DaisyUI v5.</p>
<p>Notice how the thread heading spans the full width without the bookmark button crowding it, and plugin slots inherit the <code>--mr-*</code> semantic tokens automatically in both light and dark modes.</p>
<blockquote><p>Themes are hot-loadable ESM packs completely isolated from the web shell.</p></blockquote>
<pre><code>pnpm --filter @moiradi/theme-default-native dev</code></pre>`,
      createdAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
      updatedAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
    },
    html: `<p>This is a live preview of <strong>@moiradi/theme-default-native</strong> built with Tailwind CSS v4 and DaisyUI v5.</p>
<p>Notice how the thread heading spans the full width without the bookmark button crowding it, and plugin slots inherit the <code>--mr-*</code> semantic tokens automatically in both light and dark modes.</p>
<blockquote><p>Themes are hot-loadable ESM packs completely isolated from the web shell.</p></blockquote>
<pre><code>pnpm --filter @moiradi/theme-default-native dev</code></pre>`,
  },
  {
    post: {
      id: 502,
      threadId: 101,
      authorId: 4,
      isFirst: false,
      position: 2,
      subject: '',
      contentRaw: '',
      contentFormat: 'markdown',
      html: '<p>Looks super crisp! Try toggling the light/dark mode icon in the top right, clicking <strong>Bookmark</strong> or <strong>Like</strong>, or navigating back to <strong>Boards</strong>.</p>',
      createdAt: new Date(Date.now() - 18 * 60_000).toISOString(),
      updatedAt: new Date(Date.now() - 18 * 60_000).toISOString(),
    },
    html: '<p>Looks super crisp! Try toggling the light/dark mode icon in the top right, clicking <strong>Bookmark</strong> or <strong>Like</strong>, or navigating back to <strong>Boards</strong>.</p>',
  },
];

const DEMO_USER: ThemeAuthView = {
  authenticated: true,
  userId: 1,
  username: 'alice',
  displayName: 'Alice',
  roleSlugs: ['admin'],
  csrfToken: 'preview-token',
};

function findForum(
  nodes: readonly ThemeForumNode[],
  id: number,
  parent: ThemeForumNode | null = null,
): { forum: ThemeForumNode | null; parentForum: ThemeForumNode | null } {
  for (const n of nodes) {
    if (n.id === id) return { forum: n, parentForum: parent };
    const child = findForum(n.children, id, n);
    if (child.forum) return child;
  }
  return { forum: null, parentForum: null };
}

function previewRender(
  raw: string,
  format: ContentFormat,
  attachmentMap: ReadonlyMap<number, { readonly filename: string; readonly downloadUrl: string }>,
): string {
  return renderContent({
    raw,
    format,
    canViewHidden: () => true,
    resolveAttachment: (attachmentId) => {
      const att = attachmentMap.get(attachmentId);
      if (!att) return null;
      return {
        url: att.downloadUrl,
        filename: att.filename,
        isImage: /\.(png|jpe?g|gif|webp)$/i.test(att.filename),
      };
    },
  }).html;
}

function PreviewApp() {
  const [path, setPath] = useState(() => window.location.pathname || '/');
  const [colorScheme, setColorScheme] = useState<'light' | 'dark'>('light');
  const [signedIn, setSignedIn] = useState(true);
  const [bookmarked, setBookmarked] = useState(false);
  const [likedPostIds, setLikedPostIds] = useState<ReadonlySet<number>>(new Set([501]));
  const [toasts, setToasts] = useState<readonly ThemeToast[]>([]);
  const [threads, setThreads] = useState<readonly ThemeThreadSummary[]>(MOCK_THREADS);
  const [posts, setPosts] = useState<readonly ThemePostEntry[]>(MOCK_POSTS);
  const [requiresSecques, setRequiresSecques] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [notifUnreadOnly, setNotifUnreadOnly] = useState(false);
  const [notifications, setNotifications] = useState<readonly ThemeNotificationItem[]>([
    {
      id: 1,
      type: 'reply',
      title: 'New reply on Welcome to Moiradi',
      body: 'Member #4 replied to your topic.',
      readAt: null,
      createdAt: new Date(Date.now() - 15 * 60_000).toISOString(),
    },
    {
      id: 2,
      type: 'mention',
      title: 'You were mentioned by Member #9',
      body: '@alice check out the new CodeMirror 6 composer!',
      readAt: null,
      createdAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
    },
    {
      id: 3,
      type: 'system',
      title: 'Theme pack activated',
      body: 'Moiradi Default v0.1.0 is now active.',
      readAt: new Date(Date.now() - 86400_000).toISOString(),
      createdAt: new Date(Date.now() - 86400_000).toISOString(),
    },
  ]);
  const [conversations, setConversations] = useState<readonly ThemeDmConversation[]>([
    {
      id: 10,
      type: 'direct',
      subject: 'Member #4',
      unreadCount: 1,
      lastMessageAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    },
  ]);
  const [dmMessages, setDmMessages] = useState<readonly ThemeDmMessage[]>([
    {
      id: 1,
      senderId: 4,
      body: 'Hey Alice, how is the native theme coming along?',
      createdAt: new Date(Date.now() - 25 * 60_000).toISOString(),
    },
    {
      id: 2,
      senderId: 1,
      body: 'Just finished the CodeMirror 6 composer and inbox views!',
      createdAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    },
  ]);
  const [appearance, setAppearance] = useState<ThemeAppearancePreferences>({
    desktopThemeId: null,
    mobileThemeId: null,
    colorScheme: 'light',
    renderMode: 'hybrid',
  });
  const nextToastId = useRef(1);
  const nextAttachId = useRef(1);
  const uploadedAttachments = useRef(
    new Map<number, { readonly filename: string; readonly downloadUrl: string }>(),
  );

  const navigate = (nextPath: string) => {
    window.history.pushState(null, '', nextPath);
    setPath(nextPath);
  };

  const pushToast = (kind: ThemeToast['kind'], message: string) => {
    const id = nextToastId.current++;
    setToasts((prev) => [...prev, { id, kind, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
  };

  const pathname = path.split('?')[0] ?? '';
  const composerMatch = /^\/f\/(\d+)\/new$/.exec(pathname);
  const forumMatch = /^\/f\/(\d+)$/.exec(pathname);
  const threadMatch = /^\/t\/(\d+)$/.exec(pathname);
  const dmMatch = /^\/messages\/(\d+)$/.exec(pathname);

  let activeRoute:
    | 'home'
    | 'forum'
    | 'thread'
    | 'composer'
    | 'login'
    | 'notifications'
    | 'messages'
    | 'settings'
    | 'not_found' = 'not_found';
  let page = <NotFoundPage path={path} onNavigate={navigate} />;

  const handlePreview = async (contentRaw: string, format: ContentFormat) =>
    previewRender(contentRaw, format, uploadedAttachments.current);

  const handleConvert = async (contentRaw: string) => bbcodeToMarkdown(contentRaw);

  const handleUpload = async (file: {
    readonly filename: string;
    readonly contentBase64: string;
  }) => {
    const id = nextAttachId.current++;
    const downloadUrl = `/api/v1/attachments/${id}/download?token=preview`;
    uploadedAttachments.current.set(id, { filename: file.filename, downloadUrl });
    pushToast('info', `Uploaded ${file.filename} (preview).`);
    return {
      id,
      filename: file.filename,
      downloadUrl,
    };
  };

  const handleDeleteUpload = async (attachmentId: number) => {
    uploadedAttachments.current.delete(attachmentId);
    pushToast('info', `Deleted attachment #${attachmentId} (preview).`);
  };

  if (path === '/' || path === '/index.html') {
    activeRoute = 'home';
    page = (
      <HomePage
        forums={MOCK_FORUMS}
        loading={false}
        error={null}
        onNavigate={navigate}
        onRetry={() => {}}
        renderSlot={() => null}
      />
    );
  } else if (composerMatch) {
    activeRoute = 'composer';
    const forumId = Number(composerMatch[1]);
    const { forum, parentForum } = findForum(MOCK_FORUMS, forumId);
    page = (
      <ComposerPage
        forumId={forumId}
        forum={forum}
        parentForum={parentForum}
        canCreateThread={signedIn}
        submitting={false}
        error={null}
        onNavigate={navigate}
        onSubmit={async (input) => {
          const newThreadId = Date.now() % 100_000;
          const nowIso = new Date().toISOString();
          const newThread: ThemeThreadSummary = {
            id: newThreadId,
            forumId,
            authorId: 1,
            subject: input.subject,
            pinScope: 'none',
            isFeatured: false,
            isLocked: false,
            viewsCount: 1,
            repliesCount: 0,
            lastPostAt: nowIso,
          };
          const rendered = previewRender(
            input.contentRaw,
            input.contentFormat,
            uploadedAttachments.current,
          );
          setThreads((prev) => [newThread, ...prev]);
          setPosts((prev) => [
            ...prev,
            {
              post: {
                id: newThreadId * 10,
                threadId: newThreadId,
                authorId: 1,
                isFirst: true,
                position: 1,
                subject: input.subject,
                contentRaw: input.contentRaw,
                contentFormat: input.contentFormat,
                html: rendered,
                createdAt: nowIso,
                updatedAt: nowIso,
              },
              html: rendered,
            },
          ]);
          pushToast('success', 'Topic published (preview).');
          navigate(`/t/${newThreadId}`);
        }}
        onPreview={handlePreview}
        onConvertBbcode={handleConvert}
        onUploadAttachment={handleUpload}
        onDeleteAttachment={handleDeleteUpload}
        renderSlot={() => null}
      />
    );
  } else if (forumMatch) {
    activeRoute = 'forum';
    const forumId = Number(forumMatch[1]);
    const { forum, parentForum } = findForum(MOCK_FORUMS, forumId);
    const boardThreads = threads.filter((t) => t.forumId === forumId);
    page = (
      <ForumPage
        forumId={forumId}
        forum={forum}
        parentForum={parentForum}
        threads={boardThreads}
        pagination={{ page: 1, pageSize: 20, total: boardThreads.length }}
        loading={false}
        error={null}
        canCreateThread={signedIn}
        onNavigate={navigate}
        onPageChange={(p) => pushToast('info', `Switched to page ${p}`)}
        onRetry={() => {}}
        renderSlot={() => null}
      />
    );
  } else if (threadMatch) {
    activeRoute = 'thread';
    const threadId = Number(threadMatch[1]);
    const thread = threads.find((t) => t.id === threadId) ?? threads[0] ?? null;
    const { forum } = thread ? findForum(MOCK_FORUMS, thread.forumId) : { forum: null };
    const threadPosts = posts.filter((p) => p.post.threadId === (thread?.id ?? threadId));
    page = (
      <ThreadPage
        threadId={threadId}
        thread={thread}
        forum={forum}
        tags={[
          { id: 1, name: 'announcement', color: '#2563eb' },
          { id: 2, name: 'theme', color: '#0ea5e9' },
        ]}
        posts={threadPosts.length > 0 ? threadPosts : MOCK_POSTS}
        pagination={{ page: 1, pageSize: 20, total: Math.max(threadPosts.length, 2) }}
        loading={false}
        error={null}
        bookmarked={bookmarked}
        likedPostIds={likedPostIds}
        canInteract={signedIn}
        onNavigate={navigate}
        onPageChange={() => {}}
        onToggleBookmark={() => {
          const next = !bookmarked;
          setBookmarked(next);
          pushToast('success', next ? 'Topic bookmarked.' : 'Bookmark removed.');
        }}
        onToggleReaction={(postId) => {
          setLikedPostIds((prev) => {
            const next = new Set(prev);
            if (next.has(postId)) next.delete(postId);
            else next.add(postId);
            return next;
          });
        }}
        onSubmitReply={async (input) => {
          const nowIso = new Date().toISOString();
          const rendered = previewRender(
            input.contentRaw,
            input.contentFormat,
            uploadedAttachments.current,
          );
          const tid = thread?.id ?? threadId;
          const currentPosts = posts.filter((p) => p.post.threadId === tid);
          const nextPos = currentPosts.length + 1;
          setPosts((prev) => [
            ...prev,
            {
              post: {
                id: Date.now(),
                threadId: tid,
                authorId: 1,
                isFirst: false,
                position: nextPos,
                subject: '',
                contentRaw: input.contentRaw,
                contentFormat: input.contentFormat,
                html: rendered,
                createdAt: nowIso,
                updatedAt: nowIso,
              },
              html: rendered,
            },
          ]);
          pushToast('success', 'Reply posted (preview).');
        }}
        onPreviewContent={handlePreview}
        onConvertBbcode={handleConvert}
        onUploadAttachment={handleUpload}
        onDeleteAttachment={handleDeleteUpload}
        onRetry={() => {}}
        renderSlot={() => null}
      />
    );
  } else if (pathname === '/login') {
    activeRoute = 'login';
    page = (
      <LoginPage
        siteName="Moiradi"
        authenticated={signedIn}
        submitting={false}
        error={loginError}
        requiresSecques={requiresSecques}
        onSubmit={(input) => {
          if (input.identifier === 'legacy' && !input.secques) {
            setRequiresSecques(true);
            setLoginError('Please answer your security question to continue.');
            return;
          }
          setSignedIn(true);
          setRequiresSecques(false);
          setLoginError(null);
          pushToast('success', 'Signed in (preview).');
          navigate('/');
        }}
        onNavigate={navigate}
      />
    );
  } else if (pathname === '/notifications') {
    activeRoute = 'notifications';
    const filtered = notifUnreadOnly
      ? notifications.filter((n) => n.readAt === null)
      : notifications;
    const unreadTotal = notifications.filter((n) => n.readAt === null).length;
    page = (
      <NotificationsPage
        authenticated={signedIn}
        items={filtered}
        unreadCount={unreadTotal}
        unreadOnly={notifUnreadOnly}
        pagination={{ page: 1, pageSize: 20, total: filtered.length }}
        loading={false}
        error={null}
        onToggleUnreadOnly={setNotifUnreadOnly}
        onMarkRead={(id) => {
          const nowIso = new Date().toISOString();
          setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, readAt: nowIso } : n)));
        }}
        onMarkAllRead={() => {
          const nowIso = new Date().toISOString();
          setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? nowIso })));
          pushToast('success', 'All notifications marked read.');
        }}
        onPageChange={() => {}}
        onRetry={() => {}}
        onNavigate={navigate}
      />
    );
  } else if (pathname === '/messages' || dmMatch) {
    activeRoute = 'messages';
    const activeConvId = dmMatch ? Number(dmMatch[1]) : (conversations[0]?.id ?? null);
    page = (
      <MessagesPage
        authenticated={signedIn}
        currentUserId={1}
        conversations={conversations}
        activeConversationId={activeConvId}
        messages={dmMessages}
        loadingConversations={false}
        loadingMessages={false}
        sending={false}
        error={null}
        onSelectConversation={(id) => navigate(`/messages/${id}`)}
        onStartDirect={(uid) => {
          const id = Date.now() % 10_000;
          setConversations((prev) => [
            {
              id,
              type: 'direct',
              subject: `Member #${uid}`,
              unreadCount: 0,
              lastMessageAt: new Date().toISOString(),
            },
            ...prev,
          ]);
          navigate(`/messages/${id}`);
        }}
        onSendMessage={(_convId, body) => {
          setDmMessages((prev) => [
            ...prev,
            { id: Date.now(), senderId: 1, body, createdAt: new Date().toISOString() },
          ]);
        }}
        onNavigate={navigate}
      />
    );
  } else if (pathname === '/settings/appearance') {
    activeRoute = 'settings';
    page = (
      <SettingsPage
        authenticated={signedIn}
        availableThemes={[
          {
            id: 'default-native',
            name: 'Moiradi Default',
            version: '0.1.0',
            engine: 'native-ts',
            supportsDesktop: true,
            supportsMobile: true,
            colorSchemes: [
              { id: 'light', name: 'Light' },
              { id: 'dark', name: 'Dark' },
            ],
          },
        ]}
        activeThemeId="default-native"
        colorScheme={colorScheme}
        appearance={appearance}
        saving={false}
        error={null}
        onSaveAppearance={(prefs) => {
          const nextScheme =
            prefs.colorScheme === 'dark' || prefs.colorScheme === 'light'
              ? prefs.colorScheme
              : colorScheme;
          setColorScheme(nextScheme);
          setAppearance((prev) => ({ ...prev, ...prefs }));
          pushToast('success', 'Appearance preferences saved (preview).');
        }}
        onNavigate={navigate}
      />
    );
  }

  const unreadNotifBadge = notifications.filter((n) => n.readAt === null).length;
  const unreadDmBadge = conversations.reduce((sum, c) => sum + c.unreadCount, 0);

  return (
    <DefaultLayout
      siteName="Moiradi"
      activeRoute={activeRoute}
      auth={signedIn ? DEMO_USER : null}
      authLoading={false}
      colorScheme={colorScheme}
      unreadNotifications={unreadNotifBadge}
      unreadDms={unreadDmBadge}
      toasts={toasts}
      onNavigate={navigate}
      onToggleColorScheme={() => setColorScheme((c) => (c === 'dark' ? 'light' : 'dark'))}
      onLogout={() => {
        setSignedIn(false);
        pushToast('info', 'Signed out (preview).');
      }}
      onDismissToast={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      renderSlot={() => null}
    >
      {page}
    </DefaultLayout>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <PreviewApp />
    </StrictMode>,
  );
}
