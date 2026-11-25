import type { DbHandle } from './client.js';
import { createMysqlCreditStore } from './dialects/mysql/credit-store.js';
import { createPostgresCreditStore } from './dialects/postgres/credit-store.js';
import type { PaginatedResult } from './forum-store.js';
import type { CurrencyRecord } from './ports.js';

export interface UserBalanceRecord {
  readonly userId: number;
  readonly currencyId: number;
  readonly currencyCode: string;
  readonly currencyName: string;
  readonly currencyUnit: string;
  readonly balance: number;
  readonly updatedAt: Date;
}

export interface CreditLedgerRecord {
  readonly id: number;
  readonly userId: number;
  readonly currencyId: number;
  readonly delta: number;
  readonly balanceAfter: number;
  readonly operation: string;
  readonly referenceType: string | null;
  readonly referenceId: string | null;
  readonly reason: string;
  readonly createdAt: Date;
}

export interface ApplyLedgerDeltaInput {
  readonly userId: number;
  readonly currencyId: number;
  readonly delta: number;
  readonly operation: string;
  readonly referenceType?: string | null;
  readonly referenceId?: string | null;
  readonly reason?: string;
  readonly allowNegative?: boolean;
  readonly now: Date;
}

export interface TransferBalanceInput {
  readonly fromUserId: number;
  readonly toUserId: number;
  readonly currencyId: number;
  readonly amount: number;
  readonly reason?: string;
  readonly referenceId?: string | null;
  readonly now: Date;
}

export interface ListLedgerOptions {
  readonly userId: number;
  readonly currencyId?: number;
  readonly page?: number;
  readonly pageSize?: number;
}

export class CreditStoreError extends Error {
  readonly code: 'INSUFFICIENT_BALANCE' | 'CURRENCY_NOT_FOUND' | 'INVALID_AMOUNT';

  constructor(code: CreditStoreError['code'], message: string) {
    super(message);
    this.name = 'CreditStoreError';
    this.code = code;
  }
}

export interface CreditStore {
  listCurrencies(includeDisabled?: boolean): Promise<readonly CurrencyRecord[]>;
  findCurrencyByCode(code: string): Promise<CurrencyRecord | null>;
  getUserBalances(userId: number): Promise<readonly UserBalanceRecord[]>;
  applyLedgerDelta(input: ApplyLedgerDeltaInput): Promise<CreditLedgerRecord>;
  transferBalance(input: TransferBalanceInput): Promise<{
    readonly debit: CreditLedgerRecord;
    readonly credit: CreditLedgerRecord;
  }>;
  listLedger(options: ListLedgerOptions): Promise<PaginatedResult<CreditLedgerRecord>>;
}

export function createCreditStore(handle: DbHandle): CreditStore {
  switch (handle.dialect) {
    case 'mysql':
      return createMysqlCreditStore(handle.db);
    case 'postgres':
      return createPostgresCreditStore(handle.db);
  }
}
