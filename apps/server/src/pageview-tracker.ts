import { type AnalyticsStore, type DailyPageviewDelta, toUtcDayKey } from '@moiradi/db';
import type { AdminPageviewBucket, AdminPageviewTrackerPort } from '@moiradi/plugin-admin';
import type { FastifyInstance } from 'fastify';

const CRAWLER_UA_RE = /bot|crawl|spider|slurp|bingpreview|lighthouse|headless/i;

/**
 * Buffered daily pageview tracker (Ring-0 Fastify onResponse hook) that flushes
 * atomically to AnalyticsStore every 30s and on server shutdown.
 */
export function registerPageviewTracker(
  app: FastifyInstance,
  analyticsStore?: AnalyticsStore,
): AdminPageviewTrackerPort {
  const pageviewBuckets = new Map<
    string,
    { loggedIn: number; anonymous: number; crawlers: number }
  >();
  let totalPageviewsFallback = 0;

  const flushNow = async (): Promise<void> => {
    if (!analyticsStore || pageviewBuckets.size === 0) return;
    const deltas: DailyPageviewDelta[] = [];
    for (const [statDate, b] of pageviewBuckets.entries()) {
      deltas.push({
        statDate,
        loggedIn: b.loggedIn,
        anonymous: b.anonymous,
        crawlers: b.crawlers,
      });
    }
    pageviewBuckets.clear();
    try {
      await analyticsStore.flushDailyPageviews(deltas, new Date());
    } catch {
      for (const d of deltas) {
        const cur = pageviewBuckets.get(d.statDate) ?? { loggedIn: 0, anonymous: 0, crawlers: 0 };
        cur.loggedIn += d.loggedIn;
        cur.anonymous += d.anonymous;
        cur.crawlers += d.crawlers;
        pageviewBuckets.set(d.statDate, cur);
      }
    }
  };

  if (analyticsStore) {
    const flushTimer = setInterval(() => {
      void flushNow();
    }, 30_000);
    flushTimer.unref();
    app.addHook('onClose', async () => {
      clearInterval(flushTimer);
      await flushNow();
    });
  }

  app.addHook('onResponse', async (request, reply) => {
    if (request.method !== 'GET' || reply.statusCode >= 400) return;
    const rawUrl = request.url.split('?')[0] ?? '/';
    const isPageView =
      (!rawUrl.startsWith('/api/') &&
        !rawUrl.startsWith('/assets/') &&
        !rawUrl.startsWith('/themes/') &&
        !rawUrl.startsWith('/admin') &&
        rawUrl !== '/favicon.ico') ||
      rawUrl === '/api/v1/forums' ||
      rawUrl === '/api/v1/guide' ||
      /^\/api\/v1\/threads\/\d+$/.test(rawUrl) ||
      /^\/api\/v1\/forums\/\d+\/threads$/.test(rawUrl) ||
      /^\/api\/v1\/tags\/[^/]+\/threads$/.test(rawUrl);
    if (!isPageView) return;

    const key = toUtcDayKey(new Date());
    let bucket = pageviewBuckets.get(key);
    if (!bucket) {
      bucket = { loggedIn: 0, anonymous: 0, crawlers: 0 };
      pageviewBuckets.set(key, bucket);
      if (pageviewBuckets.size > 95) {
        const oldest = pageviewBuckets.keys().next().value;
        if (oldest) pageviewBuckets.delete(oldest);
      }
    }
    const ua = String(request.headers['user-agent'] ?? '');
    if (CRAWLER_UA_RE.test(ua)) {
      bucket.crawlers += 1;
    } else if (request.auth?.userId != null) {
      bucket.loggedIn += 1;
    } else {
      bucket.anonymous += 1;
    }
    totalPageviewsFallback += 1;
  });

  return {
    flushNow,
    getUnflushedBuckets(): ReadonlyMap<string, AdminPageviewBucket> {
      return pageviewBuckets;
    },
    getTotalFallback(): number {
      return totalPageviewsFallback;
    },
  };
}
