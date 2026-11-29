import './styles/theme.css';
import { defineTheme } from '@moiradi/theme-sdk';
import { Composer } from './components/Composer.js';
import { DefaultLayout } from './components/Layout.js';
import { AdminPage } from './pages/AdminPage.js';
import { BookmarksPage } from './pages/BookmarksPage.js';
import { ComposerPage } from './pages/ComposerPage.js';
import { ForumPage } from './pages/ForumPage.js';
import { GuidePage } from './pages/GuidePage.js';
import { HomePage } from './pages/HomePage.js';
import { LoginPage } from './pages/LoginPage.js';
import { MessagesPage } from './pages/MessagesPage.js';
import { ModQueuePage } from './pages/ModQueuePage.js';
import { NotFoundPage } from './pages/NotFoundPage.js';
import { NotificationsPage } from './pages/NotificationsPage.js';
import { PasswordResetPage } from './pages/PasswordResetPage.js';
import { ProfilePage } from './pages/ProfilePage.js';
import { RegisterPage } from './pages/RegisterPage.js';
import { SearchPage } from './pages/SearchPage.js';
import { SettingsPage } from './pages/SettingsPage.js';
import { TagPage } from './pages/TagPage.js';
import { ThreadPage } from './pages/ThreadPage.js';
import { VerifyEmailPage } from './pages/VerifyEmailPage.js';

export { Composer } from './components/Composer.js';
export { DefaultLayout } from './components/Layout.js';
export { Pagination } from './components/Pagination.js';
export { TimeLabel, formatRelativeTime } from './components/TimeLabel.js';
export { AdminPage } from './pages/AdminPage.js';
export { BookmarksPage } from './pages/BookmarksPage.js';
export { ComposerPage } from './pages/ComposerPage.js';
export { ForumPage } from './pages/ForumPage.js';
export { GuidePage } from './pages/GuidePage.js';
export { HomePage } from './pages/HomePage.js';
export { LoginPage } from './pages/LoginPage.js';
export { MessagesPage } from './pages/MessagesPage.js';
export { ModQueuePage } from './pages/ModQueuePage.js';
export { NotFoundPage } from './pages/NotFoundPage.js';
export { NotificationsPage } from './pages/NotificationsPage.js';
export { PasswordResetPage } from './pages/PasswordResetPage.js';
export { ProfilePage } from './pages/ProfilePage.js';
export { RegisterPage } from './pages/RegisterPage.js';
export { SearchPage } from './pages/SearchPage.js';
export { SettingsPage } from './pages/SettingsPage.js';
export { TagPage } from './pages/TagPage.js';
export { ThreadPage } from './pages/ThreadPage.js';
export { VerifyEmailPage } from './pages/VerifyEmailPage.js';

export const defaultNativeTheme = defineTheme({
  manifest: {
    id: 'default-native',
    name: 'Moiradi Default',
    version: '0.1.0',
    author: 'Moiradi Core',
    engine: 'native-ts',
    supportsDesktop: true,
    supportsMobile: true,
    colorSchemes: [
      { id: 'light', name: 'Light', previewColor: '#ffffff' },
      { id: 'dark', name: 'Dark', previewColor: '#0f172a' },
    ],
  },
  Layout: DefaultLayout,
  pages: {
    home: HomePage,
    forum: ForumPage,
    thread: ThreadPage,
    composer: ComposerPage,
    login: LoginPage,
    register: RegisterPage,
    passwordReset: PasswordResetPage,
    verifyEmail: VerifyEmailPage,
    notifications: NotificationsPage,
    messages: MessagesPage,
    settings: SettingsPage,
    search: SearchPage,
    admin: AdminPage,
    guide: GuidePage,
    bookmarks: BookmarksPage,
    profile: ProfilePage,
    tag: TagPage,
    mod: ModQueuePage,
    notFound: NotFoundPage,
  },
  components: {
    Composer,
  },
});

export default defaultNativeTheme;
