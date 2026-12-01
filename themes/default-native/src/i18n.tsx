import {
  DEFAULT_LOCALE,
  type LocaleCode,
  SUPPORTED_LOCALES,
  type Translator,
  createTranslator,
  resolveLocale,
} from '@moiradi/theme-sdk';
import { type ReactNode, createContext, useContext, useMemo } from 'react';

interface I18nContextValue {
  readonly locale: LocaleCode;
  readonly t: Translator;
  readonly setLocale?: (locale: string) => void;
}

const defaultI18n: I18nContextValue = {
  locale: DEFAULT_LOCALE,
  t: createTranslator(DEFAULT_LOCALE),
};

const I18nContext = createContext<I18nContextValue>(defaultI18n);

export function I18nProvider({
  locale,
  onChangeLocale,
  children,
}: {
  readonly locale?: string;
  readonly onChangeLocale?: (locale: string) => void;
  readonly children: ReactNode;
}) {
  const resolved = resolveLocale(locale);
  const value = useMemo<I18nContextValue>(
    () => ({
      locale: resolved,
      t: createTranslator(resolved),
      ...(onChangeLocale ? { setLocale: onChangeLocale } : {}),
    }),
    [resolved, onChangeLocale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export { SUPPORTED_LOCALES };
