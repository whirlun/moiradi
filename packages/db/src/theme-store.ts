import type { RenderMode, ThemeEngine } from '@moiradi/shared';
import type { DbHandle } from './client.js';
import { createMysqlThemeStore } from './dialects/mysql/theme-store.js';
import { createPostgresThemeStore } from './dialects/postgres/theme-store.js';

export type ThemeStatus = 'staged' | 'active' | 'disabled';
export type UserRenderModePreference = 'site-default' | RenderMode;

export interface ThemeRecord {
  readonly id: string;
  readonly engine: ThemeEngine;
  readonly status: ThemeStatus;
  readonly name: string;
  readonly version: string;
  readonly contentHash: string | null;
  readonly author: string;
  readonly supportsDesktop: boolean;
  readonly supportsMobile: boolean;
  readonly colorSchemes: readonly Record<string, unknown>[];
  readonly metadataJson: Record<string, unknown>;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface UpsertThemeInput {
  readonly id: string;
  readonly engine: ThemeEngine;
  readonly status?: ThemeStatus;
  readonly name: string;
  readonly version: string;
  readonly contentHash?: string | null;
  readonly author?: string;
  readonly supportsDesktop?: boolean;
  readonly supportsMobile?: boolean;
  readonly colorSchemes?: readonly Record<string, unknown>[];
  readonly metadataJson?: Record<string, unknown>;
  readonly now: Date;
}

export interface UserAppearancePreferences {
  readonly userId: number;
  readonly desktopThemeId: string | null;
  readonly mobileThemeId: string | null;
  readonly colorScheme: string | null;
  readonly renderMode: UserRenderModePreference;
}

export interface ThemeStore {
  listThemes(engine?: ThemeEngine): Promise<readonly ThemeRecord[]>;
  findThemeById(id: string): Promise<ThemeRecord | null>;
  upsertTheme(input: UpsertThemeInput): Promise<ThemeRecord>;
  setThemeStatus(id: string, status: ThemeStatus, updatedAt: Date): Promise<boolean>;
  getUserAppearance(userId: number): Promise<UserAppearancePreferences | null>;
  upsertUserAppearance(prefs: UserAppearancePreferences): Promise<UserAppearancePreferences>;
}

export function createThemeStore(handle: DbHandle): ThemeStore {
  switch (handle.dialect) {
    case 'mysql':
      return createMysqlThemeStore(handle.db);
    case 'postgres':
      return createPostgresThemeStore(handle.db);
  }
}
