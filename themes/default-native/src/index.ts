import './styles/theme.css';
import { defineTheme } from '@moiradi/theme-sdk';
import { Composer } from './components/Composer.js';
import { DefaultLayout } from './components/Layout.js';
import { ComposerPage } from './pages/ComposerPage.js';
import { ForumPage } from './pages/ForumPage.js';
import { HomePage } from './pages/HomePage.js';
import { NotFoundPage } from './pages/NotFoundPage.js';
import { ThreadPage } from './pages/ThreadPage.js';

export { Composer } from './components/Composer.js';
export { DefaultLayout } from './components/Layout.js';
export { Pagination } from './components/Pagination.js';
export { TimeLabel, formatRelativeTime } from './components/TimeLabel.js';
export { ComposerPage } from './pages/ComposerPage.js';
export { ForumPage } from './pages/ForumPage.js';
export { HomePage } from './pages/HomePage.js';
export { NotFoundPage } from './pages/NotFoundPage.js';
export { ThreadPage } from './pages/ThreadPage.js';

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
    notFound: NotFoundPage,
  },
  components: {
    Composer,
  },
});

export default defaultNativeTheme;
