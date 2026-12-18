import type { DbHandle } from '@moiradi/db';
import type { MoiradiKernel } from '@moiradi/kernel';
import type { RenderMode } from '@moiradi/shared';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';

export type ReadinessCheckState = 'ok' | 'error' | 'skipped';

export interface ReadinessCheckResult {
  readonly status: ReadinessCheckState;
  readonly latencyMs?: number;
  readonly error?: string;
}

export interface HealthRoutesOptions {
  readonly renderMode: RenderMode;
  readonly kernel: MoiradiKernel;
  readonly dbHandle?: DbHandle | null;
  readonly redisClient?: Redis | null;
  readonly checkDb?: () => Promise<void>;
  readonly checkRedis?: () => Promise<void>;
  readonly checkPhpHost?: () => Promise<void>;
  readonly checkTimeoutMs?: number;
}

export interface HealthController {
  markDraining(): void;
  isDraining(): boolean;
}

async function runCheckWithTimeout(
  fn: () => Promise<void>,
  timeoutMs: number,
): Promise<ReadinessCheckResult> {
  const start = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Check timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
        timer.unref();
      }),
    ]);
    return { status: 'ok', latencyMs: Date.now() - start };
  } catch (err) {
    return {
      status: 'error',
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function registerHealthRoutes(
  app: FastifyInstance,
  options: HealthRoutesOptions,
): HealthController {
  let draining = false;
  const startedAt = Date.now();
  const timeoutMs = options.checkTimeoutMs ?? 2_000;

  const dbCheckFn: (() => Promise<void>) | null =
    options.checkDb ??
    (options.dbHandle
      ? async () => {
          const handle = options.dbHandle;
          if (!handle) return;
          if (handle.dialect === 'mysql') {
            await handle.pool.query('SELECT 1');
          } else {
            await handle.pool.query('SELECT 1');
          }
        }
      : null);

  const redisCheckFn: (() => Promise<void>) | null =
    options.checkRedis ??
    (options.redisClient
      ? async () => {
          const pong = await options.redisClient?.ping();
          if (pong !== 'PONG') {
            throw new Error(`Unexpected Redis PING response: ${String(pong)}`);
          }
        }
      : null);

  app.get('/healthz', async () => ({
    status: 'ok',
    service: 'moiradi',
    renderMode: options.renderMode,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
  }));

  app.get('/readyz', async (_request, reply) => {
    if (draining) {
      return reply.code(503).send({
        status: 'draining',
        service: 'moiradi',
      });
    }

    const failedCorePlugins = options.kernel
      .getStatus()
      .plugins.filter((p) => p.ring === 1 && p.state === 'failed')
      .map((p) => p.id);

    const kernelCheck: ReadinessCheckResult =
      failedCorePlugins.length === 0
        ? { status: 'ok' }
        : { status: 'error', error: `Failed core plugins: ${failedCorePlugins.join(', ')}` };

    const [database, redis, phpHost] = await Promise.all([
      dbCheckFn
        ? runCheckWithTimeout(dbCheckFn, timeoutMs)
        : Promise.resolve({ status: 'skipped' as const }),
      redisCheckFn
        ? runCheckWithTimeout(redisCheckFn, timeoutMs)
        : Promise.resolve({ status: 'skipped' as const }),
      options.checkPhpHost
        ? runCheckWithTimeout(options.checkPhpHost, timeoutMs)
        : Promise.resolve({ status: 'skipped' as const }),
    ]);

    const ready =
      kernelCheck.status === 'ok' &&
      database.status !== 'error' &&
      redis.status !== 'error' &&
      phpHost.status !== 'error';

    return reply.code(ready ? 200 : 503).send({
      status: ready ? 'ready' : 'not_ready',
      service: 'moiradi',
      checks: {
        kernel: kernelCheck,
        database,
        redis,
        phpHost,
      },
    });
  });

  return {
    markDraining() {
      draining = true;
    },
    isDraining() {
      return draining;
    },
  };
}

export function installGracefulShutdown(
  app: FastifyInstance,
  health: HealthController,
  options: { readonly timeoutMs?: number; readonly exit?: (code: number) => void } = {},
): () => void {
  const timeoutMs = options.timeoutMs ?? 25_000;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  let shuttingDown = false;

  const onSignal = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    health.markDraining();
    app.log.info({ signal }, 'Received shutdown signal; draining connections');

    const forceTimer = setTimeout(() => {
      app.log.error({ timeoutMs }, 'Graceful shutdown timed out; forcing exit');
      exit(1);
    }, timeoutMs);
    forceTimer.unref();

    app
      .close()
      .then(() => {
        clearTimeout(forceTimer);
        app.log.info('Graceful shutdown complete');
        exit(0);
      })
      .catch((err: unknown) => {
        clearTimeout(forceTimer);
        app.log.error({ err }, 'Error during graceful shutdown');
        exit(1);
      });
  };

  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);

  return () => {
    process.off('SIGTERM', onSignal);
    process.off('SIGINT', onSignal);
  };
}
