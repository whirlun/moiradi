import {
  type CreditLedgerRecord,
  type CreditStore,
  CreditStoreError,
  type SearchStore,
} from '@moiradi/db';
import {
  type AuthSessionRecord,
  type AuthStore,
  type AuthUserSummary,
  type StoredCredential,
  hashPassword,
} from '@moiradi/kernel';
import { describe, expect, it } from 'vitest';
import { createServer } from './index.js';

function createContractAuthStore(pwHash: string): AuthStore {
  const users = new Map<number, AuthUserSummary>([
    [
      1,
      {
        id: 1,
        username: 'alice',
        email: 'alice@example.com',
        displayName: 'Alice',
        status: 'active',
        roleSlugs: ['member'],
        primaryRoleId: 2,
      },
    ],
    [
      2,
      {
        id: 2,
        username: 'bob',
        email: 'bob@example.com',
        displayName: 'Bob',
        status: 'active',
        roleSlugs: ['member'],
        primaryRoleId: 2,
      },
    ],
  ]);
  const cred: StoredCredential = { passwordHash: pwHash, legacyUcHash: null, legacyUcSalt: null };
  const sessions = new Map<string, AuthSessionRecord>();

  return {
    async findUserForLogin(id) {
      for (const u of users.values()) {
        if (id === u.username || id === u.email) return { user: u, credential: cred };
      }
      return null;
    },
    async findUserById(uid) {
      return users.get(uid) ?? null;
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

function createInMemoryCreditStore(): CreditStore {
  const balances = new Map<string, number>([['1:1', 100]]);
  const ledger: CreditLedgerRecord[] = [];
  let nextLedgerId = 1;

  const currency = {
    id: 1,
    code: 'points',
    name: 'Points',
    unit: 'pts',
    legacySlot: 1,
    isEnabled: true,
    allowTransfer: true,
    allowNegative: false,
    displayOrder: 0,
  };

  return {
    async listCurrencies() {
      return [currency];
    },
    async findCurrencyByCode(code) {
      return code === 'points' ? currency : null;
    },
    async getUserBalances(userId) {
      return [
        {
          userId,
          currencyId: 1,
          currencyCode: 'points',
          currencyName: 'Points',
          currencyUnit: 'pts',
          balance: balances.get(`${userId}:1`) ?? 0,
          updatedAt: new Date(),
        },
      ];
    },
    async applyLedgerDelta(input) {
      const key = `${input.userId}:${input.currencyId}`;
      const cur = balances.get(key) ?? 0;
      const next = cur + input.delta;
      if (!input.allowNegative && next < 0) {
        throw new CreditStoreError('INSUFFICIENT_BALANCE', 'Insufficient balance');
      }
      balances.set(key, next);
      const entry: CreditLedgerRecord = {
        id: nextLedgerId++,
        userId: input.userId,
        currencyId: input.currencyId,
        delta: input.delta,
        balanceAfter: next,
        operation: input.operation,
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        reason: input.reason ?? '',
        createdAt: input.now,
      };
      ledger.unshift(entry);
      return entry;
    },
    async transferBalance(input) {
      const fromKey = `${input.fromUserId}:${input.currencyId}`;
      const toKey = `${input.toUserId}:${input.currencyId}`;
      const fromCur = balances.get(fromKey) ?? 0;
      if (fromCur < input.amount) {
        throw new CreditStoreError('INSUFFICIENT_BALANCE', 'Insufficient balance');
      }
      const fromAfter = fromCur - input.amount;
      const toAfter = (balances.get(toKey) ?? 0) + input.amount;
      balances.set(fromKey, fromAfter);
      balances.set(toKey, toAfter);
      const debit: CreditLedgerRecord = {
        id: nextLedgerId++,
        userId: input.fromUserId,
        currencyId: input.currencyId,
        delta: -input.amount,
        balanceAfter: fromAfter,
        operation: 'transfer_out',
        referenceType: 'transfer',
        referenceId: input.referenceId ?? String(input.toUserId),
        reason: input.reason ?? '',
        createdAt: input.now,
      };
      const credit: CreditLedgerRecord = {
        id: nextLedgerId++,
        userId: input.toUserId,
        currencyId: input.currencyId,
        delta: input.amount,
        balanceAfter: toAfter,
        operation: 'transfer_in',
        referenceType: 'transfer',
        referenceId: input.referenceId ?? String(input.fromUserId),
        reason: input.reason ?? '',
        createdAt: input.now,
      };
      ledger.unshift(credit, debit);
      return { debit, credit };
    },
    async listLedger(input) {
      const page = input.page ?? 1;
      const pageSize = input.pageSize ?? 20;
      const filtered = ledger.filter((e) => e.userId === input.userId);
      const start = (page - 1) * pageSize;
      return {
        items: filtered.slice(start, start + pageSize),
        total: filtered.length,
        page,
        pageSize,
      };
    },
  };
}

function createInMemorySearchStore(): SearchStore {
  return {
    async searchThreads(input) {
      const items = [
        {
          threadId: 10,
          forumId: 1,
          authorId: 1,
          subject: 'Moiradi Microkernel Guide',
          contentRaw: 'Welcome to Moiradi microkernel architecture.',
          repliesCount: 3,
          viewsCount: 42,
          lastPostAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ].filter(
        (t) =>
          t.subject.toLowerCase().includes(input.query.toLowerCase()) &&
          (input.forumId === undefined || t.forumId === input.forumId) &&
          (input.authorId === undefined || t.authorId === input.authorId),
      );
      return {
        items,
        total: items.length,
        page: input.page,
        pageSize: input.pageSize,
      };
    },
  };
}

describe('Unit 6.2 HTTP Contract: /api/v1/search & /api/v1/credits/*', () => {
  it('enforces exact status codes, validation, CSRF, pagination, and transfer semantics', async () => {
    const hash = await hashPassword('secret123');
    const { app } = await createServer({
      renderMode: 'all-native',
      authStore: createContractAuthStore(hash),
      creditStore: createInMemoryCreditStore(),
      searchStore: createInMemorySearchStore(),
    });

    try {
      // --- Search ---
      // Missing q -> 400
      const emptySearch = await app.inject({ method: 'GET', url: '/api/v1/search' });
      expect(emptySearch.statusCode).toBe(400);

      // Valid query -> 200 with exact pagination envelope
      const okSearch = await app.inject({
        method: 'GET',
        url: '/api/v1/search?q=Moiradi&forumId=1&page=1&pageSize=10',
      });
      expect(okSearch.statusCode).toBe(200);
      const searchBody = okSearch.json() as {
        query: string;
        total: number;
        page: number;
        pageSize: number;
        items: Array<{ threadId: number; subject: string; snippet: string }>;
      };
      expect(searchBody.query).toBe('Moiradi');
      expect(searchBody.total).toBe(1);
      expect(searchBody.page).toBe(1);
      expect(searchBody.pageSize).toBe(10);
      expect(searchBody.items[0]?.threadId).toBe(10);

      // --- Credits ---
      // Public currencies list
      const currRes = await app.inject({ method: 'GET', url: '/api/v1/credits/currencies' });
      expect(currRes.statusCode).toBe(200);
      expect(currRes.json()).toMatchObject({
        enabled: true,
        currencies: [expect.objectContaining({ code: 'points' })],
      });

      // Guest balances & ledger -> 401
      const guestBal = await app.inject({ method: 'GET', url: '/api/v1/credits/balances' });
      expect(guestBal.statusCode).toBe(401);
      const guestLedger = await app.inject({ method: 'GET', url: '/api/v1/credits/ledger' });
      expect(guestLedger.statusCode).toBe(401);

      // Login as alice
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { identifier: 'alice', password: 'secret123' },
      });
      const setCookie = loginRes.headers['set-cookie'];
      const cookie = Array.isArray(setCookie)
        ? setCookie.map((c) => c.split(';')[0]).join('; ')
        : String(setCookie ?? '').split(';')[0];
      const meRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { cookie },
      });
      const {
        auth: { csrfToken },
      } = meRes.json() as { auth: { csrfToken: string } };

      // Authenticated balances -> 100 points
      const balRes = await app.inject({
        method: 'GET',
        url: '/api/v1/credits/balances',
        headers: { cookie },
      });
      expect(balRes.statusCode).toBe(200);
      expect(balRes.json()).toMatchObject({
        enabled: true,
        balances: [expect.objectContaining({ currencyCode: 'points', balance: 100 })],
      });

      // Transfer without CSRF -> 403
      const noCsrf = await app.inject({
        method: 'POST',
        url: '/api/v1/credits/transfer',
        headers: { cookie },
        payload: { toUserId: 2, currencyCode: 'points', amount: 25 },
      });
      expect(noCsrf.statusCode).toBe(403);

      // Invalid transfer body (amount <= 0) -> 400
      const badTransfer = await app.inject({
        method: 'POST',
        url: '/api/v1/credits/transfer',
        headers: { cookie, 'x-csrf-token': csrfToken },
        payload: { toUserId: 2, currencyCode: 'points', amount: -5 },
      });
      expect(badTransfer.statusCode).toBe(400);

      // Valid transfer -> 200 and updates balance
      const okTransfer = await app.inject({
        method: 'POST',
        url: '/api/v1/credits/transfer',
        headers: { cookie, 'x-csrf-token': csrfToken },
        payload: { toUserId: 2, currencyCode: 'points', amount: 25, reason: 'Thanks!' },
      });
      expect(okTransfer.statusCode).toBe(200);
      expect(okTransfer.json()).toMatchObject({
        debit: expect.objectContaining({ balanceAfter: 75 }),
        credit: expect.objectContaining({ balanceAfter: 25 }),
      });

      // Insufficient balance -> 400 INSUFFICIENT_BALANCE
      const overTransfer = await app.inject({
        method: 'POST',
        url: '/api/v1/credits/transfer',
        headers: { cookie, 'x-csrf-token': csrfToken },
        payload: { toUserId: 2, currencyCode: 'points', amount: 999 },
      });
      expect(overTransfer.statusCode).toBe(400);
      expect((overTransfer.json() as { error: string }).error).toBe('INSUFFICIENT_BALANCE');

      // Ledger pagination reflects the transfer
      const ledgerRes = await app.inject({
        method: 'GET',
        url: '/api/v1/credits/ledger?page=1&pageSize=10',
        headers: { cookie },
      });
      expect(ledgerRes.statusCode).toBe(200);
      expect(ledgerRes.json()).toMatchObject({
        total: 1,
        page: 1,
        pageSize: 10,
      });
    } finally {
      await app.close();
    }
  });
});
