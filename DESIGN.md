# Moiradi — Fullstack TypeScript Rewrite of Discuz! (Design Document)

> **Project Name:** **Moiradi** (`@moiradi/*`)  
> **Status:** Draft Architecture & Implementation Plan  
> **Baseline:** Discuz! X3.5 (`20250901`, fixbug `35000000`) & live forum snapshot (`html/`)  
> **Goal:** Rewrite Discuz! into a clean, DRY, strictly-typed fullstack TypeScript platform built on a **Pragmatic 3-Ring Microkernel Architecture**, featuring a dual-UI theme system (Discuz-compatible + Native React TS themes), a first-class TypeScript Plugin SDK, a modernized UCenter-free Auth/SSO stack, and an isolated PHP Compatibility Host plugin for legacy Discuz! plugins and templates.

---

## 1. Executive Summary & Core Requirements

Discuz! X3.5 is a mature, feature-rich PHP forum suite (~290 database tables, 75+ modules, 12 entry scripts) with a deep ecosystem of legacy plugins and templates. A naive rewrite from scratch breaks existing data, themes, and third-party plugins, while keeping legacy PHP core code indefinitely stalls modernization.

**Moiradi** solves this through a **Pragmatic 3-Ring Microkernel + Sidecar Compatibility Plugin** architecture:

1. **Microkernel Core (`@moiradi/kernel`):** A minimal, strictly-typed TypeScript microkernel that manages plugin lifecycles, dependency graphs, fault isolation, transactional checkpoints/rollbacks, registries (routes, hooks, events, UI slots, crons), theming, and Ring-0 Identity/Auth & RBAC primitives. All forum features—and even the PHP Compatibility Host itself—are plugins built on `@moiradi/plugin-sdk`.
2. **Legacy Compatibility as a Removable Plugin (`@moiradi/plugin-php-compat`):** An isolated PHP-FPM sidecar runs legacy Discuz! templates (`.htm`/`.php` + DIY blocks + CSS `{VAR}` compilation) and legacy PHP plugins (`plugin_*` hooks, `plugin.php` pages, AdminCP plugin panels, special threads, legacy crons) against on-the-fly `pre_*` SQL `VIEW` projections of Moiradi's clean `mr_*` tables. Once legacy extensions are migrated, uninstalling `@moiradi/plugin-php-compat` cleanly removes all PHP and `pre_*` view dependencies.
3. **Dual-UI & User-Changeable Templates:** A unified Theme Registry manages both **Discuz! PHP themes** and **Native React TypeScript theme packs** (`@moiradi/theme-sdk`) with zero-downtime hot loading and staged admin preview. Users can switch themes seamlessly, and the server supports both Discuz-compatible routes (`/forum.php`, `/thread-123-1-1.html`) and modern native routes (`/f/:fid`, `/t/:tid`).
4. **First-Class Plugin API Parity (`@moiradi/plugin-sdk`):** Because Moiradi's own core features (`@moiradi/plugin-forum`, `@moiradi/plugin-credits`, `@moiradi/plugin-dm`, etc.) are built on `@moiradi/plugin-sdk`, third-party plugins enjoy the exact same typed APIs, protections, and lifecycle guarantees as core features.

---

## 2. Baseline Analysis: Discuz! X3.5 & Live Snapshot (`html/`)

### 2.1 Discuz! X3.5 Core Feature & Module Map

| Domain | Entry Point(s) | Submodules (`source/module/` & `source/include/`) | Key Subsystems |
|---|---|---|---|
| **Core BBS (`forum`)** | `forum.php` | 18 modules (`index`, `forumdisplay`, `viewthread`, `post`, `attachment`, `image`, `topicadmin`, `modcp`, `collection`, `guide`, `announcement`, `tag`, `trade`, `redirect`, `rss`, `ajax`, `misc`, `group`) | Special threads (`poll`, `trade`, `reward`, `activity`, `debate`, `rush`, `replycredit`), 17 topicadmin actions, 14 modcp panels, BBCode (`discuzcode`), sharded attachments (`0..9`) |
| **Auth & Identity (`member` + UCenter)** | `member.php`, `connect.php`, `api/uc.php` | 9 modules (`logging`, `register`, `lostpasswd`, `getpasswd`, `regverify`, `groupexpiry`, `switchstatus`, `connect*`) | `authcode()` cookies, `UC_STANDALONE` MySQL mode or RPC UCenter, usergroups + admingroups + per-forum/per-user overrides, `formhash` CSRF |
| **User Space & Social (`home`)** | `home.php` | 10 modules (`space`, `spacecp`, `follow`, `invite`, `magic`, `medal`, `task`, `editor`, `misc`, `rss`) + 19 space tabs & 37 spacecp handlers | Profiles, PMs (UCenter sharded `0..9`), notifications, friends/followers, blogs, albums, doings, shares, favorites, tasks, medals, magics, credits/payments |
| **Portal / CMS & DIY (`portal`)** | `portal.php` | 9 modules (`index`, `list`, `view`, `topic`, `block`, `comment`, `attachment`, `portalcp`, `rss`) | Articles, categories, topics, visual DIY layout engine (`<!--[diy=...]-->`, `common_block*`, `common_diy_data`) |
| **Interest Groups (`group`)** | `group.php`, `forum.php?mod=group` | 3 modules (`index`, `my`, `attentiongroup`) | Club/group creation, membership levels, group forums |
| **Search (`search`)** | `search.php` | 7 modules (`forum`, `portal`, `blog`, `album`, `group`, `collection`, `user`) | `common_searchindex` query cache, fulltext/LIKE search |
| **Utilities (`misc`)** | `misc.php`, `api.php`, `archiver/` | 19 modules (`seccode`, `secqaa`, `ranklist`, `report`, `faq`, `stat`, `tag`, `swfupload`, `imgcropper`, `mobile`, `buyinvitecode`, etc.) | CSS/JS combo loader (`misc.php?css=...`), captcha, archiver SEO views |
| **Plugins & Admin (`plugin`, `admin`)** | `plugin.php`, `admin.php` | `admincp_*` (50+ panels), `discuz_admincp` RBAC | Founder/AdminCP RBAC, XML plugin/style import/export, 60+ syscache builders, lazy cron runner |

### 2.2 Database Footprint

- **Discuz! Core (`install/data/install.sql`):** **258 tables** (`pre_*`): `common_*` (106), `forum_*` (95), `home_*` (34), `portal_*` (14), `connect_*` (5), `security_*` (3), `mobile_*` (1).
- **UCenter (`uc_server/install/uc.sql`):** **32 tables** (`uc_*`).
- **Total:** **290 tables**.

### 2.3 Findings from Live Snapshot (`html/`) — Real-World Compatibility Targets

Inspecting `html/` against stock `discuz/` establishes our concrete real-world compatibility tests:

1. **Minimal Core Modifications:** `html/` is stock X3.5 (`20250901`) with only a 1-line timeout tweak in `function_cloudaddons.php` and minor CSS tweaks in `template/default/common/module.css` (wider `.pls` author sidebar `225px`, `150px` avatars) and `template/default/style/t5/style.css` (custom background).
2. **Active Third-Party Plugins (`zqlj_sign` v7.3.0 & legacy `dsu_paulsign`):**
   - **Heavy raw SQL via `DB::*`:** Both execute raw SQL joins across core tables (`common_member`, `common_member_count`, `forum_thread`, `forum_forum`) and custom plugin tables (`zqlj_sign_user`, `zqlj_sign_logs`, `zqlj_sign_checkall`, `zqlj_sign_threadbyday`).
   - **Non-`.htm` plugin templates:** `zqlj_sign` stores Discuz templates with `.php` extensions (`template/{,mobile/,touch/}*.php` starting with `<?php if(!defined('IN_DISCUZ')) exit('Access Denied');?>`) parsed by `class_template.php`.
   - **Hook variety:** Desktop + mobile hooks (`global_footer`, `global_footer_mobile`, `global_usernav_extra1`, `global_cpnav_extra1`, `global_nav_extra`, `global_footerlink`, `viewthread_top`, `viewthread_avatar_output` returning per-post arrays, `post_feedlog_message` auto-signing on post/reply).
   - **Core helpers & side effects:** `updatemembercount()`, `notification_add()`, `showmessage()`, `writetocache()` + direct `@include` of `data/sysdata/cache_zqlj_sign_*.php`, `discuz_process::islocked()`, `showWindow()` AJAX popups, and AdminCP panels (`cpmsg()`, `showtableheader()`).
3. **Installed Third-Party Templates (`test999_anime_14030301`, `wekei_free_acg_01`) + DIY Data:**
   - Desktop-only overrides (`header.htm`, `footer.htm`, `forum/discuz.htm`, `portal/index.htm`, `extend_*.css`) relying on fallback to `template/default/` and `touch/` for mobile.
   - Use `<!--{eval ...}-->`, 7–19 `<!--[diy=...]-->` blocks (with active DIY overrides in `data/diy/template/`), and 23 `<!--{hook/...}-->` points.
4. **URL Rewrite Rules (`html/.htaccess`):** Standard Discuz SEO URLs (`forum-{fid}-{page}.html`, `thread-{tid}-{page}-{prevpage}.html`, `topic-{name}.html`, `article-{id}-{page}.html`) and `/` → `/forum.php`.

> **Key Architectural Takeaway:** Rather than polluting Moiradi's TypeScript core with legacy `pre_*` tables or writing a brittle general-purpose SQL `SELECT`/`JOIN` rewriter in PHP, Moiradi uses **100% clean `mr_*` base tables** as the sole source of truth and projects legacy `pre_*` core tables on the fly via **MySQL/MariaDB `ALGORITHM=MERGE SQL SECURITY INVOKER` `VIEW`s** inside the same single database (managed by `@moiradi/plugin-php-compat`).

---

## 3. High-Level Architecture: Pragmatic 3-Ring Microkernel

### 3.1 The 3-Ring Microkernel Model

Moiradi separates infrastructure from domain features into three clear rings, avoiding both monolithic coupling and over-fragmented circular dependencies:

| Ring | Scope | Contents | Lifecycle Rules |
|---|---|---|---|
| **Ring 0: Microkernel** (`@moiradi/kernel`) | Always-on platform foundation & safety boundary | DI/Service Container, Plugin State Machine & Topological Loader, **Checkpoint & Rollback Manager**, Hook/Event/Route/UI-Slot/Cron Registries, DB Pool/Transaction/Migration Runner, Redis/BullMQ, Theme Engine (SSR + Hot Loader), **Identity/Auth (`mr_users`, OAuth2/OIDC, Passkeys, MFA, Sessions)**, **RBAC/Permissions**, Site Settings & i18n | Cannot be uninstalled; provides the single typed `PluginContext` contract to all plugins. |
| **Ring 1: First-Party Core Plugins** (`plugins/core-*`) | Essential forum capabilities, dogfooding `@moiradi/plugin-sdk` | `@moiradi/plugin-forum` (boards, threads, posts, BBCode AST, moderation), `@moiradi/plugin-attachments`, `@moiradi/plugin-credits`, `@moiradi/plugin-notifications`, `@moiradi/plugin-dm`, `@moiradi/plugin-search`, `@moiradi/plugin-admin`, **`@moiradi/plugin-php-compat`** (PHP Compatibility Host + `pre_*` views) | Built strictly on `@moiradi/plugin-sdk`; versioned, dependency-checked, and individually testable. `@moiradi/plugin-php-compat` can be cleanly uninstalled once legacy plugins/themes are retired. |
| **Ring 2: Optional Official & Third-Party Plugins** (`plugins/*`) | Extended features & community ecosystem | `@moiradi/plugin-portal` (CMS & DIY blocks), `@moiradi/plugin-groups`, `@moiradi/plugin-polls`, `@moiradi/plugin-medals`, `@moiradi/plugin-tasks`, `@moiradi/plugin-magics`, `@moiradi/plugin-oauth-*`, community TS plugins (plus legacy PHP plugins hosted inside `@moiradi/plugin-php-compat`) | Hot-installable, checkpointed, fault-isolated, and permission-scoped. |

### 3.2 System Topology

```mermaid
flowchart TD
    Client["Browser / Mobile Client"] --> Edge["Reverse Proxy (Nginx / Caddy)\nTLS, Static Assets, Rewrite Rules"]
    Edge --> Server["Moiradi Server (Fastify / Hono)\nDual Router + SSR Host + API"]

    subgraph Kernel ["Ring 0: Moiradi Microkernel (@moiradi/kernel)"]
        Server --> Lifecycle["Plugin Host & Lifecycle Manager\n(DI Container, Dep Graph, Checkpoints/Rollback)"]
        Server --> ThemeEng["Unified Theme Engine\n(React 19 SSR + ImportMap + Hot Loader)"]
        Lifecycle --> Registries["Typed Registries\n(Routes, Hooks, Events, UI Slots, Crons)"]
        Lifecycle --> Ring0Auth["Ring-0 Primitives\n(Auth/SSO, RBAC, Settings, i18n, Tx/Migrations)"]
    end

    subgraph Ring12 ["Ring 1 & Ring 2 Plugins (@moiradi/plugin-sdk)"]
        PForum["@moiradi/plugin-forum"]
        PAttach["@moiradi/plugin-attachments"]
        PCredits["@moiradi/plugin-credits"]
        PDM["@moiradi/plugin-dm & notifications"]
        PAdmin["@moiradi/plugin-admin"]
        POpt["Optional & 3rd-Party TS Plugins\n(portal, polls, search, custom...)"]
        PCompat["@moiradi/plugin-php-compat\n(Removable Legacy Compatibility Plugin)"]
    end

    Registries <--> PForum
    Registries <--> PAttach
    Registries <--> PCredits
    Registries <--> PDM
    Registries <--> PAdmin
    Registries <--> POpt
    Registries <--> PCompat

    subgraph PHPHost ["PHP Compatibility Sidecar (Owned by @moiradi/plugin-php-compat)"]
        PCompat --> Bridge["Unix Socket + HMAC RPC"] --> FPM["PHP-FPM 8.3/8.4"]
        FPM --> Shim["Discuz Compat Shim\n($_G, DB::*, C::t, class_template)"]
        Shim --> LegacyAssets["Discuz Templates & PHP Plugins"]
    end

    Ring0Auth --> DB[("MySQL 8 / MariaDB (Single DB)\nmr_* (Real Native Tables)\npre_* (SQL VIEWs + Legacy Plugin Tables)")]
    Ring0Auth --> Redis[("Redis 7 + BullMQ\nSessions, Cache, Queues, Pub/Sub")]
    Ring0Auth --> Storage["Local / S3 Object Storage\n(Attachments, Avatars, Themes)"]
    Shim --> DB
    Shim --> Redis
    Shim --> Storage
```

### 3.3 Kernel Lifecycle, Isolation & Checkpoint / Rollback Design

1. **Deterministic Plugin State Machine & Phases:**
   - States: `installed` → `staged` → `active` → `disabled` (with `failed` / `rolled_back` recovery paths).
   - Boot resolves the topological dependency graph (`requires: { '@moiradi/plugin-forum': '^1.0.0' }`) and executes explicit phases: `register()` (declare services, routes, slots, hooks, schemas) → `boot()` (resolve injected services) → `ready()` (start background jobs/listeners) → `shutdown()` (graceful drain).
2. **In-Process Read Performance + Service-Gated Writes:**
   - Plugins run in-process sharing the Drizzle DB pool and active transaction (`ctx.db`) so cross-domain read queries (e.g., thread list joining users, forums, and poll summaries) run in single SQL queries with zero N+1 overhead.
   - **Write Isolation:** Each plugin owns its own `mr_{plugin}_*` tables. Cross-plugin writes **must** go through the owning plugin's typed exported service API (e.g., `ctx.services.get('credits').adjust(...)`) so domain invariants, permissions, and events are never bypassed.
3. **Fault Isolation:**
   - Hook/event handlers, UI slots, and cron jobs execute inside kernel-managed error boundaries with timeouts and plugin attribution. A throwing plugin hook is logged, circuit-broken if repeatedly failing, and never crashes core page rendering.
4. **Transactional Checkpoints & System Rollback (`mr_checkpoints`):**
   - Before any high-impact mutation (installing/upgrading/enabling/disabling a plugin, running plugin schema migrations, or activating a new theme pack), the kernel automatically creates an immutable **Checkpoint** in `mr_checkpoints` capturing:
     - Active plugin registry snapshot (IDs, exact content hashes/versions, enabled states)
     - Active theme registry snapshot (IDs, content hashes, site defaults)
     - Serialized plugin & system settings snapshot
     - Applied migration watermarks (with reversible `down()` migration metadata)
   - **Atomic Rollback (`moiradi checkpoint rollback <id>` or AdminCP one-click rollback):** If a plugin upgrade fails health checks or breaks the site, the kernel atomically restores the previous plugin/theme/settings snapshot, executes reversible schema rollbacks if triggered during install/upgrade, swaps the in-memory route/hook/slot/theme tables, and broadcasts `moiradi:kernel:reload` over Redis Pub/Sub to all replicas.
   - *Explicit Boundary:* Checkpoints roll back **system state, code bundles, configuration, and reversible migrations**—never destructive user-generated content (new posts/threads created after a checkpoint remain intact; full data point-in-time recovery is handled by standard MySQL backups/PITR).

### 3.4 Technology Stack

| Layer | Technology | Rationale |
|---|---|---|
| **Language & Runtime** | **TypeScript 5.x** on **Node.js 22 LTS** | Strict static typing, native ESM, high performance, mature ecosystem. |
| **Monorepo & Build** | **pnpm** workspaces + **Turborepo** | Fast incremental builds, strict package boundaries, shared configs. |
| **HTTP / API Server** | **Fastify 5** (or **Hono** on Node) | Low overhead, typed schemas (Zod), native streaming, dynamic route registration for microkernel plugins. |
| **Database & ORM** | **MySQL 8.0 / MariaDB 10.11+** or **PostgreSQL 16+** via **Drizzle ORM** (`dialects/mysql`, `dialects/postgres`) | Multi-DB dialect isolation behind repository ports; pure `mr_*` base tables on both MySQL & Postgres. (`@moiradi/plugin-php-compat` requires `mysql` for legacy PHP `mysqli` + `pre_*` SQL views and fails fast on non-MySQL dialects.) |
| **Validation & Contracts** | **Zod** | Single source of truth (DRY): runtime validation, TypeScript types, OpenAPI docs, and auto-generated AdminCP plugin setting forms. |
| **Cache & Job Queue** | **Redis 7+** + **BullMQ** | Reliable scheduled crons, shared sessions/syscache, and multi-instance kernel/theme reload Pub/Sub. |
| **Native UI & SSR** | **React 19** + **Vite SSR** + **Tailwind CSS v4** (CSS var tokens) | Fast SSR for SEO, interactive SPA UX, browser `<script type="importmap">` for zero-duplication React theme packs. |
| **PHP Compatibility Sidecar** | **PHP-FPM 8.3/8.4** over local Unix domain socket | Per-request process isolation matches Discuz's global-state model (`$_G`, constants, static caches) with zero cross-request memory leaks. |
| **Search** | **Meilisearch** (optional) with **MySQL Fulltext** fallback | Typo-tolerant instant search with zero-ops MySQL fallback for smaller sites. |
| **Linting & Formatting** | **Biome** + **`tsc --noEmit`** + **`typescript-eslint` (`strictTypeChecked`)** | Fast deterministic formatting and zero-`any`, zero-warning CI enforcement. |

### 3.5 Monorepo Layout

```text
moiradi/
├── apps/
│   ├── server/                     # Thin bootstrapper: mounts @moiradi/kernel + HTTP/SSR server
│   ├── worker/                     # BullMQ worker executing kernel-registered plugin jobs & crons
│   └── php-host/                   # PHP 8.3/8.4 compatibility shim & internal RPC endpoints
├── packages/
│   ├── kernel/                     # Ring-0 Microkernel: DI, Lifecycle, Checkpoints, Registries, Auth, RBAC, Theme Engine
│   ├── db/                         # Drizzle DB core, transaction manager, migration runner, Ring-0 mr_* schemas
│   ├── shared/                     # Zod schemas, DTOs, error codes, BBCode/Markdown AST parser
│   ├── plugin-sdk/                 # Public TS Plugin API (@moiradi/plugin-sdk)
│   ├── theme-sdk/                  # Public React TS Theme Pack API & hooks (@moiradi/theme-sdk)
│   ├── ui/                         # Shared accessible UI primitives & AdminCP components
│   └── cli/                        # `moiradi` CLI (db:import-discuz, checkpoint, theme dev/build, compat:teardown)
├── plugins/
│   ├── core-forum/                 # Ring 1: @moiradi/plugin-forum
│   ├── core-attachments/           # Ring 1: @moiradi/plugin-attachments
│   ├── core-credits/               # Ring 1: @moiradi/plugin-credits
│   ├── core-notifications/         # Ring 1: @moiradi/plugin-notifications
│   ├── core-dm/                    # Ring 1: @moiradi/plugin-dm
│   ├── core-search/                # Ring 1: @moiradi/plugin-search
│   ├── core-admin/                 # Ring 1: @moiradi/plugin-admin
│   ├── core-php-compat/            # Ring 1 (Removable): @moiradi/plugin-php-compat (PHP bridge + pre_* views)
│   ├── portal/                     # Ring 2: @moiradi/plugin-portal (CMS & DIY)
│   └── polls/                      # Ring 2: @moiradi/plugin-polls (Special thread type)
├── themes/
│   └── default-native/             # Built-in default React TypeScript theme pack
├── legacy/                         # Mounted/migrated Discuz assets: template/, source/plugin/, data/
├── turbo.json
├── pnpm-workspace.yaml
└── tsconfig.base.json
```

### 3.6 Code Quality, DRY & Zero-Error Standards

- **Compiler Strictness (`tsconfig.base.json`):** `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`, `noImplicitOverride: true`, `noPropertyAccessFromIndexSignature: true`, `verbatimModuleSyntax: true`.
- **Zero `any` Policy:** `no-explicit-any` and `no-unsafe-*` enforced across all packages and plugins. Every external boundary (HTTP requests, PHP bridge responses, XML manifests, uploaded themes) is validated with Zod.
- **DRY Single Sources of Truth:** Drizzle schemas define DB types; Zod schemas drive validation, API types, and AdminCP setting UIs; Ring-0 RBAC is the single permission evaluator across Native UI, API, TS plugins, and PHP Host.
- **CI Gate:** Every commit/PR must pass `pnpm typecheck && pnpm lint && pnpm test` with zero errors and zero warnings.

---

## 4. Database, User Overhaul & Caching Strategy

### 4.1 Pure `mr_*` Base Schema + Single-DB `pre_*` SQL `VIEW` Projections

To keep Moiradi completely free of legacy Discuz schema debt (no `mediumint(8)`, no 10-table attachment sharding, no serialized PHP arrays in core tables) while still supporting arbitrary raw SQL `JOIN`s from legacy PHP plugins—**without requiring `CREATE DATABASE` privileges on managed/shared hosts**—all objects live in a **single MySQL 8 / MariaDB database** separated strictly by prefix:

1. **`mr_*` Base Tables (Sole Source of Truth — Owned by Kernel & TS Plugins, Zero Legacy Remnants):**
   - **Ring 0 (Kernel):** `mr_users`, `mr_user_credentials`, `mr_user_oauth_accounts`, `mr_user_passkeys`, `mr_user_mfa`, `mr_user_sessions`, `mr_verification_tokens`, `mr_user_profiles`, `mr_user_preferences`, **Rule-Based Authorization** (`mr_roles`, `mr_role_assignments`, `mr_auth_policies` — no magic `adminid`/`readperm`/100-column usergroup tables), `mr_settings`, `mr_themes`, `mr_plugins`, `mr_plugin_kv`, `mr_checkpoints`, `mr_audit_log`.
   - **Ring 1 Plugins:** `mr_forums` (explicit `visibility`, `is_category`), `mr_threads` (explicit `status`, `pin_scope`, nullable `author_id`, no negative `displayorder`, no denormalized `authorName` or baked-in `price`), `mr_posts` (explicit `status`, nullable `author_id`, no `invisible` magic numbers), `mr_attachments` (polymorphic media table, no 0..9 sharding), `mr_tags` + `mr_entity_tags`, `mr_bookmarks`, `mr_user_relations`, `mr_reactions`, `mr_announcements`, `mr_reports`, `mr_content_filters`, `mr_user_stats` (pure activity counters), **Optional Normalized Currencies** (`mr_currencies`, `mr_user_balances`, `mr_credit_ledger` — admins can disable credits completely or define arbitrary currencies instead of hardcoded `extcredits1..8`), `mr_notifications`, `mr_dm_conversations`, `mr_dm_participants`, `mr_dm_messages`.
   - TypeScript code **never queries or mutates any `pre_*` object**.

   **Canonical Entity Reference Model (`entity_type` / `target_type` + `entity_id` / `target_id`):**  
   Several core tables (`mr_entity_tags`, `mr_attachments`, `mr_bookmarks`, `mr_reactions`, `mr_reports`, `mr_audit_log`, `mr_auth_policies`) reference domain objects polymorphically via a typed `(entity_type, entity_id)` pair rather than adding per-feature join tables:
   - **Built-in Core Entity Types (`CoreEntityType` in `@moiradi/shared`):** `'user'`, `'role'`, `'forum'`, `'thread'`, `'post'`, `'attachment'`, `'dm_message'`, `'announcement'`, `'report'`, `'plugin'`, `'theme'`, `'url'` (legacy report target).
   - **Plugin-Defined Entity Types:** Ring-2 and third-party plugins namespace their own entities as `plugin:{pluginId}:{entity}` (e.g., `'plugin:portal:article'`, `'plugin:polls:poll'`) via `pluginEntityType(pluginId, entity)` in `@moiradi/shared`, preventing naming collisions while automatically gaining tagging, attachments, bookmarks, reactions, reporting, and audit logging.

2. **`pre_*` Legacy Projections (Owned & Managed Strictly by `@moiradi/plugin-php-compat`):**
   - **Core Discuz entities are `ALGORITHM=MERGE SQL SECURITY INVOKER` `VIEW`s** over `mr_*` inside the same database (requiring only standard `CREATE VIEW` privilege on the single database; `SQL SECURITY INVOKER` avoids `DEFINER` permission issues if DB users change):
     ```sql
     CREATE OR REPLACE ALGORITHM=MERGE SQL SECURITY INVOKER
     VIEW pre_common_member AS
     SELECT id AS uid, username, COALESCE(email, '') AS email, '' AS password,
            primary_group_id AS groupid, admin_role AS adminid, credits,
            UNIX_TIMESTAMP(created_at) AS regdate, ...
     FROM mr_users;
     ```
     - Even legacy sharded tables (`pre_forum_attachment_0..9`) become simple views over the single `mr_attachments` table (`WHERE thread_id % 10 = 0`, etc.).
   - **Legacy plugin-owned tables** (e.g., `pre_zqlj_sign_user`, `pre_zqlj_sign_logs`, `pre_dsu_paulsign`) remain real `pre_*` tables in the same database so plugins read/write their own tables untouched.
   - *(Optional)* Self-hosted deployments with multi-database privileges can set `COMPAT_DB_NAME=discuz_compat` to isolate `pre_*` views and legacy plugin tables in a separate database; single-database mode is the zero-config default.

3. **How Legacy Reads & Writes Work (No Brittle SQL `SELECT` Rewriter):**
   - **Reads (`SELECT` / `JOIN`):** Handled natively by MySQL. When a plugin joins `pre_zqlj_sign_user` with `pre_common_member` and `pre_common_member_count`, MySQL merges the views and pushes `WHERE` predicates directly onto `mr_*` primary/secondary indexes.
   - **High-Level PHP Writes (`updatemembercount()`, `notification_add()`, `C::t('forum_thread')->insert()`, etc.):** Intercepted in the PHP Compatibility Shim (`apps/php-host/`) and forwarded as **typed RPC calls to Moiradi Kernel/Plugins**, guaranteeing all TS business rules, validation, events, and cache invalidations run.
   - **Rare Raw Core Writes (`INSERT`/`UPDATE`/`DELETE` targeting a `pre_*` view):** Intercepted in `DB::query()` by a narrow, single-table write interceptor that translates them to Moiradi RPCs or `mr_*` mutations.

4. **One-Time Import & Clean Future Teardown:**
   - **Import (`pnpm moiradi db:import-discuz`):** Migrates existing `html/` `pre_*` + `uc_*` data into `mr_*`, preserves all legacy IDs (`uid`, `fid`, `tid`, `pid`, `aid`) 1:1, replaces legacy core `pre_*` tables with their SQL `VIEW` projections, and leaves plugin-owned `pre_*` tables intact.
   - **Future Teardown:** Uninstalling `@moiradi/plugin-php-compat` (or running `pnpm moiradi compat:teardown`) executes `DROP VIEW IF EXISTS ...` for all compat views and removes the PHP sidecar. Zero legacy debt remains in `mr_*`.

### 4.2 Complete User Management & Auth Overhaul (Eliminating UCenter)

UCenter was designed for 2000s-era multi-app PHP federation (`uc_members`, `uc_notelist`, `api/uc.php` XML callbacks, 10-way manually sharded `uc_pm_messages_0..9`, and duplicated user records across `uc_members` + 19 `common_member*` tables). In Moiradi, **UCenter is completely retired**—zero `uc_server`, zero `uc_client`, zero `api/uc.php`, and zero `uc_*` tables in the live runtime.

#### 1. Ring-0 Native User & Auth Schema (`mr_*`)

| Table | Purpose | Key Columns |
|---|---|---|
| **`mr_users`** | Canonical user identity (replaces `uc_members` + `common_member`) | `id` (`INT UNSIGNED PK` — preserves legacy `uid` 1:1 on import), `username` (`VARCHAR(64) UNIQUE`), `display_name`, `email` (`VARCHAR(255) UNIQUE NULL`), `email_verified_at`, `phone`, `avatar_url`, `status` (`active \| pending \| suspended \| banned \| deleted`), `primary_group_id`, `extra_group_ids` (`JSON`), `admin_role` (`0..3`), `group_expires_at`, `credits`, `timezone`, `locale`, `created_at`, `updated_at` |
| **`mr_user_credentials`** | Local password auth (optional—SSO-only users have no row) | `user_id` (`PK/FK`), `password_hash` (`Argon2id`), `legacy_uc_hash` (`NULL` once upgraded), `legacy_uc_salt` (`NULL` once upgraded), `password_updated_at` |
| **`mr_user_oauth_accounts`** | First-class SSO / OIDC / OAuth2 (Google, GitHub, Discord, Apple, WeChat, custom OIDC) | `id`, `user_id` (`FK`), `provider`, `provider_account_id`, `email`, `profile_json`, `access_token_enc`, `refresh_token_enc`, `expires_at`, `linked_at` — `UNIQUE(provider, provider_account_id)`. Supports multiple providers per user and passwordless SSO-only accounts. |
| **`mr_user_passkeys`** | WebAuthn / FIDO2 Passkeys | `id`, `user_id` (`FK`), `credential_id` (`UNIQUE`), `public_key`, `counter`, `transports`, `device_name`, `created_at`, `last_used_at` |
| **`mr_user_mfa`** | Two-factor authentication (TOTP + recovery codes) | `user_id` (`PK/FK`), `totp_secret_enc`, `backup_codes_hash` (`JSON`), `enabled_at` |
| **`mr_user_sessions`** | Modern stateful sessions & device management | `id`, `user_id` (`FK`), `token_hash` (`UNIQUE`), `ip`, `user_agent`, `device_label`, `expires_at`, `last_active_at`, `revoked_at` (enables active-device list & "sign out all devices") |
| **`mr_verification_tokens`** | Unified one-time tokens (email verify, password reset, magic link, email change) | `id`, `user_id`, `type`, `identifier`, `token_hash` (`UNIQUE`), `expires_at`, `consumed_at` |
| **`mr_user_profiles`** | Clean profile replacing 50+ rigid columns in `common_member_profile` | `user_id` (`PK/FK`), `bio`, `gender`, `birthday`, `location`, `website`, `signature_raw`, `signature_html`, `custom_fields` (`JSON` — schema-validated against admin-defined profile fields) |
| **`mr_user_preferences`** | UI, theme, notification & privacy settings | `user_id` (`PK/FK`), `desktop_theme_id`, `mobile_theme_id`, `color_scheme`, `ui_mode`, `notification_prefs` (`JSON`), `privacy_prefs` (`JSON`) |
| **`mr_dm_conversations` / `mr_dm_participants` / `mr_dm_messages`** | Modern Direct Messages (`@moiradi/plugin-dm`, replacing 14 `uc_pm_*` tables) | Normalized conversation model with `(conversation_id, created_at)` index, per-participant `last_read_message_id`, `unread_count`, `muted`, and WebSocket push support |

#### 2. One-Time UCenter Migration & Transparent Argon2id Upgrade
- `pnpm moiradi db:import-discuz` merges `uc_members` + `pre_common_member*` into `mr_users`, `mr_user_credentials`, and `mr_user_profiles` (preserving every `uid`), imports `uc_pm_*` into `mr_dm_*`, migrates `uc_server/data/avatar/*` into unified storage (with a `/uc_server/avatar.php?uid=...` compat route), and retires all 32 `uc_*` tables.
- On a migrated user's first password login, `AuthService` verifies the legacy UCenter hash (`md5(md5(input) . legacy_uc_salt)` or X3.5 bcrypt), immediately re-hashes with **Argon2id**, and wipes `legacy_uc_hash` / `legacy_uc_salt`.
- Legacy PHP plugins read `pre_common_member` / `pre_common_member_count` via SQL `VIEW`s over `mr_users` and `mr_user_stats`, and a minimal `uc_*` PHP stub in `apps/php-host/` forwards rare `uc_get_user` / `uc_pm_send` calls to Moiradi over the bridge.
- **Pluggable SSO:** Google, GitHub, Discord, Apple, WeChat, and generic OIDC ship built-in, and `@moiradi/plugin-sdk` exposes `ctx.auth.registerProvider(...)` for SAML, LDAP, Keycloak, Authentik, etc.

### 4.3 Shared Cache & Invalidation Bus

- **Redis 7+** is the primary cache & Pub/Sub layer for Moiradi Kernel, plugins, and the PHP Host.
- When a legacy PHP plugin triggers a mutation or cache rebuild (`updatecache()`, `updatemembercount()`), the PHP Compatibility Shim emits an invalidation event in the RPC response (and via Redis Pub/Sub `moiradi:cache:invalidate`) so all Node.js replicas stay immediately consistent.

---

## 5. Dual-UI & Unified Theme System

### 5.1 Two Distinct UI Surfaces & Three Render Operation Modes

The Moiradi Server acts as the single HTTP entry point and routes cleanly across two UI surfaces backed by the **exact same microkernel and plugins**:

| Surface | Canonical URL Patterns | Rendering Engine | Use Case |
|---|---|---|---|
| **Discuz-Compatible UI (Classic)** | `/forum.php`, `/home.php`, `/portal.php`, `/member.php`, `/misc.php`, `/search.php`, `/group.php`, `/plugin.php`, `/admin.php`, plus SEO rewrites (`/forum-{fid}-{page}.html`, `/thread-{tid}-{page}-{prevpage}.html`, `/space-uid-{uid}.html`, `/article-{id}-{page}.html`) | **`@moiradi/plugin-php-compat`** (Discuz `.htm`/`.php` templates + `extstyle` + DIY + `inajax=1` XML) | Classic Discuz UX, 100% compatibility with installed Discuz templates (`default`, `test999_anime_14030301`, `wekei_free_acg_01`) and AJAX `showWindow()` plugins. |
| **Native Moiradi UI** | `/`, `/f/:fid`, `/t/:tid`, `/u/:uid`, `/portal`, `/groups`, `/search`, `/p/:pluginId/*`, `/admin` | **Moiradi Theme Engine** (React 19 SSR + Hydration + installable React TS Theme Packs) | Modern, fast, responsive, accessible UX with SPA transitions, dark mode, live notifications, and modern editor. |

#### Render Engine Operation Modes
Moiradi supports **three explicit render operation modes**, configurable as a **site-wide default** in AdminCP and optionally overridable **per user** (`mr_user_preferences.render_mode`: `'site-default' | 'all-native' | 'all-classic' | 'hybrid'`):

| Mode | Behavior for Native Paths (`/`, `/f/:fid`, `/t/:tid`, ...) | Behavior for Classic Paths (`/forum.php`, `/thread-*.html`, ...) | Primary Use Case |
|---|---|---|---|
| **`all-native`** | Renders via **Native React TS Theme Engine** | Translates classic route parameters (`fid`, `tid`, `uid`, `page`) and renders via **Native React TS Theme Engine** (preserving bookmarks & SEO URLs without redirect loops). *(Legacy PHP-only standalone plugin routes like `/plugin.php?id=zqlj_sign` still run via `@moiradi/plugin-php-compat` wrapped in the Native shell if enabled.)* | Modern-first sites and users who want the React UI everywhere, even when clicking old Discuz links. |
| **`all-classic`** | Translates native route parameters and renders via **Classic Discuz PHP Engine** (`@moiradi/plugin-php-compat`) | Renders via **Classic Discuz PHP Engine** | Phase 1 Strangler-Fig rollout, or users/sites preferring 100% classic Discuz templates on the new TS backend. |
| **`hybrid`** | Renders via **Native React TS Theme Engine** | Renders via **Classic Discuz PHP Engine** | Side-by-side dual-UI operation, incremental migration, and power users accessing both interfaces by URL. |

### 5.2 Unified Theme Registry & User Preference Resolution

Every installed theme—whether a legacy Discuz template or a modern React TypeScript theme pack—is registered in `mr_themes`:

```typescript
export interface ThemeRecord {
  id: string;                       // e.g. 'discuz:1', 'discuz:test999_anime', 'native:default', 'native:acg-dark'
  engine: 'discuz-php' | 'native-ts';
  status: 'staged' | 'active' | 'disabled';
  name: string;
  version: string;
  contentHash?: string;             // immutable build hash for zero-downtime hot reload
  author: string;
  supportsDesktop: boolean;
  supportsMobile: boolean;
  discuzStyleId?: number;           // links to legacy style metadata when engine === 'discuz-php'
  colorSchemes: ThemeColorScheme[]; // maps to Discuz extstyle (t1..t5) or Native CSS token presets
}
```

**Theme Resolution Precedence:**
1. Admin staged preview cookie (signed, admin-only) or explicit request override (`?theme=...` / `?styleid=...`)
2. Authenticated user preference (`mr_user_preferences.desktopThemeId` / `mobileThemeId`) or guest cookie (`mr_theme`)
3. Per-forum / per-portal-category override
4. Site default theme (separate defaults for desktop and mobile)

Users see a unified **Theme Switcher** grouped into **"Modern Themes (Moiradi)"** and **"Classic Themes (Discuz!)"**, plus color-scheme swatches.

### 5.3 Installing & Running Discuz! Templates

Handled by `@moiradi/plugin-php-compat`:
1. **Install Flow:** Upload `.zip` or place directory in `legacy/template/{dir}/` → calls PHP Host `import-style` RPC → parses `discuz_style_*.xml` (or generates default stylevars if XML is absent, as in `wekei_free_acg_01`), compiles `style_{id}_*.css` (with `{VAR}` substitution and plugin `extend_*.css` merging), and registers a `ThemeRecord` (`engine: 'discuz-php'`) in `mr_themes`.
2. **Runtime Execution:** Full `template/default/` fallback, `touch/` mobile fallback, `data/diy/` override support, and `.php` template support.

### 5.4 Installing & Running React TypeScript Theme Packs (`@moiradi/theme-sdk`)

A Moiradi Theme Pack is an installable React + TypeScript package (`.zip`/`.tgz` or npm package) that customizes the Native UI without touching core code.

**Theme Pack Structure:**
```text
my-acg-theme/
├── theme.manifest.json       # id, name, version, engineVersion, colorSchemes, entrypoints
├── tokens.css                # CSS custom properties (--mr-bg, --mr-accent, --mr-font, etc.)
├── src/
│   ├── index.ts              # Exports ThemeDefinition
│   ├── layouts/
│   │   └── RootLayout.tsx    # Custom header, sidebar, footer, navigation chrome
│   └── pages/
│       ├── ForumIndex.tsx    # Optional override (omitted pages fall back to default-native!)
│       └── ThreadView.tsx    # Optional override
└── dist/                     # Pre-built or built-on-install ESM bundles (server.mjs + client.mjs + style.css)
```

**Typed Contract (`@moiradi/theme-sdk`):**
```typescript
export interface ThemeDefinition {
  id: string;
  layouts?: Partial<ThemeLayouts>;          // RootLayout, MinimalLayout, SpaceLayout
  pages?: Partial<ThemePages>;              // ForumIndex, ForumDisplay, ThreadView, PostEditor, Profile, PortalIndex, ...
  components?: Partial<ThemeComponents>;    // ThreadRow, PostCard, UserCard, Pagination, Breadcrumb, ...
  colorSchemes?: Record<string, string>;    // schemeId -> CSS file or token map
}
```

#### 1. Shared React Runtime (Zero Duplicate-React Hook Bugs)
- **Externalized Dependencies:** Theme builds (via `moiradi theme build` or the server's built-in Vite/Rolldown bundler on install) mark `react`, `react-dom`, `react/jsx-runtime`, and `@moiradi/theme-sdk` as `external`.
- **Server (SSR):** Node.js resolves those imports directly to the host server's single runtime instances.
- **Browser (Client Hydration):** The host HTML shell emits a standard `<script type="importmap">` mapping `"react"`, `"react-dom"`, `"react/jsx-runtime"`, and `"@moiradi/theme-sdk"` to the host app's versioned vendor ESM chunks (`/assets/vendor/react.mjs`, `/assets/vendor/theme-sdk.mjs`). Theme packs stay tiny (~10–50 KB) and share the host's React Context tree seamlessly.

#### 2. Theme Builder Hooks & Headless Primitives (`@moiradi/theme-sdk`)
Theme authors never wire raw `fetch()` calls, auth cookies, CSRF tokens, or pagination manually. The SDK provides SSR-safe, auto-hydrated React hooks and composable primitives:
- **State & Data Hooks:**
  - `useCurrentUser()` — current user, group, permissions (`canPost`, `canModerate`), unread counts, `login()` / `logout()`.
  - `useSiteConfig()` — site title, navigation menus, extcredits definitions, active color schemes.
  - `useTheme()` — active theme metadata, `setColorScheme(id)`, `switchToClassicUI()`.
  - `useForumData()` / `useThreadData()` / `usePostList()` — strongly-typed page data hydrated from SSR plus reactive mutations (`createReply`, `editPost`, `deletePost`, `toggleLike`, `ratePost`, `subscribeThread`) with optimistic updates and error handling.
  - `useNavigation()` / `useI18n()` / `useModeration()` — SPA routing + canonical URL builders, typed i18n `t(...)`, and permission-gated moderator actions.
- **Headless Primitives & Fallback:**
  - `<PluginSlot name="viewthread.post.avatar" context={{ post }} />` (renders both Native TS plugin components and bridged legacy PHP hook fragments), `<RichContent ast={post.contentAst} />` (safe BBCode/Markdown renderer), `<PostComposer />`, `<Pagination />`, `<Avatar />`.
  - **Automatic Fallback (just like Discuz `template/default/`):** A theme pack can override only `tokens.css`, a single component (`PostCard`), specific pages (`ThreadView`), or the entire layout. Every omitted piece falls back to `themes/default-native`.

#### 3. Zero-Downtime Hot Loading, Staged Preview & Local HMR
Installing, previewing, updating, or enabling a React theme pack **never restarts or interrupts the running server**:
- **Content-Hashed ESM Bundles:** Each uploaded or updated build is written to an immutable hashed directory: `data/themes/{themeId}/{contentHash}/{server.mjs, client.mjs, style.css}`. Importing `file:///.../data/themes/{themeId}/{newHash}/server.mjs` bypasses Node.js ESM URL caching cleanly, runs validation + a smoke-SSR check, and **atomically swaps** the entry in the in-memory `ThemeRegistry` (creating a kernel checkpoint beforehand).
- **Multi-Instance Sync:** AdminCP publishes a Redis Pub/Sub event (`moiradi:theme:reload`) so all running server replicas hot-load the bundle simultaneously.
- **Safe Staged Admin Preview:** Newly uploaded themes start as `status: 'staged'`. Clicking **"Preview"** sets a signed, admin-only preview cookie that routes only that admin's session through the staged theme.
- **Fault Isolation:** SSR `try/catch` + React Error Boundaries display stack traces to admins in preview mode while automatically falling back to `default-native` for production visitors.
- **Developer HMR Mode:** Theme authors run `pnpm moiradi theme dev ./my-theme` to attach a local Vite HMR dev server to a local Moiradi instance for instant React Fast Refresh & CSS hot reload against live data.

---

## 6. PHP Compatibility Plugin (`@moiradi/plugin-php-compat`)

### 6.1 Process Model & Security Isolation

Discuz!'s PHP runtime mutates global state heavily (`$_G`, `$_GET`, `$_POST`, `define('CURSCRIPT', ...)`, `static $pluginclasses`). Running legacy PHP in **PHP-FPM 8.3/8.4** over a **private Unix domain socket** (`/run/moiradi/php-host.sock`) gives:
- **Per-request isolation:** Clean PHP symbol table and `$_G` every request (zero cross-user state leaks).
- **OPcache performance:** Compiled PHP scripts and Discuz `.tpl.php` templates stay hot in memory.
- **HMAC-Authenticated Bridge:** Every request from `@moiradi/plugin-php-compat` carries `X-Moiradi-Signature`, `X-Moiradi-Timestamp`, and `X-Moiradi-Mode` verified before any legacy code runs.
- **Hardened `php.ini`:** `open_basedir` locked to `legacy/` and `data/`, dangerous exec functions disabled, strict memory/timeout limits.

### 6.2 Moiradi ↔ PHP Host RPC Protocol

The PHP Host exposes an internal front-controller (`apps/php-host/bridge.php`) with **4 execution modes**:

| Mode | Trigger | Request Payload | Response Payload |
|---|---|---|---|
| **1. `render-template`** | Classic UI page request (or Discuz theme active) | Signed Context Envelope (`uid`, `groupid`, `adminid`, `styleid`, `formhash`, `inMobile`, `inAjax`, `curscript`, `curmodule`, `query`, `cookies`, `viewModel`, `tsPluginHooks`) | `{ status, headers, setCookies, html, sideEffects: { invalidateCaches, events } }` |
| **2. `invoke-hooks`** | Native Moiradi UI request when legacy PHP plugins are active on that page/event | `{ hookType, hscript, script, phase: 'funcs' \| 'outputfuncs' \| 'messagefuncs', context, params }` | `{ pluginhooks: Record<string, string \| Record<string, string>>, sideEffects }` |
| **3. `run-plugin`** | Standalone legacy plugin route (`plugin.php?id=...`), AdminCP/SpaceCP/ModCP plugin panel | Full HTTP envelope (method, query, body, uploaded file paths, auth context, `pluginId`, `module`, `wrapInNativeShell`) | `{ status, headers, setCookies, body, contentType, sideEffects }` |
| **4. `lifecycle-cron`** | Legacy plugin/style install, upgrade, uninstall, XML import, CSS cache build, or BullMQ triggering a legacy PHP cron | `{ action: 'install_plugin' \| 'import_style' \| 'build_css' \| 'run_cron', target, args }` | `{ ok, result, logs, sideEffects }` |

### 6.3 Discuz Compatibility Shim (`apps/php-host/`)

Wraps a trimmed, hardened Discuz X3.5 kernel (`class_core.php`, `discuz_database.php`, `discuz_table.php`, `class_template.php`, `function_core.php`, `function_plugin.php`, `function_cache.php`, `function_credit.php`, `function_message.php`, `function_block.php`, `cache_styles.php`):

1. **Auth & Session Delegation:** Replaces `_init_user()` / `_init_session()` with `_init_from_bridge()`, trusting the HMAC-verified Context Envelope from Moiradi Ring-0 Auth.
2. **Write & Side-Effect Interception:** High-level Discuz mutation APIs (`updatemembercount()`, `notification_add()`, `C::t('*')->insert/update/delete()`, `savecache()`, `updatecache()`, `dsetcookie()`)—plus rare raw `INSERT`/`UPDATE`/`DELETE` queries targeting core `pre_*` views in `DB::query()`—are intercepted and forwarded to Moiradi plugins via typed RPCs (or return structured `$bridgeSideEffects`), keeping `mr_*` authoritative while plugin-owned `pre_*` tables execute directly.
3. **Hybrid Hook Injection:** Merges `tsPluginHooks` passed from Moiradi into `$_G['setting']['pluginhooks']`, allowing native TypeScript plugins to inject UI into legacy Discuz templates.
4. **Archive & Table-Split Features Explicitly Disabled:** Because `moiradi db:import-discuz` unifies all member archive tables (`*_archive`), thread archive splits (`forum_thread_{N}`), and post splits (`forum_post_{N}`) into single indexed `mr_*` tables, the PHP Compat Shim forces `$_G['setting']['membersplit'] = 0`, `$_G['setting']['threadtableids'] = [0]`, and `$_G['setting']['posttableids'] = [0]` (and `pre_forum_thread` projects `0 AS posttableid`) so legacy PHP code never maintains or queries archive/split tables.

### 6.4 Concrete Walkthrough: Real Snapshot Plugins & Templates

- **Case A: `zqlj_sign` on Classic UI (`test999_anime_14030301` theme):**
  1. Request `/thread-123-1-1.html` → Moiradi resolves auth, permissions, and theme (`test999_anime_14030301`).
  2. `@moiradi/plugin-php-compat` calls `render-template` → PHP Host hydrates `$_G`, loads `test999_anime_14030301` (falling back to `template/default/forum/viewthread.htm`), invokes `plugin_zqlj_sign_forum::viewthread_avatar_output()` (joining `pre_zqlj_sign_user` with `pre_common_member` SQL `VIEW`), and returns HTML.
  3. Clicking "签到" hits `/plugin.php?id=zqlj_sign` → `run-plugin` compiles `zqlj_sign`'s `.php` template, intercepts `updatemembercount()` to call `@moiradi/plugin-credits`, and returns cache invalidations.
- **Case B: `zqlj_sign` on Native Moiradi UI (`default-native` theme):**
  1. Request `/t/123` → Native `ThreadView.tsx` renders; `@moiradi/plugin-php-compat` batches a single `invoke-hooks` RPC for active legacy hooks on that view.
  2. `<PluginSlot name="viewthread.post.avatar" legacyHook="viewthread_avatar" />` renders the sanitized per-post badge inside React `PostCard`.
  3. Posting a reply via `@moiradi/plugin-forum` emits `post.created` → `@moiradi/plugin-php-compat` invokes `zqlj_sign`'s `post_feedlog_message` hook so **auto-sign on reply works from the modern UI**.

---

## 7. Native TypeScript Plugin SDK (`@moiradi/plugin-sdk`)

### 7.1 Feature Parity Matrix (Discuz! X3.5 → Moiradi SDK)

| Discuz! X3.5 Plugin Capability | Moiradi Plugin SDK Equivalent |
|---|---|
| `discuz_plugin_*.xml` manifest | `plugin.manifest.json` (Zod-validated, semver deps) + `definePlugin()` |
| `install.php` / `upgrade.php` / `uninstall.php` / `enable.php` / `disable.php` | Async lifecycle hooks (`onInstall`, `onUpgrade`, `onEnable`, `onDisable`, `onUninstall`) + reversible Drizzle/SQL migrations + automatic kernel checkpoints |
| `common_pluginvar` (including `forum_*` / `group_*` overrides) | Declarative Zod `settingsSchema` + `forumSettingsSchema` + `groupSettingsSchema` → auto-rendered AdminCP UI |
| `plugin_*` / `mobileplugin_*` template hooks (`<!--{hook/...}-->`) | Typed **UI Slot Registry** (`ctx.slots.register('viewthread.post.bottom', ...)`) + optional `legacyHtml` renderer for Classic UI bridge |
| Global function hooks (`common`, `discuzcode`, `deletethread`, `deletepost`, `deletemember`, `avatar`, `threadpubsave`) | Typed **Domain Interceptors & Event Bus** (`ctx.hooks.before(...)`, `ctx.hooks.after(...)`, `ctx.hooks.transform('bbcode.render', ...)`) |
| `*_message` hooks (`post_feedlog_message`, `login_mobile_message`) | Action lifecycle events (`ctx.events.on('post.created', ...)`, `ctx.events.on('auth.loggedIn', ...)`) |
| `plugin.php?id=...` standalone pages & nav modules (`type=1,5,23,24,25,27,30`) | `ctx.routes.registerPage('/p/:id/*', ...)` + `ctx.routes.registerApi('/api/p/:id/*', ...)` + `ctx.nav.register({ slot: 'main' \| 'user' \| 'footer' \| 'mobile' })` |
| Special Thread Plugins (`threadplugin_*`, `special=127`) | `ctx.threadTypes.register({ id, label, icon, composerComponent, viewerComponent, onValidate, onCreate, onEdit, onReply })` |
| AdminCP / SpaceCP / ModCP / PortalCP panels | `ctx.panels.register({ area: 'admin' \| 'usercp' \| 'modcp' \| 'portalcp', path, permission, component })` |
| Convention dirs (`cron/`, `task/`, `magic/`, `block/`, `payment/`, `smsgw/`, `seccode/`) | First-class typed registries: `ctx.crons`, `ctx.tasks`, `ctx.magics`, `ctx.blocks`, `ctx.gateways.payment`, `ctx.gateways.sms`, `ctx.captcha`, `ctx.auth.registerProvider` |
| `lang('plugin/id')` & `{lang id:key}` | Typed i18n bundles (`locales/zh-CN.json`, `locales/en-US.json`) injected via `ctx.t(...)` |

### 7.2 SDK Usage Example

```typescript
import { definePlugin, z } from '@moiradi/plugin-sdk';

export default definePlugin({
  id: 'daily-checkin',
  version: '1.0.0',
  requires: {
    '@moiradi/plugin-forum': '^1.0.0',
    '@moiradi/plugin-credits': '^1.0.0',
  },
  settingsSchema: z.object({
    rewardCreditId: z.number().int().min(1).max(8).default(2),
    rewardAmount: z.number().int().min(1).default(5),
    autoSignOnReply: z.boolean().default(true),
  }),

  setup(ctx) {
    // 1. Domain event hook (equivalent to post_feedlog_message)
    ctx.events.on('post.created', async ({ userId }) => {
      const cfg = await ctx.settings.get();
      if (cfg.autoSignOnReply) {
        const credits = ctx.services.get('credits');
        await credits.adjust(userId, cfg.rewardCreditId, cfg.rewardAmount, 'daily-checkin');
      }
    });

    // 2. Typed UI Slot (renders in Native React themes AND bridges to Classic Discuz templates)
    ctx.slots.register('viewthread.post.avatar', {
      nativeComponent: () => import('./components/CheckinBadge.tsx'),
      legacyHtml: async () => `<div class="checkin-badge">Checked in</div>`,
    });

    // 3. Scheduled Cron (real BullMQ cron)
    ctx.crons.register({
      id: 'daily-reset',
      schedule: '0 0 * * *',
      handler: async () => {
        await ctx.kv.deletePrefix('today:');
      },
    });
  },
});
```

---

## 8. Core Domain Rewrite Scope & Security Modernization

### 8.1 Domain Priorities

| Priority | Ring / Plugin | Scope |
|---|---|---|
| **P0 (Kernel & Core BBS)** | Ring 0 (`@moiradi/kernel`) + Ring 1 (`@moiradi/plugin-forum`, `@moiradi/plugin-attachments`, `@moiradi/plugin-credits`, `@moiradi/plugin-notifications`, `@moiradi/plugin-php-compat`) | Auth/SSO/Passkeys/MFA, RBAC/Permissions, Plugin Host & Checkpoints, Boards, Threads & Posts, AST BBCode/Markdown Parser, Media Pipeline, Credits/Extcredits, Word Censor & Moderation (`topicadmin`, `modcp`), PHP Compatibility Host + `pre_*` SQL views. |
| **P1 (UI, Themes & Admin)** | Ring 0 Theme Engine + `themes/default-native` + `@moiradi/plugin-admin` + `@moiradi/plugin-search` | React 19 SSR + ImportMap Theme Pack Engine, Zero-downtime Hot Loader & Staged Preview, Unified Theme Switcher, Modern AdminCP (Settings, Forums, Users/Groups, Credits, Plugins, Themes, Checkpoints, Moderation). |
| **P2 (Social & CMS)** | `@moiradi/plugin-dm`, `@moiradi/plugin-portal`, `@moiradi/plugin-medals`, `@moiradi/plugin-tasks` | Modern Direct Messages (`mr_dm_*`), User Spaces/Profiles/Friends/Followers/Favorites, Portal Articles/Topics & DIY Block Engine. |
| **P3 (Optional Official Plugins)** | `@moiradi/plugin-polls`, `@moiradi/plugin-groups`, `@moiradi/plugin-magics`, `@moiradi/plugin-payments` | Special thread types (Poll/Reward/Debate/Activity/Trade), Interest Groups, Collections, Magics, Payment Gateways (Alipay/WeChat/Stripe). |
| **Explicitly Retired** | — | UCenter (`uc_server`, `uc_client`, `uc_*` tables), `helper_manyou.php`, `html/config/waf.php` (2013 regex WAF), Flash `swfupload`, `witframe_api`, legacy IE CSS hacks. |

### 8.2 Security Modernization

- **Zero SQL Injection in Moiradi:** 100% parameterized queries via Drizzle ORM.
- **Modern Auth & CSRF:** `HttpOnly; SameSite=Lax; Secure` cookies, Argon2id password upgrades, Passkeys/WebAuthn, TOTP MFA, cryptographically signed CSRF tokens (mapped to `FORMHASH` for Classic UI), Redis sliding-window rate limiting.
- **Safe Rich Content:** Deterministic AST-based BBCode + Markdown parser outputting sanitized HTML/React AST (preventing stored XSS while supporting `[code]`, `[hide]`, `[attach]`, smilies, and plugin tags).

---

## 9. Phased Implementation Roadmap

### Phase 0: Monorepo, Microkernel Skeleton & Schema Foundation (Weeks 1–2)
- Initialize `pnpm` + Turborepo monorepo (`moiradi`), strict `tsconfig.base.json`, Biome + `typescript-eslint`, Vitest, Playwright, and Docker Compose (MySQL 8, Redis 7, PHP-FPM 8.3).
- Build Ring-0 `@moiradi/kernel` core (DI container, topological plugin loader, lifecycle state machine, `mr_checkpoints` rollback manager, typed hook/event/route/slot registries) and `@moiradi/plugin-sdk`.
- Author Ring-0 `mr_*` Drizzle schemas (Users/Auth/SSO, RBAC, Settings, Themes, Plugins, Checkpoints), `pre_*` `ALGORITHM=MERGE SQL SECURITY INVOKER` compat views, and the one-time `pnpm moiradi db:import-discuz` importer (retiring UCenter).

### Phase 1: `@moiradi/plugin-php-compat` & Strangler-Fig Parity (Weeks 3–5)
- Build `apps/php-host` (PHP-FPM + Discuz Compat Shim + HMAC RPC bridge + write interceptors) and `plugins/core-php-compat`.
- Implement Ring-0 Auth/Session & URL rewrite gateway (matching `html/.htaccess` rules).
- **Milestone Verification:** Boot the imported `html/` forum through Moiradi + `@moiradi/plugin-php-compat`; verify `default`, `test999_anime_14030301`, `wekei_free_acg_01`, and `zqlj_sign` work end-to-end against `mr_*` + `pre_*` views.

### Phase 2: Ring-1 Core Forum Plugins & Typed APIs (Weeks 6–10)
- Build Ring-1 plugins on `@moiradi/plugin-sdk`: `@moiradi/plugin-forum`, `@moiradi/plugin-attachments`, `@moiradi/plugin-credits`, `@moiradi/plugin-notifications`, `@moiradi/plugin-search`, `@moiradi/plugin-dm`.
- Implement AST BBCode/Markdown parser, permission evaluator, moderation queues, and typed REST/tRPC APIs with full unit & integration test suites.

### Phase 3: Native React Theme Engine & Dual-UI Switching (Weeks 11–14)
- Build `@moiradi/theme-sdk` (hooks, headless primitives, `<PluginSlot />`), `<script type="importmap">` runtime sharing, content-hashed zero-downtime hot loader, staged admin preview, and `moiradi theme dev` HMR CLI.
- Build `themes/default-native` and `@moiradi/plugin-admin` (Theme Manager, Plugin Manager, Checkpoint/Rollback UI, Core Settings).
- **Milestone Verification:** Users switch seamlessly between `default-native`, `default` (classic), and `test999_anime_14030301` on live data; installing & previewing a 2nd React theme pack works with zero server restart.

### Phase 4: Ecosystem Interop & Official Ring-2 Plugins (Weeks 15–18)
- Complete bidirectional hook bridging (`TS Plugin → Classic PHP Template` and `Legacy PHP Plugin → Native React <PluginSlot />`).
- Build official Ring-2 plugins (`@moiradi/plugin-polls`, `@moiradi/plugin-portal`, `@moiradi/plugin-oauth-google` / `github`, native Check-in plugin) and test alongside live PHP `zqlj_sign`.

### Phase 5: Remaining Modules, Hardening & Production Cutover (Weeks 19–24)
- Port remaining AdminCP panels, Groups/Medals/Tasks, load-test PHP-FPM + SSR + Redis, and execute production cutover.

---

## 10. Open Decision Before Phase 0

All core architectural decisions—**Moiradi 3-Ring Microkernel**, **pure `mr_*` base schema + single-DB `pre_*` SQL views**, **UCenter retirement & modern Auth/SSO**, **React Theme Pack SDK with zero-downtime hot loading**, and the **three render modes (`all-native`, `all-classic`, `hybrid`)**—are now finalized.

The only remaining product preference before starting Phase 0:
- **Ring-2 Module Priority:** Among Discuz!'s secondary modules (Portal/DIY, Groups, Blogs/Albums, Polls/Rewards/Trade/Activity), which ones are actively used on your live forum and should be prioritized first in Native UI?
