import type { PluginStorageView } from '@moiradi/plugin-sdk';
import { MoiradiError } from '@moiradi/shared';

export interface CheckinUserSummary {
  readonly userId: number;
  readonly lastCheckinDate: string;
  readonly currentStreak: number;
  readonly longestStreak: number;
  readonly totalCheckins: number;
  readonly totalPointsAwarded: number;
  readonly updatedAt: string;
}

export interface CheckinLogRecord {
  readonly id: number;
  readonly userId: number;
  readonly checkinDate: string;
  readonly streak: number;
  readonly pointsAwarded: number;
  readonly createdAt: string;
}

export interface CheckinStore {
  getUserSummary(userId: number): Promise<CheckinUserSummary | null>;
  recordCheckin(input: {
    readonly userId: number;
    readonly checkinDate: string;
    readonly streak: number;
    readonly longestStreak: number;
    readonly totalCheckins: number;
    readonly pointsAwarded: number;
    readonly totalPointsAwarded: number;
    readonly nowIso: string;
  }): Promise<{ readonly summary: CheckinUserSummary; readonly log: CheckinLogRecord }>;
  listLeaderboard(limit: number): Promise<readonly CheckinUserSummary[]>;
  listUserLogs(userId: number, limit: number): Promise<readonly CheckinLogRecord[]>;
}

export class InMemoryCheckinStore implements CheckinStore {
  private readonly summaries = new Map<number, CheckinUserSummary>();
  private readonly logs: CheckinLogRecord[] = [];
  private nextLogId = 1;

  async getUserSummary(userId: number): Promise<CheckinUserSummary | null> {
    return this.summaries.get(userId) ?? null;
  }

  async recordCheckin(input: {
    readonly userId: number;
    readonly checkinDate: string;
    readonly streak: number;
    readonly longestStreak: number;
    readonly totalCheckins: number;
    readonly pointsAwarded: number;
    readonly totalPointsAwarded: number;
    readonly nowIso: string;
  }): Promise<{ readonly summary: CheckinUserSummary; readonly log: CheckinLogRecord }> {
    const summary: CheckinUserSummary = {
      userId: input.userId,
      lastCheckinDate: input.checkinDate,
      currentStreak: input.streak,
      longestStreak: input.longestStreak,
      totalCheckins: input.totalCheckins,
      totalPointsAwarded: input.totalPointsAwarded,
      updatedAt: input.nowIso,
    };
    this.summaries.set(input.userId, summary);

    const log: CheckinLogRecord = {
      id: this.nextLogId++,
      userId: input.userId,
      checkinDate: input.checkinDate,
      streak: input.streak,
      pointsAwarded: input.pointsAwarded,
      createdAt: input.nowIso,
    };
    this.logs.unshift(log);
    return { summary, log };
  }

  async listLeaderboard(limit: number): Promise<readonly CheckinUserSummary[]> {
    return [...this.summaries.values()]
      .sort(
        (a, b) =>
          b.currentStreak - a.currentStreak ||
          b.totalCheckins - a.totalCheckins ||
          a.userId - b.userId,
      )
      .slice(0, Math.max(1, limit));
  }

  async listUserLogs(userId: number, limit: number): Promise<readonly CheckinLogRecord[]> {
    return this.logs.filter((l) => l.userId === userId).slice(0, Math.max(1, limit));
  }
}

function padUserId(userId: number): string {
  return String(Math.max(0, Math.trunc(userId))).padStart(10, '0');
}

/**
 * Persistent Check-in store backed by `ctx.storage` (`mr_plugin_kv` in MySQL / PostgreSQL).
 * Uses atomic `setIfAbsent` on `log:<userId>:<YYYY-MM-DD>` to prevent concurrent double claims.
 */
export class PluginStorageCheckinStore implements CheckinStore {
  constructor(private readonly storage: PluginStorageView) {}

  private summaryKey(userId: number): string {
    return `summary:${padUserId(userId)}`;
  }

  private logKey(userId: number, checkinDate: string): string {
    return `log:${padUserId(userId)}:${checkinDate}`;
  }

  async getUserSummary(userId: number): Promise<CheckinUserSummary | null> {
    return this.storage.get<CheckinUserSummary>(this.summaryKey(userId));
  }

  async recordCheckin(input: {
    readonly userId: number;
    readonly checkinDate: string;
    readonly streak: number;
    readonly longestStreak: number;
    readonly totalCheckins: number;
    readonly pointsAwarded: number;
    readonly totalPointsAwarded: number;
    readonly nowIso: string;
  }): Promise<{ readonly summary: CheckinUserSummary; readonly log: CheckinLogRecord }> {
    const log: CheckinLogRecord = {
      id: Date.parse(input.nowIso) || Date.now(),
      userId: input.userId,
      checkinDate: input.checkinDate,
      streak: input.streak,
      pointsAwarded: input.pointsAwarded,
      createdAt: input.nowIso,
    };

    const inserted = await this.storage.setIfAbsent(
      this.logKey(input.userId, input.checkinDate),
      log,
    );
    if (!inserted) {
      throw new MoiradiError('ALREADY_CHECKED_IN', 'You have already checked in today.', 409);
    }

    const summary: CheckinUserSummary = {
      userId: input.userId,
      lastCheckinDate: input.checkinDate,
      currentStreak: input.streak,
      longestStreak: input.longestStreak,
      totalCheckins: input.totalCheckins,
      totalPointsAwarded: input.totalPointsAwarded,
      updatedAt: input.nowIso,
    };
    await this.storage.set(this.summaryKey(input.userId), summary);
    return { summary, log };
  }

  async listLeaderboard(limit: number): Promise<readonly CheckinUserSummary[]> {
    const entries = await this.storage.list<CheckinUserSummary>({
      prefix: 'summary:',
      limit: 1000,
    });
    return entries
      .map((e) => e.value)
      .sort(
        (a, b) =>
          b.currentStreak - a.currentStreak ||
          b.totalCheckins - a.totalCheckins ||
          a.userId - b.userId,
      )
      .slice(0, Math.max(1, limit));
  }

  async listUserLogs(userId: number, limit: number): Promise<readonly CheckinLogRecord[]> {
    const entries = await this.storage.list<CheckinLogRecord>({
      prefix: `log:${padUserId(userId)}:`,
      limit: 1000,
    });
    return entries
      .map((e) => e.value)
      .sort((a, b) => b.checkinDate.localeCompare(a.checkinDate))
      .slice(0, Math.max(1, limit));
  }
}
