import { describe, expect, it } from 'vitest';
import {
  EN_US_MESSAGES,
  SUPPORTED_LOCALES,
  ZH_CN_MESSAGES,
  createTranslator,
  negotiateAcceptLanguage,
  registerLocale,
  registerLocaleMessages,
  resolveLocale,
  unregisterLocale,
} from './index.js';

describe('@moiradi/shared i18n', () => {
  it('resolves locale variants and Accept-Language headers with quality weights', () => {
    expect(resolveLocale('zh-CN')).toBe('zh-CN');
    expect(resolveLocale('zh-Hans-CN,zh;q=0.9,en;q=0.8')).toBe('zh-CN');
    expect(resolveLocale('en-GB,en;q=0.9')).toBe('en-US');
    expect(resolveLocale('fr-FR')).toBe('en-US');
    expect(resolveLocale(undefined)).toBe('en-US');

    // Quality-weighted Accept-Language negotiation with fallback
    expect(negotiateAcceptLanguage('fr-FR,zh-CN;q=0.9,en;q=0.8', 'en-US')).toBe('zh-CN');
    expect(negotiateAcceptLanguage('en-US;q=0.5,zh-CN;q=0.9', 'en-US')).toBe('zh-CN');
    expect(negotiateAcceptLanguage('zh-CN;q=0,en-US;q=0.8', 'zh-CN')).toBe('en-US');
    expect(negotiateAcceptLanguage('fr-FR,de-DE;q=0.9', 'zh-CN')).toBe('zh-CN');
    expect(negotiateAcceptLanguage(undefined, 'zh-CN')).toBe('zh-CN');
    expect(negotiateAcceptLanguage('*', 'zh-CN')).toBe('zh-CN');
  });

  it('has 100% key parity between en-US and zh-CN bundles', () => {
    const enKeys = Object.keys(EN_US_MESSAGES).sort();
    const zhKeys = Object.keys(ZH_CN_MESSAGES).sort();
    expect(zhKeys).toEqual(enKeys);
  });

  it('translates keys with interpolation and supports plugin message registration', () => {
    const tEn = createTranslator('en-US');
    const tZh = createTranslator('zh-CN');

    expect(tEn('admin.dashboard.lastDays', { days: 7 })).toBe('Last 7 days');
    expect(tZh('admin.dashboard.lastDays', { days: 7 })).toBe('近 7 天');

    registerLocaleMessages('zh-CN', { 'plugin.demo.hello': '你好，{{name}}' });
    const tZhAfter = createTranslator('zh-CN');
    expect(tZhAfter('plugin.demo.hello', { name: 'Moiradi' })).toBe('你好，Moiradi');
    expect(tEn('unknown.key')).toBe('unknown.key');
  });

  it('supports isolated scoped dictionaries per plugin with fallback to shared keys', () => {
    const catalogs = {
      'en-US': { title: 'Daily Check-in (+{{pts}})' },
      'zh-CN': { title: '每日签到 (+{{pts}})' },
    };
    const tEn = createTranslator('en-US', catalogs);
    const tZh = createTranslator('zh-CN', catalogs);

    expect(tEn('title', { pts: 10 })).toBe('Daily Check-in (+10)');
    expect(tZh('title', { pts: 10 })).toBe('每日签到 (+10)');
    // Falls back to built-in shared catalog when not in scoped dictionary
    expect(tZh('common.save')).toBe('保存');
    // Does not leak into global translator
    expect(createTranslator('zh-CN')('title')).toBe('title');
  });

  it('supports dynamically registering plugin language packs with BCP-47 negotiation', () => {
    try {
      // Before registering fr-FR, French falls back to default
      expect(negotiateAcceptLanguage('fr-CA,de;q=0.8', 'en-US')).toBe('en-US');
      // Before registering zh-SG, zh-SG maximizes to zh-Hans-SG and matches zh-CN (zh-Hans)
      expect(negotiateAcceptLanguage('zh-SG', 'en-US')).toBe('zh-CN');

      // Plugin installs French and Singapore Chinese language packs at runtime
      registerLocale(
        { code: 'fr-FR', label: 'French', nativeLabel: 'Français (fr-FR)' },
        { 'common.save': 'Enregistrer' },
      );
      registerLocale(
        { code: 'zh-SG', label: 'Chinese (Singapore)', nativeLabel: '中文（新加坡）' },
        { 'common.save': '保存 (SG)' },
      );
      registerLocale(
        { code: 'zh-TW', label: 'Traditional Chinese', nativeLabel: '繁體中文 (zh-TW)' },
        { 'common.save': '儲存' },
      );

      expect(SUPPORTED_LOCALES.some((l) => l.code === 'fr-FR')).toBe(true);
      expect(negotiateAcceptLanguage('fr-CA,en;q=0.5', 'en-US')).toBe('fr-FR');
      expect(createTranslator('fr-FR')('common.save')).toBe('Enregistrer');
      // Missing keys in a partial language pack fall back cleanly to en-US
      expect(createTranslator('fr-FR')('common.cancel')).toBe('Cancel');

      // Exact match wins over script match: zh-SG -> zh-SG, zh-CN -> zh-CN, zh-HK (Hant) -> zh-TW
      expect(negotiateAcceptLanguage('zh-SG', 'en-US')).toBe('zh-SG');
      expect(negotiateAcceptLanguage('zh-CN', 'en-US')).toBe('zh-CN');
      expect(negotiateAcceptLanguage('zh-HK', 'en-US')).toBe('zh-TW');
      expect(createTranslator('zh-SG')('common.save')).toBe('保存 (SG)');
      expect(createTranslator('zh-HK')('common.save')).toBe('儲存');
    } finally {
      unregisterLocale('fr-FR');
      unregisterLocale('zh-SG');
      unregisterLocale('zh-TW');
    }
  });
});
