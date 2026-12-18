# web-saas-base

A multi-tenant B2B SaaS foundation to clone and remodel: workspaces, roles, plans, API keys, signed webhooks, and an audit trail, with one sample entity (`StarterRecord`) to replace with your own.

Next.js 16, React 19, Tailwind 4, Prisma 7 on PostgreSQL or Supabase, Better Auth, Zod, Pino, Vitest.

## Run it

```bash
npm install
npm run dev
```

Open <http://localhost:3000/dev> and click a demo user. No database, keys, or `.env` file needed: data lives in memory and resets when the server stops.

Two workspaces are seeded, Org A (Pro) and Org B (Free), each with an owner, admin, member, and viewer. Every password is `Demo-Passw0rd!`.

Worth trying on `/dev`:

1. Sign in as Org A's owner, then open Org B as its viewer and compare the menus.
2. Invite someone from **Team** and open the link from the dev mailbox.
3. Add a webhook endpoint with **Use the local test receiver**, change a record, then **Send what is due**.
4. Send a valid, duplicate, tampered, and underpaid payment to Org B.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | App with hot reload |
| `npm run check` | Typecheck, lint, tests, and build |
| `npm test` | Offline suite against the memory store and the real route handlers |
| `npm run test:postgres` | The same suite, plus Better Auth, on PostgreSQL. Needs `TEST_DATABASE_URL`; **truncates it** |
| `npm run smoke` | Real HTTP checks against a running dev server |
| `npm run worker` | Outbox worker (PostgreSQL only) |
| `npm run db:migrate` / `db:deploy` / `db:seed` | Create a migration / apply migrations / add demo data |

Everything works on Windows, macOS, and Linux. Node 20.19+, 22.12+, or 24+.

## Use PostgreSQL

```bash
cp .env.example .env     # set DATA_DRIVER, DATABASE_URL, AUTH_MODE=better-auth, AUTH_SECRET
npm run db:deploy
npm run db:seed          # optional
npm run dev
```

**Supabase:** put the transaction pooler (port 6543) in `DATABASE_URL` and the direct or session connection (5432) in `DIRECT_URL`, which only migrations use. Migration `0002` turns on row level security with no policies, so Supabase's public Data API cannot read these tables. The app connects as the table owner, which is not affected. If you connect as another role, grant it `BYPASSRLS` or add policies.

**The whole production stack locally:** `docker compose up --build`.

## Deploy

1. Set `APP_URL`, `DATABASE_URL`, `AUTH_SECRET`, and `ENCRYPTION_KEY`. `.env.example` explains every variable.
2. Set `EMAIL_PROVIDER=resend` with `RESEND_API_KEY`. Without it nobody receives verification, reset, or invitation emails; the server logs a warning.
3. Run `npm run db:deploy` before each release.
4. Run `npm run worker` as a second process. It delivers webhooks and retries email.

The server refuses to start in production with local-dev auth, the memory store, the dev workbench, weak secrets, or rate limiting off.

## Know before you scale

- **Rate limits are per process.** With several instances, implement the `RateLimiter` interface in `src/server/http/rate-limit.ts` over Redis.
- **Plan prices are placeholders** in `src/domain/plans.ts`.
- **Audit retention hides old entries; it does not delete them.**
- **Resend and Africa's Talking adapters are written but have not been run against the live services.**

## Troubleshooting

- **`Failed to fetch ... binaries.prisma.sh` during install:** your network blocks Prisma's engine download. Allow that host. If you only need memory mode, set `PRISMA_SCHEMA_ENGINE_BINARY` to the path of any existing file: `prisma generate` does not use the engine, only migrations do.
- **Port 3000 is taken:** Next.js picks another and everything works, but links in emails use `APP_URL`.

## More

[Architecture](docs/ARCHITECTURE.md), [Remodeling guide](docs/REMODELING_GUIDE.md), [M-Pesa](docs/MPESA_INTEGRATION.md), [Android](docs/ANDROID_CLIENT.md), [OpenAPI](openapi.yaml), [notes for AI assistants](AGENTS.md)
