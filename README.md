# Decipedia

Decipedia is a Next.js App Router frontend for a community knowledge commons. The interface runs in an explicitly labeled demo mode by default. Fixture content and locally created articles, revisions, bookmarks, drafts, preferences, activity, and notifications are stored in this browser only and are never presented as verified on-chain data.

## Development

```bash
pnpm install
pnpm dev
```

For a full local environment (dependencies, `.env` secrets, the local Postgres
stack (Supabase CLI) with all migrations, starter content, and the local Gno realm
node), run `pnpm setup` once — or again any time; it is idempotent. It leaves
`gnodev` running detached on port 26657 but does not start the dev servers:
run `pnpm dev`, `pnpm backend:dev` and optionally `pnpm gno:indexer` yourself.

Useful checks:

```bash
pnpm typecheck
pnpm test
pnpm build
```

`pnpm test:all` runs the backend, frontend, Gno, and Playwright e2e suites. Playwright creates `.env.e2e` from `.env.e2e.example` on first run; API-mode e2e still needs local Supabase with migrations and imported content. Gno tests use `GNOROOT`, `--gnoroot=PATH`, or an existing checkout in a standard location; if none is usable, `test:all` clones the Gno source into the ignored `.gno-source/` directory. Set `DECIPEDIA_TEST_DATABASE_URL` to include the DB-backed backend suites. Stop `pnpm dev` before e2e; Next.js allows only one dev server for this project. API-mode e2e reuses a healthy backend already listening on `BACKEND_API_URL`, or starts one from `.env.e2e`. Use flags such as `--skip-e2e`, `--skip-gno`, or `--e2e=demo` to narrow the run.

## Routes

The App Router owns navigation and 404 behavior. The shared shell is in `app/decipedia-app.tsx`; page views are rendered by their route files under `app/`. Article content is rendered as sanitized GitHub-flavored Markdown.

## Data and integrations

Content and account storage are configured independently. `NEXT_PUBLIC_CONTENT_MODE` selects `demo` or `api` content and must be set explicitly for production. `NEXT_PUBLIC_ACCOUNT_MODE` selects `wallet` (default: profile, drafts, bookmarks, preferences and notifications are stored by the backend and require wallet sign-in) or `local` (browser-only demo data).

Demo content mode keeps demo article revisions, activity, and notifications in browser demo storage. API content mode uses the approved contract in `openapi/openapi.yaml`, server-only HTTP repositories in `lib/api-repositories.ts`, and same-origin Next.js route handlers under `/api/content/*`; public pages never fall back to demo fixtures after an API error. Configure the server-only `BACKEND_API_URL` to the approved backend base URL ending in `/v1/`. Private identity, contribution, notification, draft, bookmark, and preference calls authenticate with the wallet session described below. The contract file describes expected API behavior but does not prove that a backend or staging deployment is live. Publication writes and wallet transactions remain disabled until the deployed realm and transaction contract are separately confirmed.

### Wallet authentication

Sign-in is a wallet challenge, not a bearer address. The browser calls `POST /api/auth/challenge`, which rate-limits the caller and proxies `POST /v1/auth/challenge` on the backend; the backend stores a nonce and a secret hash in `content.auth_challenges` (5-minute expiry, single use). The wallet adapter then calls the realm's `Login(nonce)` function through Adena's `DoContract`, and the browser posts the transaction hash to `POST /api/auth/verify`. The backend confirms the transaction succeeded on the configured realm, checks the signer/nonce, consumes the challenge, and returns an HMAC session token (7-day TTL) stored in the httpOnly `deci_session` cookie. Private `/api/content/*` calls forward it as `Authorization: Bearer`; the cookie is deleted on sign-out or account switch. Sessions are stored in `content.auth_sessions` and revoked on sign-out (`POST /v1/me/logout`). The backend's `/v1/auth/*` endpoints require the `x-internal-key` header (`INTERNAL_API_KEY`), which only the Next.js server sends.

The sign-in rate limiter is in-memory and per server instance, so on Vercel also add a WAF rate-limit rule for `/api/auth/*`. It keys on `x-forwarded-for`; the edge must overwrite client-supplied values (Vercel does — verify this on any other host, and note that requests without a forwarded IP share one bucket).

Account data lives in the backend's `content.account_*` tables, keyed by the wallet address from the verified session token. Access control is enforced in the backend; the database is never exposed to browsers.

## Backend

The Node.js content backend lives in `backend/` (`pnpm --filter @decipedia/backend dev|start|test`). It reads the repo-root `.env.development.local` first, then `backend/.env.local` for backend-only overrides — see `backend/.env.example` for the required variables (`DATABASE_URL`, `SESSION_SECRET`, `INTERNAL_API_KEY`, `BACKEND_PORT`, `CORS_ALLOWED_ORIGINS`, Gno RPC/realm settings). Apply migrations in `supabase/migrations/` before first use, then seed editorial content with `node backend/scripts/import-content.mjs`. Imported revisions are always `unverified`; only the trusted chain indexer path (`backend/src/services/indexing-service.mjs`) may confirm transactions. Contributor profiles are linked to accounts via claim tokens issued by `node backend/scripts/issue-claim-token.mjs`, redeemed through `POST /v1/me/contributor-link`, and manageable from Settings → Profile in API mode.

### Chain indexer

`node backend/scripts/gno-indexer.mjs` polls `content.article_revisions` for `pending` revisions carrying a transaction hash, verifies each against the Gno RPC (`GNO_RPC_URL`, default `https://gno.land`), checks that the configured realm state (`GNO_REALM_PATH`, optional `GNO_INDEXER_STATE_PATH` template) contains the revision's stored content hash, and records the outcome through `recordChainConfirmation` — which is idempotent and safe to retry. Run it with `DATABASE_URL` pointed at the `decipedia_indexer` login role in production (see `supabase/migrations/20261208000000_backend_roles.sql`); the API itself should use a `decipedia_backend` login so it cannot write verification columns. Set `GNO_INDEXER_ONCE=1` for a single pass (e.g. cron).

### Content readiness

`content-import/` currently ships a single starter editorial article. `decipedia-content/` is a scaffold for a real approved corpus (manifest + Markdown + `editorial-provenance.csv`); import it with `node backend/scripts/import-content.mjs ./decipedia-content`. Do not present starter or scaffold content as genuine community publications.

### Gno realm

`decipedia-gno/` contains a deployable Gno realm. It implements `PublishArticle`, the stateless `Login` sign-in attestation, plus query/`Render` functions and the exact `decipedia-content-hash/v1` canonicalization the indexer compares against. The local module path is `gno.land/r/dev/articles`; shared-network deployments must use an address-owned namespace such as `gno.land/r/<your-g1-address>/articles`. Install the Gno toolchain, then run `pnpm gno:test` and `pnpm gno:local`. See `decipedia-gno/README.md` for signatures, state layout, local RPC commands, deployment instructions and indexer wiring.

### Staging deployment

`render.yaml` is a Render blueprint for the backend (`pnpm --filter @decipedia/backend start`, health check `/v1/health`). Fill in the `sync:false` env vars, apply `supabase/migrations/` to the staging database first, then set the frontend's `BACKEND_API_URL` to `https://<service>/v1/` and update `openapi/openapi.yaml`'s `servers:` entry.

The staging smoke suite runs with `STAGING_BASE_URL` and optionally
`STAGING_API_URL`: `pnpm test:e2e:staging`. CI skips that job's test step until
those secrets are configured. Before mainnet, run
`pnpm gno:benchmark` against the local realm; `gnodev` supplies the local
account and no faucet is involved. Give the benchmark a local `gnokey` name
with `GNO_KEY` when running it. It simulates 1KB, 5KB, 10KB, 25KB and 50KB
`PublishArticle` calls and reports gas, storage delta and total transaction
cost without broadcasting. Override the Gno environment variables only when
deliberately benchmarking a shared network.

See `.env.example` for supported configuration names. No wallet or backend credentials are required for demo content.

For local publication verification, run `pnpm gno:indexer` separately from the
API. It loads `.env.development.local` and `backend/.env.local`, verifies that
the RPC reports network `dev`, and polls the local publication intents every
five seconds using the defaults in `backend/.env.example`.
