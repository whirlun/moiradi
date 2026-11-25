import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { type CreditStore, CreditStoreError } from '../../credit-store.js';
import type { PostgresMoiradiDb } from './client.js';
import { pgMrCreditLedger, pgMrCurrencies, pgMrUserBalances } from './schema/credits.js';

function clampPage(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(value)));
}

export function createPostgresCreditStore(db: PostgresMoiradiDb): CreditStore {
  return {
    async listCurrencies(includeDisabled = false) {
      const rows = includeDisabled
        ? await db.select().from(pgMrCurrencies).orderBy(asc(pgMrCurrencies.id))
        : await db
            .select()
            .from(pgMrCurrencies)
            .where(eq(pgMrCurrencies.isEnabled, true))
            .orderBy(asc(pgMrCurrencies.id));
      return rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        unit: r.unit,
        isEnabled: r.isEnabled,
        legacySlot: r.legacySlot,
      }));
    },

    async findCurrencyByCode(code) {
      const rows = await db
        .select()
        .from(pgMrCurrencies)
        .where(eq(pgMrCurrencies.code, code))
        .limit(1);
      const r = rows[0];
      if (!r) return null;
      return {
        id: r.id,
        code: r.code,
        name: r.name,
        unit: r.unit,
        isEnabled: r.isEnabled,
        legacySlot: r.legacySlot,
      };
    },

    async getUserBalances(userId) {
      const rows = await db
        .select({
          userId: pgMrUserBalances.userId,
          currencyId: pgMrUserBalances.currencyId,
          currencyCode: pgMrCurrencies.code,
          currencyName: pgMrCurrencies.name,
          currencyUnit: pgMrCurrencies.unit,
          balance: pgMrUserBalances.balance,
          updatedAt: pgMrUserBalances.updatedAt,
        })
        .from(pgMrUserBalances)
        .innerJoin(pgMrCurrencies, eq(pgMrCurrencies.id, pgMrUserBalances.currencyId))
        .where(and(eq(pgMrUserBalances.userId, userId), eq(pgMrCurrencies.isEnabled, true)))
        .orderBy(asc(pgMrCurrencies.id));
      return rows;
    },

    async applyLedgerDelta(input) {
      if (!Number.isInteger(input.delta) || input.delta === 0) {
        throw new CreditStoreError('INVALID_AMOUNT', 'Ledger delta must be a non-zero integer');
      }

      return db.transaction(async (tx) => {
        await tx
          .insert(pgMrUserBalances)
          .values({
            userId: input.userId,
            currencyId: input.currencyId,
            balance: 0,
            updatedAt: input.now,
          })
          .onConflictDoNothing({
            target: [pgMrUserBalances.userId, pgMrUserBalances.currencyId],
          });

        const locked = await tx
          .select()
          .from(pgMrUserBalances)
          .where(
            and(
              eq(pgMrUserBalances.userId, input.userId),
              eq(pgMrUserBalances.currencyId, input.currencyId),
            ),
          )
          .for('update')
          .limit(1);

        const current = locked[0]?.balance ?? 0;
        const nextBalance = current + input.delta;
        if (!input.allowNegative && nextBalance < 0) {
          throw new CreditStoreError(
            'INSUFFICIENT_BALANCE',
            `Insufficient balance: have ${current}, need ${Math.abs(input.delta)}`,
          );
        }

        await tx
          .update(pgMrUserBalances)
          .set({ balance: nextBalance, updatedAt: input.now })
          .where(
            and(
              eq(pgMrUserBalances.userId, input.userId),
              eq(pgMrUserBalances.currencyId, input.currencyId),
            ),
          );

        const inserted = await tx
          .insert(pgMrCreditLedger)
          .values({
            userId: input.userId,
            currencyId: input.currencyId,
            delta: input.delta,
            balanceAfter: nextBalance,
            operation: input.operation,
            referenceType: input.referenceType ?? null,
            referenceId: input.referenceId ?? null,
            reason: input.reason ?? '',
            createdAt: input.now,
          })
          .returning();
        const entry = inserted[0];
        if (!entry) {
          throw new Error('Failed to insert credit ledger row');
        }
        return entry;
      });
    },

    async transferBalance(input) {
      if (!Number.isInteger(input.amount) || input.amount <= 0) {
        throw new CreditStoreError('INVALID_AMOUNT', 'Transfer amount must be a positive integer');
      }

      return db.transaction(async (tx) => {
        const orderedIds =
          input.fromUserId < input.toUserId
            ? [input.fromUserId, input.toUserId]
            : [input.toUserId, input.fromUserId];

        for (const uid of orderedIds) {
          await tx
            .insert(pgMrUserBalances)
            .values({
              userId: uid,
              currencyId: input.currencyId,
              balance: 0,
              updatedAt: input.now,
            })
            .onConflictDoNothing({
              target: [pgMrUserBalances.userId, pgMrUserBalances.currencyId],
            });
        }

        const balances = new Map<number, number>();
        for (const uid of orderedIds) {
          const rows = await tx
            .select()
            .from(pgMrUserBalances)
            .where(
              and(
                eq(pgMrUserBalances.userId, uid),
                eq(pgMrUserBalances.currencyId, input.currencyId),
              ),
            )
            .for('update')
            .limit(1);
          balances.set(uid, rows[0]?.balance ?? 0);
        }

        const senderBal = balances.get(input.fromUserId) ?? 0;
        if (senderBal < input.amount) {
          throw new CreditStoreError(
            'INSUFFICIENT_BALANCE',
            `Insufficient balance: have ${senderBal}, need ${input.amount}`,
          );
        }

        const nextSender = senderBal - input.amount;
        const nextReceiver = (balances.get(input.toUserId) ?? 0) + input.amount;

        await tx
          .update(pgMrUserBalances)
          .set({ balance: nextSender, updatedAt: input.now })
          .where(
            and(
              eq(pgMrUserBalances.userId, input.fromUserId),
              eq(pgMrUserBalances.currencyId, input.currencyId),
            ),
          );
        await tx
          .update(pgMrUserBalances)
          .set({ balance: nextReceiver, updatedAt: input.now })
          .where(
            and(
              eq(pgMrUserBalances.userId, input.toUserId),
              eq(pgMrUserBalances.currencyId, input.currencyId),
            ),
          );

        const [debit] = await tx
          .insert(pgMrCreditLedger)
          .values({
            userId: input.fromUserId,
            currencyId: input.currencyId,
            delta: -input.amount,
            balanceAfter: nextSender,
            operation: 'transfer_out',
            referenceType: 'user',
            referenceId: input.referenceId ?? String(input.toUserId),
            reason: input.reason ?? '',
            createdAt: input.now,
          })
          .returning();
        const [credit] = await tx
          .insert(pgMrCreditLedger)
          .values({
            userId: input.toUserId,
            currencyId: input.currencyId,
            delta: input.amount,
            balanceAfter: nextReceiver,
            operation: 'transfer_in',
            referenceType: 'user',
            referenceId: input.referenceId ?? String(input.fromUserId),
            reason: input.reason ?? '',
            createdAt: input.now,
          })
          .returning();

        if (!debit || !credit) {
          throw new Error('Failed to insert transfer ledger rows');
        }
        return { debit, credit };
      });
    },

    async listLedger(options) {
      const page = clampPage(options.page, 1, 10_000);
      const pageSize = clampPage(options.pageSize, 20, 100);
      const offset = (page - 1) * pageSize;

      const condition =
        options.currencyId !== undefined
          ? and(
              eq(pgMrCreditLedger.userId, options.userId),
              eq(pgMrCreditLedger.currencyId, options.currencyId),
            )
          : eq(pgMrCreditLedger.userId, options.userId);

      const [items, countRows] = await Promise.all([
        db
          .select()
          .from(pgMrCreditLedger)
          .where(condition)
          .orderBy(desc(pgMrCreditLedger.createdAt), desc(pgMrCreditLedger.id))
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`COUNT(*)` }).from(pgMrCreditLedger).where(condition),
      ]);

      return {
        items,
        total: Number(countRows[0]?.count ?? 0),
        page,
        pageSize,
      };
    },
  };
}
