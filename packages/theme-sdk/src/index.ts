import { ThemeEngineSchema } from '@moiradi/shared';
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

export interface ThemeComponentMap {
  readonly [key: string]: unknown;
}

export interface ThemeDefinition {
  readonly manifest: ThemeManifest;
  readonly layouts?: ThemeComponentMap;
  readonly pages?: ThemeComponentMap;
  readonly components?: ThemeComponentMap;
}

export function defineTheme(definition: ThemeDefinition): ThemeDefinition {
  ThemeManifestSchema.parse(definition.manifest);
  return definition;
}
