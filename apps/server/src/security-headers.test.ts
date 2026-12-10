import type { ContentFilterRecord, ModerationStore } from '@moiradi/db';
import {
  type AuthSessionRecord,
  type AuthStore,
  type AuthUserSummary,
  type StoredCredential,
  hashPassword,
} from '@moiradi/kernel';
import { applyContentFilters, validateSafeRegexPattern } from '@moiradi/shared';
import { describe, expect, it } from 'vitest';
import { createServer } from './index.js';

function createModAuthStore(pwHash: string): AuthStore {
  const modUser: AuthUserSummary = {
    id: 2,
    username: 'mod',
    email: 'mod@example.com',
    displayName: 'Moderator',
    status: 'active',
    roleSlugs: ['moderator'],
    primaryRoleId: 3,
  };
  const cred: StoredCredential = { passwordHash: pwHash, legacyUcHash: null, legacyUcSalt: null };
  const sessions = new Map<string, AuthSessionRecord>();

  return {
    async findUserForLogin(id) {
      if (id === modUser.username || id === modUser.email) {
        return { user: modUser, credential: cred };
      }
      return null;
    },
    async findUserById(uid) {
      return uid === modUser.id ? modUser : null;
    },
    async upgradeCredential() {},
    async createSession(s) {
      sessions.set(s.tokenHash, s);
    },
    async findSessionByTokenHash(hash) {
      return sessions.get(hash) ?? null;
    },
    async revokeSessionByTokenHash(hash, revokedAt) {
      const s = sessions.get(hash);
      if (s) sessions.set(hash, { ...s, revokedAt });
    },
    async revokeAllSessionsForUser() {},
  };
}

function createFilterOnlyModerationStore(): ModerationStore {
  let nextId = 1;
  const filters: ContentFilterRecord[] = [];
  return {
    async createReport() {
      throw new Error('unused');
    },
    async listReports() {
      return { items: [], total: 0, page: 1, pageSize: 20 };
    },
    async resolveReport() {
      return null;
    },
    async listThreadsByStatus() {
      return { items: [], total: 0, page: 1, pageSize: 20 };
    },
    async approveThread() {
      return null;
    },
    async restoreDeletedThread() {
      return null;
    },
    async listActiveAnnouncements() {
      return [];
    },
    async listAllAnnouncements() {
      return [];
    },
    async createAnnouncement() {
      throw new Error('unused');
    },
    async deleteAnnouncement() {
      return false;
    },
    async listTags() {
      return [];
    },
    async createTag() {
      throw new Error('unused');
    },
    async deleteTag() {
      return false;
    },
    async listThreadsByTagSlug() {
      return { tag: null, threads: { items: [], total: 0, page: 1, pageSize: 20 } };
    },
    async listContentFilters() {
      return [...filters];
    },
    async createContentFilter(input) {
      const rec: ContentFilterRecord = {
        id: nextId++,
        pattern: input.pattern,
        matchType: input.matchType,
        action: input.action,
        replacement: input.replacement,
        isEnabled: input.isEnabled,
        createdAt: input.now,
      };
      filters.push(rec);
      return rec;
    },
    async updateContentFilter(id, input) {
      const idx = filters.findIndex((f) => f.id === id);
      if (idx === -1) return null;
      const prev = filters[idx];
      if (!prev) return null;
      const updated: ContentFilterRecord = {
        ...prev,
        ...(input.pattern !== undefined ? { pattern: input.pattern } : {}),
        ...(input.matchType !== undefined ? { matchType: input.matchType } : {}),
        ...(input.action !== undefined ? { action: input.action } : {}),
        ...(input.replacement !== undefined ? { replacement: input.replacement } : {}),
        ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
      };
      filters[idx] = updated;
      return updated;
    },
    async deleteContentFilter(id) {
      const idx = filters.findIndex((f) => f.id === id);
      if (idx === -1) return false;
      filters.splice(idx, 1);
      return true;
    },
  };
}

describe('HTTP Security Headers & Observability (Unit 7.2)', () => {
  it('sets CSP, X-Frame-Options, Referrer-Policy, X-Content-Type-Options, Permissions-Policy, and omits HSTS in non-production', async () => {
    const { app } = await createServer({ isProduction: false });
    try {
      const res = await app.inject({ method: 'GET', url: '/healthz' });
      expect(res.statusCode).toBe(200);

      const csp = String(res.headers['content-security-policy'] ?? '');
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("frame-ancestors 'self'");

      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(res.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
      expect(res.headers['strict-transport-security']).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('enables HSTS when running in production mode', async () => {
    const { app } = await createServer({ isProduction: true });
    try {
      const res = await app.inject({ method: 'GET', url: '/healthz' });
      expect(res.statusCode).toBe(200);
      const hsts = String(res.headers['strict-transport-security'] ?? '');
      expect(hsts).toContain('max-age=31536000');
      expect(hsts).toContain('includeSubDomains');
    } finally {
      await app.close();
    }
  });

  it('generates UUID X-Request-Id, preserves safe incoming IDs, and replaces unsafe IDs', async () => {
    const { app } = await createServer();
    try {
      const generated = await app.inject({ method: 'GET', url: '/healthz' });
      const genId = String(generated.headers['x-request-id'] ?? '');
      expect(genId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

      const propagated = await app.inject({
        method: 'GET',
        url: '/healthz',
        headers: { 'x-request-id': 'trace_2026-01.abc' },
      });
      expect(propagated.headers['x-request-id']).toBe('trace_2026-01.abc');

      const unsafe = await app.inject({
        method: 'GET',
        url: '/healthz',
        headers: { 'x-request-id': 'bad id with spaces; <script>' },
      });
      const fallbackId = String(unsafe.headers['x-request-id'] ?? '');
      expect(fallbackId).not.toContain('bad id');
      expect(fallbackId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    } finally {
      await app.close();
    }
  });
});

describe('Content Filter ReDoS Protection (Unit 7.2)', () => {
  it('uses AST parsing to accept safe regexes without false positives and reject ReDoS constructs without false negatives', () => {
    // Safe patterns (including cases that naive regex-on-regex heuristics falsely reject)
    expect(validateSafeRegexPattern('spam\\d+')).toEqual({ ok: true });
    expect(validateSafeRegexPattern('badword|forbidden')).toEqual({ ok: true });
    expect(validateSafeRegexPattern('\\(a\\+\\)\\+')).toEqual({ ok: true });
    expect(validateSafeRegexPattern('[(a+)]+')).toEqual({ ok: true });
    expect(validateSafeRegexPattern('(?:\\d{4}-)+')).toEqual({ ok: true });
    expect(validateSafeRegexPattern('\\\\1')).toEqual({ ok: true });

    // Unsafe patterns (including deeply nested groups, optional-in-repeat, named backrefs, huge bounds)
    expect(validateSafeRegexPattern('(a+)+$').ok).toBe(false);
    expect(validateSafeRegexPattern('(?:(a+))+').ok).toBe(false);
    expect(validateSafeRegexPattern('(a?)+').ok).toBe(false);
    expect(validateSafeRegexPattern('(.*a){5}').ok).toBe(false);
    expect(validateSafeRegexPattern('(a)\\1').ok).toBe(false);
    expect(validateSafeRegexPattern('(?<w>a)\\k<w>').ok).toBe(false);
    expect(validateSafeRegexPattern('(?<=foo)bar').ok).toBe(false);
    expect(validateSafeRegexPattern('a{1,500}').ok).toBe(false);
    expect(validateSafeRegexPattern('[unclosed').ok).toBe(false);
    expect(validateSafeRegexPattern('a'.repeat(201)).ok).toBe(false);
  });

  it('safely skips pre-existing unsafe regex filters at runtime without hanging', () => {
    const start = Date.now();
    const res = applyContentFilters('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!', [
      {
        id: 1,
        pattern: '(a+)+$',
        matchType: 'regex',
        action: 'block',
        replacement: '',
        isEnabled: true,
      },
      {
        id: 2,
        pattern: 'spam\\d+',
        matchType: 'regex',
        action: 'replace',
        replacement: '[redacted]',
        isEnabled: true,
      },
    ]);
    const elapsedMs = Date.now() - start;
    expect(elapsedMs).toBeLessThan(200);
    expect(res.action).toBe('allow');

    const res2 = applyContentFilters('hello spam123 world', [
      {
        id: 2,
        pattern: 'spam\\d+',
        matchType: 'regex',
        action: 'replace',
        replacement: '[redacted]',
        isEnabled: true,
      },
    ]);
    expect(res2.action).toBe('replace');
    expect(res2.output).toBe('hello [redacted] world');
  });

  it('rejects unsafe regex patterns in POST /api/v1/mod/filters with 400 UNSAFE_REGEX_PATTERN', async () => {
    const pwHash = await hashPassword('mod-pass-123');
    const authStore = createModAuthStore(pwHash);
    const moderationStore = createFilterOnlyModerationStore();
    const { app } = await createServer({ authStore, moderationStore });

    try {
      const login = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { identifier: 'mod', password: 'mod-pass-123' },
      });
      expect(login.statusCode).toBe(200);
      const setCookie = login.headers['set-cookie'];
      const cookieHeader = Array.isArray(setCookie)
        ? setCookie.map((c) => c.split(';')[0] ?? '').join('; ')
        : (String(setCookie ?? '').split(';')[0] ?? '');
      const meRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { cookie: cookieHeader },
      });
      const {
        auth: { csrfToken },
      } = meRes.json() as { auth: { csrfToken: string } };

      const badRes = await app.inject({
        method: 'POST',
        url: '/api/v1/mod/filters',
        headers: { cookie: cookieHeader, 'x-csrf-token': csrfToken },
        payload: {
          pattern: '(a+)+$',
          matchType: 'regex',
          action: 'block',
        },
      });
      expect(badRes.statusCode).toBe(400);
      expect(badRes.json().error).toBe('UNSAFE_REGEX_PATTERN');

      const goodRes = await app.inject({
        method: 'POST',
        url: '/api/v1/mod/filters',
        headers: { cookie: cookieHeader, 'x-csrf-token': csrfToken },
        payload: {
          pattern: 'spam\\d+',
          matchType: 'regex',
          action: 'replace',
          replacement: '***',
        },
      });
      expect(goodRes.statusCode).toBe(201);
      expect(goodRes.json().filter.pattern).toBe('spam\\d+');
    } finally {
      await app.close();
    }
  });
});
