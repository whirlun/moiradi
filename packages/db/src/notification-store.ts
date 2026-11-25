import type { DbHandle } from './client.js';
import { createMysqlNotificationStore } from './dialects/mysql/notification-store.js';
import { createPostgresNotificationStore } from './dialects/postgres/notification-store.js';
import type { PaginatedResult } from './forum-store.js';

export interface NotificationRecord {
  readonly id: number;
  readonly userId: number;
  readonly type: string;
  readonly category: string;
  readonly actorUserId: number | null;
  readonly title: string;
  readonly body: string;
  readonly payloadJson: Record<string, unknown>;
  readonly readAt: Date | null;
  readonly createdAt: Date;
}

export interface CreateNotificationInput {
  readonly userId: number;
  readonly type: string;
  readonly category?: string;
  readonly actorUserId?: number | null;
  readonly title?: string;
  readonly body: string;
  readonly payloadJson?: Record<string, unknown>;
  readonly createdAt: Date;
}

export interface ListNotificationsOptions {
  readonly userId: number;
  readonly unreadOnly?: boolean;
  readonly category?: string;
  readonly page?: number;
  readonly pageSize?: number;
}

export interface NotificationStore {
  create(input: CreateNotificationInput): Promise<NotificationRecord>;
  listForUser(options: ListNotificationsOptions): Promise<PaginatedResult<NotificationRecord>>;
  countUnread(userId: number): Promise<number>;
  markRead(userId: number, notificationId: number, readAt: Date): Promise<boolean>;
  markAllRead(userId: number, readAt: Date): Promise<number>;
}

export function createNotificationStore(handle: DbHandle): NotificationStore {
  switch (handle.dialect) {
    case 'mysql':
      return createMysqlNotificationStore(handle.db);
    case 'postgres':
      return createPostgresNotificationStore(handle.db);
  }
}
