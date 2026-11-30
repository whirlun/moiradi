#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  createDb,
  generateCompatTeardownSql,
  generateCompatViewsSql,
  isMysqlHandle,
} from '@moiradi/db';
import { EnvConfigSchema } from '@moiradi/shared';
import { buildDiscuzImportPlan } from './discuz-importer.js';
import { formatDoctorReport, runDoctor } from './doctor.js';

export interface CliRunOptions {
  readonly argv: readonly string[];
  readonly log?: (line: string) => void;
}

async function executeStatementsOnMysql(statements: readonly string[]): Promise<void> {
  const env = EnvConfigSchema.parse(process.env);
  const handle = createDb({
    dialect: env.DB_DIALECT,
    host: env.DB_HOST,
    port: env.DB_PORT,
    database: env.DB_NAME,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
  });

  if (!isMysqlHandle(handle)) {
    await handle.close();
    throw new Error('This command requires DB_DIALECT=mysql (Discuz! compatibility/import).');
  }

  try {
    for (const sql of statements) {
      await handle.pool.query(sql);
    }
  } finally {
    await handle.close();
  }
}

export async function runCli(options: CliRunOptions): Promise<number> {
  const log = options.log ?? ((line: string) => console.info(line));
  const [command, ...rest] = options.argv;

  const { values, positionals } = parseArgs({
    args: [...rest],
    allowPositionals: true,
    options: {
      'dry-run': { type: 'boolean', default: false },
      prefix: { type: 'string', default: 'pre_' },
      'discuz-prefix': { type: 'string', default: 'pre_' },
      'uc-prefix': { type: 'string', default: 'pre_ucenter_' },
      'source-schema': { type: 'string' },
      port: { type: 'string', default: '5174' },
      json: { type: 'boolean', default: false },
    },
  });

  const dryRun = values['dry-run'] === true;

  switch (command) {
    case 'compat:apply-views': {
      const views = generateCompatViewsSql(values.prefix);
      const statements = views.map((v) => v.sql);
      if (dryRun) {
        log(`-- [dry-run] Would apply ${views.length} MySQL compatibility views:`);
        for (const sql of statements) {
          log(sql);
        }
        return 0;
      }
      await executeStatementsOnMysql(statements);
      log(`Applied ${views.length} compatibility views with prefix "${values.prefix}".`);
      return 0;
    }

    case 'compat:teardown': {
      const statements = generateCompatTeardownSql(values.prefix);
      if (dryRun) {
        log(`-- [dry-run] Would drop ${statements.length} MySQL compatibility views:`);
        for (const sql of statements) {
          log(sql);
        }
        return 0;
      }
      await executeStatementsOnMysql(statements);
      log(`Dropped ${statements.length} compatibility views with prefix "${values.prefix}".`);
      return 0;
    }

    case 'db:import-discuz': {
      const plan = buildDiscuzImportPlan({
        discuzPrefix: values['discuz-prefix'],
        ucenterPrefix: values['uc-prefix'],
        ...(values['source-schema'] !== undefined ? { sourceSchema: values['source-schema'] } : {}),
      });
      const allStatements = plan.flatMap((step) => [...step.statements]);

      if (dryRun) {
        log(
          `-- [dry-run] Discuz! X3.5 + UCenter import plan (${plan.length} steps, ${allStatements.length} statements):`,
        );
        for (const step of plan) {
          log(`-- Step [${step.id}]: ${step.description}`);
          for (const sql of step.statements) {
            log(sql);
          }
        }
        return 0;
      }

      await executeStatementsOnMysql(allStatements);
      log(`Completed Discuz! import (${plan.length} steps, ${allStatements.length} statements).`);
      return 0;
    }

    case 'theme':
    case 'theme:dev': {
      const sub = command === 'theme' ? positionals[0] : 'dev';
      const targetDir =
        command === 'theme'
          ? (positionals[1] ?? 'themes/default-native')
          : (positionals[0] ?? 'themes/default-native');
      if (sub !== 'dev') {
        log('Usage: moiradi theme dev [theme-dir] [--port 5174]');
        return 1;
      }
      const resolvedDir = path.resolve(process.cwd(), targetDir);
      const port = values.port ?? '5174';
      if (dryRun) {
        log(`[dry-run] Would start Vite theme HMR dev server for ${resolvedDir} on port ${port}`);
        return 0;
      }
      log(`Starting Moiradi theme HMR dev server for ${resolvedDir} on port ${port}...`);
      const child = spawn('npx', ['vite', resolvedDir, '--port', port], {
        stdio: 'inherit',
        cwd: resolvedDir,
      });
      return await new Promise<number>((resolve) => {
        child.on('exit', (code) => resolve(code ?? 0));
      });
    }

    case 'doctor': {
      const report = runDoctor({ cwd: process.cwd() });
      if (values.json === true) {
        log(JSON.stringify(report, null, 2));
      } else {
        log(formatDoctorReport(report));
      }
      return report.ok ? 0 : 1;
    }

    default: {
      log(
        [
          'Moiradi CLI',
          '',
          'Commands:',
          '  doctor             [--json]',
          '  compat:apply-views [--prefix pre_] [--dry-run]',
          '  compat:teardown    [--prefix pre_] [--dry-run]',
          '  db:import-discuz   [--discuz-prefix pre_] [--uc-prefix uc_] [--dry-run]',
          '  theme dev          [theme-dir] [--port 5174]',
        ].join('\n'),
      );
      return command === undefined || command === 'help' || command === '--help' ? 0 : 1;
    }
  }
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  const exitCode = await runCli({ argv: process.argv.slice(2) });
  process.exitCode = exitCode;
}
