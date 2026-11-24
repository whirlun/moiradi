import type { PluginLifecycleState, UserStatus } from '@moiradi/shared';

export interface UserRecord {
  readonly id: number;
  readonly username: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly status: UserStatus;
  readonly timezone: string;
  readonly locale: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
}

export interface RoleRecord {
  readonly id: number;
  readonly slug: string;
  readonly name: string;
  readonly priority: number;
  readonly isSystem: boolean;
}

export interface RoleAssignmentRecord {
  readonly id: number;
  readonly userId: number;
  readonly roleId: number;
  readonly scopeType: 'global' | 'forum' | 'plugin';
  readonly scopeId: string | null;
  readonly isPrimary: boolean;
  readonly expiresAt: Date | null;
}

export interface AuthPolicyRecord {
  readonly id: number;
  readonly name: string;
  readonly effect: 'allow' | 'deny';
  readonly subjectType: 'role' | 'user' | 'everyone';
  readonly subjectId: string | null;
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string | null;
  readonly conditionsJson: Record<string, unknown>;
  readonly priority: number;
  readonly isEnabled: boolean;
}

export interface CurrencyRecord {
  readonly id: number;
  readonly code: string;
  readonly name: string;
  readonly unit: string;
  readonly isEnabled: boolean;
  readonly legacySlot: number | null;
}

export interface UserRepository {
  findById(id: number): Promise<UserRecord | null>;
  findByUsername(username: string): Promise<UserRecord | null>;
  findByEmail(email: string): Promise<UserRecord | null>;
}

export interface AuthPolicyRepository {
  findRolesForUser(userId: number): Promise<readonly RoleAssignmentRecord[]>;
  findEnabledPoliciesForAction(
    action: string,
    resourceType: string,
    resourceId?: string,
  ): Promise<readonly AuthPolicyRecord[]>;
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
