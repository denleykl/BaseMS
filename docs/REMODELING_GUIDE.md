# Remodeling guide

How to turn a clone into your own product. Example: a leasing platform where `StarterRecord` becomes `Lease`.

Run `npm run check` after each step. The type checker finds most of what you miss.

## 1. Name and look

- [ ] `package.json`: `name`, `description`.
- [ ] `APP_NAME`, `EMAIL_FROM`, `APP_URL` in your environment.
- [ ] `src/app/globals.css`: `--brand`, the colour tokens, and the font import. Workspace colours override `--brand` inside `/app`.
- [ ] `src/app/icon.svg` and the copy in `src/app/page.tsx`.
- [ ] The default workspace colour `#1F5F4A` in `prisma/schema.prisma`, `workspace.service.ts`, and `src/app/app/layout.tsx`.
- [ ] Optional: `COOKIE_PREFIX` in `src/lib/session-cookie.ts`. Changing it after launch signs everyone out.

## 2. Rename the entity

In this order:

1. `prisma/schema.prisma`: rename the model, add your fields. Keep `organizationId`, `@@unique([organizationId, code])`, the `organizationId`-first indexes, and `archivedAt`.
2. `src/domain/types.ts`: the interface and status list. `src/domain/recordStateMachine.ts`: your transitions.
3. `src/db/store.interface.ts`: rename `records`. Every method keeps `organizationId` first. Then `memory-store.ts` (table, unique keys, references) and `prisma-store.ts`.
4. `src/server/services/record.service.ts`: Zod schemas, view, CSV columns, audit action names, webhook event names.
5. Routes under `src/app/api/workspaces/[orgId]/records` and `src/app/api/v1/records`, then `openapi.yaml` and `src/client/index.ts`. `tests/17-openapi.test.ts` fails until the paths agree.
6. UI: `src/app/app/records`, `src/components/pages/records-view.tsx`, the `NAV` list in `src/app/app/layout.tsx`, and `ACTION_PHRASES` in `src/lib/format.ts`.

**Before your first deployment** you can fold your model into the starting migration: delete `prisma/migrations/0001_init`, run `npm run db:migrate -- --name init --create-only`, and make sure the new folder sorts before `0002_hardening`. Update the table names in `0002`. **After it,** only ever add migrations.

## 3. Add a second entity

Copy the pattern of `StarterRecord`, then:

- [ ] New table: `organizationId`, its index, and `ALTER TABLE "X" ENABLE ROW LEVEL SECURITY;` in the migration. The PostgreSQL suite fails if you forget the last one.
- [ ] Memory store: register unique keys and references in `TABLES`, or offline tests cannot catch duplicates.
- [ ] Every `[orgId]` route added to the list in `tests/03-tenant-isolation.test.ts`. The test fails if one is missing.
- [ ] When a record points to another tenant-scoped row, load that row with the same `organizationId` first. A foreign key alone accepts another workspace's id.

## 4. Permissions

1. Add the capability to `PERMISSIONS` and to each role in `src/server/tenancy/permissions.ts`.
2. Add it to `EXPECTED` in `tests/02-rbac.test.ts`, by hand.
3. Use it in `orgRoute({ permission })` and again with `assertPermission` in the service.
4. If API keys need it, add a scope to `API_KEY_SCOPES` and `SCOPE_PERMISSIONS`.

A new role (for example `TENANT` or `GUARDIAN`) needs a value in `MEMBER_ROLES`, the Prisma enum, `ROLE_PERMISSIONS`, `canManageRole`, and the role list in `src/lib/auth.ts`.

## 5. Plans

Edit `src/domain/plans.ts`. A new quota needs a key in `QUOTAS`, a value per plan, a label, and a case in `countUsage`. Guard the write like this:

```ts
await store.transaction(async (tx) => {
  await tx.organizations.lockForUpdate(ctx.organizationId); // first, always
  await assertEntitlement(tx, ctx.organizationId, "maxUnits", { now: now() });
  // insert
});
```

Prices are integers in minor units. `PLAN_CURRENCY` is the only currency billing accepts.

## 6. Money

`amountKes` is whole shillings. If your product needs cents or several currencies, replace it with `amountMinor Int` and `currency String`, and format with `formatMinor`. `Int` stops at about KES 21 million in cents; use `BigInt` beyond that. Never use `Float`, and do not multiply by a decimal rate: use integer basis points and decide the rounding.

## 7. Webhook events

Add the name to `WEBHOOK_EVENTS`, its label in `webhooks-view.tsx`, and call `emitWebhookEvent` inside the transaction that makes the change.

## 8. Adapting to other shapes

| Product | Usually changes |
| --- | --- |
| Booking or leasing | Overlap rules: check inside a transaction after locking the parent row, or add a PostgreSQL exclusion constraint |
| Aggregator | A public, read-only listing route built as a separate service that selects public fields, never by loosening a tenant route |
| Cooperative | Ledger tables that only take inserts, with the same trigger as `AuditLog` |
| School | More roles, and per-person visibility checks in the service in addition to the role |

## 9. Last

- [ ] Update `AGENTS.md` and `CLAUDE.md`: the entity name, the directory map, any new rule.
- [ ] Search for what is left: `StarterRecord`, `records`, `REC-`.
- [ ] Delete what you do not need. Webhooks, API keys, and CSV are separate services, routes, and pages.
