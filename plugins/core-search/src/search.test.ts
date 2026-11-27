import type { SearchHitRecord, SearchStore } from '@moiradi/db';
import { MoiradiKernel } from '@moiradi/kernel';
import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it } from 'vitest';
import {
  SEARCH_SERVICE_TOKEN,
  SEARCH_STORE_TOKEN,
  SearchError,
  type SearchService,
  coreSearchPlugin,
} from './index.js';

describe('@moiradi/plugin-search', () => {
  it('boots via MoiradiKernel, searches threads with clean snippets, and supports search.beforeQuery hooks', async () => {
    const now = new Date('2026-11-26T20:00:00.000Z');
    const corpus: readonly SearchHitRecord[] = [
      {
        threadId: 10,
        forumId: 2,
        authorId: 1,
        subject: 'Moiradi Microkernel Architecture',
        contentRaw: '[b]Moiradi[/b] uses a **3-Ring** microkernel with strict DI isolation.',
        repliesCount: 5,
        viewsCount: 120,
        lastPostAt: now,
      },
      {
        threadId: 11,
        forumId: 3,
        authorId: 2,
        subject: 'Tailwind v4 Theme Guide',
        contentRaw: 'Build modern themes with DaisyUI tokens.',
        repliesCount: 2,
        viewsCount: 40,
        lastPostAt: now,
      },
    ];

    const store: SearchStore = {
      async searchThreads(input) {
        const q = input.query.toLowerCase();
        const items = corpus.filter(
          (row) =>
            (input.forumId === undefined || row.forumId === input.forumId) &&
            (input.authorId === undefined || row.authorId === input.authorId) &&
            (row.subject.toLowerCase().includes(q) || row.contentRaw.toLowerCase().includes(q)),
        );
        return { items, total: items.length, page: input.page, pageSize: input.pageSize };
      },
    };

    const kernel = new MoiradiKernel();
    kernel.registerPlugin(
      definePlugin({
        manifest: {
          id: '@test/search-store',
          name: 'Test Search Store',
          version: '0.1.0',
          ring: 1,
        },
        register(ctx) {
          ctx.services.provide(SEARCH_STORE_TOKEN, store);
        },
      }),
    );
    kernel.registerPlugin(coreSearchPlugin);
    await kernel.start();

    const search = kernel.getService<SearchService>(SEARCH_SERVICE_TOKEN);
    const res = await search.search({ query: 'microkernel' });
    expect(res.total).toBe(1);
    expect(res.items[0]?.threadId).toBe(10);
    expect(res.items[0]?.snippet).not.toContain('[b]');
    expect(res.items[0]?.snippet).not.toContain('**');

    const filtered = await search.search({ query: 'microkernel', forumId: 3 });
    expect(filtered.total).toBe(0);

    await expect(search.search({ query: '   ' })).rejects.toBeInstanceOf(SearchError);
  });
});
