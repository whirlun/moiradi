import { definePlugin } from '@moiradi/plugin-sdk';
import { describe, expect, it } from 'vitest';
import { createServer } from './index.js';

describe('Unified Ring-1 & Ring-2 ctx.routes HTTP dispatcher (Unit 6.1)', () => {
  it('mounts Ring-1 canonical /api/v1/* routes, respects literal-over-param precedence, and streams binary rawBody responses', async () => {
    const sampleBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    const coreDemoPlugin = definePlugin({
      manifest: {
        id: '@moiradi/core-demo-routes',
        name: 'Core Demo Routes',
        version: '0.1.0',
        routeScope: 'core',
      },
      register(ctx) {
        ctx.routes.get('/demo-items/:id', (req) => {
          const { id } = req.params;
          return { status: 200, body: { kind: 'param', id, ip: req.ip } };
        });
        ctx.routes.get('/demo-items/featured', () => ({
          status: 200,
          body: { kind: 'literal' },
        }));
        ctx.routes.get('/demo-files/:id/download', () => ({
          status: 200,
          contentType: 'image/png',
          headers: {
            'content-disposition': 'attachment; filename="demo.png"',
            'cache-control': 'private, max-age=60',
          },
          rawBody: sampleBytes,
        }));
      },
    });

    const { app } = await createServer({
      renderMode: 'all-native',
      extraCorePlugins: [coreDemoPlugin],
    });

    try {
      // Canonical /api/v1/* literal route beats :id param
      const litRes = await app.inject({ method: 'GET', url: '/api/v1/demo-items/featured' });
      expect(litRes.statusCode).toBe(200);
      expect(litRes.json()).toEqual({ kind: 'literal' });

      // Parameterized route captures :id and populates req.ip
      const paramRes = await app.inject({ method: 'GET', url: '/api/v1/demo-items/77' });
      expect(paramRes.statusCode).toBe(200);
      expect(paramRes.json()).toMatchObject({ kind: 'param', id: '77' });
      expect(typeof (paramRes.json() as { ip?: string }).ip).toBe('string');

      // Binary rawBody delivery with exact bytes, content-type, and headers
      const binRes = await app.inject({ method: 'GET', url: '/api/v1/demo-files/1/download' });
      expect(binRes.statusCode).toBe(200);
      expect(binRes.headers['content-type']).toContain('image/png');
      expect(binRes.headers['content-disposition']).toBe('attachment; filename="demo.png"');
      expect(binRes.headers['cache-control']).toBe('private, max-age=60');
      expect(new Uint8Array(binRes.rawPayload)).toEqual(sampleBytes);
    } finally {
      await app.close();
    }
  });
});
