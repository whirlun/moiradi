import type {
  ThemeAuthView,
  ThemeForumNode,
  ThemePostEntry,
  ThemeThreadSummary,
  ThemeToast,
} from '@moiradi/theme-sdk';
import { StrictMode, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DefaultLayout, ForumPage, HomePage, NotFoundPage, ThreadPage } from '../src/index.js';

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

function PreviewApp() {
  const [path, setPath] = useState(() => window.location.pathname || '/');
  const [colorScheme, setColorScheme] = useState<'light' | 'dark'>('light');
  const [signedIn, setSignedIn] = useState(true);
  const [bookmarked, setBookmarked] = useState(false);
  const [likedPostIds, setLikedPostIds] = useState<ReadonlySet<number>>(new Set([501]));
  const [toasts, setToasts] = useState<readonly ThemeToast[]>([]);
  const nextToastId = useRef(1);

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

  const forumMatch = /^\/f\/(\d+)$/.exec(path.split('?')[0] ?? '');
  const threadMatch = /^\/t\/(\d+)$/.exec(path.split('?')[0] ?? '');

  let activeRoute: 'home' | 'forum' | 'thread' | 'not_found' = 'not_found';
  let page = <NotFoundPage path={path} onNavigate={navigate} />;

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
  } else if (forumMatch) {
    activeRoute = 'forum';
    const forumId = Number(forumMatch[1]);
    const { forum, parentForum } = findForum(MOCK_FORUMS, forumId);
    const boardThreads = MOCK_THREADS.filter((t) => t.forumId === forumId);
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
    const thread = MOCK_THREADS.find((t) => t.id === threadId) ?? MOCK_THREADS[0] ?? null;
    const { forum } = thread ? findForum(MOCK_FORUMS, thread.forumId) : { forum: null };
    page = (
      <ThreadPage
        threadId={threadId}
        thread={thread}
        forum={forum}
        tags={[
          { id: 1, name: 'announcement', color: '#2563eb' },
          { id: 2, name: 'theme', color: '#0ea5e9' },
        ]}
        posts={MOCK_POSTS}
        pagination={{ page: 1, pageSize: 20, total: 2 }}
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
        onRetry={() => {}}
        renderSlot={() => null}
      />
    );
  }

  return (
    <DefaultLayout
      siteName="Moiradi"
      activeRoute={activeRoute}
      auth={signedIn ? DEMO_USER : null}
      authLoading={false}
      colorScheme={colorScheme}
      unreadNotifications={3}
      unreadDms={1}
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
