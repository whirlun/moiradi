import type { DmStore } from '@moiradi/db';
import { definePlugin } from '@moiradi/plugin-sdk';
import { DmService } from './service.js';

export const DM_SERVICE_TOKEN = 'dm.service';
export const DM_STORE_TOKEN = 'db.dmStore';

export const coreDmPlugin = definePlugin({
  manifest: {
    id: '@moiradi/plugin-dm',
    name: 'Moiradi Direct Messages',
    version: '0.1.0',
    ring: 1,
  },

  boot(ctx) {
    if (!ctx.services.has(DM_STORE_TOKEN)) {
      ctx.logger.warn('DmStore not provided; skipping DmService registration');
      return;
    }

    const store = ctx.services.get<DmStore>(DM_STORE_TOKEN);
    const service = new DmService({ store, events: ctx.events });
    ctx.services.provide(DM_SERVICE_TOKEN, service);
    ctx.logger.info('Core DM plugin booted');
  },
});

export * from './service.js';
