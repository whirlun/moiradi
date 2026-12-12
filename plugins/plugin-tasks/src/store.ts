import type { PluginStorageView } from '@moiradi/plugin-sdk';

export type TaskPeriod = 'once' | 'daily' | 'weekly';
export type UserTaskStatus = 'in_progress' | 'completed' | 'claimed';

export type TaskTrigger =
  | {
      readonly kind: 'event_count';
      readonly event: string;
      readonly targetCount: number;
    }
  | {
      readonly kind: 'manual';
    };

export type TaskReward =
  | {
      readonly kind: 'credits';
      readonly currencyCode: string;
      readonly amount: number;
    }
  | {
      readonly kind: 'medal';
      readonly medalId: string;
    }
  | {
      readonly kind: 'none';
    };

export interface TaskDefinition {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly period: TaskPeriod;
  readonly autoAccept: boolean;
  readonly trigger: TaskTrigger;
  readonly reward: TaskReward;
  readonly isActive: boolean;
  readonly createdAt: string;
}

export interface UserTaskProgressRecord {
  readonly taskId: string;
  readonly userId: number;
  readonly periodKey: string;
  readonly status: UserTaskStatus;
  readonly progress: number;
  readonly target: number;
  readonly acceptedAt: string;
  readonly completedAt: string | null;
  readonly claimedAt: string | null;
}

export interface TasksStore {
  listTasks(): Promise<readonly TaskDefinition[]>;
  getTask(taskId: string): Promise<TaskDefinition | null>;
  saveTask(task: TaskDefinition): Promise<void>;
  deleteTask(taskId: string): Promise<boolean>;

  listUserProgress(userId: number): Promise<readonly UserTaskProgressRecord[]>;
  saveUserProgress(userId: number, records: readonly UserTaskProgressRecord[]): Promise<void>;
}

const CATALOG_KEY = 'catalog';
const USER_PROGRESS_PREFIX = 'user-progress:';

export class PluginStorageTasksStore implements TasksStore {
  constructor(private readonly storage: PluginStorageView) {}

  async listTasks(): Promise<readonly TaskDefinition[]> {
    const raw = await this.storage.get<TaskDefinition[]>(CATALOG_KEY);
    return Array.isArray(raw) ? raw : [];
  }

  async getTask(taskId: string): Promise<TaskDefinition | null> {
    const all = await this.listTasks();
    return all.find((t) => t.id === taskId) ?? null;
  }

  async saveTask(task: TaskDefinition): Promise<void> {
    const all = [...(await this.listTasks())];
    const idx = all.findIndex((t) => t.id === task.id);
    if (idx === -1) {
      all.push(task);
    } else {
      all[idx] = task;
    }
    await this.storage.set(CATALOG_KEY, all);
  }

  async deleteTask(taskId: string): Promise<boolean> {
    const all = [...(await this.listTasks())];
    const next = all.filter((t) => t.id !== taskId);
    if (next.length === all.length) {
      return false;
    }
    await this.storage.set(CATALOG_KEY, next);
    return true;
  }

  async listUserProgress(userId: number): Promise<readonly UserTaskProgressRecord[]> {
    const raw = await this.storage.get<UserTaskProgressRecord[]>(
      `${USER_PROGRESS_PREFIX}${userId}`,
    );
    return Array.isArray(raw) ? raw : [];
  }

  async saveUserProgress(
    userId: number,
    records: readonly UserTaskProgressRecord[],
  ): Promise<void> {
    await this.storage.set(`${USER_PROGRESS_PREFIX}${userId}`, [...records]);
  }
}
