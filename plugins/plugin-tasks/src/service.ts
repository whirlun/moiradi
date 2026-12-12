import type { EventRegistryView, PluginLogger } from '@moiradi/plugin-sdk';
import { MoiradiError } from '@moiradi/shared';
import type {
  TaskDefinition,
  TaskPeriod,
  TaskReward,
  TaskTrigger,
  TasksStore,
  UserTaskProgressRecord,
} from './store.js';

export interface CreditRewardPort {
  isEnabled(): boolean;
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

export interface MedalRewardPort {
  grantMedal(input: {
    readonly userId: number;
    readonly medalId: string;
    readonly grantedBy: number | null;
    readonly reason?: string | null;
  }): Promise<unknown>;
}

export interface CreateTaskInput {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly period?: TaskPeriod;
  readonly autoAccept?: boolean;
  readonly trigger?: TaskTrigger;
  readonly reward?: TaskReward;
  readonly isActive?: boolean;
}

export interface UpdateTaskInput {
  readonly title?: string;
  readonly description?: string;
  readonly period?: TaskPeriod;
  readonly autoAccept?: boolean;
  readonly trigger?: TaskTrigger;
  readonly reward?: TaskReward;
  readonly isActive?: boolean;
}

export interface TaskCatalogItemView extends TaskDefinition {
  readonly periodKey: string;
  readonly userProgress: UserTaskProgressRecord | null;
}

export const DEFAULT_TASKS: readonly Omit<TaskDefinition, 'createdAt'>[] = [
  {
    id: 'first-post-quest',
    title: 'Publish Your First Discussion',
    description: 'Start a new thread in any forum to earn a welcome bonus.',
    period: 'once',
    autoAccept: true,
    trigger: { kind: 'event_count', event: 'forum.thread.created', targetCount: 1 },
    reward: { kind: 'credits', currencyCode: 'points', amount: 20 },
    isActive: true,
  },
  {
    id: 'daily-replier',
    title: 'Daily Conversation Starter',
    description: 'Post 3 replies today to claim a daily participation reward.',
    period: 'daily',
    autoAccept: true,
    trigger: { kind: 'event_count', event: 'forum.post.created', targetCount: 3 },
    reward: { kind: 'credits', currencyCode: 'points', amount: 10 },
    isActive: true,
  },
];

export function computePeriodKey(period: TaskPeriod, now: Date): string {
  if (period === 'once') {
    return 'once';
  }
  const yyyy = now.getUTCFullYear();
  if (period === 'daily') {
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(now.getUTCDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  // ISO-8601 week key (YYYY-Www)
  const date = new Date(Date.UTC(yyyy, now.getUTCMonth(), now.getUTCDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export class TasksService {
  constructor(
    private readonly deps: {
      readonly store: TasksStore;
      readonly events: EventRegistryView;
      readonly logger: PluginLogger;
      readonly getCreditService?: () => CreditRewardPort | null;
      readonly getMedalsService?: () => MedalRewardPort | null;
      readonly onEnsureEventSubscribed?: (eventName: string) => void;
    },
  ) {}

  private ensureTriggerSubscribed(trigger: TaskTrigger): void {
    if (trigger.kind === 'event_count') {
      this.deps.onEnsureEventSubscribed?.(trigger.event);
    }
  }

  async syncEventSubscriptions(): Promise<void> {
    const all = await this.deps.store.listTasks();
    for (const task of all) {
      if (task.isActive) {
        this.ensureTriggerSubscribed(task.trigger);
      }
    }
  }

  async seedDefaultsIfEmpty(now = new Date()): Promise<void> {
    const existing = await this.deps.store.listTasks();
    if (existing.length > 0) {
      return;
    }
    const createdAt = now.toISOString();
    for (const def of DEFAULT_TASKS) {
      await this.deps.store.saveTask({ ...def, createdAt });
      this.ensureTriggerSubscribed(def.trigger);
    }
  }

  async listTasks(
    options: { readonly includeInactive?: boolean } = {},
  ): Promise<readonly TaskDefinition[]> {
    const all = await this.deps.store.listTasks();
    return options.includeInactive ? all : all.filter((t) => t.isActive);
  }

  async listCatalogForUser(
    userId: number | null,
    now = new Date(),
  ): Promise<readonly TaskCatalogItemView[]> {
    const tasks = await this.listTasks({ includeInactive: false });
    const progressRecords = userId !== null ? await this.deps.store.listUserProgress(userId) : [];

    return tasks.map((task) => {
      const periodKey = computePeriodKey(task.period, now);
      const userProgress =
        progressRecords.find((r) => r.taskId === task.id && r.periodKey === periodKey) ?? null;
      return { ...task, periodKey, userProgress };
    });
  }

  async createTask(input: CreateTaskInput, now = new Date()): Promise<TaskDefinition> {
    const existing = await this.deps.store.getTask(input.id);
    if (existing) {
      throw new MoiradiError('TASK_ALREADY_EXISTS', `Task "${input.id}" already exists.`, 409);
    }
    const task: TaskDefinition = {
      id: input.id,
      title: input.title,
      description: input.description,
      period: input.period ?? 'once',
      autoAccept: input.autoAccept ?? true,
      trigger: input.trigger ?? { kind: 'manual' },
      reward: input.reward ?? { kind: 'none' },
      isActive: input.isActive ?? true,
      createdAt: now.toISOString(),
    };
    await this.deps.store.saveTask(task);
    if (task.isActive) {
      this.ensureTriggerSubscribed(task.trigger);
    }
    return task;
  }

  async updateTask(taskId: string, patch: UpdateTaskInput): Promise<TaskDefinition> {
    const existing = await this.deps.store.getTask(taskId);
    if (!existing) {
      throw new MoiradiError('TASK_NOT_FOUND', `Task "${taskId}" not found.`, 404);
    }
    const updated: TaskDefinition = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.period !== undefined ? { period: patch.period } : {}),
      ...(patch.autoAccept !== undefined ? { autoAccept: patch.autoAccept } : {}),
      ...(patch.trigger !== undefined ? { trigger: patch.trigger } : {}),
      ...(patch.reward !== undefined ? { reward: patch.reward } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
    };
    await this.deps.store.saveTask(updated);
    if (updated.isActive) {
      this.ensureTriggerSubscribed(updated.trigger);
    }
    return updated;
  }

  async deleteTask(taskId: string): Promise<boolean> {
    return this.deps.store.deleteTask(taskId);
  }

  async acceptTask(input: {
    readonly userId: number;
    readonly taskId: string;
    readonly now?: Date;
  }): Promise<{ readonly task: TaskDefinition; readonly record: UserTaskProgressRecord }> {
    const now = input.now ?? new Date();
    const task = await this.deps.store.getTask(input.taskId);
    if (!task || !task.isActive) {
      throw new MoiradiError('TASK_NOT_FOUND', `Task "${input.taskId}" is not available.`, 404);
    }

    const periodKey = computePeriodKey(task.period, now);
    const records = [...(await this.deps.store.listUserProgress(input.userId))];
    const existing = records.find((r) => r.taskId === task.id && r.periodKey === periodKey);
    if (existing) {
      if (existing.status === 'claimed') {
        throw new MoiradiError(
          'TASK_ALREADY_CLAIMED',
          `You have already completed and claimed "${task.title}" for this period.`,
          409,
        );
      }
      throw new MoiradiError(
        'TASK_ALREADY_ACCEPTED',
        `You have already accepted "${task.title}".`,
        409,
      );
    }

    const isManual = task.trigger.kind === 'manual';
    const target = task.trigger.kind === 'event_count' ? task.trigger.targetCount : 1;
    const nowIso = now.toISOString();
    const record: UserTaskProgressRecord = {
      taskId: task.id,
      userId: input.userId,
      periodKey,
      status: isManual ? 'completed' : 'in_progress',
      progress: isManual ? target : 0,
      target,
      acceptedAt: nowIso,
      completedAt: isManual ? nowIso : null,
      claimedAt: null,
    };
    records.push(record);
    await this.deps.store.saveUserProgress(input.userId, records);
    return { task, record };
  }

  async claimReward(input: {
    readonly userId: number;
    readonly taskId: string;
    readonly now?: Date;
  }): Promise<{
    readonly task: TaskDefinition;
    readonly record: UserTaskProgressRecord;
    readonly rewardApplied: boolean;
  }> {
    const now = input.now ?? new Date();
    const task = await this.deps.store.getTask(input.taskId);
    if (!task) {
      throw new MoiradiError('TASK_NOT_FOUND', `Task "${input.taskId}" not found.`, 404);
    }

    const periodKey = computePeriodKey(task.period, now);
    const records = [...(await this.deps.store.listUserProgress(input.userId))];
    const idx = records.findIndex((r) => r.taskId === task.id && r.periodKey === periodKey);
    const existing = idx >= 0 ? records[idx] : undefined;

    if (!existing) {
      throw new MoiradiError(
        'TASK_NOT_COMPLETED',
        `Complete "${task.title}" before claiming its reward.`,
        400,
      );
    }
    if (existing.status === 'claimed') {
      throw new MoiradiError(
        'TASK_ALREADY_CLAIMED',
        `Reward for "${task.title}" has already been claimed.`,
        409,
      );
    }
    if (existing.status !== 'completed') {
      throw new MoiradiError(
        'TASK_NOT_COMPLETED',
        `Task "${task.title}" is ${existing.progress}/${existing.target} complete.`,
        400,
      );
    }

    // Mark claimed before dispatching side-effects to prevent double-claim races
    const updated: UserTaskProgressRecord = {
      ...existing,
      status: 'claimed',
      claimedAt: now.toISOString(),
    };
    records[idx] = updated;
    await this.deps.store.saveUserProgress(input.userId, records);

    let rewardApplied = false;
    if (task.reward.kind === 'credits') {
      const creditService = this.deps.getCreditService?.() ?? null;
      if (creditService?.isEnabled()) {
        try {
          await creditService.adjustBalance({
            userId: input.userId,
            currencyCode: task.reward.currencyCode,
            delta: task.reward.amount,
            operation: 'task_reward',
            referenceType: 'task',
            referenceId: `${task.id}:${periodKey}`,
            reason: `Task reward: ${task.title}`,
          });
          rewardApplied = true;
        } catch (err) {
          this.deps.logger.warn('Task credit reward failed', {
            taskId: task.id,
            userId: input.userId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } else if (task.reward.kind === 'medal') {
      const medalsService = this.deps.getMedalsService?.() ?? null;
      if (medalsService) {
        try {
          await medalsService.grantMedal({
            userId: input.userId,
            medalId: task.reward.medalId,
            grantedBy: null,
            reason: `Task reward: ${task.title}`,
          });
          rewardApplied = true;
        } catch (err) {
          this.deps.logger.warn('Task medal reward failed', {
            taskId: task.id,
            userId: input.userId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } else {
      rewardApplied = true;
    }

    await this.deps.events.emit('tasks.claimed', {
      userId: input.userId,
      taskId: task.id,
      periodKey,
      reward: task.reward,
    });

    return { task, record: updated, rewardApplied };
  }

  async handleEvent(eventName: string, userId: number, now = new Date()): Promise<void> {
    try {
      const tasks = await this.listTasks({ includeInactive: false });
      const matching = tasks.filter(
        (t) => t.trigger.kind === 'event_count' && t.trigger.event === eventName,
      );
      if (matching.length === 0) {
        return;
      }

      const records = [...(await this.deps.store.listUserProgress(userId))];
      let dirty = false;
      const nowIso = now.toISOString();

      for (const task of matching) {
        if (task.trigger.kind !== 'event_count') continue;
        const periodKey = computePeriodKey(task.period, now);
        const idx = records.findIndex((r) => r.taskId === task.id && r.periodKey === periodKey);
        const existing = idx >= 0 ? records[idx] : undefined;

        if (!existing) {
          if (!task.autoAccept) {
            continue;
          }
          const target = task.trigger.targetCount;
          const progress = Math.min(target, 1);
          const completed = progress >= target;
          records.push({
            taskId: task.id,
            userId,
            periodKey,
            status: completed ? 'completed' : 'in_progress',
            progress,
            target,
            acceptedAt: nowIso,
            completedAt: completed ? nowIso : null,
            claimedAt: null,
          });
          dirty = true;
          continue;
        }

        if (existing.status !== 'in_progress') {
          continue;
        }

        const nextProgress = Math.min(existing.target, existing.progress + 1);
        const completed = nextProgress >= existing.target;
        records[idx] = {
          ...existing,
          progress: nextProgress,
          status: completed ? 'completed' : 'in_progress',
          completedAt: completed ? nowIso : null,
        };
        dirty = true;
      }

      if (dirty) {
        await this.deps.store.saveUserProgress(userId, records);
      }
    } catch (err) {
      this.deps.logger.warn('Task event progress update failed', {
        eventName,
        userId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
