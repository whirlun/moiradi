import { describe, expect, it } from 'vitest';
import {
  EN_US_MESSAGES,
  ZH_CN_MESSAGES,
  createTranslator,
  registerLocaleMessages,
  resolveLocale,
} from './index.js';

describe('@moiradi/shared i18n', () => {
  it('resolves locale variants and Accept-Language headers cleanly', () => {
    expect(resolveLocale('zh-CN')).toBe('zh-CN');
    expect(resolveLocale('zh-Hans-CN,zh;q=0.9,en;q=0.8')).toBe('zh-CN');
    expect(resolveLocale('en-GB,en;q=0.9')).toBe('en-US');
    expect(resolveLocale('fr-FR')).toBe('en-US');
    expect(resolveLocale(undefined)).toBe('en-US');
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
});
