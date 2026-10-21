# PROGRESS

Resume log. Update at the end of every working session: state, evidence, next step, blockers.

## Current state

- **Milestone:** M0 complete (setup). **Next:** M1 — Foundation, infrastructure and schema ([IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md)).
- **Branch:** `setup/m0-docs` (to merge into `master`, which becomes `main` at the start of M1).
- **Application code:** none yet (intentionally).

## Blockers for M1 (owner actions)

1. Install **Docker Desktop** (D-03) — needed for the Supabase local stack and integration tests.
2. Install **pnpm** (`npm i -g pnpm`) or authorize the orchestrator to install it.
3. No external accounts are needed for M1 (local adapters cover R2/Resend/Turnstile/Sentry/PostHog).

## Session log

### 2026-10-21 — M0: architecture, documentation, agents

Done:
- Full handoff review; architecture plan approved by owner with decisions D-01…D-04.
- Created `/docs` (PROJECT, ARCHITECTURE, DATABASE, SECURITY, PRICING_ENGINE, SHIPPING_ENGINE, ORDER_LIFECYCLE, ADMIN, STOREFRONT, API, IMPORTS, EMAIL, TESTING, DEPLOYMENT, AGENTS, IMPLEMENTATION_PLAN, REQUIREMENTS_MATRIX, DECISIONS, PROGRESS) and root `CLAUDE.md`.
- Configured agents in `.claude/agents/`: frontend-builder, backend-builder, commerce-engine, test-engineer (`sonnet`), security-reviewer (`opus`, read-only tools).
- `.claude/settings.json`: PreToolUse protection hook (`.claude/hooks/protect-files.mjs`) + deny rules for env-file reads, force-push, prod deploys and remote DB pushes. Agent teams not enabled.
- Repo tooling: `.gitignore`, `.gitattributes` (LF), `.editorconfig`, `.nvmrc` (24), `.env.example`.

Verification evidence:
- Handoff unchanged: `git hash-object` = HEAD blob `ab760ea9b31f7136a86065ce5f786e1c64943aa0`.
- Hook: 14/14 scripted cases pass (handoff writes blocked via Write/Edit/Bash/PowerShell, subagent writes to orchestrator paths blocked, reads and normal writes allowed, malformed input ignored). The hook also blocked a live shell command in this session that combined the handoff filename with a `>` redirect.
- Agents: a fresh headless Claude Code session (v2.1.306) loaded all five project agents with the intended tool lists; spawned `commerce-engine` reported `claude-sonnet-5-5` and `security-reviewer` reported `claude-opus-5-5`.
- Docs: automated check of all internal links and heading anchors, required-file presence, and that every referenced decision ID exists in DECISIONS.md — passing.
- Manual cross-check of every handoff section against the docs → [REQUIREMENTS_MATRIX.md](REQUIREMENTS_MATRIX.md). Engineering inventions not in the handoff are labelled APPROVED or PROPOSED in DECISIONS.md (D-05…D-28, D-P1…D-P10).

Open owner decisions: see [DECISIONS.md § Open](DECISIONS.md#open-business-decisions-do-not-implement-beyond-neutral-placeholders) (D-O1…D-O11). Visual references (D-O7) to be requested before the M8 design pass.

Next step: once Docker + pnpm are installed, start M1 on branch `m1/foundation` (orchestrator scaffolds and writes `src/contracts`, then backend-builder ∥ test-engineer; commerce-engine may start M2 once `src/contracts/engine.ts` is committed).
