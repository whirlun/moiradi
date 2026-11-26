import { type ContentFormat, type RenderMode, ThemeEngineSchema } from '@moiradi/shared';
import { z } from 'zod';

export const ThemeColorSchemeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  previewColor: z.string().optional(),
  stylesheet: z.string().optional(),
});
export type ThemeColorScheme = z.infer<typeof ThemeColorSchemeSchema>;

export const ThemeManifestSchema = z.object({
  id: z
    .string()
    .min(1)
    .regex(/^[a-z0-9-]+$/, 'Theme ID must be lowercase alphanumeric with hyphens'),
  name: z.string().min(1),
  version: z.string().min(1),
  author: z.string().min(1),
  engine: ThemeEngineSchema,
  supportsDesktop: z.boolean().default(true),
  supportsMobile: z.boolean().default(true),
  colorSchemes: z.array(ThemeColorSchemeSchema).default([]),
});
export type ThemeManifest = z.infer<typeof ThemeManifestSchema>;

export type CoreThemeSlotName =
  | 'header.actions'
  | 'forum.top'
  | 'thread.above_posts'
  | 'thread.below_post'
  | 'composer.toolbar'
  | 'footer';

export type PluginThemeSlotName = `plugin:${string}:${string}`;
export type ThemeSlotName = CoreThemeSlotName | PluginThemeSlotName;

export function pluginSlotName(pluginId: string, slot: string): PluginThemeSlotName {
  return `plugin:${pluginId}:${slot}`;
}

export type ThemeRouteName =
  | 'home'
  | 'forum'
  | 'thread'
  | 'composer'
  | 'login'
  | 'notifications'
  | 'messages'
  | 'settings';

export interface ThemePackAssetManifest {
  readonly themeId: string;
  readonly contentHash: string;
  readonly entryUrl: string;
  readonly cssUrls: readonly string[];
}

export interface ThemeAuthView {
  readonly authenticated: boolean;
  readonly userId: number | null;
  readonly username: string | null;
  readonly displayName: string | null;
  readonly roleSlugs: readonly string[];
  readonly csrfToken: string;
}

export interface ThemeForumNode {
  readonly id: number;
  readonly parentId: number | null;
  readonly isCategory: boolean;
  readonly name: string;
  readonly slug: string;
  readonly description: string | null;
  readonly threadsCount: number;
  readonly postsCount: number;
  readonly todayPostsCount: number;
  readonly children: readonly ThemeForumNode[];
}

export interface ThemeThreadSummary {
  readonly id: number;
  readonly forumId: number;
  readonly authorId: number | null;
  readonly subject: string;
  readonly pinScope: 'none' | 'forum' | 'category' | 'global';
  readonly isFeatured: boolean;
  readonly isLocked: boolean;
  readonly viewsCount: number;
  readonly repliesCount: number;
  readonly lastPostAt: string;
}

export interface ThemeRenderedPost {
  readonly id: number;
  readonly threadId: number;
  readonly authorId: number | null;
  readonly isFirst: boolean;
  readonly position: number;
  readonly subject: string;
  readonly contentRaw: string;
  readonly contentFormat: ContentFormat;
  readonly html: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ThemeBootstrapData {
  readonly siteName: string;
  readonly renderMode: RenderMode;
  readonly activeThemeId: string;
  readonly colorScheme: string;
  readonly apiBaseUrl: string;
  readonly slots?: readonly ClientSlotRegistration[];
}

export interface ClientSlotRegistration {
  readonly pluginId: string;
  readonly slotName: ThemeSlotName;
  readonly kind: 'native-esm' | 'legacy-html';
  readonly moduleUrl?: string;
  readonly html?: string;
}

export interface ThemeComponentMap {
  readonly [key: string]: unknown;
}

export interface ThemeDefinition {
  readonly manifest: ThemeManifest;
  /** Optional parent theme ID (defaults to 'default-native'). */
  readonly extends?: string;
  readonly Layout?: unknown;
  readonly layouts?: ThemeComponentMap;
  readonly pages?: ThemeComponentMap;
  readonly components?: ThemeComponentMap;
}

export function defineTheme(definition: ThemeDefinition): ThemeDefinition {
  ThemeManifestSchema.parse(definition.manifest);
  return definition;
}
