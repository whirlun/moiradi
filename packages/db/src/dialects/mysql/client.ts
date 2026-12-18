import { type MySql2Database, drizzle } from 'drizzle-orm/mysql2';
import mysql, { type Pool } from 'mysql2/promise';
import * as creditsSchema from './schema/credits.js';
import * as dmSchema from './schema/dm.js';
import * as forumSchema from './schema/forum.js';
import * as ring0Schema from './schema/ring0.js';

export const mysqlMoiradiSchema = {
  ...ring0Schema,
  ...forumSchema,
  ...creditsSchema,
  ...dmSchema,
};

export type MysqlMoiradiSchema = typeof mysqlMoiradiSchema;
export type MysqlMoiradiDb = MySql2Database<MysqlMoiradiSchema>;

export interface MysqlConnectionConfig {
  readonly dialect: 'mysql';
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly connectionLimit?: number;
}

export interface MysqlDbHandle {
  readonly dialect: 'mysql';
  readonly db: MysqlMoiradiDb;
  readonly pool: Pool;
  close(): Promise<void>;
}

export function createMysqlDb(config: MysqlConnectionConfig): MysqlDbHandle {
  const pool = mysql.createPool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    connectionLimit: config.connectionLimit ?? 10,
    charset: 'utf8mb4',
    supportBigNumbers: true,
    timezone: 'Z',
  });

  const db = drizzle(pool, { schema: mysqlMoiradiSchema, mode: 'default' });

  return {
    dialect: 'mysql',
    db,
    pool,
    async close() {
      await pool.end();
    },
  };
}
