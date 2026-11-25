import type { ThemeEngine } from '@moiradi/shared';
import { asc, eq } from 'drizzle-orm';
import type {
  ThemeRecord,
  ThemeStatus,
  ThemeStore,
  UserAppearancePreferences,
  UserRenderModePreference,
} from '../../theme-store.js';
import type { PostgresMoiradiDb } from './client.js';
import { pgMrThemes, pgMrUserPreferences } from './schema/ring0.js';

function toThemeRecord(row: typeof pgMrThemes.$inferSelect): ThemeRecord {
  return {
    ...row,
    engine: row.engine as ThemeEngine,
    status: row.status as ThemeStatus,
  };
}

export function createPostgresThemeStore(db: PostgresMoiradiDb): ThemeStore {
  return {
    async listThemes(engine) {
      const rows = engine
        ? await db
            .select()
            .from(pgMrThemes)
            .where(eq(pgMrThemes.engine, engine))
            .orderBy(asc(pgMrThemes.id))
        : await db.select().from(pgMrThemes).orderBy(asc(pgMrThemes.id));
      return rows.map(toThemeRecord);
    },

    async findThemeById(id) {
      const rows = await db.select().from(pgMrThemes).where(eq(pgMrThemes.id, id)).limit(1);
      return rows[0] ? toThemeRecord(rows[0]) : null;
    },

    async upsertTheme(input) {
      const status = input.status ?? 'staged';
      const contentHash = input.contentHash ?? null;
      const author = input.author ?? '';
      const supportsDesktop = input.supportsDesktop ?? true;
      const supportsMobile = input.supportsMobile ?? true;
      const colorSchemes = [...(input.colorSchemes ?? [])];
      const metadataJson = input.metadataJson ?? {};

      const [row] = await db
        .insert(pgMrThemes)
        .values({
          id: input.id,
          engine: input.engine,
          status,
          name: input.name,
          version: input.version,
          contentHash,
          author,
          supportsDesktop,
          supportsMobile,
          colorSchemes,
          metadataJson,
          createdAt: input.now,
          updatedAt: input.now,
        })
        .onConflictDoUpdate({
          target: pgMrThemes.id,
          set: {
            engine: input.engine,
            status,
            name: input.name,
            version: input.version,
            contentHash,
            author,
            supportsDesktop,
            supportsMobile,
            colorSchemes,
            metadataJson,
            updatedAt: input.now,
          },
        })
        .returning();

      if (!row) {
        throw new Error('Failed to upsert theme');
      }
      return toThemeRecord(row);
    },

    async setThemeStatus(id, status, updatedAt) {
      const updated = await db
        .update(pgMrThemes)
        .set({ status, updatedAt })
        .where(eq(pgMrThemes.id, id))
        .returning({ id: pgMrThemes.id });
      return updated.length > 0;
    },

    async getUserAppearance(userId) {
      const rows = await db
        .select({
          userId: pgMrUserPreferences.userId,
          desktopThemeId: pgMrUserPreferences.desktopThemeId,
          mobileThemeId: pgMrUserPreferences.mobileThemeId,
          colorScheme: pgMrUserPreferences.colorScheme,
          renderMode: pgMrUserPreferences.renderMode,
        })
        .from(pgMrUserPreferences)
        .where(eq(pgMrUserPreferences.userId, userId))
        .limit(1);
      const r = rows[0];
      if (!r) return null;
      return {
        ...r,
        renderMode: r.renderMode as UserRenderModePreference,
      };
    },

    async upsertUserAppearance(prefs): Promise<UserAppearancePreferences> {
      await db
        .insert(pgMrUserPreferences)
        .values({
          userId: prefs.userId,
          desktopThemeId: prefs.desktopThemeId,
          mobileThemeId: prefs.mobileThemeId,
          colorScheme: prefs.colorScheme,
          renderMode: prefs.renderMode,
        })
        .onConflictDoUpdate({
          target: pgMrUserPreferences.userId,
          set: {
            desktopThemeId: prefs.desktopThemeId,
            mobileThemeId: prefs.mobileThemeId,
            colorScheme: prefs.colorScheme,
            renderMode: prefs.renderMode,
          },
        });
      return prefs;
    },
  };
}
