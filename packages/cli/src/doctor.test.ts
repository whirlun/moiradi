import { describe, expect, it } from 'vitest';
import { formatDoctorReport, runDoctor } from './doctor.js';
import { runCli } from './index.js';

describe('moiradi doctor', () => {
  it('passes on Node >= 20 and reports missing build artifacts as warnings', () => {
    const report = runDoctor({
      cwd: '/nonexistent-moiradi-path',
      env: {},
      nodeVersion: '22.12.0',
    });

    expect(report.ok).toBe(true);
    expect(report.checks.find((c) => c.id === 'node-version')?.status).toBe('pass');
    expect(report.checks.find((c) => c.id === 'web-bundle')?.status).toBe('warn');
    expect(report.checks.find((c) => c.id === 'default-theme')?.status).toBe('warn');
    expect(formatDoctorReport(report)).toContain('Moiradi Doctor');
  });

  it('fails when Node version is below 20', () => {
    const report = runDoctor({
      cwd: '/nonexistent-moiradi-path',
      env: {},
      nodeVersion: '18.19.0',
    });

    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.id === 'node-version')?.status).toBe('fail');
  });

  it('runs via CLI `doctor --json` and emits valid JSON', async () => {
    const lines: string[] = [];
    const code = await runCli({
      argv: ['doctor', '--json'],
      log: (line) => lines.push(line),
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(lines.join('\n')) as { ok: boolean; checks: unknown[] };
    expect(typeof parsed.ok).toBe('boolean');
    expect(Array.isArray(parsed.checks)).toBe(true);
  });
});
