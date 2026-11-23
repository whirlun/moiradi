# Moiradi

A fullstack TypeScript rewrite of Discuz! built on a **Pragmatic 3-Ring Microkernel Architecture** with:

- **Microkernel Core (`@moiradi/kernel`)**: Plugin lifecycle & dependency graph, transactional checkpoints & rollback, typed hooks/events/UI slots/routes, and Ring-0 Identity/Auth (OAuth2/OIDC, Passkeys, MFA, Argon2id) & RBAC.
- **Dual-UI & Unified Theme System (`@moiradi/theme-sdk`)**: Supports `all-native`, `all-classic`, and `hybrid` render modes with installable React TypeScript theme packs (zero-downtime hot loading + staged preview) alongside legacy Discuz! templates.
- **Removable PHP Compatibility Plugin (`@moiradi/plugin-php-compat`)**: Isolated PHP-FPM sidecar running legacy Discuz! plugins and templates against on-the-fly `pre_*` SQL `VIEW` projections of Moiradi's clean `mr_*` database tables.

See [DESIGN.md](./DESIGN.md) for the complete architecture and roadmap.

## Quick Start

```bash
# 1. Start local infrastructure (MySQL 8.4, Redis 7, PHP-FPM 8.3)
docker compose up -d

# 2. Install dependencies
pnpm install

# 3. Verify quality gates
pnpm typecheck && pnpm lint && pnpm test

# 4. Run development server
pnpm dev
```
