import { type MySql2Database, drizzle } from 'drizzle-orm/mysql2';
import mysql, { type Pool } from 'mysql2/promise';
import * as dmSchema from './schema/dm.js';
import * as forumSchema from './schema/forum.js';
import * as ring0Schema from './schema/ring0.js';

export const moiradiSchema = {
  ...ring0Schema,
  ...forumSchema,
  ...dmSchema,
};

export type MoiradiSchema = typeof moiradiSchema;
export type MoiradiDb = MySql2Database<MoiradiSchema>;

export interface DbConnectionConfig {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly connectionLimit?: number;
}

export interface DbHandle {
  readonly db: MoiradiDb;
  readonly pool: Pool;
  close(): Promise<void>;
}

export function createDb(config: DbConnectionConfig): DbHandle {
  const pool = mysql.createPool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    connectionLimit: config.connectionLimit ?? 10,
    charset: 'utf8mb4',
    supportBigNumbers: true,
  });

  const db = drizzle(pool, { schema: moiradiSchema, mode: 'default' });

  return {
    db,
    pool,
    async close() {
      await pool.end();
    },
  };
}

export type MoiradiTransaction = Parameters<Parameters<MoiradiDb['transaction']>[0]>[0];

export async function withTransaction<TResult>(
  db: MoiradiDb,
  fn: (tx: MoiradiTransaction) => Promise<TResult>,
): Promise<TResult> {
  return db.transaction(fn);
}
