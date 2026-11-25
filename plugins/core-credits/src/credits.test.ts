import {
  type CreditLedgerRecord,
  type CreditStore,
  CreditStoreError,
  type CurrencyRecord,
} from '@moiradi/db';
import { MoiradiKernel } from '@moiradi/kernel';
import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it } from 'vitest';
import {
  CREDIT_EVENTS,
  CREDIT_SERVICE_TOKEN,
  CREDIT_STORE_TOKEN,
  type CreditService,
  coreCreditsPlugin,
} from './index.js';

function createMemoryCreditStore(currencies: CurrencyRecord[]): CreditStore {
  const currencyById = new Map<number, CurrencyRecord>(currencies.map((c) => [c.id, c]));
  const balances = new Map<string, { balance: number; updatedAt: Date }>();
  const ledger: CreditLedgerRecord[] = [];
  let nextLedgerId = 1;

  const key = (uid: number, cid: number) => `${uid}:${cid}`;

  return {
    async listCurrencies(includeDisabled = false) {
      return [...currencyById.values()].filter((c) => includeDisabled || c.isEnabled);
    },
    async findCurrencyByCode(code) {
      return [...currencyById.values()].find((c) => c.code === code) ?? null;
    },
    async getUserBalances(userId) {
      const out = [];
      for (const currency of currencyById.values()) {
        if (!currency.isEnabled) continue;
        const row = balances.get(key(userId, currency.id));
        if (row) {
          out.push({
            userId,
            currencyId: currency.id,
            currencyCode: currency.code,
            currencyName: currency.name,
            currencyUnit: currency.unit,
            balance: row.balance,
            updatedAt: row.updatedAt,
          });
        }
      }
      return out;
    },
    async applyLedgerDelta(input) {
      const k = key(input.userId, input.currencyId);
      const cur = balances.get(k)?.balance ?? 0;
      const next = cur + input.delta;
      if (!input.allowNegative && next < 0) {
        throw new CreditStoreError('INSUFFICIENT_BALANCE', 'Insufficient balance');
      }
      balances.set(k, { balance: next, updatedAt: input.now });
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
      ledger.push(entry);
      return entry;
    },
    async transferBalance(input) {
      const fromKey = key(input.fromUserId, input.currencyId);
      const toKey = key(input.toUserId, input.currencyId);
      const senderBal = balances.get(fromKey)?.balance ?? 0;
      if (senderBal < input.amount) {
        throw new CreditStoreError('INSUFFICIENT_BALANCE', 'Insufficient balance');
      }
      const nextSender = senderBal - input.amount;
      const nextReceiver = (balances.get(toKey)?.balance ?? 0) + input.amount;
      balances.set(fromKey, { balance: nextSender, updatedAt: input.now });
      balances.set(toKey, { balance: nextReceiver, updatedAt: input.now });

      const debit: CreditLedgerRecord = {
        id: nextLedgerId++,
        userId: input.fromUserId,
        currencyId: input.currencyId,
        delta: -input.amount,
        balanceAfter: nextSender,
        operation: 'transfer_out',
        referenceType: 'user',
        referenceId: input.referenceId ?? String(input.toUserId),
        reason: input.reason ?? '',
        createdAt: input.now,
      };
      const credit: CreditLedgerRecord = {
        id: nextLedgerId++,
        userId: input.toUserId,
        currencyId: input.currencyId,
        delta: input.amount,
        balanceAfter: nextReceiver,
        operation: 'transfer_in',
        referenceType: 'user',
        referenceId: input.referenceId ?? String(input.fromUserId),
        reason: input.reason ?? '',
        createdAt: input.now,
      };
      ledger.push(debit, credit);
      return { debit, credit };
    },
    async listLedger(options) {
      const page = options.page ?? 1;
      const pageSize = options.pageSize ?? 20;
      const filtered = ledger
        .filter(
          (e) =>
            e.userId === options.userId &&
            (options.currencyId === undefined || e.currencyId === options.currencyId),
        )
        .reverse();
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

const seedCurrencies: CurrencyRecord[] = [
  { id: 1, code: 'gold', name: 'Gold', unit: 'G', isEnabled: true, legacySlot: 2 },
  { id: 2, code: 'exp', name: 'Experience', unit: 'XP', isEnabled: true, legacySlot: 1 },
  { id: 3, code: 'retired', name: 'Retired', unit: '', isEnabled: false, legacySlot: null },
];

describe('@moiradi/plugin-credits', () => {
  it('handles atomic adjustments, transfers, insufficient balance checks, and event-driven forum rewards', async () => {
    const store = createMemoryCreditStore(seedCurrencies);
    const ledgerEvents: string[] = [];
    let emitEvent: ((event: string, payload: unknown) => Promise<void>) | undefined;

    const harness = definePlugin({
      manifest: { id: 'credits-test-harness', name: 'Harness', version: '0.1.0', ring: 2 },
      register(ctx) {
        ctx.services.provide(CREDIT_STORE_TOKEN, store);
        ctx.events.on<{ currencyCode: string }>(CREDIT_EVENTS.LEDGER_RECORDED, (p) => {
          ledgerEvents.push(p.currencyCode);
        });
        emitEvent = (event, payload) => ctx.events.emit(event, payload);
      },
    });

    const kernel = new MoiradiKernel();
    kernel.registerPlugin(harness);
    kernel.registerPlugin(coreCreditsPlugin, {
      enabled: true,
      rewardRules: [
        {
          event: 'forum.thread.created',
          currencyCode: 'gold',
          delta: 10,
          reason: 'New thread reward',
        },
        {
          event: 'forum.post.created',
          currencyCode: 'exp',
          delta: 2,
          reason: 'Reply reward',
        },
      ],
    });
    await kernel.start();

    const credits = kernel.getService<CreditService>(CREDIT_SERVICE_TOKEN);
    expect(credits.isEnabled()).toBe(true);
    expect((await credits.listCurrencies()).map((c) => c.code)).toEqual(['gold', 'exp']);

    // Event-driven rewards from forum events
    await emitEvent?.('forum.thread.created', {
      actorUserId: 10,
      thread: { id: 1 },
      post: { id: 1 },
    });
    await emitEvent?.('forum.post.created', {
      actorUserId: 10,
      thread: { id: 1 },
      post: { id: 2 },
    });

    const user10Balances = await credits.getUserBalances(10);
    expect(user10Balances.find((b) => b.currencyCode === 'gold')?.balance).toBe(10);
    expect(user10Balances.find((b) => b.currencyCode === 'exp')?.balance).toBe(2);

    // Transfer 4 gold from user 10 -> user 20
    const transfer = await credits.transfer({
      fromUserId: 10,
      toUserId: 20,
      currencyCode: 'gold',
      amount: 4,
      reason: 'Tip',
    });
    expect(transfer.debit.balanceAfter).toBe(6);
    expect(transfer.credit.balanceAfter).toBe(4);

    // Reject self-transfer & insufficient funds
    await expect(
      credits.transfer({ fromUserId: 10, toUserId: 10, currencyCode: 'gold', amount: 1 }),
    ).rejects.toMatchObject({ code: 'SELF_TRANSFER' });

    await expect(
      credits.transfer({ fromUserId: 10, toUserId: 20, currencyCode: 'gold', amount: 999 }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' });

    const history = await credits.listLedger({ userId: 10 });
    expect(history.total).toBe(3);
    expect(ledgerEvents.length).toBeGreaterThanOrEqual(4);
  });

  it('acts as a clean no-op when virtual currencies are disabled', async () => {
    const store = createMemoryCreditStore(seedCurrencies);
    const harness = definePlugin({
      manifest: { id: 'credits-disabled-harness', name: 'Harness', version: '0.1.0', ring: 2 },
      register(ctx) {
        ctx.services.provide(CREDIT_STORE_TOKEN, store);
      },
    });

    const kernel = new MoiradiKernel();
    kernel.registerPlugin(harness);
    kernel.registerPlugin(coreCreditsPlugin, { enabled: false, rewardRules: [] });
    await kernel.start();

    const credits = kernel.getService<CreditService>(CREDIT_SERVICE_TOKEN);
    expect(credits.isEnabled()).toBe(false);
    expect(await credits.listCurrencies()).toEqual([]);
    await expect(
      credits.adjustBalance({
        userId: 10,
        currencyCode: 'gold',
        delta: 5,
        operation: 'admin_grant',
      }),
    ).rejects.toMatchObject({ code: 'CREDITS_DISABLED' });

    // Disabled credits plugin unlocks legacy [hide=50] by default (disabledHidePolicy: 'unlock')
    const unlockedByPolicy = await kernel.applyHook(
      'forum.hide.canView',
      { allowed: false, handled: false },
      { viewer: { userId: 20 }, requirement: '50' },
    );
    expect(unlockedByPolicy).toEqual({ allowed: true, handled: true });

    // Unknown non-credit [hide=vip_only] remains untouched (fails closed)
    const unknownGate = await kernel.applyHook(
      'forum.hide.canView',
      { allowed: false, handled: false },
      { viewer: { userId: 20 }, requirement: 'vip_only' },
    );
    expect(unknownGate).toEqual({ allowed: false, handled: false });
  });

  it('evaluates [hide=50] against user balance when enabled and respects disabledHidePolicy=keep_locked', async () => {
    const store = createMemoryCreditStore(seedCurrencies);
    const harness = definePlugin({
      manifest: { id: 'credits-hide-harness', name: 'Harness', version: '0.1.0', ring: 2 },
      register(ctx) {
        ctx.services.provide(CREDIT_STORE_TOKEN, store);
      },
    });

    const kernel = new MoiradiKernel();
    kernel.registerPlugin(harness);
    kernel.registerPlugin(coreCreditsPlugin, {
      enabled: true,
      defaultHideCurrencyCode: 'gold',
    });
    await kernel.start();

    const credits = kernel.getService<CreditService>(CREDIT_SERVICE_TOKEN);
    await credits.adjustBalance({
      userId: 20,
      currencyCode: 'gold',
      delta: 60,
      operation: 'grant',
    });

    // Guest is locked
    expect(
      await kernel.applyHook(
        'forum.hide.canView',
        { allowed: false, handled: false },
        { viewer: { userId: null }, requirement: '50' },
      ),
    ).toEqual({ allowed: false, handled: true });

    // User 20 (60 gold) unlocks [hide=50] but not [hide=100]
    expect(
      await kernel.applyHook(
        'forum.hide.canView',
        { allowed: false, handled: false },
        { viewer: { userId: 20 }, requirement: '50' },
      ),
    ).toEqual({ allowed: true, handled: true });
    expect(
      await kernel.applyHook(
        'forum.hide.canView',
        { allowed: false, handled: false },
        { viewer: { userId: 20 }, requirement: '100' },
      ),
    ).toEqual({ allowed: false, handled: true });

    // keep_locked policy keeps [hide=50] locked when credits are disabled
    const lockedKernel = new MoiradiKernel();
    lockedKernel.registerPlugin(harness);
    lockedKernel.registerPlugin(coreCreditsPlugin, {
      enabled: false,
      disabledHidePolicy: 'keep_locked',
    });
    await lockedKernel.start();
    expect(
      await lockedKernel.applyHook(
        'forum.hide.canView',
        { allowed: false, handled: false },
        { viewer: { userId: 20 }, requirement: '50' },
      ),
    ).toEqual({ allowed: false, handled: true });
  });
});
