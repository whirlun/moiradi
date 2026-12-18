import { asc, eq } from 'drizzle-orm';
import type { ThemeRecord, ThemeStore, UserAppearancePreferences } from '../../theme-store.js';
import type { MysqlMoiradiDb } from './client.js';
import { mrThemes, mrUserPreferences } from './schema/ring0.js';

export function createMysqlThemeStore(db: MysqlMoiradiDb): ThemeStore {
  return {
    async listThemes(engine) {
      const rows = engine
        ? await db
            .select()
            .from(mrThemes)
            .where(eq(mrThemes.engine, engine))
            .orderBy(asc(mrThemes.id))
        : await db.select().from(mrThemes).orderBy(asc(mrThemes.id));
      return rows;
    },

    async findThemeById(id) {
      const rows = await db.select().from(mrThemes).where(eq(mrThemes.id, id)).limit(1);
      return rows[0] ?? null;
    },

    async upsertTheme(input) {
      const status = input.status ?? 'staged';
      const contentHash = input.contentHash ?? null;
      const author = input.author ?? '';
      const supportsDesktop = input.supportsDesktop ?? true;
      const supportsMobile = input.supportsMobile ?? true;
      const colorSchemes = [...(input.colorSchemes ?? [])];
      const metadataJson = input.metadataJson ?? {};

      await db
        .insert(mrThemes)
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
        .onDuplicateKeyUpdate({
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
        });

      const found = await db.select().from(mrThemes).where(eq(mrThemes.id, input.id)).limit(1);
      if (found[0]) {
        return found[0];
      }
      const fallback: ThemeRecord = {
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
      };
      return fallback;
    },

    async setThemeStatus(id, status, updatedAt) {
      const res = await db.update(mrThemes).set({ status, updatedAt }).where(eq(mrThemes.id, id));
      return Number(res[0].affectedRows ?? 0) > 0;
    },

    async getUserAppearance(userId) {
      const rows = await db
        .select({
          userId: mrUserPreferences.userId,
          desktopThemeId: mrUserPreferences.desktopThemeId,
          mobileThemeId: mrUserPreferences.mobileThemeId,
          colorScheme: mrUserPreferences.colorScheme,
          renderMode: mrUserPreferences.renderMode,
        })
        .from(mrUserPreferences)
        .where(eq(mrUserPreferences.userId, userId))
        .limit(1);
      return rows[0] ?? null;
    },

    async upsertUserAppearance(prefs): Promise<UserAppearancePreferences> {
      await db
        .insert(mrUserPreferences)
        .values({
          userId: prefs.userId,
          desktopThemeId: prefs.desktopThemeId,
          mobileThemeId: prefs.mobileThemeId,
          colorScheme: prefs.colorScheme,
          renderMode: prefs.renderMode,
          notificationPrefs: {},
          privacyPrefs: {},
        })
        .onDuplicateKeyUpdate({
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
