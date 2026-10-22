## What and why

## Milestone / acceptance criteria
<!-- docs/IMPLEMENTATION_PLAN.md — list each criterion touched and how it was verified -->

## Checks run (paste real results)
- [ ] `pnpm lint`
- [ ] `pnpm typecheck`
- [ ] `pnpm test`
- [ ] `pnpm test:integration`
- [ ] `pnpm build`
- [ ] `pnpm test:e2e` (if UI/flows changed)

## Safety
- [ ] No secrets, `.env*` files or real customer data
- [ ] No private supplier/cost/margin data in public DTOs, client bundles, analytics or logs
- [ ] Money computed server-side via `src/domain`; client-sent prices ignored
- [ ] Contracts/docs/LOCKED rules unchanged, or the change is recorded in docs/DECISIONS.md
- [ ] New runtime dependencies justified below
