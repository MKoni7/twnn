# AGENTS — specialist subagent workflow

Configured in `.claude/agents/` (project scope). Agent teams (experimental) are **not enabled**.

## Roles

| Agent | Model | Mandate | Writes |
|---|---|---|---|
| **Orchestrator** (main session) | Opus (latest) | Architecture, contracts, status machine design, task briefs, integration, milestone verification, commits, docs of record | `docs/**`, `CLAUDE.md`, `src/contracts/**`, `src/components/ui/**`, root config, `.claude/**` |
| `frontend-builder` | `sonnet` (latest Sonnet) | Storefront, product discovery, product pages, request cart, customer flows (request item, tracking, reviews), responsive UI, accessibility | `src/app/(store)/**`, `src/app/order/**`, `src/components/store/**`, storefront hooks/styles under `src/components/store` |
| `backend-builder` | `sonnet` | DB schema/migrations/seed, server queries and services, admin UI and workflows (orders, customers, suppliers, batches, warehouse, hauls, imports, reviews, settings), route handlers, integrations, transactional integrity | `src/db/**`, `src/server/**`, `src/lib/**`, `src/app/admin/**`, `src/app/api/**`, `src/components/admin/**`, `src/domain/orders/**`, `src/middleware.ts` |
| `commerce-engine` | `sonnet` | FX, pricing, rounding, domestic allocation, shipping estimation, haul allocation, expected/actual profit — pure functions + exhaustive tests | `src/domain/{money,fx,pricing,shipping,profit}/**` |
| `test-engineer` | `sonnet` | Integration, E2E, regression, leak canaries, fixtures, browser validation, acceptance verification | `tests/**`, `vitest.*.config.ts`, `playwright.config.ts` |
| `security-reviewer` | `opus` (latest Opus) | Threat review, authn/authz audit, public/private boundary, token security, uploads, secrets, integrations | Nothing (read-only); returns a findings report |

Opus is used for coordination, architecture, hard integrations and final critical reviews; Sonnet writes most bounded implementation code.

## Document loading (handoff §65)

Every agent reads `docs/PROJECT.md` and the task brief first, then only its listed docs:

| Agent | Docs |
|---|---|
| frontend-builder | STOREFRONT, API, ARCHITECTURE §2/§9/§11, `src/contracts/public.ts` + `inputs.ts` |
| backend-builder | ARCHITECTURE, DATABASE, API, ORDER_LIFECYCLE, ADMIN, SECURITY §3–7, IMPORTS / EMAIL when relevant |
| commerce-engine | PRICING_ENGINE, SHIPPING_ENGINE, `src/contracts/engine.ts` + `settings.ts` + `money.ts` |
| test-engineer | TESTING, IMPLEMENTATION_PLAN (current milestone), docs for the area under test |
| security-reviewer | SECURITY, ARCHITECTURE, DATABASE, API |

The original handoff is consulted only to resolve a doc ambiguity — and the ambiguity is then reported to the orchestrator.

## Ownership and parallel work

1. Each path has exactly one owner (table above). Agents edit only their paths. Need a change elsewhere → report it in the output; do not make it.
2. Parallel agents only after the shared contracts for that milestone are committed. Typical pairs: backend ∥ commerce-engine (M1–M2), backend ∥ frontend (M3–M5, M7), test-engineer alongside builders writing tests from acceptance criteria.
3. Never two agents on the same directory at the same time. Use separate git worktrees if two agents run simultaneously and the orchestrator decides isolation is needed.
4. The orchestrator checks `git diff --stat` against ownership before every commit; out-of-scope edits are reverted or re-assigned.

## Change control

Implementation agents **may not** change:
- `docs/**` (except proposing text in their report), `CLAUDE.md`, the handoff file
- `src/contracts/**` (shared interfaces)
- LOCKED/APPROVED rules in any doc, enum values, the status machine's transition table, DB tables/columns removal or rename
- `.claude/**`, CI config, `package.json` dependencies (may *request* a dependency with justification)

If a task can't be done within those limits, the agent stops and returns a **Contract/Decision Request**: what is blocked, the proposed change, alternatives, impact. The orchestrator decides (or escalates to the owner per DECISIONS.md), commits the change separately, and re-briefs.

Hard guard: `.claude/hooks/protect-files.mjs` (PreToolUse) blocks Write/Edit of the handoff for everyone, and blocks subagent writes to `docs/`, `CLAUDE.md`, `src/contracts/`, `.claude/` when the hook input identifies a subagent.

## Task brief template (orchestrator → agent)

```text
Milestone / task id:
Goal (1–2 sentences):
Docs to read: PROJECT.md + …
Contracts to use (frozen): src/contracts/…
Files you own for this task: …
Out of scope: …
Acceptance criteria: (copied from IMPLEMENTATION_PLAN)
Required checks: pnpm lint, pnpm typecheck, pnpm test [--filter], …
Report format: see AGENTS.md § Reporting
```

## Reporting (every agent, every task)

```text
## Result: DONE | PARTIAL | BLOCKED
### Files changed (path — purpose)
### Checks run (command → actual result, paste failures)
### Acceptance criteria (each: met / not met / not verifiable + evidence)
### Deviations, assumptions, and Contract/Decision Requests
### Follow-ups for other owners
```
Never report success without having run the checks. Security reviewer uses its own format (see its agent file).

## Escalation to the owner

Orchestrator asks the owner (not agents) for: changes to LOCKED requirements, OPEN business decisions, paid services, destructive operations, production deployments, final visual direction.
