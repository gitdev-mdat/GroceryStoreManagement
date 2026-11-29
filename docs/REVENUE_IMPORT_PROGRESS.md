# Revenue import progress

Current milestone: **technical checkpoint — resumable data and OCR foundation**.

## Completed

- Inspected current S2A import, `sales_tickets`, accounting locks, existing OCR patterns, and latest `origin/main` before creating the isolated `codex/revenue-import-engine` worktree.
- Added additive owner-scoped import session/file/page/record/reconciliation/audit schema and private PDF storage policies.
- Added exact VND/date normalization, S2A archive-only mapping, bank OCR validation, duplicate candidate detection, page coverage, running-balance checks, daily categorization, and reconciliation reports that never write to `sales_tickets`.
- Added PDF.js per-page renderer, bounded OCR request/parser contracts, persistent page checkpoints, resumable file uploads, and protection for reported S2A months Jan–Mar 2026 in both planning and write paths.
- Fixed retry behavior so a partially persisted bank page reads back saved review/duplicate flags without considering the same persisted row a second transaction.
- Added focused unit/integration tests and migration safety documentation.

## Checkpoint test results

- Targeted revenue-import, OCR prompt, history-import, and PGlite migration tests: **25 passed, 0 failed**.
- Full test suite: **196 passed, 1 failed**. The sole failure is the existing unrelated `tests/quickCheckoutReleaseMigration.test.js` registry snapshot check; the test itself asks to regenerate the Quick Checkout registry. No unrelated registry files were changed.
- `npm run build`: **passed**. Vite reports the existing/expected S2A import chunk at about 520 kB and a chunk-size advisory.
- PostgreSQL 16 local integration smoke test: migration applied twice; owner RLS, private storage policies, integral VND, page lifecycle, source type guard, audit events, and unchanged existing S2A revenue row passed.
- `npm ci` reports existing npm audit findings (21 vulnerabilities). Dependency audit remediation is outside this technical checkpoint.

## Current active review areas

- `src/lib/revenueImport/service.js`: client persistence and recovery orchestration, especially concurrent retry behavior and readback contracts.
- `supabase/migrations/20261129130000_revenue_import_engine.sql`: migration policy and audit review before any deployment.
- `tests/revenueImport.test.js`, `tests/revenueImportMigration.test.js`, and `tests/historyImport.test.js`: regression coverage as Claude independently audits.

## Stable integration contracts

Pure domain, conversion, and reconciliation interfaces in `src/lib/revenueImport/domain.js`, `s2aConversion.js`, and `reconcile.js`; renderer signature in `src/utils/pdfPageRenderer.js`; OCR request schema in `supabase/functions/_shared/bankStatementOcrPrompt.js`. Their results remain subject to independent audit, but interfaces are ready for UI integration. `service.js` methods are available as checkpoint contracts and should be coordinated before Claude changes their signatures.

## Not verified / blockers

- The supplied `BCT_Thang3.pdf` and Agribank statement image are not available in accessible attachments or the repository. The expected 91 rows and 54,145,000 VND must still be verified against the actual PDF.
- No real statement page has been sent to Gemini. OCR accuracy, numeric accuracy, latency, pages/minute, cost, and provider interruption recovery are not measured.
- The backend/persistence foundation is present; a complete user-facing multi-file session workflow and operator review experience are not complete in this checkpoint.
- No production migration, production record write, deployment, or merge has been performed.

## Delivery

- Base: `origin/main` at `b3e079640661b3f4a9d6a72c1c2a7a3ccb9e6b70`.
- Branch: `codex/revenue-import-engine`.
- Implementation checkpoint commit: `2e8b3f05bc6ee37f172c4c4309fc59d8c9fec82e`.
- Draft PR: [#13 — feat: add resumable revenue import foundation](https://github.com/gitdev-mdat/GroceryStoreManagement/pull/13). The branch head may advance for documentation and review fixes; use the PR head for the latest SHA.
