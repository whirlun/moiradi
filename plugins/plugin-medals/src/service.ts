import { randomUUID } from 'node:crypto';
import type { EventRegistryView, PluginLogger } from '@moiradi/plugin-sdk';
import { MoiradiError, type SlotTone } from '@moiradi/shared';
import type {
  MedalAcquisitionType,
  MedalApplicationRecord,
  MedalApplicationStatus,
  MedalAutoRule,
  MedalCreditRequirement,
  MedalDefinition,
  MedalsStore,
  UserMedalRecord,
} from './store.js';

export interface CreditBalancePort {
  isEnabled(): boolean;
  getUserBalances(
    userId: number,
  ): Promise<readonly { readonly currencyCode: string; readonly balance: number }[]>;
}

export interface UserMedalView extends UserMedalRecord {
  readonly medal: MedalDefinition;
}

export interface CreateMedalInput {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly icon?: string;
  readonly tone?: SlotTone;
  readonly acquisitionType?: MedalAcquisitionType;
  readonly autoRule?: MedalAutoRule | null;
  readonly creditRequirement?: MedalCreditRequirement | null;
  readonly autoApprove?: boolean;
  readonly expirationDays?: number | null;
  readonly isActive?: boolean;
}

export interface UpdateMedalInput {
  readonly name?: string;
  readonly description?: string;
  readonly icon?: string;
  readonly tone?: SlotTone;
  readonly acquisitionType?: MedalAcquisitionType;
  readonly autoRule?: MedalAutoRule | null;
  readonly creditRequirement?: MedalCreditRequirement | null;
  readonly autoApprove?: boolean;
  readonly expirationDays?: number | null;
  readonly isActive?: boolean;
}

export interface GrantMedalInput {
  readonly userId: number;
  readonly medalId: string;
  readonly grantedBy: number | null;
  readonly reason?: string | null;
  readonly now?: Date;
}

export interface ApplyMedalInput {
  readonly userId: number;
  readonly medalId: string;
  readonly note?: string;
  readonly now?: Date;
}

export interface ReviewApplicationInput {
  readonly applicationId: string;
  readonly decision: 'approved' | 'rejected';
  readonly reviewerId: number;
  readonly now?: Date;
}

export const DEFAULT_MEDALS: readonly Omit<MedalDefinition, 'createdAt'>[] = [
  {
    id: 'first-thread',
    name: 'First Thread',
    description: 'Awarded automatically upon publishing your first community discussion.',
    icon: '🏅',
    tone: 'primary',
    acquisitionType: 'auto',
    autoRule: { kind: 'event_count', event: 'forum.thread.created', minCount: 1 },
    creditRequirement: null,
    autoApprove: true,
    expirationDays: null,
    isActive: true,
  },
  {
    id: 'active-poster',
    name: 'Active Contributor',
    description: 'Awarded automatically upon participating in a community discussion.',
    icon: '⭐',
    tone: 'success',
    acquisitionType: 'auto',
    autoRule: { kind: 'event_count', event: 'forum.post.created', minCount: 1 },
    creditRequirement: null,
    autoApprove: true,
    expirationDays: null,
    isActive: true,
  },
  {
    id: 'community-supporter',
    name: 'Community Supporter',
    description: 'Apply to recognize your ongoing contributions to the community.',
    icon: '🎖️',
    tone: 'info',
    acquisitionType: 'apply',
    autoRule: null,
    creditRequirement: null,
    autoApprove: false,
    expirationDays: null,
    isActive: true,
  },
];

function isRecordActive(record: UserMedalRecord, now: Date): boolean {
  if (record.expiresAt === null) {
    return true;
  }
  const expiresMs = Date.parse(record.expiresAt);
  return Number.isFinite(expiresMs) && expiresMs > now.getTime();
}

export class MedalsService {
  constructor(
    private readonly deps: {
      readonly store: MedalsStore;
      readonly events: EventRegistryView;
      readonly logger: PluginLogger;
      readonly getCreditService?: () => CreditBalancePort | null;
      readonly onEnsureEventSubscribed?: (eventName: string) => void;
    },
  ) {}

  private ensureRuleSubscribed(rule: MedalAutoRule | null): void {
    if (rule?.kind === 'event_count') {
      this.deps.onEnsureEventSubscribed?.(rule.event);
    }
  }

  async syncEventSubscriptions(): Promise<void> {
    const all = await this.deps.store.listMedals();
    for (const medal of all) {
      if (medal.isActive && medal.acquisitionType === 'auto') {
        this.ensureRuleSubscribed(medal.autoRule);
      }
    }
  }

  async seedDefaultsIfEmpty(now = new Date()): Promise<void> {
    const existing = await this.deps.store.listMedals();
    if (existing.length > 0) {
      return;
    }
    const createdAt = now.toISOString();
    for (const def of DEFAULT_MEDALS) {
      await this.deps.store.saveMedal({ ...def, createdAt });
      this.ensureRuleSubscribed(def.autoRule);
    }
  }

  async listMedals(
    options: { readonly includeInactive?: boolean } = {},
  ): Promise<readonly MedalDefinition[]> {
    const all = await this.deps.store.listMedals();
    return options.includeInactive ? all : all.filter((m) => m.isActive);
  }

  async createMedal(input: CreateMedalInput, now = new Date()): Promise<MedalDefinition> {
    const existing = await this.deps.store.getMedal(input.id);
    if (existing) {
      throw new MoiradiError('MEDAL_ALREADY_EXISTS', `Medal "${input.id}" already exists.`, 409);
    }
    const medal: MedalDefinition = {
      id: input.id,
      name: input.name,
      description: input.description,
      icon: input.icon ?? '🏅',
      tone: input.tone ?? 'primary',
      acquisitionType: input.acquisitionType ?? 'admin_only',
      autoRule: input.autoRule ?? null,
      creditRequirement: input.creditRequirement ?? null,
      autoApprove: input.autoApprove ?? false,
      expirationDays: input.expirationDays ?? null,
      isActive: input.isActive ?? true,
      createdAt: now.toISOString(),
    };
    await this.deps.store.saveMedal(medal);
    if (medal.isActive && medal.acquisitionType === 'auto') {
      this.ensureRuleSubscribed(medal.autoRule);
    }
    return medal;
  }

  async updateMedal(medalId: string, patch: UpdateMedalInput): Promise<MedalDefinition> {
    const existing = await this.deps.store.getMedal(medalId);
    if (!existing) {
      throw new MoiradiError('MEDAL_NOT_FOUND', `Medal "${medalId}" not found.`, 404);
    }
    const updated: MedalDefinition = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
      ...(patch.tone !== undefined ? { tone: patch.tone } : {}),
      ...(patch.acquisitionType !== undefined ? { acquisitionType: patch.acquisitionType } : {}),
      ...(patch.autoRule !== undefined ? { autoRule: patch.autoRule } : {}),
      ...(patch.creditRequirement !== undefined
        ? { creditRequirement: patch.creditRequirement }
        : {}),
      ...(patch.autoApprove !== undefined ? { autoApprove: patch.autoApprove } : {}),
      ...(patch.expirationDays !== undefined ? { expirationDays: patch.expirationDays } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
    };
    await this.deps.store.saveMedal(updated);
    if (updated.isActive && updated.acquisitionType === 'auto') {
      this.ensureRuleSubscribed(updated.autoRule);
    }
    return updated;
  }

  async deleteMedal(medalId: string): Promise<boolean> {
    return this.deps.store.deleteMedal(medalId);
  }

  async getUserMedals(userId: number, now = new Date()): Promise<readonly UserMedalView[]> {
    const [records, catalog] = await Promise.all([
      this.deps.store.listUserMedals(userId),
      this.deps.store.listMedals(),
    ]);
    const catalogById = new Map(catalog.map((m) => [m.id, m]));
    const active: UserMedalView[] = [];
    for (const record of records) {
      if (!isRecordActive(record, now)) {
        continue;
      }
      const medal = catalogById.get(record.medalId);
      if (medal) {
        active.push({ ...record, medal });
      }
    }
    return active;
  }

  async grantMedal(input: GrantMedalInput): Promise<{
    readonly granted: boolean;
    readonly record: UserMedalRecord;
    readonly medal: MedalDefinition;
  }> {
    const now = input.now ?? new Date();
    const medal = await this.deps.store.getMedal(input.medalId);
    if (!medal) {
      throw new MoiradiError('MEDAL_NOT_FOUND', `Medal "${input.medalId}" not found.`, 404);
    }

    const existing = [...(await this.deps.store.listUserMedals(input.userId))];
    const existingIdx = existing.findIndex((r) => r.medalId === input.medalId);
    const prev = existingIdx >= 0 ? existing[existingIdx] : undefined;
    if (prev && isRecordActive(prev, now)) {
      return { granted: false, record: prev, medal };
    }

    const expiresAt =
      medal.expirationDays !== null && medal.expirationDays > 0
        ? new Date(now.getTime() + medal.expirationDays * 86_400_000).toISOString()
        : null;

    const record: UserMedalRecord = {
      userId: input.userId,
      medalId: medal.id,
      grantedAt: now.toISOString(),
      expiresAt,
      grantedBy: input.grantedBy,
      reason: input.reason ?? null,
    };

    if (existingIdx >= 0) {
      existing[existingIdx] = record;
    } else {
      existing.push(record);
    }
    await this.deps.store.saveUserMedals(input.userId, existing);
    await this.deps.events.emit('medals.granted', {
      userId: input.userId,
      medalId: medal.id,
      grantedBy: input.grantedBy,
    });
    return { granted: true, record, medal };
  }

  async revokeMedal(userId: number, medalId: string, revokedBy: number): Promise<boolean> {
    const existing = [...(await this.deps.store.listUserMedals(userId))];
    const next = existing.filter((r) => r.medalId !== medalId);
    if (next.length === existing.length) {
      return false;
    }
    await this.deps.store.saveUserMedals(userId, next);
    await this.deps.events.emit('medals.revoked', { userId, medalId, revokedBy });
    return true;
  }

  async applyForMedal(input: ApplyMedalInput): Promise<{
    readonly status: 'granted' | 'pending';
    readonly application: MedalApplicationRecord | null;
    readonly medal: MedalDefinition;
  }> {
    const now = input.now ?? new Date();
    const medal = await this.deps.store.getMedal(input.medalId);
    if (!medal || !medal.isActive) {
      throw new MoiradiError('MEDAL_NOT_FOUND', `Medal "${input.medalId}" is not available.`, 404);
    }
    if (medal.acquisitionType !== 'apply') {
      throw new MoiradiError(
        'MEDAL_NOT_APPLICABLE',
        `Medal "${medal.name}" cannot be applied for directly.`,
        400,
      );
    }

    const owned = await this.getUserMedals(input.userId, now);
    if (owned.some((m) => m.medalId === medal.id)) {
      throw new MoiradiError('MEDAL_ALREADY_OWNED', `You already hold "${medal.name}".`, 409);
    }

    if (medal.creditRequirement) {
      const creditService = this.deps.getCreditService?.() ?? null;
      if (creditService?.isEnabled()) {
        const balances = await creditService.getUserBalances(input.userId);
        const match = balances.find(
          (b) => b.currencyCode === medal.creditRequirement?.currencyCode,
        );
        const currentBalance = match?.balance ?? 0;
        if (currentBalance < medal.creditRequirement.minBalance) {
          throw new MoiradiError(
            'INSUFFICIENT_CREDITS',
            `Requires at least ${medal.creditRequirement.minBalance} ${medal.creditRequirement.currencyCode} (current: ${currentBalance}).`,
            400,
          );
        }
      }
    }

    if (medal.autoApprove) {
      await this.grantMedal({
        userId: input.userId,
        medalId: medal.id,
        grantedBy: null,
        reason: 'Auto-approved application',
        now,
      });
      return { status: 'granted', application: null, medal };
    }

    const apps = [...(await this.deps.store.listApplications())];
    const hasPending = apps.some(
      (a) => a.userId === input.userId && a.medalId === medal.id && a.status === 'pending',
    );
    if (hasPending) {
      throw new MoiradiError(
        'APPLICATION_ALREADY_PENDING',
        `You already have a pending application for "${medal.name}".`,
        409,
      );
    }

    const application: MedalApplicationRecord = {
      id: randomUUID(),
      userId: input.userId,
      medalId: medal.id,
      status: 'pending',
      note: (input.note ?? '').trim().slice(0, 500),
      createdAt: now.toISOString(),
      reviewedBy: null,
      reviewedAt: null,
    };
    apps.push(application);
    await this.deps.store.saveApplications(apps);
    await this.deps.events.emit('medals.applied', {
      applicationId: application.id,
      userId: input.userId,
      medalId: medal.id,
    });
    return { status: 'pending', application, medal };
  }

  async listApplications(
    options: {
      readonly status?: MedalApplicationStatus;
      readonly userId?: number;
    } = {},
  ): Promise<readonly MedalApplicationRecord[]> {
    const all = await this.deps.store.listApplications();
    return all.filter((a) => {
      if (options.status !== undefined && a.status !== options.status) return false;
      if (options.userId !== undefined && a.userId !== options.userId) return false;
      return true;
    });
  }

  async reviewApplication(input: ReviewApplicationInput): Promise<MedalApplicationRecord> {
    const now = input.now ?? new Date();
    const apps = [...(await this.deps.store.listApplications())];
    const idx = apps.findIndex((a) => a.id === input.applicationId);
    const existing = idx >= 0 ? apps[idx] : undefined;
    if (!existing) {
      throw new MoiradiError(
        'APPLICATION_NOT_FOUND',
        `Application "${input.applicationId}" not found.`,
        404,
      );
    }
    if (existing.status !== 'pending') {
      throw new MoiradiError(
        'APPLICATION_ALREADY_REVIEWED',
        `Application "${input.applicationId}" has already been ${existing.status}.`,
        409,
      );
    }

    const updated: MedalApplicationRecord = {
      ...existing,
      status: input.decision,
      reviewedBy: input.reviewerId,
      reviewedAt: now.toISOString(),
    };
    apps[idx] = updated;
    await this.deps.store.saveApplications(apps);

    if (input.decision === 'approved') {
      await this.grantMedal({
        userId: existing.userId,
        medalId: existing.medalId,
        grantedBy: input.reviewerId,
        reason: 'Application approved',
        now,
      });
    }
    return updated;
  }

  async handleEvent(eventName: string, userId: number): Promise<void> {
    try {
      const count = await this.deps.store.incrementUserEventCounter(userId, eventName);
      const medals = await this.deps.store.listMedals();
      for (const medal of medals) {
        if (
          !medal.isActive ||
          medal.acquisitionType !== 'auto' ||
          medal.autoRule?.kind !== 'event_count' ||
          medal.autoRule.event !== eventName ||
          count < medal.autoRule.minCount
        ) {
          continue;
        }
        await this.grantMedal({
          userId,
          medalId: medal.id,
          grantedBy: null,
          reason: `Reached ${count}× ${eventName}`,
        });
      }
    } catch (err) {
      this.deps.logger.warn('Event-count medal evaluation failed', {
        eventName,
        userId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async handleCreditBalanceChange(
    userId: number,
    currencyCode: string,
    balanceAfter: number,
  ): Promise<void> {
    try {
      const medals = await this.deps.store.listMedals();
      for (const medal of medals) {
        if (
          !medal.isActive ||
          medal.acquisitionType !== 'auto' ||
          medal.autoRule?.kind !== 'credit_balance' ||
          medal.autoRule.currencyCode !== currencyCode ||
          balanceAfter < medal.autoRule.minBalance
        ) {
          continue;
        }
        await this.grantMedal({
          userId,
          medalId: medal.id,
          grantedBy: null,
          reason: `Reached ${medal.autoRule.minBalance} ${currencyCode}`,
        });
      }
    } catch (err) {
      this.deps.logger.warn('Credit-threshold medal evaluation failed', {
        currencyCode,
        userId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
