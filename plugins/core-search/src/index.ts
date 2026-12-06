import type { AnalyticsStore, SearchHitRecord, SearchStore } from '@moiradi/db';
import { type PluginContext, definePlugin, z } from '@moiradi/plugin-sdk';
import { MoiradiError } from '@moiradi/shared';

export const SEARCH_STORE_TOKEN = 'db.searchStore';
export const SEARCH_SERVICE_TOKEN = 'search.service';
const ANALYTICS_STORE_TOKEN = 'core.analytics.store';

const positiveIntQuery = z.coerce.number().int().positive();
const searchQuerySchema = z.object({
  q: z.string().min(1).max(200),
  forumId: positiveIntQuery.optional(),
  authorId: positiveIntQuery.optional(),
  page: positiveIntQuery.optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

export class SearchError extends MoiradiError {
  constructor(code: string, message: string, statusCode = 400) {
    super(code, message, statusCode);
    this.name = 'SearchError';
  }
}

export interface SearchQueryInput {
  readonly query: string;
  readonly forumId?: number;
  readonly authorId?: number;
  readonly page?: number;
  readonly pageSize?: number;
}

export interface SearchResultItem {
  readonly threadId: number;
  readonly forumId: number;
  readonly authorId: number | null;
  readonly subject: string;
  readonly snippet: string;
  readonly repliesCount: number;
  readonly viewsCount: number;
  readonly lastPostAt: Date;
}

export interface SearchResponse {
  readonly query: string;
  readonly items: readonly SearchResultItem[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface SearchService {
  search(input: SearchQueryInput): Promise<SearchResponse>;
}

function buildPlainSnippet(raw: string, query: string, maxLen = 180): string {
  const cleaned = raw
    .replace(/\[\/?[a-z*]+(?:=[^\]]*)?\]/gi, ' ')
    .replace(/[#*_`>~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) {
    return cleaned;
  }
  const idx = cleaned.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1 || idx < 40) {
    return `${cleaned.slice(0, maxLen).trimEnd()}…`;
  }
  const start = Math.max(0, idx - 40);
  const end = Math.min(cleaned.length, start + maxLen);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < cleaned.length ? '…' : '';
  return `${prefix}${cleaned.slice(start, end).trim()}${suffix}`;
}

function toResultItem(hit: SearchHitRecord, query: string): SearchResultItem {
  return {
    threadId: hit.threadId,
    forumId: hit.forumId,
    authorId: hit.authorId,
    subject: hit.subject,
    snippet: buildPlainSnippet(hit.contentRaw, query),
    repliesCount: hit.repliesCount,
    viewsCount: hit.viewsCount,
    lastPostAt: hit.lastPostAt,
  };
}

export function createSearchService(store: SearchStore, ctx: PluginContext): SearchService {
  return {
    async search(input) {
      const normalized = input.query.trim();
      if (normalized.length < 1) {
        throw new SearchError('EMPTY_QUERY', 'Search query must not be empty.', 400);
      }
      if (normalized.length > 200) {
        throw new SearchError(
          'QUERY_TOO_LONG',
          'Search query must be 200 characters or fewer.',
          400,
        );
      }

      const page = Math.max(1, Math.trunc(input.page ?? 1));
      const pageSize = Math.min(50, Math.max(1, Math.trunc(input.pageSize ?? 20)));

      // Allow Ring-2 search plugins (e.g. Meilisearch) to normalize or override query parameters
      const hookPayload = await ctx.hooks.apply(
        'search.beforeQuery',
        {
          query: normalized,
          ...(input.forumId !== undefined ? { forumId: input.forumId } : {}),
          ...(input.authorId !== undefined ? { authorId: input.authorId } : {}),
          page,
          pageSize,
        },
        {},
      );

      const res = await store.searchThreads({
        query: hookPayload.query,
        ...(hookPayload.forumId !== undefined ? { forumId: hookPayload.forumId } : {}),
        ...(hookPayload.authorId !== undefined ? { authorId: hookPayload.authorId } : {}),
        page: hookPayload.page,
        pageSize: hookPayload.pageSize,
      });

      return {
        query: hookPayload.query,
        items: res.items.map((hit) => toResultItem(hit, hookPayload.query)),
        total: res.total,
        page: res.page,
        pageSize: res.pageSize,
      };
    },
  };
}

export const coreSearchPlugin = definePlugin({
  manifest: {
    id: '@moiradi/plugin-search',
    name: 'Moiradi Core Search',
    version: '0.1.0',
    routeScope: 'core',
  },
  boot(ctx: PluginContext) {
    if (!ctx.services.has(SEARCH_STORE_TOKEN)) {
      ctx.logger.warn('SearchStore not provided; skipping SearchService registration');
      return;
    }
    const store = ctx.services.get<SearchStore>(SEARCH_STORE_TOKEN);
    const service = createSearchService(store, ctx);
    ctx.services.provide(SEARCH_SERVICE_TOKEN, service);

    const analyticsStore = ctx.services.has(ANALYTICS_STORE_TOKEN)
      ? ctx.services.get<AnalyticsStore>(ANALYTICS_STORE_TOKEN)
      : null;

    ctx.routes.get('/search', async (req) => {
      const parsed = searchQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return {
          status: 400,
          body: {
            error: 'VALIDATION_ERROR',
            message: parsed.error.issues.map((i) => i.message).join('; '),
          },
        };
      }
      const q = parsed.data;
      const result = await service.search({
        query: q.q,
        ...(q.forumId !== undefined ? { forumId: q.forumId } : {}),
        ...(q.authorId !== undefined ? { authorId: q.authorId } : {}),
        ...(q.page !== undefined ? { page: q.page } : {}),
        ...(q.pageSize !== undefined ? { pageSize: q.pageSize } : {}),
      });
      if (analyticsStore && q.q.trim()) {
        const uid = req.auth.userId;
        const visitorKey = uid !== null ? `u:${uid}` : `ip:${req.ip ?? 'unknown'}`;
        void analyticsStore
          .recordSearchQuery({
            query: q.q,
            userId: uid,
            visitorKey,
            resultsCount: result.total,
            now: new Date(),
          })
          .catch(() => {});
      }
      return { status: 200, body: result };
    });

    ctx.logger.info('Core Search plugin booted');
  },
});

export default coreSearchPlugin;
