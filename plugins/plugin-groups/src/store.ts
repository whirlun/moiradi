import type { PluginStorageView } from '@moiradi/plugin-sdk';

export type GroupJoinPolicy = 'open' | 'approval' | 'invite_only';
export type GroupVisibility = 'public' | 'members_only';
export type GroupMemberRole = 'owner' | 'moderator' | 'member';
export type GroupRequestStatus = 'pending' | 'approved' | 'rejected';

export interface GroupRecord {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly icon: string;
  readonly ownerId: number;
  readonly joinPolicy: GroupJoinPolicy;
  readonly visibility: GroupVisibility;
  readonly maxMembers: number;
  readonly isActive: boolean;
  readonly createdAt: string;
}

export interface GroupMemberRecord {
  readonly groupId: string;
  readonly userId: number;
  readonly role: GroupMemberRole;
  readonly joinedAt: string;
}

export interface GroupJoinRequestRecord {
  readonly id: string;
  readonly groupId: string;
  readonly userId: number;
  readonly status: GroupRequestStatus;
  readonly note: string;
  readonly createdAt: string;
  readonly reviewedBy: number | null;
  readonly reviewedAt: string | null;
}

export interface GroupPostRecord {
  readonly id: string;
  readonly groupId: string;
  readonly authorId: number;
  readonly title: string;
  readonly body: string;
  readonly isPinned: boolean;
  readonly createdAt: string;
}

export interface GroupsStore {
  listGroups(): Promise<readonly GroupRecord[]>;
  getGroup(groupId: string): Promise<GroupRecord | null>;
  saveGroup(group: GroupRecord): Promise<void>;

  listMembers(groupId: string): Promise<readonly GroupMemberRecord[]>;
  saveMembers(groupId: string, members: readonly GroupMemberRecord[]): Promise<void>;

  listJoinRequests(): Promise<readonly GroupJoinRequestRecord[]>;
  saveJoinRequests(requests: readonly GroupJoinRequestRecord[]): Promise<void>;

  listPosts(groupId: string): Promise<readonly GroupPostRecord[]>;
  savePosts(groupId: string, posts: readonly GroupPostRecord[]): Promise<void>;
}

const GROUPS_KEY = 'groups';
const REQUESTS_KEY = 'join-requests';
const MEMBERS_PREFIX = 'members:';
const POSTS_PREFIX = 'posts:';

export class PluginStorageGroupsStore implements GroupsStore {
  constructor(private readonly storage: PluginStorageView) {}

  async listGroups(): Promise<readonly GroupRecord[]> {
    const raw = await this.storage.get<GroupRecord[]>(GROUPS_KEY);
    return Array.isArray(raw) ? raw : [];
  }

  async getGroup(groupId: string): Promise<GroupRecord | null> {
    const all = await this.listGroups();
    return all.find((g) => g.id === groupId) ?? null;
  }

  async saveGroup(group: GroupRecord): Promise<void> {
    const all = [...(await this.listGroups())];
    const idx = all.findIndex((g) => g.id === group.id);
    if (idx === -1) {
      all.push(group);
    } else {
      all[idx] = group;
    }
    await this.storage.set(GROUPS_KEY, all);
  }

  async listMembers(groupId: string): Promise<readonly GroupMemberRecord[]> {
    const raw = await this.storage.get<GroupMemberRecord[]>(`${MEMBERS_PREFIX}${groupId}`);
    return Array.isArray(raw) ? raw : [];
  }

  async saveMembers(groupId: string, members: readonly GroupMemberRecord[]): Promise<void> {
    await this.storage.set(`${MEMBERS_PREFIX}${groupId}`, [...members]);
  }

  async listJoinRequests(): Promise<readonly GroupJoinRequestRecord[]> {
    const raw = await this.storage.get<GroupJoinRequestRecord[]>(REQUESTS_KEY);
    return Array.isArray(raw) ? raw : [];
  }

  async saveJoinRequests(requests: readonly GroupJoinRequestRecord[]): Promise<void> {
    await this.storage.set(REQUESTS_KEY, [...requests]);
  }

  async listPosts(groupId: string): Promise<readonly GroupPostRecord[]> {
    const raw = await this.storage.get<GroupPostRecord[]>(`${POSTS_PREFIX}${groupId}`);
    return Array.isArray(raw) ? raw : [];
  }

  async savePosts(groupId: string, posts: readonly GroupPostRecord[]): Promise<void> {
    await this.storage.set(`${POSTS_PREFIX}${groupId}`, [...posts]);
  }
}
