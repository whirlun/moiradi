import { existsSync } from 'node:fs';
import path from 'node:path';
import { EnvConfigSchema } from '@moiradi/shared';

export type DoctorCheckStatus = 'pass' | 'warn' | 'fail';

export interface DoctorCheckItem {
  readonly id: string;
  readonly label: string;
  readonly status: DoctorCheckStatus;
  readonly detail: string;
}

export interface DoctorReport {
  readonly ok: boolean;
  readonly checks: readonly DoctorCheckItem[];
}

export interface RunDoctorOptions {
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
  readonly nodeVersion?: string;
}

export function runDoctor(options: RunDoctorOptions = {}): DoctorReport {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const nodeVersion = options.nodeVersion ?? process.versions.node;
  const checks: DoctorCheckItem[] = [];

  // 1. Node.js runtime version
  const major = Number.parseInt(nodeVersion.split('.')[0] ?? '0', 10);
  checks.push({
    id: 'node-version',
    label: 'Node.js runtime',
    status: major >= 20 ? 'pass' : 'fail',
    detail:
      major >= 20
        ? `v${nodeVersion} (>= 20 required)`
        : `v${nodeVersion} is unsupported — upgrade to Node.js 20 or newer.`,
  });

  // 2. Environment configuration
  const parsedEnv = EnvConfigSchema.safeParse(env);
  if (parsedEnv.success) {
    checks.push({
      id: 'env-config',
      label: 'Environment configuration',
      status: 'pass',
      detail: `Database dialect: ${parsedEnv.data.DB_DIALECT}, render mode: ${parsedEnv.data.RENDER_MODE}`,
    });
  } else {
    const missing = parsedEnv.error.issues.map((i) => i.path.join('.')).join(', ');
    checks.push({
      id: 'env-config',
      label: 'Environment configuration',
      status: 'warn',
      detail: `Incomplete or invalid environment variables: ${missing}`,
    });
  }

  // 3. Web shell build artifact
  const webMain = path.resolve(cwd, 'apps/web/dist/main.js');
  checks.push({
    id: 'web-bundle',
    label: 'Web shell bundle',
    status: existsSync(webMain) ? 'pass' : 'warn',
    detail: existsSync(webMain)
      ? 'apps/web/dist/main.js present'
      : 'apps/web/dist/main.js not found — run `pnpm --filter @moiradi/web build`.',
  });

  // 4. Default theme pack artifacts
  const themeEntry = path.resolve(cwd, 'themes/default-native/dist/index.js');
  const themeCss = path.resolve(cwd, 'themes/default-native/dist/theme.css');
  const themeOk = existsSync(themeEntry) && existsSync(themeCss);
  checks.push({
    id: 'default-theme',
    label: 'Default theme pack',
    status: themeOk ? 'pass' : 'warn',
    detail: themeOk
      ? 'themes/default-native/dist/{index.js,theme.css} present'
      : 'Default theme build missing — run `pnpm --filter @moiradi/theme-default-native build`.',
  });

  const ok = checks.every((c) => c.status !== 'fail');
  return { ok, checks };
}

export function formatDoctorReport(report: DoctorReport): string {
  const icon = (s: DoctorCheckStatus): string =>
    s === 'pass' ? '[OK]' : s === 'warn' ? '[WARN]' : '[FAIL]';
  const lines = [
    'Moiradi Doctor',
    '',
    ...report.checks.map((c) => `  ${icon(c.status)} ${c.label}: ${c.detail}`),
    '',
    report.ok ? 'All critical checks passed.' : 'One or more critical checks failed.',
  ];
  return lines.join('\n');
}
