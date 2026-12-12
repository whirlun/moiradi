import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadExternalRing2Plugins } from './external-plugins.js';
import { installGracefulShutdown } from './health-routes.js';
import { createServer } from './index.js';

describe('Production Readiness, Liveness & Graceful Shutdown (Unit 7.6)', () => {
  it('serves /healthz liveness and /readyz readiness with dependency checks and draining state', async () => {
    let dbHealthy = true;
    let redisHealthy = true;

    const { app, health } = await createServer({
      checkDb: async () => {
        if (!dbHealthy) throw new Error('DB connection lost');
      },
      checkRedis: async () => {
        if (!redisHealthy) throw new Error('Redis PING failed');
      },
    });

    try {
      // Liveness probe
      const live = await app.inject({ method: 'GET', url: '/healthz' });
      expect(live.statusCode).toBe(200);
      expect(live.json()).toMatchObject({ status: 'ok', service: 'moiradi' });
      expect(typeof live.json().uptimeSeconds).toBe('number');

      // Readiness probe: all healthy -> 200
      const ready = await app.inject({ method: 'GET', url: '/readyz' });
      expect(ready.statusCode).toBe(200);
      expect(ready.json()).toMatchObject({
        status: 'ready',
        checks: {
          kernel: { status: 'ok' },
          database: { status: 'ok' },
          redis: { status: 'ok' },
        },
      });

      // DB unhealthy -> 503
      dbHealthy = false;
      const dbDown = await app.inject({ method: 'GET', url: '/readyz' });
      expect(dbDown.statusCode).toBe(503);
      expect(dbDown.json().status).toBe('not_ready');
      expect(dbDown.json().checks.database.status).toBe('error');

      // DB recovered, Redis unhealthy -> 503
      dbHealthy = true;
      redisHealthy = false;
      const redisDown = await app.inject({ method: 'GET', url: '/readyz' });
      expect(redisDown.statusCode).toBe(503);
      expect(redisDown.json().checks.redis.status).toBe('error');

      // Draining state immediately returns 503 draining while /healthz stays 200
      redisHealthy = true;
      health.markDraining();
      expect(health.isDraining()).toBe(true);
      const draining = await app.inject({ method: 'GET', url: '/readyz' });
      expect(draining.statusCode).toBe(503);
      expect(draining.json().status).toBe('draining');

      const liveWhileDraining = await app.inject({ method: 'GET', url: '/healthz' });
      expect(liveWhileDraining.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('handles concurrent cutover requests cleanly and drains idempotently on SIGTERM', async () => {
    const { app, health } = await createServer();
    const exitCodes: number[] = [];
    const uninstall = installGracefulShutdown(app, health, {
      timeoutMs: 5_000,
      exit: (code) => {
        exitCodes.push(code);
      },
    });

    try {
      // Concurrency smoke check: 25 parallel requests across health, ready, and system status
      const responses = await Promise.all(
        Array.from({ length: 25 }, (_, i) => {
          const url = i % 3 === 0 ? '/healthz' : i % 3 === 1 ? '/readyz' : '/api/v1/system/status';
          return app.inject({ method: 'GET', url });
        }),
      );
      expect(responses.every((r) => r.statusCode === 200)).toBe(true);
      const reqIds = new Set(responses.map((r) => String(r.headers['x-request-id'] ?? '')));
      expect(reqIds.size).toBe(25);

      // Simulate SIGTERM twice -> idempotent drain + single exit(0)
      process.emit('SIGTERM', 'SIGTERM');
      process.emit('SIGTERM', 'SIGTERM');
      expect(health.isDraining()).toBe(true);

      // Wait for async app.close() to settle
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(exitCodes).toEqual([0]);
    } finally {
      uninstall();
    }
  });

  it('loads valid external Ring-2 plugins from PLUGINS_DIR, blocks symlink escapes, and boots them safely', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'moiradi-ext-plugins-'));
    const pluginsDir = path.join(tmpRoot, 'plugins');
    const outsideDir = path.join(tmpRoot, 'outside');
    await mkdir(path.join(pluginsDir, 'hello-ext'), { recursive: true });
    await mkdir(outsideDir, { recursive: true });

    try {
      await writeFile(
        path.join(pluginsDir, 'hello-ext', 'package.json'),
        JSON.stringify({ name: 'hello-ext', type: 'module', main: './index.js' }),
      );
      await writeFile(
        path.join(pluginsDir, 'hello-ext', 'index.js'),
        `export default {
          manifest: { id: '@ext/hello', name: 'Hello External', version: '1.0.0' },
          register(ctx) {
            ctx.routes.get('/ping', async () => ({ body: { pong: true } }));
          }
        };`,
      );

      // Symlink escaping pluginsDir must be rejected
      await writeFile(
        path.join(outsideDir, 'index.js'),
        `export default { manifest: { id: '@ext/evil', name: 'Evil', version: '1.0.0' } };`,
      );
      await symlink(outsideDir, path.join(pluginsDir, 'escaped-plugin'));

      const result = await loadExternalRing2Plugins(pluginsDir);
      expect(result.loaded.map((p) => p.manifest.id)).toEqual(['@ext/hello']);
      expect(result.failed.some((f) => f.dir === 'escaped-plugin')).toBe(true);

      // End-to-end boot via createServer({ externalPluginsDir }) mounts Ring-2 route
      const { app } = await createServer({ externalPluginsDir: pluginsDir });
      try {
        const res = await app.inject({ method: 'GET', url: '/api/v1/plugins/hello/ping' });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ pong: true });
      } finally {
        await app.close();
      }
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('serves external /data/themes assets with precedence over bundled themesRootDir', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'moiradi-ext-themes-'));
    const bundledRoot = path.join(tmpRoot, 'bundled');
    const externalRoot = path.join(tmpRoot, 'external');
    await mkdir(path.join(bundledRoot, 'default-native', 'dist'), { recursive: true });
    await mkdir(path.join(externalRoot, 'custom-dark', 'dist'), { recursive: true });

    try {
      await writeFile(
        path.join(bundledRoot, 'default-native', 'dist', 'theme.css'),
        'body { color: black; }',
      );
      await writeFile(
        path.join(externalRoot, 'custom-dark', 'dist', 'theme.css'),
        'body { color: white; }',
      );

      const { app } = await createServer({
        staticAssets: {
          themesRootDir: bundledRoot,
          externalThemesDir: externalRoot,
        },
      });
      try {
        const extRes = await app.inject({
          method: 'GET',
          url: '/themes/custom-dark/deadbeef/theme.css',
        });
        expect(extRes.statusCode).toBe(200);
        expect(extRes.body).toContain('color: white');

        const bundledRes = await app.inject({
          method: 'GET',
          url: '/themes/default-native/deadbeef/theme.css',
        });
        expect(bundledRes.statusCode).toBe(200);
        expect(bundledRes.body).toContain('color: black');
      } finally {
        await app.close();
      }
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
