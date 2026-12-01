import { EN_US_MESSAGES, type MessageKey } from './en-us.js';
import { ZH_CN_MESSAGES } from './zh-cn.js';

export type LocaleCode = 'en-US' | 'zh-CN';

export interface LocaleDescriptor {
  readonly code: LocaleCode;
  readonly label: string;
  readonly nativeLabel: string;
}

export const SUPPORTED_LOCALES: readonly LocaleDescriptor[] = [
  { code: 'en-US', label: 'English', nativeLabel: 'English (en-US)' },
  { code: 'zh-CN', label: 'Simplified Chinese', nativeLabel: '简体中文 (zh-CN)' },
];

export const DEFAULT_LOCALE: LocaleCode = 'en-US';

const baseCatalogs: Record<LocaleCode, Readonly<Record<string, string>>> = {
  'en-US': EN_US_MESSAGES,
  'zh-CN': ZH_CN_MESSAGES,
};

const pluginCatalogs = new Map<string, Map<string, string>>();

/**
 * Registers additional translation entries for a locale (used by plugins and custom themes).
 */
export function registerLocaleMessages(
  locale: string,
  entries: Readonly<Record<string, string>>,
): void {
  const normalized = resolveLocale(locale);
  let bucket = pluginCatalogs.get(normalized);
  if (!bucket) {
    bucket = new Map<string, string>();
    pluginCatalogs.set(normalized, bucket);
  }
  for (const [key, val] of Object.entries(entries)) {
    bucket.set(key, val);
  }
}

/**
 * Resolves a raw locale string or Accept-Language value to a supported LocaleCode.
 */
export function resolveLocale(raw?: string | null): LocaleCode {
  if (!raw) return DEFAULT_LOCALE;
  const cleaned = raw.split(',')[0]?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (cleaned === 'zh-cn' || cleaned === 'zh' || cleaned.startsWith('zh-hans')) {
    return 'zh-CN';
  }
  if (cleaned === 'en-us' || cleaned === 'en' || cleaned.startsWith('en-')) {
    return 'en-US';
  }
  return DEFAULT_LOCALE;
}

export type TranslationParams = Readonly<Record<string, string | number>>;

export function formatMessage(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => {
    const val = params[name];
    return val !== undefined ? String(val) : `{{${name}}}`;
  });
}

export type Translator = (key: MessageKey | (string & {}), params?: TranslationParams) => string;

export type ScopedLocaleCatalogs = Readonly<
  Partial<Record<LocaleCode, Readonly<Record<string, string>>>> &
    Record<string, Readonly<Record<string, string>> | undefined>
>;

export function createTranslator(
  locale?: string | null,
  customCatalogs?: ScopedLocaleCatalogs,
): Translator {
  const resolved = resolveLocale(locale);
  const primary = baseCatalogs[resolved];
  const fallback = baseCatalogs[DEFAULT_LOCALE];
  const pluginPrimary = pluginCatalogs.get(resolved);
  const pluginFallback = pluginCatalogs.get(DEFAULT_LOCALE);
  const customPrimary = customCatalogs?.[resolved];
  const customFallback = customCatalogs?.[DEFAULT_LOCALE];

  return (key, params) => {
    const template =
      customPrimary?.[key] ??
      pluginPrimary?.get(key) ??
      primary[key] ??
      customFallback?.[key] ??
      pluginFallback?.get(key) ??
      fallback[key] ??
      key;
    return formatMessage(template, params);
  };
}

export { EN_US_MESSAGES, ZH_CN_MESSAGES, type MessageKey };
