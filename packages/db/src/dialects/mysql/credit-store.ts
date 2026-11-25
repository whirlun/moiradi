import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { type CreditLedgerRecord, type CreditStore, CreditStoreError } from '../../credit-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrCreditLedger, mrCurrencies, mrUserBalances } from './schema/credits.js';

function clampPage(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(value)));
}

export function createMysqlCreditStore(db: MysqlMoiradiDb): CreditStore {
  return {
    async listCurrencies(includeDisabled = false) {
      const rows = includeDisabled
        ? await db.select().from(mrCurrencies).orderBy(asc(mrCurrencies.id))
        : await db
            .select()
            .from(mrCurrencies)
            .where(eq(mrCurrencies.isEnabled, true))
            .orderBy(asc(mrCurrencies.id));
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
      const rows = await db.select().from(mrCurrencies).where(eq(mrCurrencies.code, code)).limit(1);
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
          userId: mrUserBalances.userId,
          currencyId: mrUserBalances.currencyId,
          currencyCode: mrCurrencies.code,
          currencyName: mrCurrencies.name,
          currencyUnit: mrCurrencies.unit,
          balance: mrUserBalances.balance,
          updatedAt: mrUserBalances.updatedAt,
        })
        .from(mrUserBalances)
        .innerJoin(mrCurrencies, eq(mrCurrencies.id, mrUserBalances.currencyId))
        .where(and(eq(mrUserBalances.userId, userId), eq(mrCurrencies.isEnabled, true)))
        .orderBy(asc(mrCurrencies.id));
      return rows;
    },

    async applyLedgerDelta(input) {
      if (!Number.isInteger(input.delta) || input.delta === 0) {
        throw new CreditStoreError('INVALID_AMOUNT', 'Ledger delta must be a non-zero integer');
      }

      return db.transaction(async (tx) => {
        // Ensure balance row exists before locking
        await tx
          .insert(mrUserBalances)
          .values({
            userId: input.userId,
            currencyId: input.currencyId,
            balance: 0,
            updatedAt: input.now,
          })
          .onDuplicateKeyUpdate({ set: { updatedAt: input.now } });

        const locked = await tx
          .select()
          .from(mrUserBalances)
          .where(
            and(
              eq(mrUserBalances.userId, input.userId),
              eq(mrUserBalances.currencyId, input.currencyId),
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
          .update(mrUserBalances)
          .set({ balance: nextBalance, updatedAt: input.now })
          .where(
            and(
              eq(mrUserBalances.userId, input.userId),
              eq(mrUserBalances.currencyId, input.currencyId),
            ),
          );

        const inserted = await tx.insert(mrCreditLedger).values({
          userId: input.userId,
          currencyId: input.currencyId,
          delta: input.delta,
          balanceAfter: nextBalance,
          operation: input.operation,
          referenceType: input.referenceType ?? null,
          referenceId: input.referenceId ?? null,
          reason: input.reason ?? '',
          createdAt: input.now,
        });

        const entry: CreditLedgerRecord = {
          id: Number(inserted[0].insertId),
          userId: input.userId,
          currencyId: input.currencyId,
          delta: input.delta,
          balanceAfter: nextBalance,
          operation: input.operation,
          referenceType: input.referenceType ?? null,
          referenceId: input.referenceId ?? null,
          reason: input.reason ?? '',
          createdAt: input.now,
        };
        return entry;
      });
    },

    async transferBalance(input) {
      if (!Number.isInteger(input.amount) || input.amount <= 0) {
        throw new CreditStoreError('INVALID_AMOUNT', 'Transfer amount must be a positive integer');
      }

      return db.transaction(async (tx) => {
        // Lock accounts in deterministic userId order to prevent deadlocks
        const orderedIds =
          input.fromUserId < input.toUserId
            ? [input.fromUserId, input.toUserId]
            : [input.toUserId, input.fromUserId];

        for (const uid of orderedIds) {
          await tx
            .insert(mrUserBalances)
            .values({
              userId: uid,
              currencyId: input.currencyId,
              balance: 0,
              updatedAt: input.now,
            })
            .onDuplicateKeyUpdate({ set: { updatedAt: input.now } });
        }

        const balances = new Map<number, number>();
        for (const uid of orderedIds) {
          const rows = await tx
            .select()
            .from(mrUserBalances)
            .where(
              and(eq(mrUserBalances.userId, uid), eq(mrUserBalances.currencyId, input.currencyId)),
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
          .update(mrUserBalances)
          .set({ balance: nextSender, updatedAt: input.now })
          .where(
            and(
              eq(mrUserBalances.userId, input.fromUserId),
              eq(mrUserBalances.currencyId, input.currencyId),
            ),
          );
        await tx
          .update(mrUserBalances)
          .set({ balance: nextReceiver, updatedAt: input.now })
          .where(
            and(
              eq(mrUserBalances.userId, input.toUserId),
              eq(mrUserBalances.currencyId, input.currencyId),
            ),
          );

        const debitIns = await tx.insert(mrCreditLedger).values({
          userId: input.fromUserId,
          currencyId: input.currencyId,
          delta: -input.amount,
          balanceAfter: nextSender,
          operation: 'transfer_out',
          referenceType: 'user',
          referenceId: input.referenceId ?? String(input.toUserId),
          reason: input.reason ?? '',
          createdAt: input.now,
        });
        const creditIns = await tx.insert(mrCreditLedger).values({
          userId: input.toUserId,
          currencyId: input.currencyId,
          delta: input.amount,
          balanceAfter: nextReceiver,
          operation: 'transfer_in',
          referenceType: 'user',
          referenceId: input.referenceId ?? String(input.fromUserId),
          reason: input.reason ?? '',
          createdAt: input.now,
        });

        return {
          debit: {
            id: Number(debitIns[0].insertId),
            userId: input.fromUserId,
            currencyId: input.currencyId,
            delta: -input.amount,
            balanceAfter: nextSender,
            operation: 'transfer_out',
            referenceType: 'user',
            referenceId: input.referenceId ?? String(input.toUserId),
            reason: input.reason ?? '',
            createdAt: input.now,
          },
          credit: {
            id: Number(creditIns[0].insertId),
            userId: input.toUserId,
            currencyId: input.currencyId,
            delta: input.amount,
            balanceAfter: nextReceiver,
            operation: 'transfer_in',
            referenceType: 'user',
            referenceId: input.referenceId ?? String(input.fromUserId),
            reason: input.reason ?? '',
            createdAt: input.now,
          },
        };
      });
    },

    async listLedger(options) {
      const page = clampPage(options.page, 1, 10_000);
      const pageSize = clampPage(options.pageSize, 20, 100);
      const offset = (page - 1) * pageSize;

      const condition =
        options.currencyId !== undefined
          ? and(
              eq(mrCreditLedger.userId, options.userId),
              eq(mrCreditLedger.currencyId, options.currencyId),
            )
          : eq(mrCreditLedger.userId, options.userId);

      const [items, countRows] = await Promise.all([
        db
          .select()
          .from(mrCreditLedger)
          .where(condition)
          .orderBy(desc(mrCreditLedger.createdAt), desc(mrCreditLedger.id))
          .limit(pageSize)
          .offset(offset),
        db.select({ count: sql<number>`COUNT(*)` }).from(mrCreditLedger).where(condition),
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
