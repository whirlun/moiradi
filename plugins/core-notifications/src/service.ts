import type {
  ListNotificationsOptions,
  NotificationRecord,
  NotificationStore,
  PaginatedResult,
} from '@moiradi/db';
import type { EventRegistryView } from '@moiradi/plugin-sdk';

export interface SendNotificationRequest {
  readonly userId: number;
  readonly type: string;
  readonly category?: string;
  readonly actorUserId?: number | null;
  readonly title?: string;
  readonly body: string;
  readonly payloadJson?: Record<string, unknown>;
}

export interface NotificationServiceDeps {
  readonly store: NotificationStore;
  readonly events?: EventRegistryView;
  readonly clock?: () => Date;
}

export const NOTIFICATION_EVENTS = {
  CREATED: 'notifications.created',
} as const;

export function extractMentionedUsernames(content: string): readonly string[] {
  const regex = /(?:^|\s)@([a-zA-Z0-9_.-]{2,32})/g;
  const found = new Set<string>();
  for (;;) {
    const m = regex.exec(content);
    if (!m) break;
    if (m[1]) found.add(m[1]);
  }
  return [...found];
}

export class NotificationService {
  private readonly store: NotificationStore;
  private readonly events: EventRegistryView | undefined;
  private readonly clock: () => Date;

  constructor(deps: NotificationServiceDeps) {
    this.store = deps.store;
    this.events = deps.events;
    this.clock = deps.clock ?? (() => new Date());
  }

  async notify(req: SendNotificationRequest): Promise<NotificationRecord> {
    const record = await this.store.create({
      userId: req.userId,
      type: req.type,
      ...(req.category !== undefined ? { category: req.category } : {}),
      ...(req.actorUserId !== undefined ? { actorUserId: req.actorUserId } : {}),
      ...(req.title !== undefined ? { title: req.title } : {}),
      body: req.body,
      ...(req.payloadJson !== undefined ? { payloadJson: req.payloadJson } : {}),
      createdAt: this.clock(),
    });

    if (this.events) {
      await this.events.emit(NOTIFICATION_EVENTS.CREATED, { notification: record });
    }
    return record;
  }

  async listForUser(
    options: ListNotificationsOptions,
  ): Promise<PaginatedResult<NotificationRecord>> {
    return this.store.listForUser(options);
  }

  async countUnread(userId: number): Promise<number> {
    return this.store.countUnread(userId);
  }

  async markRead(userId: number, notificationId: number): Promise<boolean> {
    return this.store.markRead(userId, notificationId, this.clock());
  }

  async markAllRead(userId: number): Promise<number> {
    return this.store.markAllRead(userId, this.clock());
  }
}
