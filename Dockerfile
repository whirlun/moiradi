# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.11.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/cli/package.json packages/cli/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/kernel/package.json packages/kernel/package.json
COPY packages/plugin-sdk/package.json packages/plugin-sdk/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/theme-sdk/package.json packages/theme-sdk/package.json
COPY plugins/core-admin/package.json plugins/core-admin/package.json
COPY plugins/core-attachments/package.json plugins/core-attachments/package.json
COPY plugins/core-credits/package.json plugins/core-credits/package.json
COPY plugins/core-dm/package.json plugins/core-dm/package.json
COPY plugins/core-forum/package.json plugins/core-forum/package.json
COPY plugins/core-notifications/package.json plugins/core-notifications/package.json
COPY plugins/core-php-compat/package.json plugins/core-php-compat/package.json
COPY plugins/core-search/package.json plugins/core-search/package.json
COPY plugins/plugin-checkin/package.json plugins/plugin-checkin/package.json
COPY plugins/plugin-groups/package.json plugins/plugin-groups/package.json
COPY plugins/plugin-medals/package.json plugins/plugin-medals/package.json
COPY plugins/plugin-oauth/package.json plugins/plugin-oauth/package.json
COPY plugins/plugin-polls/package.json plugins/plugin-polls/package.json
COPY plugins/plugin-tasks/package.json plugins/plugin-tasks/package.json
COPY themes/default-native/package.json themes/default-native/package.json
RUN pnpm install --frozen-lockfile

FROM deps AS builder
COPY apps apps
COPY packages packages
COPY plugins plugins
COPY themes themes
COPY scripts scripts
RUN pnpm build && pnpm build:vendor

FROM node:22-alpine AS runner
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV DATA_DIR=/data
WORKDIR /app

RUN addgroup -S moiradi && adduser -S moiradi -G moiradi \
  && mkdir -p /data/plugins /data/themes /data/attachments \
  && chown -R moiradi:moiradi /data

COPY --from=builder --chown=moiradi:moiradi /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder --chown=moiradi:moiradi /app/node_modules ./node_modules
COPY --from=builder --chown=moiradi:moiradi /app/packages ./packages
COPY --from=builder --chown=moiradi:moiradi /app/plugins ./plugins
COPY --from=builder --chown=moiradi:moiradi /app/themes ./themes
COPY --from=builder --chown=moiradi:moiradi /app/apps/server ./apps/server
COPY --from=builder --chown=moiradi:moiradi /app/apps/web/dist ./apps/web/dist
COPY --from=builder --chown=moiradi:moiradi /app/apps/web/dist-vendor ./apps/web/dist-vendor

USER moiradi
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/server/dist/index.js"]
