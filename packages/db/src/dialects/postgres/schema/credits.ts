import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { pgMrUsers } from './ring0.js';

export const pgMrCurrencies = pgTable(
  'mr_currencies',
  {
    id: serial('id').primaryKey(),
    code: varchar('code', { length: 32 }).notNull(),
    name: varchar('name', { length: 64 }).notNull(),
    unit: varchar('unit', { length: 32 }).notNull().default(''),
    iconUrl: varchar('icon_url', { length: 512 }),
    isEnabled: boolean('is_enabled').notNull().default(true),
    legacySlot: integer('legacy_slot'),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_currencies_code').on(t.code),
    uniqueIndex('uq_mr_currencies_legacy_slot').on(t.legacySlot),
  ],
);

export const pgMrUserBalances = pgTable(
  'mr_user_balances',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
    currencyId: integer('currency_id')
      .notNull()
      .references(() => pgMrCurrencies.id, { onDelete: 'cascade' }),
    balance: bigint('balance', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_mr_user_balance').on(t.userId, t.currencyId),
    index('idx_mr_user_balance_currency').on(t.currencyId),
  ],
);

export const pgMrCreditLedger = pgTable(
  'mr_credit_ledger',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => pgMrUsers.id, { onDelete: 'cascade' }),
    currencyId: integer('currency_id')
      .notNull()
      .references(() => pgMrCurrencies.id, { onDelete: 'restrict' }),
    delta: bigint('delta', { mode: 'number' }).notNull(),
    balanceAfter: bigint('balance_after', { mode: 'number' }).notNull(),
    operation: varchar('operation', { length: 64 }).notNull(),
    referenceType: varchar('reference_type', { length: 64 }),
    referenceId: varchar('reference_id', { length: 128 }),
    reason: varchar('reason', { length: 255 }).notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('idx_mr_credit_ledger_user').on(t.userId, t.currencyId, t.createdAt)],
);
