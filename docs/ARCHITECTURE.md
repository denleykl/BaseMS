# Architecture

```
src/
  app/            pages and route handlers; thin, no business logic
  components/     UI; receives data as props, calls our API with fetch
  server/
    http/         route wrappers: auth, origin check, rate limit, error envelope
    tenancy/      permission matrix, TenantContext, access resolution
    entitlements/ plan quotas and features
    services/     all business rules and transactions
    workers/      outbox dispatcher and webhook transport
    auth/         AuthProvider boundary: Better Auth or local-dev
    container.ts  wires everything; the only composition root
  db/             Store interface, MemoryStore, PrismaStore
  domain/         types, plans, state machine, billing transitions; pure
  client/         SDK; zero dependencies, shares the signing code
```

Dependencies point inward: `app -> http -> services -> db interface -> domain`. ESLint stops services from importing Prisma or Next.js, and components from importing the server.

## A request

```mermaid
sequenceDiagram
  participant C as Browser or API client
  participant P as src/proxy.ts
  participant H as Route wrapper
  participant S as Service
  participant D as Store
  C->>P: request
  P-->>C: 307 to /sign-in if no cookie on /app (a shortcut, not security)
  P->>H: + x-request-id, CSP nonce
  alt cookie route
    H->>H: Origin check on writes
    H->>D: session, then membership of [orgId]
  else /api/v1
    H->>D: SHA-256(key), not revoked or expired, plan allows API
  end
  H->>H: rate limit, permission, Zod
  H->>S: TenantContext + input
  S->>S: permission again
  S->>D: one transaction: lock, check, change, audit, outbox
  H-->>C: JSON or error envelope + x-request-id
```

The UI uses route handlers rather than Server Actions, so web and tests exercise one surface. If you add a Server Action, start it with `requireOrgContext(orgId, permission)`.

## Tenant isolation

```mermaid
flowchart TD
  A[Request] --> B{Session or API key valid?}
  B -- no --> U[401]
  B -- yes --> C{Member of the workspace in the URL?<br/>API key: the key decides the workspace}
  C -- no --> N[404, same as a workspace that does not exist]
  C -- yes --> D{Role or scope allows it?}
  D -- no --> F[403]
  D -- yes --> E[TenantContext]
  E --> G[Store method requires organizationId]
  G --> R[(Rows of this workspace only)]
```

Four layers, each enough to stop a leak alone:

1. `TenantContext` is a branded type that only `tenancy/access.ts`, the API-key service, workspace creation, invitation acceptance, and the HMAC-verified billing webhook create. A hand-built object does not compile.
2. Services check the permission themselves.
3. Every tenant-scoped `Store` method takes `organizationId`, so `findById(id)` across tenants cannot be written.
4. `tests/03-tenant-isolation.test.ts` attacks every route under `[orgId]` and fails when a new route is not added to it.

## Transactions and races

Both drivers run at READ COMMITTED. Any check followed by a write (last owner, quota, seat) first calls `organizations.lockForUpdate(orgId)`, which serialises changes per workspace. Membership changes also re-read the caller's role after taking the lock.

`MemoryStore` is not a map behind a mutex. Its transactions interleave, take row and unique-key locks, detect deadlocks, and become unusable after a failed statement, as PostgreSQL does. A service that forgets the lock fails offline: `tests/04-ownership-race.test.ts` includes a deliberately broken version to prove it.

## Invitations

```mermaid
sequenceDiagram
  participant A as Admin
  participant S as Invitation service
  participant O as Outbox
  participant G as Guest
  A->>S: invite(email, role)
  S->>S: lock workspace, no member, no live invite, seat free
  S->>S: store SHA-256(token), expires in 72 h
  S->>O: email, body encrypted
  O-->>G: link with the only copy of the token
  alt new person
    G->>G: sign up, verify email, return to the link
  else has an account
    G->>G: sign in
  end
  G->>S: accept(token)
  S->>S: pending, not expired, email matches, seat still free
  S->>S: member + audit + notification + webhook in one transaction
```

A partial key (`activeKey`, null unless pending) lets the database itself reject a second live invite. Resending replaces the hash, so the old link dies.

## Outbox

```mermaid
stateDiagram-v2
  [*] --> PENDING: written with the change
  PENDING --> PROCESSING: leased (FOR UPDATE SKIP LOCKED)
  PROCESSING --> DELIVERED: 2xx
  PROCESSING --> PENDING: failed; wait 15 s, 30 s, 1 min ... 1 h, with jitter
  PROCESSING --> PROCESSING: lease expired, another worker takes it
  PROCESSING --> DEAD_LETTER: attempts used up, or endpoint gone
  DEAD_LETTER --> PENDING: replay
  DELIVERED --> PENDING: replay
```

Delivery is at least once. Receivers should ignore an `X-Webhook-Event-Id` they have seen; replays keep the id. Outside development, webhooks go to public addresses only. The address is checked when connecting, so DNS rebinding does not get around it, and redirects are not followed.

## Billing events

```mermaid
flowchart TD
  A[POST /api/webhooks/billing/provider] --> B{HMAC over raw body valid,<br/>within 300 s?}
  B -- no --> X[401]
  B -- yes --> C{Shape valid, body eventId = header?}
  C -- no --> Y[400]
  C -- yes --> D{Event seen before?}
  D -- same payload --> R[200 + Idempotency-Replayed]
  D -- different payload --> Z[409]
  D -- new --> E[Lock workspace, apply transition]
  E --> F[BillingEvent PROCESSED, IGNORED, or REJECTED]
  F --> G[200]
```

The event id is taken from the signed body. The signature does not cover headers, so trusting the header would let someone replay a captured request under a new id.

An underpaid or wrong-currency event is recorded as `REJECTED` and changes nothing. After a subscription's period ends, the plan holds for 7 days (0 if cancelled), then Free limits apply. Data is never deleted.

## Entitlements

Effective feature = plan includes it, or an operator granted it, unless the workspace opted out. Opt-outs are `{ "csvImportExport": false }` in `WorkspaceSettings.featureFlags`. Grants are `{ "grants": { "csvImportExport": true } }` in the same column. No endpoint writes grants, because that would let an admin unlock paid features; set them with SQL or an admin tool of your own.

Quota errors are 402 `QUOTA_EXCEEDED`; feature errors are 403 `FEATURE_DISABLED`.

## Authentication

`AUTH_MODE` picks an `AuthProvider`. Both serve the same allow-listed paths under `/api/auth`, use the same cookie, and write the same scrypt hash format.

Better Auth's organization plugin is configured with our roles and permission matrix, and it owns `session.activeOrganizationId`. Its HTTP endpoints are not exposed: they would skip last-owner protection, quotas, hashed invitations, and the audit log.

## Errors across bundles

Next.js compiles pages and route handlers into separate module graphs that share one process. A class can exist twice, and `instanceof` then fails. Use `isAppError` and `isUniqueConstraintError`; ESLint rejects `instanceof` on those classes. For the same reason the app instance lives on `globalThis`.

## Stored secrets

| Value | Stored as |
| --- | --- |
| Passwords | scrypt, in `Account.password` |
| API keys, invitation tokens, local-dev session and email tokens | SHA-256 |
| Webhook signing secrets, queued email bodies | AES-256-GCM, bound to their context |
| Better Auth session tokens | Plain in `Session.token` (Better Auth's design); the cookie adds a signature |

Logs and audit snapshots pass through `src/lib/redact.ts`. `AuditLog` has no update or delete in the Store, and a database trigger blocks both.
