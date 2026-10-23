# DEPLOYMENT

Handoff §46, §49, §53–56, §58. **No deployment, account creation or paid service without explicit owner authorization.**

## 1. Environments (handoff §55)

| Env | App | Database | Files | Email |
|---|---|---|---|---|
| Local | `pnpm dev` | Supabase CLI local stack (Docker) — D-03 | R2 dev bucket or local stub (MinIO not required; a filesystem adapter behind the same interface is acceptable for local) | Resend test mode / console adapter |
| Preview / Staging | Vercel Preview (per PR) | Supabase staging project (free tier) | R2 `*-staging` buckets | Resend, restricted recipients |
| Production | Vercel Production | Supabase production project (Pro at launch) | R2 `*-prod` buckets | Resend with verified domain |

Production data never flows to local or staging.

## 2. Tooling prerequisites (local)

- Node 24 LTS (installed), **pnpm** (via `npm i -g pnpm` or Corepack) — not yet installed.
- **Docker Desktop** — not yet installed (owner action, D-03).
- Supabase CLI as a dev dependency (`pnpm dlx supabase` / `devDependency`), Vercel CLI optional.
- GitHub CLI (installed) for the private repo when authorized.

## 3. Git workflow

- Default branch `main` (rename from `master` at M1, before the remote exists).
- One branch per milestone or sub-task: `m{n}/{short-topic}` (e.g. `m3/catalogue-admin`); setup branch `setup/m0-docs`.
- Commits: imperative summary, body explaining why; include the attribution trailer configured for Claude Code. Small, verified commits; one checkpoint commit per accepted milestone, tagged `m{n}`.
- Merge to `main` only after the milestone gate (TESTING.md §6). Fast-forward or squash; no force-push to `main`; never rewrite published history.
- Only the orchestrator commits; subagents never run `git commit`/`push`.
- Before any push: confirm no secrets (`git diff --cached` review + GitHub secret scanning).
- Remote: private GitHub repo created only with owner authorization; branch protection on `main` requiring CI.

## 4. CI (GitHub Actions)

`.github/workflows/ci.yml` (created in M1):
1. Checkout, setup pnpm + Node 24, install with frozen lockfile (cache).
2. `pnpm lint` → `pnpm typecheck` → `pnpm test`.
3. Start Supabase local (`supabase start`), migrate, seed → `pnpm test:integration`.
4. `pnpm build` → `pnpm test:e2e` (Playwright, Chromium).
5. `pnpm audit --prod --audit-level high`.
Dependabot (npm + GitHub Actions) weekly.

## 5. CD (when authorized)

- Vercel Git integration: PR → Preview deploy; `main` → Production deploy **only after the owner enables it**.
- DB migrations: run by an explicit manual GitHub Actions workflow (`workflow_dispatch`) per environment using environment secrets and required reviewer — never automatically on deploy in V1.
- Rollback: Vercel instant rollback for app; migrations are forward-only, written to be backward compatible with the previous app version.

## 6. Secrets per environment

Variables (names only; values in Vercel/Supabase/GitHub environments):
`APP_ENV` (`local|test|staging|production`; deployed environments must set it — fail-closed), `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` (server-only: the browser never talks to Supabase), `SUPABASE_SERVICE_ROLE_KEY` (only if needed for admin provisioning scripts), `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_PUBLIC_BUCKET`, `R2_PRIVATE_BUCKET`, `NEXT_PUBLIC_ASSET_BASE_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`, `CRON_SECRET`, `APP_BASE_URL`, `TOKEN_HASH_PEPPER` (required in staging/production), `TOKEN_ENCRYPTION_KEY` (32-byte base64, required in staging/production, D-D17), `TOKEN_ENCRYPTION_KEY_VERSION` / `TOKEN_ENCRYPTION_KEY_PREVIOUS` (optional, key rotation, D-D25), `TRUST_PROXY_XFF` (optional, only behind a trusted non-Vercel proxy), `NEXT_PUBLIC_BRAND_NAME` (D-D5). Hosted Supabase: enable Auth CAPTCHA (Turnstile), leaked-password protection, secure password change, and disable auto-exposure of new tables; after migrating, re-run the RLS/privilege queries from `tests/integration/rls.test.ts`. `.env.example` lists them with empty values.

## 7. Domain and DNS (handoff §49)

- Registrar is independent of hosting; compare reputable registrars on **renewal** price; Cloudflare Registrar is a likely long-term option. Changing registrar later is a domain transfer and does not move application code.
- DNS on Cloudflare: apex/`www` → Vercel (DNS-only records), `cdn.` → R2 public bucket custom domain, Resend DKIM/SPF/DMARC records, Google Workspace MX when adopted (timing OPEN).
- Business name and domain are **OPEN (D-O5)**.

## 8. Cost (handoff §58)

Development ≈ $0/month on free tiers. Production launch ≈ US$45/month core (Vercel Pro + Supabase Pro). Principle: do not save $10–20/month by adding major technical or operational complexity. Any paid plan requires owner approval.

## 9. Launch checklist (M8, for owner approval)

Domain verified; Resend domain verified; Turnstile production keys; Sentry/PostHog projects; Supabase prod project with backups (PITR optional), auth signups disabled, admin created, MFA available; R2 prod buckets + CDN domain; env vars set; migrations applied via manual workflow; smoke test; privacy/terms text supplied by owner.
