import type { EventRegistryView, PluginLogger } from '@moiradi/plugin-sdk';
import { MoiradiError } from '@moiradi/shared';
import type { CheckinLogRecord, CheckinStore, CheckinUserSummary } from './store.js';

export interface CreditRewardPort {
  adjustBalance(req: {
    readonly userId: number;
    readonly currencyCode: string;
    readonly delta: number;
    readonly operation: string;
    readonly referenceType?: string | null;
    readonly referenceId?: string | null;
    readonly reason?: string;
  }): Promise<unknown>;
}

export interface CheckinSettings {
  readonly basePoints: number;
  readonly streakBonusPerDay: number;
  readonly maxStreakBonus: number;
  readonly currencyCode: string;
  readonly showForumTopCard: boolean;
}

export interface CheckinStatusView {
  readonly checkedInToday: boolean;
  readonly todayDate: string;
  readonly currentStreak: number;
  readonly longestStreak: number;
  readonly totalCheckins: number;
  readonly totalPointsAwarded: number;
  readonly nextPoints: number;
}

export interface ClaimCheckinResult {
  readonly summary: CheckinUserSummary;
  readonly log: CheckinLogRecord;
  readonly pointsAwarded: number;
  readonly creditsCredited: boolean;
}

export interface CheckinServiceDeps {
  readonly store: CheckinStore;
  readonly getSettings: () => Promise<CheckinSettings>;
  readonly getCreditService?: () => CreditRewardPort | null;
  readonly events?: EventRegistryView;
  readonly logger?: PluginLogger;
  readonly clock?: () => Date;
}

export function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function previousUtcDate(date: Date): string {
  const prev = new Date(date.getTime() - 24 * 60 * 60 * 1000);
  return formatUtcDate(prev);
}

export class CheckinService {
  private readonly store: CheckinStore;
  private readonly getSettings: () => Promise<CheckinSettings>;
  private readonly getCreditService: (() => CreditRewardPort | null) | undefined;
  private readonly events: EventRegistryView | undefined;
  private readonly logger: PluginLogger | undefined;
  private readonly clock: () => Date;

  constructor(deps: CheckinServiceDeps) {
    this.store = deps.store;
    this.getSettings = deps.getSettings;
    this.getCreditService = deps.getCreditService;
    this.events = deps.events;
    this.logger = deps.logger;
    this.clock = deps.clock ?? (() => new Date());
  }

  private computePoints(streak: number, settings: CheckinSettings): number {
    const bonus = Math.min(
      settings.maxStreakBonus,
      Math.max(0, streak - 1) * settings.streakBonusPerDay,
    );
    return Math.max(0, settings.basePoints + bonus);
  }

  async getStatus(userId: number): Promise<CheckinStatusView> {
    const now = this.clock();
    const today = formatUtcDate(now);
    const yesterday = previousUtcDate(now);
    const settings = await this.getSettings();
    const existing = await this.store.getUserSummary(userId);

    const checkedInToday = existing?.lastCheckinDate === today;
    const activeStreak =
      existing && (existing.lastCheckinDate === today || existing.lastCheckinDate === yesterday)
        ? existing.currentStreak
        : 0;
    const projectedStreak = checkedInToday ? activeStreak : activeStreak + 1;

    return {
      checkedInToday,
      todayDate: today,
      currentStreak: activeStreak,
      longestStreak: existing?.longestStreak ?? 0,
      totalCheckins: existing?.totalCheckins ?? 0,
      totalPointsAwarded: existing?.totalPointsAwarded ?? 0,
      nextPoints: this.computePoints(projectedStreak, settings),
    };
  }

  async claim(userId: number): Promise<ClaimCheckinResult> {
    const now = this.clock();
    const today = formatUtcDate(now);
    const yesterday = previousUtcDate(now);
    const settings = await this.getSettings();
    const existing = await this.store.getUserSummary(userId);

    if (existing?.lastCheckinDate === today) {
      throw new MoiradiError('ALREADY_CHECKED_IN', 'You have already checked in today.', 409);
    }

    const nextStreak =
      existing && existing.lastCheckinDate === yesterday ? existing.currentStreak + 1 : 1;
    const longestStreak = Math.max(existing?.longestStreak ?? 0, nextStreak);
    const totalCheckins = (existing?.totalCheckins ?? 0) + 1;
    const pointsAwarded = this.computePoints(nextStreak, settings);
    const totalPointsAwarded = (existing?.totalPointsAwarded ?? 0) + pointsAwarded;

    const { summary, log } = await this.store.recordCheckin({
      userId,
      checkinDate: today,
      streak: nextStreak,
      longestStreak,
      totalCheckins,
      pointsAwarded,
      totalPointsAwarded,
      nowIso: now.toISOString(),
    });

    let creditsCredited = false;
    if (pointsAwarded > 0 && this.getCreditService) {
      const creditSvc = this.getCreditService();
      if (creditSvc) {
        try {
          await creditSvc.adjustBalance({
            userId,
            currencyCode: settings.currencyCode,
            delta: pointsAwarded,
            operation: 'checkin.daily',
            referenceType: 'plugin:checkin:log',
            referenceId: String(log.id),
            reason: `Daily check-in (day ${nextStreak})`,
          });
          creditsCredited = true;
        } catch (err) {
          this.logger?.warn('Unable to award check-in credits; continuing without credits', {
            userId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    if (this.events) {
      await this.events.emit('plugin.checkin.claimed', {
        userId,
        checkinDate: today,
        streak: nextStreak,
        pointsAwarded,
        creditsCredited,
      });
    }

    return { summary, log, pointsAwarded, creditsCredited };
  }

  async getLeaderboard(limit = 10): Promise<readonly CheckinUserSummary[]> {
    return this.store.listLeaderboard(limit);
  }

  async getUserLogs(userId: number, limit = 14): Promise<readonly CheckinLogRecord[]> {
    return this.store.listUserLogs(userId, limit);
  }
}
