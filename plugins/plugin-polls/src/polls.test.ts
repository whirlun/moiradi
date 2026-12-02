import { InMemoryPluginStorageBackend, MoiradiKernel } from '@moiradi/kernel';
import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it, vi } from 'vitest';
import { POLLS_SERVICE_TOKEN, pollsPlugin } from './index.js';
import { type CreditRewardPort, PollService } from './service.js';
import { InMemoryPollStore } from './store.js';

describe('@moiradi/plugin-polls (Ring-2 Thread Polls)', () => {
  it('supports multi-choice voting, hides results before vote when configured, awards credits via DI, and enforces close permissions', async () => {
    let now = new Date('2026-12-01T10:00:00.000Z');
    const store = new InMemoryPollStore();
    const adjustBalance = vi.fn(async () => ({ ok: true }));
    const creditPort: CreditRewardPort = { adjustBalance };

    const service = new PollService({
      store,
      getSettings: async () => ({
        maxOptions: 10,
        allowMultipleChoice: true,
        voteRewardPoints: 2,
        currencyCode: 'points',
      }),
      getCreditService: () => creditPort,
      now: () => now,
    });

    // Creator (user 10) creates a 2-choice poll with hidden pre-vote results
    const created = await service.createPoll({
      threadId: 42,
      creatorUserId: 10,
      question: 'Favorite editor?',
      options: ['VS Code', 'Neovim', 'Zed'],
      maxChoices: 2,
      resultsVisibleBeforeVote: false,
      closesAt: '2026-12-03T00:00:00.000Z',
    });
    expect(created.options).toHaveLength(3);
    expect(created.maxChoices).toBe(2);

    // Duplicate poll on same thread rejected
    await expect(
      service.createPoll({
        threadId: 42,
        creatorUserId: 10,
        question: 'Another poll',
        options: ['A', 'B'],
      }),
    ).rejects.toThrow(/already has an active poll/i);

    // Non-creator (user 20) sees masked vote counts before voting
    const preVoteView = await service.getPollByThread(42, 20);
    expect(preVoteView?.showResults).toBe(false);
    expect(preVoteView?.canVote).toBe(true);
    expect(preVoteView?.options[0]?.votes).toBeNull();

    // Selecting more than maxChoices fails
    await expect(
      service.vote({ threadId: 42, userId: 20, optionIds: ['opt_1', 'opt_2', 'opt_3'] }),
    ).rejects.toThrow(/between 1 and 2/i);

    // User 20 votes for opt_1 and opt_2
    const voteRes = await service.vote({
      threadId: 42,
      userId: 20,
      optionIds: ['opt_1', 'opt_2'],
    });
    expect(voteRes.pointsAwarded).toBe(2);
    expect(adjustBalance).toHaveBeenCalledTimes(1);
    expect(voteRes.poll.showResults).toBe(true);
    expect(voteRes.poll.canVote).toBe(false);
    expect(voteRes.poll.totalVoters).toBe(1);
    expect(voteRes.poll.options[0]?.votes).toBe(1);
    expect(voteRes.poll.options[1]?.votes).toBe(1);
    expect(voteRes.poll.options[2]?.votes).toBe(0);

    // Double vote rejected
    await expect(service.vote({ threadId: 42, userId: 20, optionIds: ['opt_3'] })).rejects.toThrow(
      /already voted/i,
    );

    // Non-creator member cannot close poll
    await expect(service.closePoll(42, 20, ['member'])).rejects.toThrow(/creator or a moderator/i);

    // Moderator can close poll
    const closed = await service.closePoll(42, 99, ['moderator']);
    expect(closed.isClosed).toBe(true);

    // Voting after close fails
    await expect(service.vote({ threadId: 42, userId: 30, optionIds: ['opt_1'] })).rejects.toThrow(
      /closed/i,
    );

    // Advance time past closesAt on another poll -> automatically treated as closed
    await service.createPoll({
      threadId: 43,
      creatorUserId: 10,
      question: 'Expiring poll',
      options: ['Yes', 'No'],
      closesAt: '2026-12-02T00:00:00.000Z',
    });
    now = new Date('2026-12-02T00:00:01.000Z');
    const expiredView = await service.getPollByThread(43, 20);
    expect(expiredView?.isClosed).toBe(true);
    expect(expiredView?.canVote).toBe(false);
  });

  it('persists polls and votes across kernel restarts via ctx.storage and isolates keys from other plugins', async () => {
    const sharedStorage = new InMemoryPluginStorageBackend();

    const kernel1 = new MoiradiKernel({ pluginStorage: sharedStorage });
    kernel1.registerPlugin(pollsPlugin);
    await kernel1.start();

    const svc1 = kernel1.getService<PollService>(POLLS_SERVICE_TOKEN);
    await svc1.createPoll({
      threadId: 101,
      creatorUserId: 1,
      question: 'Best database?',
      options: ['PostgreSQL', 'MySQL'],
    });
    await svc1.vote({ threadId: 101, userId: 2, optionIds: ['opt_1'] });

    let otherPluginSawKeys = -1;
    const kernel2 = new MoiradiKernel({ pluginStorage: sharedStorage });
    kernel2.registerPlugin(pollsPlugin);
    kernel2.registerPlugin(
      definePlugin({
        manifest: { id: '@moiradi/plugin-snooper', name: 'Snooper', version: '1.0.0', ring: 2 },
        async register(ctx) {
          otherPluginSawKeys = (await ctx.storage.list()).length;
        },
      }),
    );
    await kernel2.start();

    const svc2 = kernel2.getService<PollService>(POLLS_SERVICE_TOKEN);
    const afterRestart = await svc2.getPollByThread(101, 2);
    expect(afterRestart?.totalVoters).toBe(1);
    expect(afterRestart?.viewerVote?.optionIds).toEqual(['opt_1']);
    expect(afterRestart?.canVote).toBe(false);
    expect(otherPluginSawKeys).toBe(0);
  });
});
