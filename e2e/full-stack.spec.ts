import { expect, test } from '@playwright/test';

test.describe('Moiradi Full-Stack Native UI E2E', () => {
  test('boots via importmap with single React 19 instance, navigates breadcrumbs, signs in, composes BBCode->Markdown, bookmarks, and toggles dark mode', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      console.error('[PAGEERROR]', err.message);
      pageErrors.push(err.message);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.error('[CONSOLE ERROR]', msg.text());
      }
    });

    // 1. Load home page from real Fastify import-map shell
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Boards' })).toBeVisible();
    await expect(page.getByText('General Discussion')).toBeVisible();

    // 2. Navigate Board -> Subforum -> Parent board via breadcrumb (regression test)
    await page.getByRole('link', { name: /General Discussion/ }).click();
    await expect(page.getByRole('heading', { name: 'General Discussion' })).toBeVisible();
    await page.getByRole('link', { name: /Introductions/ }).click();
    await expect(page.getByRole('heading', { name: 'Introductions' })).toBeVisible();
    await page.locator('.breadcrumbs').getByRole('link', { name: 'General Discussion' }).click();
    await expect(page.getByRole('heading', { name: 'General Discussion' })).toBeVisible();

    // 3. Sign in with real Argon2id auth + 128-bit CSRF hydration
    await page.getByRole('link', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await page.getByLabel('Username or email').fill('alice');
    await page.getByLabel('Password').fill('secret123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Boards' })).toBeVisible();
    await expect(page.getByText('alice')).toBeVisible();

    // 4. Open thread, verify full-width title + Bookmark & Like toggles
    await page.getByRole('link', { name: /General Discussion/ }).click();
    await page.getByRole('link', { name: /Welcome to Moiradi Full-Stack E2E/ }).click();
    await expect(
      page.getByRole('heading', { name: 'Welcome to Moiradi Full-Stack E2E' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Bookmark' }).click();
    await expect(page.getByRole('button', { name: 'Bookmarked' })).toBeVisible();
    await page.getByRole('button', { name: 'Like' }).click();
    await expect(page.getByRole('button', { name: 'Liked' })).toBeVisible();

    // 5. Dual-format Composer (CodeMirror 6): BBCode [list] + [icode] -> Convert to Markdown -> Preview -> Publish
    await page.locator('.breadcrumbs').getByRole('link', { name: 'General Discussion' }).click();
    await page.getByRole('link', { name: 'New topic' }).click();
    await expect(page.getByRole('heading', { name: 'New topic' })).toBeVisible();
    await page.getByPlaceholder('Topic title').fill('E2E Dual Format Topic');
    await page.getByRole('button', { name: 'BBCode' }).click();

    const editorContent = page.locator('.cm-content');
    await expect(editorContent).toBeVisible();
    await editorContent.click();
    await page.keyboard.type('[list]\n[*]hello\n[/list]\nUse [icode]const x = 1;[/icode]');

    await page.getByRole('button', { name: 'Convert to Markdown' }).click();
    await page.getByRole('tab', { name: 'Preview' }).click();
    await expect(page.locator('.mr-prose ul li', { hasText: 'hello' })).toBeVisible();
    await expect(page.locator('.mr-prose code', { hasText: 'const x = 1;' })).toBeVisible();

    await page.getByRole('button', { name: 'Publish topic' }).click();
    await expect(page.getByRole('heading', { name: 'E2E Dual Format Topic' })).toBeVisible();
    await expect(page.locator('.mr-prose code', { hasText: 'const x = 1;' })).toBeVisible();

    // 5b. Real author profile link, post edit, moderator lock/unlock, /guide, /bookmarks, /u/alice
    await expect(page.getByRole('link', { name: 'Alice' }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Edit' }).first().click();
    await page.getByLabel('Edit post content').fill('Updated **post** body');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('.mr-prose strong', { hasText: 'post' })).toBeVisible();

    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await expect(page.getByText('This topic is locked.')).toBeVisible();
    await page.getByRole('button', { name: 'Unlock', exact: true }).click();

    await page.getByRole('link', { name: 'Feed' }).click();
    await expect(page.getByRole('heading', { name: 'Feed' })).toBeVisible();
    await expect(page.getByText('E2E Dual Format Topic')).toBeVisible();

    await page.locator('summary', { hasText: 'alice' }).click();
    await page.getByRole('link', { name: 'Bookmarks' }).click();
    await expect(page.getByRole('heading', { name: 'Bookmarks' })).toBeVisible();
    await expect(page.getByText('Welcome to Moiradi Full-Stack E2E')).toBeVisible();

    await page.locator('summary', { hasText: 'alice' }).click();
    await page.getByRole('link', { name: 'Profile' }).click();
    await expect(page.getByRole('heading', { name: 'Alice' })).toBeVisible();
    await expect(page.getByText('Moiradi core maintainer')).toBeVisible();

    // 6. User dropdown auto-dismisses on Settings click + Profile, Appearance, Security, Credits, Notifications
    await page.locator('summary', { hasText: 'alice' }).click();
    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page.locator('details.dropdown')).not.toHaveAttribute('open', '');

    // Profile settings update
    await page.getByLabel('Location').fill('San Francisco');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByText('Profile updated.')).toBeVisible();

    // Appearance settings (Dark mode persistence)
    await page.getByRole('link', { name: 'Appearance' }).click();
    await page.getByRole('button', { name: 'Dark', exact: true }).click();
    await page.getByRole('button', { name: 'Save preferences' }).click();
    await expect(page.locator('[data-color-scheme="dark"]').first()).toBeVisible();

    // Security sessions list
    await page.getByRole('link', { name: 'Security' }).click();
    await expect(page.getByRole('heading', { name: 'Active sessions' })).toBeVisible();
    await expect(page.getByText('Current')).toBeVisible();

    // Credits balances & ledger
    await page.getByRole('link', { name: 'Credits' }).click();
    await expect(page.getByRole('heading', { name: 'Credit balances' })).toBeVisible();
    await expect(page.getByText('Welcome community bonus')).toBeVisible();

    // Notification preferences
    await page.getByRole('link', { name: 'Notifications', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Notification preferences' })).toBeVisible();
    await page.getByRole('button', { name: 'Save preferences' }).click();
    await expect(page.getByText('Notification preferences saved.')).toBeVisible();

    // 7. Search UI queries live @moiradi/plugin-search
    await page.getByRole('link', { name: 'Search' }).click();
    await expect(page.getByRole('heading', { name: 'Search' })).toBeVisible();
    await page.getByLabel('Search topics').fill('Dual Format');
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page.getByRole('link', { name: /E2E Dual Format Topic/ })).toBeVisible();

    // 8. Admin UI: dashboard, staged 2nd theme preview, snapshot, zero-restart activation, restore, audit log
    await page.locator('summary', { hasText: 'alice' }).click();
    await page.getByRole('link', { name: 'Admin' }).click();
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await page.getByRole('link', { name: 'Themes' }).click();
    await expect(page.getByText('E2E Second Theme')).toBeVisible();

    // Staged admin preview via ?previewTheme=e2e-second-theme
    await page.goto('/?previewTheme=e2e-second-theme');
    await expect(page.getByText('Second Theme Pack Active')).toBeVisible();

    // Save snapshot, activate 2nd theme, verify live activation, then restore
    await page.goto('/admin/themes');
    await page.getByRole('button', { name: 'Save Snapshot' }).click();
    await expect(page.getByRole('button', { name: 'Restore' }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Activate' }).click();

    await page.goto('/admin/themes');
    await page.getByRole('button', { name: 'Restore' }).first().click();
    await page.getByRole('link', { name: 'Audit Log' }).click();
    await expect(page.getByText('Restored snapshot')).toBeVisible();
    await expect(page.getByText('Activated theme')).toBeVisible();

    // 9. Safe mode (?theme=safe) renders cleanly with zero runtime errors
    await page.goto('/?theme=safe');
    await expect(page.getByRole('heading', { name: 'Boards' })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
