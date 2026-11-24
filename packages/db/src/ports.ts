import type { PluginLifecycleState, UserStatus } from '@moiradi/shared';

export interface UserRecord {
  readonly id: number;
  readonly username: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly status: UserStatus;
  readonly primaryGroupId: number;
  readonly extraGroupIds: readonly number[];
  readonly adminRole: number;
  readonly credits: number;
  readonly timezone: string;
  readonly locale: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface UserRepository {
  findById(id: number): Promise<UserRecord | null>;
  findByUsername(username: string): Promise<UserRecord | null>;
  findByEmail(email: string): Promise<UserRecord | null>;
}

export interface CheckpointRecord {
  readonly id: string;
  readonly reason: string;
  readonly actorUserId: number | null;
  readonly snapshotJson: Record<string, unknown>;
  readonly createdAt: Date;
}

export interface CheckpointRepository {
  save(checkpoint: CheckpointRecord): Promise<void>;
  findById(id: string): Promise<CheckpointRecord | null>;
  list(limit?: number): Promise<readonly CheckpointRecord[]>;
}

export interface PluginStateRecord {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly ring: number;
  readonly state: PluginLifecycleState;
  readonly settingsJson: Record<string, unknown>;
}

export interface PluginRegistryRepository {
  findAll(): Promise<readonly PluginStateRecord[]>;
  upsert(record: PluginStateRecord): Promise<void>;
}
