# Claude handoff prompt — revenue import technical checkpoint

You are continuing the Hai Kieu grocery application in the isolated Quick Checkout/frontend worktree. Do not edit another agent's worktree or overwrite unrelated changes. This branch is `codex/revenue-import-engine`; review its current diff/PR before integrating.

## Objective

Independently audit and integrate a technical foundation for legacy S2A archives and incremental bank-statement imports. The owner wants resumable multi-PDF sessions, reliable financial extraction, source traceability, safe classification, and daily reconciliation. Do not make production writes, apply the production migration, merge, or deploy.

## Read first

- `docs/REVENUE_IMPORT_TECHNICAL_SPEC.md`
- `docs/REVENUE_IMPORT_PROGRESS.md`
- `docs/REVENUE_IMPORT_CODEX_REPORT.md`
- `supabase/migrations/20261129130000_revenue_import_engine.sql`
- `src/lib/revenueImport/domain.js`
- `src/lib/revenueImport/reconcile.js`
- `src/lib/revenueImport/s2aConversion.js`
- `src/lib/revenueImport/service.js`
- `src/utils/pdfPageRenderer.js`
- `supabase/functions/_shared/bankStatementOcrPrompt.js`
- `supabase/functions/ocr-bank-statement-page/index.ts`

## Current integration interfaces

Pure functions for exact VND/date parsing, OCR field validation, page coverage, duplicate candidates, S2A archival mapping, bank aggregation, daily reconciliation, running-balance checks, and bounded page concurrency are in `src/lib/revenueImport/domain.js`, `s2aConversion.js`, and `reconcile.js`.

PDF renderer: `createPdfPageRenderer(file, options)` returns `pageCount`, `renderPage(pdfPageIndex, options)` and `close()`.

Persistence services in `service.js` expose session creation/listing/progress, PDF upload/retry, page-row creation, compare-and-set page checkpoints, page OCR processing, record persistence, signed source URLs, S2A archival, and separate reconciliation records. These signatures are a checkpoint contract; coordinate any changes with the frontend caller.

The current branch does not yet contain a complete multi-file import UI/job runner. Build the functional entry point and operator review flow around real persisted progress rather than fake percentages. Support adding PDFs to an existing session, overlaps, reverse-order pages, gaps, retrying only failed pages, source-page viewing, OCR field correction, and explicit transaction classification. Process only image-based pages through OCR; use local PDF text whenever sufficient.

## Non-negotiable financial and safety rules

1. Preserve January–March 2026 reported S2A source values and documents. S2A conversion must remain a separate internal/archive view; never overwrite or automatically insert into `sales_tickets`.
2. Bank statements may cover protected periods. Import them for comparison only. Do not apply adjustments or add bank receipts to an S1A total.
3. Keep VND arithmetic exact. Reject or flag uncertain dates, amounts, debit/credit direction, balances, and descriptions; never invent a value to balance a statement.
4. Never drop a page/transaction automatically based on perceptual hash or date+amount. Preserve ambiguous duplicates as review candidates.
5. Check balances only across truly adjacent rows/pages with verified page evidence; never bridge gaps or assume a zero opening balance.
6. Keep sales receipts, previously recorded cash deposits, transfers, loans/capital, refunds, other non-sales inflows, and unknown transactions distinct. Sales classification requires evidence and explicit confirmation.
7. Keep unknown historical cash unknown. Do not allocate fabricated cash revenue or force any annual total to fit a tax threshold.
8. Do not log raw account data, descriptions, OCR page images, API keys, or provider response bodies. External OCR requires explicit privacy acknowledgement and a server-side key.
9. Preserve unrelated edits and do not modify the Codex feature worktree from the Claude worktree. Coordinate interface/schema changes through a reviewable commit or message.

## Audit work requested

- Verify migration idempotency, RLS, storage path security, audit behavior, constraints, page state transitions, and recovery after partial failure against real PostgreSQL.
- Review service idempotency, concurrent page claims, pagination limits, and whether `processBankStatementPage` can safely resume after a commit/checkpoint split.
- Validate that OCR truncation/schema errors fail closed and that no output can silently become a verified sales amount.
- Ensure page coverage is computed from printed page numbers and explicit expected count, not uploaded PDF page counts alone.
- Design a real fixture-based accuracy test when the owner supplies `BCT_Thang3.pdf` and the Agribank statement image. The current repository has neither; do not report simulated accuracy as real.
- Finish mobile and desktop UI integration with actual progress, missing-page and duplicate hints, source evidence, recoverable exceptions, and a daily reconciliation preview. Keep the flow simple for a traditional grocery store operator.
- Re-run focused and full regression suites after your changes. The current baseline full suite has a separate Quick Checkout registry failure documented in the progress report.

## Finish criteria

Deliver a reviewable commit/PR update with the interface changes documented. State which modules are stable and which changed. Do not merge, deploy, or apply production migrations automatically. Report actual results and retain blockers where source documents or provider credentials are unavailable.
