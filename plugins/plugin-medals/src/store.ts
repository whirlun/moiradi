import type { PluginStorageView } from '@moiradi/plugin-sdk';
import type { SlotTone } from '@moiradi/shared';

export type MedalAcquisitionType = 'auto' | 'apply' | 'admin_only';
export type MedalApplicationStatus = 'pending' | 'approved' | 'rejected';

export type MedalAutoRule =
  | {
      readonly kind: 'event_count';
      readonly event: string;
      readonly minCount: number;
    }
  | {
      readonly kind: 'credit_balance';
      readonly currencyCode: string;
      readonly minBalance: number;
    };

export interface MedalCreditRequirement {
  readonly currencyCode: string;
  readonly minBalance: number;
}

export interface MedalDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly icon: string;
  readonly tone: SlotTone;
  readonly acquisitionType: MedalAcquisitionType;
  readonly autoRule: MedalAutoRule | null;
  readonly creditRequirement: MedalCreditRequirement | null;
  readonly autoApprove: boolean;
  readonly expirationDays: number | null;
  readonly isActive: boolean;
  readonly createdAt: string;
}

export interface UserMedalRecord {
  readonly userId: number;
  readonly medalId: string;
  readonly grantedAt: string;
  readonly expiresAt: string | null;
  readonly grantedBy: number | null;
  readonly reason: string | null;
}

export interface MedalApplicationRecord {
  readonly id: string;
  readonly userId: number;
  readonly medalId: string;
  readonly status: MedalApplicationStatus;
  readonly note: string;
  readonly createdAt: string;
  readonly reviewedBy: number | null;
  readonly reviewedAt: string | null;
}

export interface MedalsStore {
  listMedals(): Promise<readonly MedalDefinition[]>;
  getMedal(medalId: string): Promise<MedalDefinition | null>;
  saveMedal(medal: MedalDefinition): Promise<void>;
  deleteMedal(medalId: string): Promise<boolean>;

  listUserMedals(userId: number): Promise<readonly UserMedalRecord[]>;
  saveUserMedals(userId: number, records: readonly UserMedalRecord[]): Promise<void>;

  incrementUserEventCounter(userId: number, event: string): Promise<number>;
  getUserEventCounters(userId: number): Promise<Readonly<Record<string, number>>>;

  listApplications(): Promise<readonly MedalApplicationRecord[]>;
  saveApplications(records: readonly MedalApplicationRecord[]): Promise<void>;
}

const CATALOG_KEY = 'catalog';
const APPLICATIONS_KEY = 'applications';
const USER_MEDALS_PREFIX = 'user-medals:';
const USER_COUNTERS_PREFIX = 'user-counters:';

export class PluginStorageMedalsStore implements MedalsStore {
  constructor(private readonly storage: PluginStorageView) {}

  async listMedals(): Promise<readonly MedalDefinition[]> {
    const raw = await this.storage.get<MedalDefinition[]>(CATALOG_KEY);
    return Array.isArray(raw) ? raw : [];
  }

  async getMedal(medalId: string): Promise<MedalDefinition | null> {
    const all = await this.listMedals();
    return all.find((m) => m.id === medalId) ?? null;
  }

  async saveMedal(medal: MedalDefinition): Promise<void> {
    const all = [...(await this.listMedals())];
    const idx = all.findIndex((m) => m.id === medal.id);
    if (idx === -1) {
      all.push(medal);
    } else {
      all[idx] = medal;
    }
    await this.storage.set(CATALOG_KEY, all);
  }

  async deleteMedal(medalId: string): Promise<boolean> {
    const all = [...(await this.listMedals())];
    const next = all.filter((m) => m.id !== medalId);
    if (next.length === all.length) {
      return false;
    }
    await this.storage.set(CATALOG_KEY, next);
    return true;
  }

  async listUserMedals(userId: number): Promise<readonly UserMedalRecord[]> {
    const raw = await this.storage.get<UserMedalRecord[]>(`${USER_MEDALS_PREFIX}${userId}`);
    return Array.isArray(raw) ? raw : [];
  }

  async saveUserMedals(userId: number, records: readonly UserMedalRecord[]): Promise<void> {
    await this.storage.set(`${USER_MEDALS_PREFIX}${userId}`, [...records]);
  }

  async getUserEventCounters(userId: number): Promise<Readonly<Record<string, number>>> {
    const raw = await this.storage.get<Record<string, number>>(`${USER_COUNTERS_PREFIX}${userId}`);
    return raw && typeof raw === 'object' ? raw : {};
  }

  async incrementUserEventCounter(userId: number, event: string): Promise<number> {
    const current = await this.getUserEventCounters(userId);
    const nextCount = (current[event] ?? 0) + 1;
    await this.storage.set(`${USER_COUNTERS_PREFIX}${userId}`, {
      ...current,
      [event]: nextCount,
    });
    return nextCount;
  }

  async listApplications(): Promise<readonly MedalApplicationRecord[]> {
    const raw = await this.storage.get<MedalApplicationRecord[]>(APPLICATIONS_KEY);
    return Array.isArray(raw) ? raw : [];
  }

  async saveApplications(records: readonly MedalApplicationRecord[]): Promise<void> {
    await this.storage.set(APPLICATIONS_KEY, [...records]);
  }
}
