import { EN_US_MESSAGES, type MessageKey } from './en-us.js';
import { ZH_CN_MESSAGES } from './zh-cn.js';

export type BuiltInLocaleCode = 'en-US' | 'zh-CN';
export type LocaleCode = BuiltInLocaleCode | (string & {});

export interface LocaleDescriptor {
  readonly code: LocaleCode;
  readonly label: string;
  readonly nativeLabel: string;
}

interface ParsedBcp47 {
  readonly normalized: string;
  readonly language: string;
  readonly script: string | null;
}

function parseBcp47(rawTag: string): ParsedBcp47 | null {
  const cleaned = rawTag.trim().replace(/_/g, '-');
  if (!cleaned || cleaned === '*') return null;
  try {
    const loc = new Intl.Locale(cleaned);
    const max = loc.maximize();
    return {
      normalized: cleaned.toLowerCase(),
      language: max.language.toLowerCase(),
      script: max.script ? max.script.toLowerCase() : null,
    };
  } catch {
    const parts = cleaned.toLowerCase().split('-');
    const lang = parts[0];
    if (!lang || !/^[a-z]{2,3}$/.test(lang)) return null;
    return { normalized: cleaned.toLowerCase(), language: lang, script: null };
  }
}

interface RegisteredLocaleEntry {
  readonly descriptor: LocaleDescriptor;
  readonly parsed: ParsedBcp47;
}

export const DEFAULT_LOCALE: BuiltInLocaleCode = 'en-US';

const localeRegistry = new Map<string, RegisteredLocaleEntry>();
const catalogs = new Map<string, Map<string, string>>();

/**
 * Live array of currently registered locales (built-in + plugin-installed language packs).
 * Mutated in place on `registerLocale` / `unregisterLocale` so existing references stay current.
 */
export const SUPPORTED_LOCALES: LocaleDescriptor[] = [];

function syncSupportedLocales(): void {
  SUPPORTED_LOCALES.length = 0;
  for (const entry of localeRegistry.values()) {
    SUPPORTED_LOCALES.push(entry.descriptor);
  }
}

export function getSupportedLocales(): readonly LocaleDescriptor[] {
  return SUPPORTED_LOCALES;
}

/**
 * Registers a language pack (built-in or plugin-provided) and optionally its translation messages.
 * Newly registered locales are immediately available to `Accept-Language` negotiation,
 * `resolveLocale`, `createTranslator`, and UI language pickers.
 */
export function registerLocale(
  descriptor: LocaleDescriptor,
  messages?: Readonly<Record<string, string>>,
): void {
  const parsed = parseBcp47(descriptor.code);
  if (!parsed) {
    throw new Error(`Invalid BCP-47 locale code: "${descriptor.code}"`);
  }
  localeRegistry.set(parsed.normalized, { descriptor, parsed });
  syncSupportedLocales();

  if (messages) {
    let bucket = catalogs.get(descriptor.code);
    if (!bucket) {
      bucket = new Map<string, string>();
      catalogs.set(descriptor.code, bucket);
    }
    for (const [key, val] of Object.entries(messages)) {
      bucket.set(key, val);
    }
  }
}

/**
 * Unregisters a previously registered locale (cannot remove `DEFAULT_LOCALE`).
 */
export function unregisterLocale(code: string): boolean {
  const parsed = parseBcp47(code);
  if (!parsed || parsed.normalized === DEFAULT_LOCALE.toLowerCase()) return false;
  const existing = localeRegistry.get(parsed.normalized);
  if (!existing) return false;
  localeRegistry.delete(parsed.normalized);
  catalogs.delete(existing.descriptor.code);
  syncSupportedLocales();
  return true;
}

// Seed built-in locales
registerLocale({ code: 'en-US', label: 'English', nativeLabel: 'English (en-US)' }, EN_US_MESSAGES);
registerLocale(
  { code: 'zh-CN', label: 'Simplified Chinese', nativeLabel: '简体中文 (zh-CN)' },
  ZH_CN_MESSAGES,
);

/**
 * Registers additional translation entries for an existing locale (used by plugins and custom themes).
 */
export function registerLocaleMessages(
  locale: string,
  entries: Readonly<Record<string, string>>,
): void {
  const resolved = resolveLocale(locale);
  let bucket = catalogs.get(resolved);
  if (!bucket) {
    bucket = new Map<string, string>();
    catalogs.set(resolved, bucket);
  }
  for (const [key, val] of Object.entries(entries)) {
    bucket.set(key, val);
  }
}

/**
 * Dynamically matches a BCP-47 tag against all currently registered locales:
 *  1. Exact normalized tag match (e.g. `zh-sg` -> `zh-SG` if registered)
 *  2. Maximized language + script match via `Intl.Locale` (e.g. `zh-SG` -> `zh-Hans` -> `zh-CN`,
 *     without falsely matching `zh-TW` / `zh-Hant`)
 *  3. Base language match (e.g. `fr-CA` -> `fr-FR`, `en-GB` -> `en-US`)
 */
function matchSupportedLocale(rawTag: string): LocaleCode | null {
  const target = parseBcp47(rawTag);
  if (!target) return null;

  // 1. Exact tag match
  const exact = localeRegistry.get(target.normalized);
  if (exact) return exact.descriptor.code;

  // 2. Language + script match (distinguishes Hans vs Hant, Latn vs Cyrl, etc.)
  if (target.script) {
    for (const entry of localeRegistry.values()) {
      if (entry.parsed.language === target.language && entry.parsed.script === target.script) {
        return entry.descriptor.code;
      }
    }
  }

  // 3. Base language match
  for (const entry of localeRegistry.values()) {
    if (entry.parsed.language === target.language) {
      return entry.descriptor.code;
    }
  }

  return null;
}

/**
 * Parses an HTTP `Accept-Language` header (e.g. `fr-FR,zh-CN;q=0.9,en;q=0.8`),
 * sorts candidates by descending `q` weight, and returns the first registered
 * LocaleCode that matches via BCP-47 negotiation. Falls back to `fallback`
 * (e.g. `site.locale`) when no registered locale matches.
 */
export function negotiateAcceptLanguage(
  header?: string | null,
  fallback?: string | null,
): LocaleCode {
  if (header) {
    const candidates: Array<{ readonly tag: string; readonly q: number; readonly index: number }> =
      [];
    const parts = header.split(',');
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index]?.trim();
      if (!part) continue;
      const segments = part.split(';');
      const tag = segments[0]?.trim() ?? '';
      if (!tag) continue;
      let q = 1;
      for (let i = 1; i < segments.length; i++) {
        const param = segments[i]?.trim().toLowerCase() ?? '';
        if (param.startsWith('q=')) {
          const parsed = Number.parseFloat(param.slice(2));
          if (!Number.isNaN(parsed)) {
            q = Math.max(0, Math.min(1, parsed));
          }
        }
      }
      if (q > 0) {
        candidates.push({ tag, q, index });
      }
    }
    candidates.sort((a, b) => b.q - a.q || a.index - b.index);
    for (const candidate of candidates) {
      const matched = matchSupportedLocale(candidate.tag);
      if (matched) return matched;
    }
  }
  if (fallback) {
    const matchedFallback = matchSupportedLocale(fallback);
    if (matchedFallback) return matchedFallback;
  }
  return DEFAULT_LOCALE;
}

/**
 * Resolves a raw locale string or Accept-Language value to a registered LocaleCode.
 */
export function resolveLocale(
  raw?: string | null,
  fallback: LocaleCode = DEFAULT_LOCALE,
): LocaleCode {
  return negotiateAcceptLanguage(raw, fallback);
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
  Partial<Record<BuiltInLocaleCode, Readonly<Record<string, string>>>> &
    Record<string, Readonly<Record<string, string>> | undefined>
>;

export function createTranslator(
  locale?: string | null,
  customCatalogs?: ScopedLocaleCatalogs,
): Translator {
  const resolved = resolveLocale(locale);
  const primary = catalogs.get(resolved);
  const fallback = catalogs.get(DEFAULT_LOCALE);
  const customPrimary = customCatalogs?.[resolved];
  const customFallback = customCatalogs?.[DEFAULT_LOCALE];

  return (key, params) => {
    const template =
      customPrimary?.[key] ??
      primary?.get(key) ??
      customFallback?.[key] ??
      fallback?.get(key) ??
      key;
    return formatMessage(template, params);
  };
}

export { EN_US_MESSAGES, ZH_CN_MESSAGES, type MessageKey };
