import { type NodePgDatabase, drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as creditsSchema from './schema/credits.js';
import * as dmSchema from './schema/dm.js';
import * as forumSchema from './schema/forum.js';
import * as ring0Schema from './schema/ring0.js';

export const postgresMoiradiSchema = {
  ...ring0Schema,
  ...forumSchema,
  ...creditsSchema,
  ...dmSchema,
};

export type PostgresMoiradiSchema = typeof postgresMoiradiSchema;
export type PostgresMoiradiDb = NodePgDatabase<PostgresMoiradiSchema>;

export interface PostgresConnectionConfig {
  readonly dialect: 'postgres';
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly connectionLimit?: number;
}

export interface PostgresDbHandle {
  readonly dialect: 'postgres';
  readonly db: PostgresMoiradiDb;
  readonly pool: pg.Pool;
  close(): Promise<void>;
}

export function createPostgresDb(config: PostgresConnectionConfig): PostgresDbHandle {
  const pool = new pg.Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    max: config.connectionLimit ?? 10,
  });

  const db = drizzle(pool, { schema: postgresMoiradiSchema });

  return {
    dialect: 'postgres',
    db,
    pool,
    async close() {
      await pool.end();
    },
  };
}
