import { randomUUID } from 'node:crypto';
import type { EventRegistryView, PluginLogger } from '@moiradi/plugin-sdk';
import { MoiradiError } from '@moiradi/shared';
import type { PollRecord, PollStore, PollVoteRecord } from './store.js';

export interface PollsSettings {
  readonly maxOptions: number;
  readonly allowMultipleChoice: boolean;
  readonly voteRewardPoints: number;
  readonly currencyCode: string;
}

export interface CreditRewardPort {
  adjustBalance(input: {
    readonly userId: number;
    readonly currencyCode: string;
    readonly delta: number;
    readonly reason: string;
    readonly refType?: string;
    readonly refId?: string;
  }): Promise<unknown>;
}

export interface PollOptionView {
  readonly id: string;
  readonly label: string;
  readonly votes: number | null;
  readonly percent: number | null;
}

export interface PollView {
  readonly id: string;
  readonly threadId: number;
  readonly creatorUserId: number;
  readonly question: string;
  readonly options: readonly PollOptionView[];
  readonly maxChoices: number;
  readonly isPublicVotes: boolean;
  readonly resultsVisibleBeforeVote: boolean;
  readonly closesAt: string | null;
  readonly isClosed: boolean;
  readonly totalVoters: number;
  readonly viewerVote: PollVoteRecord | null;
  readonly canVote: boolean;
  readonly showResults: boolean;
}

export interface CreatePollInput {
  readonly threadId: number;
  readonly creatorUserId: number;
  readonly question: string;
  readonly options: readonly string[];
  readonly maxChoices?: number;
  readonly isPublicVotes?: boolean;
  readonly resultsVisibleBeforeVote?: boolean;
  readonly closesAt?: string | null;
}

export interface PollServiceDeps {
  readonly store: PollStore;
  readonly getSettings: () => Promise<PollsSettings>;
  readonly getCreditService?: () => CreditRewardPort | null;
  readonly events?: EventRegistryView;
  readonly logger?: PluginLogger;
  readonly now?: () => Date;
}

export class PollService {
  private readonly store: PollStore;
  private readonly getSettings: () => Promise<PollsSettings>;
  private readonly getCreditService: () => CreditRewardPort | null;
  private readonly events: EventRegistryView | undefined;
  private readonly logger: PluginLogger | undefined;
  private readonly now: () => Date;

  constructor(deps: PollServiceDeps) {
    this.store = deps.store;
    this.getSettings = deps.getSettings;
    this.getCreditService = deps.getCreditService ?? (() => null);
    this.events = deps.events;
    this.logger = deps.logger;
    this.now = deps.now ?? (() => new Date());
  }

  private isExpiredOrClosed(poll: PollRecord, current: Date): boolean {
    if (poll.isClosed) return true;
    if (poll.closesAt) {
      const closesMs = Date.parse(poll.closesAt);
      if (Number.isFinite(closesMs) && closesMs <= current.getTime()) {
        return true;
      }
    }
    return false;
  }

  private toView(
    poll: PollRecord,
    viewerVote: PollVoteRecord | null,
    viewerUserId: number | null,
  ): PollView {
    const current = this.now();
    const closed = this.isExpiredOrClosed(poll, current);
    const isCreator = viewerUserId !== null && viewerUserId === poll.creatorUserId;
    const showResults = poll.resultsVisibleBeforeVote || closed || viewerVote !== null || isCreator;
    const canVote = viewerUserId !== null && !closed && viewerVote === null;

    const totalVotes = poll.options.reduce((sum, o) => sum + o.votes, 0);
    const options: PollOptionView[] = poll.options.map((opt) => ({
      id: opt.id,
      label: opt.label,
      votes: showResults ? opt.votes : null,
      percent: showResults
        ? totalVotes > 0
          ? Math.round((opt.votes / totalVotes) * 100)
          : 0
        : null,
    }));

    return {
      id: poll.id,
      threadId: poll.threadId,
      creatorUserId: poll.creatorUserId,
      question: poll.question,
      options,
      maxChoices: poll.maxChoices,
      isPublicVotes: poll.isPublicVotes,
      resultsVisibleBeforeVote: poll.resultsVisibleBeforeVote,
      closesAt: poll.closesAt,
      isClosed: closed,
      totalVoters: poll.totalVoters,
      viewerVote,
      canVote,
      showResults,
    };
  }

  async createPoll(input: CreatePollInput): Promise<PollView> {
    if (!Number.isSafeInteger(input.threadId) || input.threadId <= 0) {
      throw new MoiradiError('INVALID_THREAD_ID', 'A valid threadId is required.', 400);
    }

    const settings = await this.getSettings();
    const question = input.question.trim();
    if (!question || question.length > 200) {
      throw new MoiradiError(
        'INVALID_POLL_QUESTION',
        'Poll question must be between 1 and 200 characters.',
        400,
      );
    }

    const cleanedLabels = input.options.map((o) => o.trim()).filter(Boolean);
    if (cleanedLabels.length < 2 || cleanedLabels.length > settings.maxOptions) {
      throw new MoiradiError(
        'INVALID_POLL_OPTIONS',
        `Poll must have between 2 and ${settings.maxOptions} non-empty options.`,
        400,
      );
    }
    for (const label of cleanedLabels) {
      if (label.length > 120) {
        throw new MoiradiError(
          'INVALID_POLL_OPTIONS',
          'Each poll option must be at most 120 characters.',
          400,
        );
      }
    }

    const requestedMax = input.maxChoices ?? 1;
    const maxChoices = settings.allowMultipleChoice
      ? Math.max(1, Math.min(cleanedLabels.length, Math.trunc(requestedMax)))
      : 1;

    let closesAt: string | null = null;
    if (input.closesAt) {
      const parsed = Date.parse(input.closesAt);
      if (!Number.isFinite(parsed)) {
        throw new MoiradiError('INVALID_CLOSES_AT', 'closesAt must be a valid ISO timestamp.', 400);
      }
      closesAt = new Date(parsed).toISOString();
    }

    const nowIso = this.now().toISOString();
    const poll: PollRecord = {
      id: `poll_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      threadId: input.threadId,
      creatorUserId: input.creatorUserId,
      question,
      options: cleanedLabels.map((label, idx) => ({
        id: `opt_${idx + 1}`,
        label,
        votes: 0,
      })),
      maxChoices,
      isPublicVotes: input.isPublicVotes ?? false,
      resultsVisibleBeforeVote: input.resultsVisibleBeforeVote ?? true,
      closesAt,
      isClosed: false,
      totalVoters: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const created = await this.store.createPoll(poll);
    if (this.events) {
      await this.events.emit('polls.created', {
        pollId: created.id,
        threadId: created.threadId,
        creatorUserId: created.creatorUserId,
      });
    }
    return this.toView(created, null, input.creatorUserId);
  }

  async getPollByThread(threadId: number, viewerUserId: number | null): Promise<PollView | null> {
    const poll = await this.store.getPollByThread(threadId);
    if (!poll) return null;
    const viewerVote =
      viewerUserId !== null ? await this.store.getVote(threadId, viewerUserId) : null;
    return this.toView(poll, viewerVote, viewerUserId);
  }

  async vote(input: {
    readonly threadId: number;
    readonly userId: number;
    readonly optionIds: readonly string[];
  }): Promise<{
    readonly poll: PollView;
    readonly vote: PollVoteRecord;
    readonly pointsAwarded: number;
  }> {
    const poll = await this.store.getPollByThread(input.threadId);
    if (!poll) {
      throw new MoiradiError(
        'POLL_NOT_FOUND',
        `No poll exists for thread #${input.threadId}.`,
        404,
      );
    }

    const current = this.now();
    if (this.isExpiredOrClosed(poll, current)) {
      throw new MoiradiError('POLL_CLOSED', 'This poll is closed.', 409);
    }

    const uniqueOptionIds = [...new Set(input.optionIds.map((id) => id.trim()).filter(Boolean))];
    if (uniqueOptionIds.length === 0 || uniqueOptionIds.length > poll.maxChoices) {
      throw new MoiradiError(
        'INVALID_POLL_CHOICE_COUNT',
        `Select between 1 and ${poll.maxChoices} option(s).`,
        400,
      );
    }

    const validIds = new Set(poll.options.map((o) => o.id));
    for (const id of uniqueOptionIds) {
      if (!validIds.has(id)) {
        throw new MoiradiError('INVALID_POLL_OPTION', `Unknown poll option "${id}".`, 400);
      }
    }

    const { poll: updatedPoll, vote } = await this.store.recordVote({
      threadId: input.threadId,
      userId: input.userId,
      optionIds: uniqueOptionIds,
      nowIso: current.toISOString(),
    });

    const settings = await this.getSettings();
    let pointsAwarded = 0;
    if (settings.voteRewardPoints > 0) {
      const creditService = this.getCreditService();
      if (creditService) {
        try {
          await creditService.adjustBalance({
            userId: input.userId,
            currencyCode: settings.currencyCode,
            delta: settings.voteRewardPoints,
            reason: `Poll vote reward (thread #${input.threadId})`,
            refType: 'poll_vote',
            refId: `${updatedPoll.id}:${input.userId}`,
          });
          pointsAwarded = settings.voteRewardPoints;
        } catch (err) {
          this.logger?.warn('Failed to award poll vote credits (continuing)', {
            userId: input.userId,
            threadId: input.threadId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    if (this.events) {
      await this.events.emit('polls.voted', {
        pollId: updatedPoll.id,
        threadId: updatedPoll.threadId,
        userId: input.userId,
        optionIds: uniqueOptionIds,
      });
    }

    return {
      poll: this.toView(updatedPoll, vote, input.userId),
      vote,
      pointsAwarded,
    };
  }

  async closePoll(
    threadId: number,
    actorUserId: number,
    actorRoleSlugs: readonly string[],
  ): Promise<PollView> {
    const poll = await this.store.getPollByThread(threadId);
    if (!poll) {
      throw new MoiradiError('POLL_NOT_FOUND', `No poll exists for thread #${threadId}.`, 404);
    }

    const isPrivileged = actorRoleSlugs.includes('admin') || actorRoleSlugs.includes('moderator');
    if (poll.creatorUserId !== actorUserId && !isPrivileged) {
      throw new MoiradiError(
        'FORBIDDEN',
        'Only the poll creator or a moderator can close this poll.',
        403,
      );
    }

    const closed = await this.store.closePoll(threadId, this.now().toISOString());
    if (this.events) {
      await this.events.emit('polls.closed', {
        pollId: closed.id,
        threadId: closed.threadId,
        actorUserId,
      });
    }
    const viewerVote = await this.store.getVote(threadId, actorUserId);
    return this.toView(closed, viewerVote, actorUserId);
  }
}
