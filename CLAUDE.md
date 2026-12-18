# CLAUDE.md: web-saas-base

Same content as AGENTS.md. Change both together.

Multi-tenant B2B SaaS foundation. Next.js 16 App Router, React 19, Prisma 7, Better Auth, Zod 4, Tailwind 4, Vitest. `StarterRecord` is a sample entity meant to be renamed (docs/REMODELING_GUIDE.md).

## Commands

```bash
npm run dev            # in memory, no setup; demo users at /dev
npm run check          # typecheck + lint + test + build; run before you finish
npm test -- 04         # one test file by number
npm run test:postgres  # needs TEST_DATABASE_URL; truncates that database
npm run smoke          # real HTTP against a running dev server
npm run db:migrate -- --name add_x
```

## Where things are

| Path | What |
| --- | --- |
| `src/config/env.ts` | Only file that reads `process.env`. Production guardrails |
| `src/proxy.ts` | Redirect shortcut, `/dev` gate, CSP. **Not authorization** |
| `src/server/http/handler.ts` | `publicRoute`, `sessionRoute`, `orgRoute`, `apiKeyRoute` |
| `src/server/page-context.ts` | `requireSession`, `requireOrgContext`, `requireActiveWorkspace`, `requirePage` |
| `src/server/tenancy/permissions.ts` | Role and scope matrix |
| `src/domain/plans.ts` | Plans, quotas, features, prices |
| `src/server/services/` | Business rules. One factory per service |
| `src/db/store.interface.ts` | Persistence contract; drivers in `memory/` and `prisma/` |
| `src/server/container.ts` | Wiring |
| `src/client/` | SDK and the webhook signing code the server also uses |
| `src/components/ui.tsx`, `client.tsx` | UI primitives; pages in `components/pages/` |

## Rules

**Tenancy**
1. Never trust an `organizationId` from a body, query, or session. It comes from `TenantContext`.
2. Every page and route authenticates itself. Layouts and the proxy do not protect anything.
3. Services call `assertPermission(ctx, ...)` even when the route already did.
4. Non-members get 404, not 403.
5. A new `[orgId]` route goes into `tests/03-tenant-isolation.test.ts`.

**Transactions**
6. Check-then-write (quota, last owner, seats) runs in `store.transaction` after `tx.organizations.lockForUpdate(orgId)`. Use `tx`, never `store`, inside.
7. Lock the workspace before any other row. Await `tx` calls one at a time, not with `Promise.all`.
8. The change, its `appendAudit`, and its `emitWebhookEvent` share one transaction. Network calls happen after commit, through the outbox.
9. Never demote or remove the last OWNER. Only an OWNER may touch an OWNER.

**Data**
10. Change both drivers and `tests/14-store-contract.test.ts` together. Register unique keys in `TABLES` in `memory-store.ts`.
11. Money is an integer. No floats, no `parseFloat`.
12. Tokens and API keys are stored hashed; recoverable secrets go through `secretBox`. Show secrets once.
13. `AuditLog` is append-only. A trigger enforces it.
14. New tables need `ENABLE ROW LEVEL SECURITY` in their migration.

**Code**
15. No `any`, no empty `catch`, no `process.env` outside `env.ts`. ESLint enforces these.
16. Do not use `instanceof` on `AppError` or store errors. Next.js bundles pages and routes separately, so a class can exist twice. Use `isAppError`, `isUniqueConstraintError`.
17. Throw `AppError` subclasses. Unknown errors become a 500 with no detail.
18. Services never import `next/*` or Prisma. Components never import `@/server` values.
19. npm scripts must run on Windows.

## Version traps

- **Next.js 16:** `middleware.ts` is now `src/proxy.ts` exporting `proxy`; Node.js runtime only. `params`, `searchParams`, `headers()`, and `cookies()` are async. Docs for the installed version are in `node_modules/next/dist/docs/`.
- **All pages are dynamic** because the CSP nonce is per request. Do not add `force-static`.
- **Prisma 7:** the client is generated into `src/generated/prisma/client` (git-ignored); import from `.../client/client`. It needs the `@prisma/adapter-pg` adapter. The connection URL is in `prisma.config.ts`, not in `schema.prisma`, and `.env` is not loaded automatically.
- **npm `latest` for `prisma` is an 8.0 release candidate.** Stay on the pinned 7.x for `prisma`, `@prisma/client`, and `@prisma/adapter-pg`, all on the same version.
- **Better Auth:** joins are `advanced.database.joins`. Only paths in `AUTH_ROUTES` are served. Do not expose `/organization/*`.
- **Overrides in `package.json`:** `vite` works around an npm resolver crash; `effect` carries a security fix for a Prisma CLI dependency. Remove each when an upgrade makes it unnecessary.
- **TypeScript 7 is out, but typescript-eslint does not support it yet.** Stay on 5.9.

## Adding a feature

1. Schema and migration, then `domain/types.ts`.
2. `store.interface.ts`, both drivers, contract test.
3. Permission, and a quota if it needs one, with tests.
4. Service: validate with Zod, lock, check, write, audit, emit.
5. Route with `orgRoute`. For `/api/v1`, also `openapi.yaml` and `src/client`.
6. Page: server component loads through services, client component calls `apiFetch` inside `useAction`.
7. `npm run check`.

UI text is plain and specific: buttons say what they do, errors say how to fix it.
