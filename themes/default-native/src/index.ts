import { defineTheme } from '@moiradi/theme-sdk';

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
});

export default defaultNativeTheme;
