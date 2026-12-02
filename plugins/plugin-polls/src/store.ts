import type { PluginStorageView } from '@moiradi/plugin-sdk';
import { MoiradiError } from '@moiradi/shared';

export interface PollOptionRecord {
  readonly id: string;
  readonly label: string;
  readonly votes: number;
}

export interface PollRecord {
  readonly id: string;
  readonly threadId: number;
  readonly creatorUserId: number;
  readonly question: string;
  readonly options: readonly PollOptionRecord[];
  readonly maxChoices: number;
  readonly isPublicVotes: boolean;
  readonly resultsVisibleBeforeVote: boolean;
  readonly closesAt: string | null;
  readonly isClosed: boolean;
  readonly totalVoters: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PollVoteRecord {
  readonly pollId: string;
  readonly threadId: number;
  readonly userId: number;
  readonly optionIds: readonly string[];
  readonly votedAt: string;
}

export interface PollStore {
  getPollByThread(threadId: number): Promise<PollRecord | null>;
  createPoll(poll: PollRecord): Promise<PollRecord>;
  getVote(threadId: number, userId: number): Promise<PollVoteRecord | null>;
  /**
   * Atomically records a user's vote (throws `ALREADY_VOTED` 409 if already voted)
   * and increments option tallies & `totalVoters` on the poll.
   */
  recordVote(input: {
    readonly threadId: number;
    readonly userId: number;
    readonly optionIds: readonly string[];
    readonly nowIso: string;
  }): Promise<{ readonly poll: PollRecord; readonly vote: PollVoteRecord }>;
  closePoll(threadId: number, nowIso: string): Promise<PollRecord>;
  listVoters(threadId: number, limit: number): Promise<readonly PollVoteRecord[]>;
}

function padId(id: number): string {
  return String(Math.max(0, Math.trunc(id))).padStart(10, '0');
}

/**
 * Persistent Poll store backed by `ctx.storage` (`mr_plugin_kv` in MySQL / PostgreSQL).
 * Uses atomic `setIfAbsent` for both poll creation (`poll:thread:<tid>`) and vote casting
 * (`vote:<tid>:<uid>`) to guarantee race-condition-free uniqueness across instances.
 */
export class PluginStoragePollStore implements PollStore {
  constructor(private readonly storage: PluginStorageView) {}

  private pollKey(threadId: number): string {
    return `poll:thread:${padId(threadId)}`;
  }

  private voteKey(threadId: number, userId: number): string {
    return `vote:${padId(threadId)}:${padId(userId)}`;
  }

  async getPollByThread(threadId: number): Promise<PollRecord | null> {
    return this.storage.get<PollRecord>(this.pollKey(threadId));
  }

  async createPoll(poll: PollRecord): Promise<PollRecord> {
    const inserted = await this.storage.setIfAbsent(this.pollKey(poll.threadId), poll);
    if (!inserted) {
      throw new MoiradiError(
        'POLL_ALREADY_EXISTS',
        `Thread #${poll.threadId} already has an active poll.`,
        409,
      );
    }
    return poll;
  }

  async getVote(threadId: number, userId: number): Promise<PollVoteRecord | null> {
    return this.storage.get<PollVoteRecord>(this.voteKey(threadId, userId));
  }

  async recordVote(input: {
    readonly threadId: number;
    readonly userId: number;
    readonly optionIds: readonly string[];
    readonly nowIso: string;
  }): Promise<{ readonly poll: PollRecord; readonly vote: PollVoteRecord }> {
    const existing = await this.getPollByThread(input.threadId);
    if (!existing) {
      throw new MoiradiError(
        'POLL_NOT_FOUND',
        `No poll exists for thread #${input.threadId}.`,
        404,
      );
    }

    const vote: PollVoteRecord = {
      pollId: existing.id,
      threadId: input.threadId,
      userId: input.userId,
      optionIds: [...input.optionIds],
      votedAt: input.nowIso,
    };

    const inserted = await this.storage.setIfAbsent(
      this.voteKey(input.threadId, input.userId),
      vote,
    );
    if (!inserted) {
      throw new MoiradiError('ALREADY_VOTED', 'You have already voted in this poll.', 409);
    }

    const chosen = new Set(input.optionIds);
    const updatedPoll: PollRecord = {
      ...existing,
      options: existing.options.map((opt) =>
        chosen.has(opt.id) ? { ...opt, votes: opt.votes + 1 } : opt,
      ),
      totalVoters: existing.totalVoters + 1,
      updatedAt: input.nowIso,
    };
    await this.storage.set(this.pollKey(input.threadId), updatedPoll);
    return { poll: updatedPoll, vote };
  }

  async closePoll(threadId: number, nowIso: string): Promise<PollRecord> {
    const existing = await this.getPollByThread(threadId);
    if (!existing) {
      throw new MoiradiError('POLL_NOT_FOUND', `No poll exists for thread #${threadId}.`, 404);
    }
    const updated: PollRecord = {
      ...existing,
      isClosed: true,
      updatedAt: nowIso,
    };
    await this.storage.set(this.pollKey(threadId), updated);
    return updated;
  }

  async listVoters(threadId: number, limit: number): Promise<readonly PollVoteRecord[]> {
    const entries = await this.storage.list<PollVoteRecord>({
      prefix: `vote:${padId(threadId)}:`,
      limit: Math.min(1000, Math.max(1, limit)),
    });
    return entries.map((e) => e.value);
  }
}

export class InMemoryPollStore implements PollStore {
  private readonly polls = new Map<number, PollRecord>();
  private readonly votes = new Map<string, PollVoteRecord>();

  private voteKey(threadId: number, userId: number): string {
    return `${threadId}:${userId}`;
  }

  async getPollByThread(threadId: number): Promise<PollRecord | null> {
    return this.polls.get(threadId) ?? null;
  }

  async createPoll(poll: PollRecord): Promise<PollRecord> {
    if (this.polls.has(poll.threadId)) {
      throw new MoiradiError(
        'POLL_ALREADY_EXISTS',
        `Thread #${poll.threadId} already has an active poll.`,
        409,
      );
    }
    this.polls.set(poll.threadId, poll);
    return poll;
  }

  async getVote(threadId: number, userId: number): Promise<PollVoteRecord | null> {
    return this.votes.get(this.voteKey(threadId, userId)) ?? null;
  }

  async recordVote(input: {
    readonly threadId: number;
    readonly userId: number;
    readonly optionIds: readonly string[];
    readonly nowIso: string;
  }): Promise<{ readonly poll: PollRecord; readonly vote: PollVoteRecord }> {
    const existing = this.polls.get(input.threadId);
    if (!existing) {
      throw new MoiradiError(
        'POLL_NOT_FOUND',
        `No poll exists for thread #${input.threadId}.`,
        404,
      );
    }
    const key = this.voteKey(input.threadId, input.userId);
    if (this.votes.has(key)) {
      throw new MoiradiError('ALREADY_VOTED', 'You have already voted in this poll.', 409);
    }
    const vote: PollVoteRecord = {
      pollId: existing.id,
      threadId: input.threadId,
      userId: input.userId,
      optionIds: [...input.optionIds],
      votedAt: input.nowIso,
    };
    this.votes.set(key, vote);

    const chosen = new Set(input.optionIds);
    const updatedPoll: PollRecord = {
      ...existing,
      options: existing.options.map((opt) =>
        chosen.has(opt.id) ? { ...opt, votes: opt.votes + 1 } : opt,
      ),
      totalVoters: existing.totalVoters + 1,
      updatedAt: input.nowIso,
    };
    this.polls.set(input.threadId, updatedPoll);
    return { poll: updatedPoll, vote };
  }

  async closePoll(threadId: number, nowIso: string): Promise<PollRecord> {
    const existing = this.polls.get(threadId);
    if (!existing) {
      throw new MoiradiError('POLL_NOT_FOUND', `No poll exists for thread #${threadId}.`, 404);
    }
    const updated: PollRecord = { ...existing, isClosed: true, updatedAt: nowIso };
    this.polls.set(threadId, updated);
    return updated;
  }

  async listVoters(threadId: number, limit: number): Promise<readonly PollVoteRecord[]> {
    const out: PollVoteRecord[] = [];
    for (const v of this.votes.values()) {
      if (v.threadId === threadId) out.push(v);
      if (out.length >= Math.max(1, limit)) break;
    }
    return out;
  }
}
