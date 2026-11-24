import type { DbDialect } from '@moiradi/shared';
import {
  type MysqlConnectionConfig,
  type MysqlDbHandle,
  createMysqlDb,
} from './dialects/mysql/client.js';
import {
  type PostgresConnectionConfig,
  type PostgresDbHandle,
  createPostgresDb,
} from './dialects/postgres/client.js';

export type DbConnectionConfig = MysqlConnectionConfig | PostgresConnectionConfig;
export type DbHandle = MysqlDbHandle | PostgresDbHandle;

export function createDb(config: MysqlConnectionConfig): MysqlDbHandle;
export function createDb(config: PostgresConnectionConfig): PostgresDbHandle;
export function createDb(config: DbConnectionConfig): DbHandle;
export function createDb(config: DbConnectionConfig): DbHandle {
  switch (config.dialect) {
    case 'mysql':
      return createMysqlDb(config);
    case 'postgres':
      return createPostgresDb(config);
  }
}

export function isMysqlHandle(handle: DbHandle): handle is MysqlDbHandle {
  return handle.dialect === 'mysql';
}

export function isPostgresHandle(handle: DbHandle): handle is PostgresDbHandle {
  return handle.dialect === 'postgres';
}

export type { DbDialect };
