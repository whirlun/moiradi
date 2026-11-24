import {
  bigint,
  boolean,
  datetime,
  index,
  int,
  json,
  mysqlTable,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';
import { mrUsers } from './ring0.js';

/**
 * Optional, admin-configurable virtual currency system (owned by @moiradi/plugin-credits).
 * Replaces Discuz!'s hardcoded extcredits1..8 columns so admins can disable credits
 * completely or define arbitrary currencies.
 */
export const mrCurrencies = mysqlTable(
  'mr_currencies',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    code: varchar('code', { length: 32 }).notNull(),
    name: varchar('name', { length: 64 }).notNull(),
    unit: varchar('unit', { length: 32 }).notNull().default(''),
    iconUrl: varchar('icon_url', { length: 512 }),
    isEnabled: boolean('is_enabled').notNull().default(true),
    /** Optional 1..8 slot mapping ONLY for @moiradi/plugin-php-compat extcredits projection. */
    legacySlot: int('legacy_slot', { unsigned: true }),
    metadataJson: json('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: datetime('created_at').notNull(),
    updatedAt: datetime('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_currencies_code').on(t.code),
    uniqueIndex('uq_mr_currencies_legacy_slot').on(t.legacySlot),
  ],
);

export const mrUserBalances = mysqlTable(
  'mr_user_balances',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    userId: int('user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    currencyId: int('currency_id', { unsigned: true })
      .notNull()
      .references(() => mrCurrencies.id, { onDelete: 'cascade' }),
    balance: bigint('balance', { mode: 'number' }).notNull().default(0),
    updatedAt: datetime('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_user_balance').on(t.userId, t.currencyId),
    index('idx_mr_user_balance_currency').on(t.currencyId),
  ],
);

export const mrCreditLedger = mysqlTable(
  'mr_credit_ledger',
  {
    id: int('id', { unsigned: true }).autoincrement().primaryKey(),
    userId: int('user_id', { unsigned: true })
      .notNull()
      .references(() => mrUsers.id, { onDelete: 'cascade' }),
    currencyId: int('currency_id', { unsigned: true })
      .notNull()
      .references(() => mrCurrencies.id, { onDelete: 'restrict' }),
    delta: bigint('delta', { mode: 'number' }).notNull(),
    balanceAfter: bigint('balance_after', { mode: 'number' }).notNull(),
    operation: varchar('operation', { length: 64 }).notNull(),
    referenceType: varchar('reference_type', { length: 64 }),
    referenceId: varchar('reference_id', { length: 128 }),
    reason: varchar('reason', { length: 255 }).notNull().default(''),
    createdAt: datetime('created_at').notNull(),
  },
  (t) => [index('idx_mr_credit_ledger_user').on(t.userId, t.currencyId, t.createdAt)],
);
