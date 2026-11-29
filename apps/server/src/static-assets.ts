import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';

export interface StaticAssetsOptions {
  /** Root directory containing built theme packs (`<themesRootDir>/<themeId>/dist/...`). */
  readonly themesRootDir?: string;
  /** Root directory containing built `@moiradi/web` bundle (`apps/web/dist`). */
  readonly webDistDir?: string;
  /** Root directory containing shared ESM vendor files (`/assets/vendor/*`). */
  readonly vendorDir?: string;
}

const SAFE_THEME_ID_RE = /^[a-z0-9-]+$/;
const SAFE_HASH_RE = /^[a-f0-9]{8,64}$/i;

const MIME_BY_EXT = new Map<string, string>([
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.woff2', 'font/woff2'],
]);

/**
 * Validates a relative asset path and resolves it strictly inside `rootDir`.
 * Rejects `..`, `.`, backslashes, NUL bytes, leading slashes, and encoded traversal.
 */
export function resolveSafeAssetFile(rootDir: string, rawRelativePath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawRelativePath);
  } catch {
    return null;
  }

  if (
    !decoded ||
    decoded.length > 512 ||
    decoded.includes('\0') ||
    decoded.includes('\\') ||
    decoded.startsWith('/') ||
    decoded.endsWith('/')
  ) {
    return null;
  }

  const segments = decoded.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return null;
    }
  }

  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, decoded);
  if (!resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)) {
    return null;
  }
  return resolvedTarget;
}

async function serveFile(
  reply: FastifyReply,
  rootDir: string,
  relPath: string,
  immutable: boolean,
): Promise<FastifyReply> {
  const safePath = resolveSafeAssetFile(rootDir, relPath);
  if (!safePath) {
    return reply.code(400).send({ error: 'INVALID_ASSET_PATH' });
  }

  const ext = path.extname(safePath).toLowerCase();
  const contentType = MIME_BY_EXT.get(ext);
  if (!contentType) {
    return reply.code(404).send({ error: 'ASSET_NOT_FOUND' });
  }

  try {
    const data = await readFile(safePath);
    reply
      .header('Content-Type', contentType)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
    return reply.code(200).send(data);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return reply.code(404).send({ error: 'ASSET_NOT_FOUND' });
    }
    throw err;
  }
}

export function registerStaticAssetRoutes(
  app: FastifyInstance,
  options: StaticAssetsOptions,
): void {
  if (options.themesRootDir) {
    const themesRoot = options.themesRootDir;
    app.get<{ Params: { themeId: string; hash: string; '*': string } }>(
      '/themes/:themeId/:hash/*',
      async (request, reply) => {
        const { themeId, hash } = request.params;
        const assetRel = request.params['*'];
        if (!SAFE_THEME_ID_RE.test(themeId) || !SAFE_HASH_RE.test(hash)) {
          return reply.code(400).send({ error: 'INVALID_THEME_ASSET' });
        }
        const themeDir = path.resolve(themesRoot, themeId, 'dist');
        return serveFile(reply, themeDir, assetRel, true);
      },
    );
  }

  if (options.webDistDir) {
    const webDir = options.webDistDir;
    app.get<{ Params: { '*': string } }>('/assets/web/*', async (request, reply) => {
      const rel = request.params['*'];
      const isHashedChunk = rel.startsWith('chunks/');
      return serveFile(reply, webDir, rel, isHashedChunk);
    });
  }

  if (options.vendorDir) {
    const vendorDir = options.vendorDir;
    app.get<{ Params: { '*': string } }>('/assets/vendor/*', async (request, reply) => {
      return serveFile(reply, vendorDir, request.params['*'], true);
    });
  }
}
