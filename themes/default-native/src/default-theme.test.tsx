import type { ThemeForumNode, ThemePostEntry, ThemeThreadSummary } from '@moiradi/theme-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  Composer,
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
  defaultNativeTheme,
  formatRelativeTime,
} from './index.js';

const SAMPLE_FORUMS: readonly ThemeForumNode[] = [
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
        description: 'Announcements and everyday topics',
        threadsCount: 42,
        postsCount: 180,
        todayPostsCount: 5,
        children: [],
      },
      {
        id: 3,
        parentId: 1,
        isCategory: false,
        name: 'Showcase',
        slug: 'showcase',
        description: null,
        threadsCount: 8,
        postsCount: 20,
        todayPostsCount: 0,
        children: [],
      },
    ],
  },
];

const SAMPLE_THREAD: ThemeThreadSummary = {
  id: 101,
  forumId: 2,
  authorId: 7,
  subject: 'Welcome to Moiradi Native UI',
  pinScope: 'forum',
  isFeatured: true,
  isLocked: false,
  viewsCount: 256,
  repliesCount: 12,
  lastPostAt: '2026-11-26T20:00:00.000Z',
};

const SAMPLE_POSTS: readonly ThemePostEntry[] = [
  {
    post: {
      id: 501,
      threadId: 101,
      authorId: 7,
      isFirst: true,
      position: 1,
      subject: 'Welcome to Moiradi Native UI',
      contentRaw: 'Hello **world**',
      contentFormat: 'markdown',
      html: '<p>Hello <strong>world</strong></p>',
      createdAt: '2026-11-26T19:00:00.000Z',
      updatedAt: '2026-11-26T19:00:00.000Z',
    },
    html: '<p>Hello <strong>world</strong></p>',
  },
];

describe('@moiradi/theme-default-native', () => {
  it('exports valid manifest, Layout, and core read-only pages', () => {
    expect(defaultNativeTheme.manifest.id).toBe('default-native');
    expect(defaultNativeTheme.manifest.colorSchemes.map((s) => s.id)).toEqual(['light', 'dark']);
    expect(typeof defaultNativeTheme.Layout).toBe('function');
    expect(typeof defaultNativeTheme.pages?.home).toBe('function');
    expect(typeof defaultNativeTheme.pages?.forum).toBe('function');
    expect(typeof defaultNativeTheme.pages?.thread).toBe('function');
    expect(typeof defaultNativeTheme.pages?.composer).toBe('function');
    expect(typeof defaultNativeTheme.pages?.login).toBe('function');
    expect(typeof defaultNativeTheme.pages?.notifications).toBe('function');
    expect(typeof defaultNativeTheme.pages?.messages).toBe('function');
    expect(typeof defaultNativeTheme.pages?.settings).toBe('function');
    expect(typeof defaultNativeTheme.pages?.notFound).toBe('function');
  });

  it('renders DefaultLayout with light/dark DaisyUI theme attributes and slots', () => {
    const html = renderToStaticMarkup(
      <DefaultLayout
        siteName="Moiradi"
        activeRoute="home"
        auth={{
          authenticated: true,
          userId: 7,
          username: 'alice',
          displayName: 'Alice',
          roleSlugs: ['member'],
          csrfToken: 'tok',
        }}
        authLoading={false}
        colorScheme="dark"
        unreadNotifications={3}
        unreadDms={1}
        toasts={[{ id: 1, kind: 'success', message: 'Saved!' }]}
        onNavigate={vi.fn()}
        onToggleColorScheme={vi.fn()}
        onLogout={vi.fn()}
        onDismissToast={vi.fn()}
        renderSlot={(name) => <span data-test-slot={name} />}
      >
        <p>Body</p>
      </DefaultLayout>,
    );

    expect(html).toContain('data-theme="moiradi-dark"');
    expect(html).toContain('data-color-scheme="dark"');
    expect(html).toContain('Moiradi');
    expect(html).toContain('Alice');
    expect(html).toContain('Saved!');
    expect(html).toContain('data-test-slot="header.actions"');
    expect(html).toContain('data-test-slot="footer"');
  });

  it('renders HomePage cleanly without filler subtitle and shows today badge only when > 0', () => {
    const html = renderToStaticMarkup(
      <HomePage
        forums={SAMPLE_FORUMS}
        loading={false}
        error={null}
        onNavigate={vi.fn()}
        onRetry={vi.fn()}
        renderSlot={() => null}
      />,
    );

    expect(html).toContain('Boards');
    expect(html).not.toContain('Choose a board to browse discussions');
    expect(html).toContain('Community');
    expect(html).toContain('General Discussion');
    expect(html).toContain('+5 today');
    expect(html).toContain('Showcase');
    expect(html).not.toContain('+0 today');
  });

  it('renders ForumPage with breadcrumbs, status badges, and conditional New topic button', () => {
    const html = renderToStaticMarkup(
      <ForumPage
        forumId={2}
        forum={SAMPLE_FORUMS[0]?.children[0] ?? null}
        parentForum={SAMPLE_FORUMS[0] ?? null}
        threads={[SAMPLE_THREAD]}
        pagination={{ page: 1, pageSize: 20, total: 45 }}
        loading={false}
        error={null}
        canCreateThread={true}
        onNavigate={vi.fn()}
        onPageChange={vi.fn()}
        onRetry={vi.fn()}
        renderSlot={() => null}
      />,
    );

    expect(html).toContain('General Discussion');
    expect(html).toContain('New topic');
    expect(html).toContain('Pinned');
    expect(html).toContain('Featured');
    expect(html).toContain('Welcome to Moiradi Native UI');
    expect(html).toContain('aria-label="Pagination"');

    // When parentForum is a non-category board (subforum view), breadcrumb links back to it
    const subforumHtml = renderToStaticMarkup(
      <ForumPage
        forumId={21}
        forum={{
          id: 21,
          parentId: 2,
          isCategory: false,
          name: 'Introductions',
          slug: 'introductions',
          description: null,
          threadsCount: 1,
          postsCount: 2,
          todayPostsCount: 0,
          children: [],
        }}
        parentForum={SAMPLE_FORUMS[0]?.children[0] ?? null}
        threads={[]}
        pagination={{ page: 1, pageSize: 20, total: 0 }}
        loading={false}
        error={null}
        canCreateThread={false}
        onNavigate={vi.fn()}
        onPageChange={vi.fn()}
        onRetry={vi.fn()}
        renderSlot={() => null}
      />,
    );
    expect(subforumHtml).toContain('href="/f/2"');
    expect(subforumHtml).toContain('General Discussion');
  });

  it('renders ThreadPage with full-width title separate from Bookmark button and safe prose HTML', () => {
    const html = renderToStaticMarkup(
      <ThreadPage
        threadId={101}
        thread={SAMPLE_THREAD}
        forum={SAMPLE_FORUMS[0]?.children[0] ?? null}
        tags={[{ id: 1, name: 'release', color: '#2563eb' }]}
        posts={SAMPLE_POSTS}
        pagination={{ page: 1, pageSize: 20, total: 1 }}
        loading={false}
        error={null}
        bookmarked={true}
        likedPostIds={new Set([501])}
        canInteract={true}
        onNavigate={vi.fn()}
        onPageChange={vi.fn()}
        onToggleBookmark={vi.fn()}
        onToggleReaction={vi.fn()}
        onRetry={vi.fn()}
        renderSlot={() => null}
      />,
    );

    expect(html).toMatch(/<h1[^>]*>Welcome to Moiradi Native UI<\/h1>/);
    expect(html).toContain('Bookmarked');
    expect(html).toContain('Liked');
    expect(html).toContain('<p>Hello <strong>world</strong></p>');
    expect(html).toContain('#1');
    expect(html).toContain('release');
  });

  it('renders NotFoundPage and formats relative timestamps cleanly', () => {
    const html = renderToStaticMarkup(<NotFoundPage path="/missing" onNavigate={vi.fn()} />);
    expect(html).toContain('404');
    expect(html).toContain('/missing');

    const now = Date.parse('2026-11-26T22:00:00.000Z');
    expect(formatRelativeTime('2026-11-26T21:59:45.000Z', now)).toBe('just now');
    expect(formatRelativeTime('2026-11-26T22:00:15.000Z', now)).toBe('just now');
    expect(formatRelativeTime('2026-11-26T21:45:00.000Z', now)).toBe('15m ago');
    expect(formatRelativeTime('2026-11-26T19:00:00.000Z', now)).toBe('3h ago');
    expect(formatRelativeTime('2026-11-24T22:00:00.000Z', now)).toBe('2d ago');
    expect(formatRelativeTime('not-a-date', now)).toBe('not-a-date');
  });

  it('renders dual-format Composer, ComposerPage, and ThreadPage reply/locked states', () => {
    const composerHtml = renderToStaticMarkup(
      <Composer
        mode="thread"
        initialFormat="bbcode"
        initialContent="[b]Hello[/b]"
        submitting={false}
        error={null}
        onSubmit={vi.fn()}
        onPreview={vi.fn(async () => '<p><strong>Hello</strong></p>')}
        onConvertBbcode={vi.fn(async () => '**Hello**')}
        onUploadAttachment={vi.fn(async () => ({ id: 1, filename: 'a.png', downloadUrl: '/a' }))}
        renderSlot={(name) => <span data-slot={name} />}
      />,
    );
    expect(composerHtml).toContain('Topic title');
    expect(composerHtml).toContain('Markdown');
    expect(composerHtml).toContain('BBCode');
    expect(composerHtml).toContain('Convert to Markdown');
    expect(composerHtml).toContain('Attach');
    expect(composerHtml).toContain('Publish topic');
    expect(composerHtml).toContain('data-slot="composer.toolbar"');

    const pageHtml = renderToStaticMarkup(
      <ComposerPage
        forumId={2}
        forum={SAMPLE_FORUMS[0]?.children[0] ?? null}
        parentForum={SAMPLE_FORUMS[0] ?? null}
        canCreateThread={true}
        submitting={false}
        error={null}
        onNavigate={vi.fn()}
        onSubmit={vi.fn()}
        onPreview={vi.fn(async () => '')}
        onConvertBbcode={vi.fn(async () => '')}
        onUploadAttachment={vi.fn(async () => ({ id: 1, filename: 'a.png', downloadUrl: '/a' }))}
        renderSlot={() => null}
      />,
    );
    expect(pageHtml).toContain('New topic');
    expect(pageHtml).toContain('General Discussion');

    const lockedHtml = renderToStaticMarkup(
      <ThreadPage
        threadId={101}
        thread={{ ...SAMPLE_THREAD, isLocked: true }}
        forum={SAMPLE_FORUMS[0]?.children[0] ?? null}
        tags={[]}
        posts={SAMPLE_POSTS}
        pagination={{ page: 1, pageSize: 20, total: 1 }}
        loading={false}
        error={null}
        bookmarked={false}
        likedPostIds={new Set()}
        canInteract={true}
        onNavigate={vi.fn()}
        onPageChange={vi.fn()}
        onToggleBookmark={vi.fn()}
        onToggleReaction={vi.fn()}
        onSubmitReply={vi.fn()}
        onPreviewContent={vi.fn(async () => '')}
        onRetry={vi.fn()}
        renderSlot={() => null}
      />,
    );
    expect(lockedHtml).toContain('This topic is locked.');
    expect(lockedHtml).not.toContain('Post reply');
  });

  it('renders LoginPage (with 428 secques), NotificationsPage, MessagesPage, and SettingsPage', () => {
    const loginHtml = renderToStaticMarkup(
      <LoginPage
        siteName="Moiradi"
        authenticated={false}
        submitting={false}
        error="Security question required"
        requiresSecques={true}
        onSubmit={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );
    expect(loginHtml).toContain('Sign in');
    expect(loginHtml).toContain('Security question required for this account');
    expect(loginHtml).toContain('Mother&#x27;s name');

    const notifHtml = renderToStaticMarkup(
      <NotificationsPage
        authenticated={true}
        items={[
          {
            id: 1,
            type: 'reply',
            title: 'New reply',
            body: 'Bob replied to your topic',
            readAt: null,
            createdAt: '2026-11-26T20:00:00.000Z',
          },
        ]}
        unreadCount={1}
        unreadOnly={false}
        pagination={{ page: 1, pageSize: 20, total: 1 }}
        loading={false}
        error={null}
        onToggleUnreadOnly={vi.fn()}
        onMarkRead={vi.fn()}
        onMarkAllRead={vi.fn()}
        onPageChange={vi.fn()}
        onRetry={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );
    expect(notifHtml).toContain('1 unread');
    expect(notifHtml).toContain('Mark all read');
    expect(notifHtml).toContain('New reply');

    const dmHtml = renderToStaticMarkup(
      <MessagesPage
        authenticated={true}
        currentUserId={1}
        conversations={[
          {
            id: 10,
            type: 'direct',
            subject: 'Alice & Bob',
            unreadCount: 2,
            lastMessageAt: '2026-11-26T20:00:00.000Z',
          },
        ]}
        activeConversationId={10}
        messages={[
          {
            id: 100,
            senderId: 2,
            body: 'Hey there!',
            createdAt: '2026-11-26T20:00:00.000Z',
          },
        ]}
        loadingConversations={false}
        loadingMessages={false}
        sending={false}
        error={null}
        onSelectConversation={vi.fn()}
        onStartDirect={vi.fn()}
        onSendMessage={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );
    expect(dmHtml).toContain('Alice &amp; Bob');
    expect(dmHtml).toContain('Hey there!');
    expect(dmHtml).toContain('Send');

    const settingsHtml = renderToStaticMarkup(
      <SettingsPage
        authenticated={true}
        availableThemes={[
          {
            id: 'default-native',
            name: 'Moiradi Default',
            version: '0.1.0',
            engine: 'native-ts',
            supportsDesktop: true,
            supportsMobile: true,
            colorSchemes: [],
          },
        ]}
        activeThemeId="default-native"
        colorScheme="light"
        appearance={{
          desktopThemeId: null,
          mobileThemeId: null,
          colorScheme: 'light',
          renderMode: 'hybrid',
        }}
        saving={false}
        error={null}
        onSaveAppearance={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );
    expect(settingsHtml).toContain('Appearance');
    expect(settingsHtml).toContain('Moiradi Default (0.1.0)');
    expect(settingsHtml).toContain('Save preferences');
  });
});
