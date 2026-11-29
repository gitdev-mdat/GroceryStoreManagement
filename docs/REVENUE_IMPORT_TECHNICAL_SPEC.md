# Revenue import technical specification

Status: technical checkpoint for independent review; the feature is not production-ready.

## Scope and safety boundary

This branch adds a resumable import foundation for the reported January–March 2026 S2A books and incremental bank-statement PDFs. It does not write bank-derived revenue into `sales_tickets`, alter submitted S2A totals, or change production data. S2A rows are stored as source evidence in `revenue_import_records`; daily comparisons are stored separately as reconciliation records.

The database change is additive. The migration creates six import/reconciliation tables and a private PDF bucket. It does not alter existing accounting tables or period locks. Production migration and production OCR have not been run.

## PDF parsing and rendering

- Existing `src/utils/s2aPdfParser.js` remains the S2A text parser. Its tax-rate fallback was removed so an absent tax rate stays `null` instead of becoming a made-up value.
- `src/lib/revenueImport/domain.js` classifies PDF pages as text, image, or mixed from extracted page text. The caller should use text extraction first and send only image pages to OCR.
- `src/utils/pdfPageRenderer.js` uses PDF.js (`pdfjs-dist`, lockfile version 6.1.200) in the browser. It renders a requested page on demand, targets a 3.33 scale (about 240 DPI for a standard letter-sized PDF page), caps the canvas at 10 MP, emits JPEG, computes exact-pixel SHA-256 and a 64-bit difference hash, and releases page/canvas resources after each render.
- The renderer opens one PDF at a time and keeps rendered images page-scoped; the upload limit is 20 MiB per source PDF. There is no automatic crop, rotation, deskew, or contrast change yet. Avoiding automatic crop protects dates, amounts, balances, and references from being cut off. Image preprocessing should be added only after using the supplied statement image and checking the complete page visually.
- PDF.js is selected for browser-side text access and rendering, with no document upload required for local parsing. Its official display API supports page rendering to canvas. [PDF.js getting started](https://mozilla.github.io/pdf.js/getting_started/) · [PDF.js rendering example](https://mozilla.github.io/pdf.js/examples/index.html)

## OCR decision and privacy

Bank images use one request per image page to Gemini 2.5 Flash through `supabase/functions/ocr-bank-statement-page`. The function validates the authenticated role, requires explicit privacy acknowledgement, caps the JSON request, accepts supported image MIME types only, uses a server-side `GEMINI_API_KEY`, applies a 120-second provider timeout, requests structured JSON, and never logs raw image contents, transaction descriptions, or provider response bodies. It returns extracted data only; the browser validates it again.

This is a pragmatic first backend because the repository already uses Gemini for OCR and Supabase Edge Functions for server-side provider calls. No accuracy advantage over a dedicated table OCR model has been established. The initial choice is not a permanent library commitment.

Alternatives reviewed:

- **Tesseract:** open-source OCR with Vietnamese language support, but financial table boundaries, multiline cells, and column alignment still need a separate layout/parser stage. Not selected because no real statement fixture is available to benchmark a local pipeline. [Tesseract documentation](https://tesseract-ocr.github.io/tessdoc/)
- **PaddleOCR:** official documentation lists Vietnamese recognition and document/table parsing pipelines. It is a credible candidate for a later privacy-preserving local/server pipeline, but adds model/runtime packaging and infrastructure that has not been justified by measurement. [PaddleOCR multilingual recognition](https://www.paddleocr.ai/main/en/version3.x/algorithm/PP-OCRv5/PP-OCRv5_multi_languages.html) · [PaddleOCR table recognition](https://www.paddleocr.ai/latest/en/index/)
- **Gemini Vision:** selected for this checkpoint, with schema-constrained page-level output. The official pricing page currently distinguishes free-tier and paid-tier data use; the paid standard Gemini 2.5 Flash input rate is listed as $0.30 per million text/image/video tokens and output as $2.50 per million tokens. Cost per statement page is **not measured** because no real statement image was available and token usage is not recorded. Do not send real bank pages through a free tier for this feature without reviewing the current provider terms and privacy decision. [Gemini API pricing and data use](https://ai.google.dev/gemini-api/docs/pricing)

Supabase currently documents bounded Edge Function memory and execution time; therefore processing one page per request is used instead of one long request for an entire statement. The UI/job runner must call pages incrementally and persist each checkpoint. [Supabase Edge Function limits](https://supabase.com/docs/guides/functions/limits)

## Import session and database architecture

The migration `supabase/migrations/20261129130000_revenue_import_engine.sql` adds:

| Table | Purpose |
| --- | --- |
| `revenue_import_sessions` | Owner, import kind, statement metadata, expected page count, status, and checkpoint time. |
| `revenue_import_files` | Original PDF metadata, owner-scoped SHA-256 idempotency, storage path, page count, and upload state. |
| `revenue_import_pages` | PDF index, printed page number, exact/perceptual hashes, extraction state, OCR result, validation, retries, and safe error metadata. |
| `revenue_import_records` | Typed S2A source rows or bank transactions, exact whole-VND fields, provenance, classification, and duplicate-review links. |
| `revenue_reconciliation_records` | Per-date independent comparison of bank receipts, S1A, reported S2A, and separately supported cash. |
| `revenue_import_events` | Append-only insert/update audit summaries without raw transaction descriptions. |

All import tables have owner-scoped RLS and composite foreign keys preserving session/file/page ownership. Authenticated users can select, insert, and update owner rows; the audit event table is read-only to clients and is written through security-definer triggers. There are no client delete grants. Storage is private, limited to PDFs up to 20 MiB, and restricted by owner ID in the first storage path segment.

The migration checks amount fields are integral VND values; bank and S2A fields cannot be mixed; sales classification requires a valid positive credit and explicit confirmation; verified pages are immutable; and a record type must match its session type. Audit summaries omit raw descriptions. Source documents remain private and are served with short-lived signed URLs.

## Page processing lifecycle and contracts

Page states: `pending → processing → extracted/validated/needs_review/failed`; operator validation may move a ready page to `verified`. Failed pages can be retried. Compare-and-set updates include state and `updated_at`, preventing concurrent workers from silently overwriting each other. Verified pages cannot be changed. Session status and page coverage are recalculated from persisted rows; expected coverage is considered complete only when an explicit expected page count is present and all printed numbers 1..N occur exactly once.

The stable functional interfaces intended for frontend integration are:

- `src/lib/revenueImport/domain.js`: `parseVndAmount`, `normalizeStatementDate`, `classifyPdfPages`, `normalizeBankOcrPage`, `summarizePageCoverage`, `comparePerceptualHashes`, `findTransactionDuplicateCandidates`, and `sha256Hex`.
- `src/lib/revenueImport/reconcile.js`: `aggregateBankTransactions`, `reconcileDailyRevenue`, `reconcileRunningBalances`, and `mapWithConcurrency`.
- `src/lib/revenueImport/s2aConversion.js`: `mapS2aRowsForArchive` and `aggregateArchivedS2a`; results explicitly state `writesToSalesTickets: false`.
- `src/utils/pdfPageRenderer.js`: `createPdfPageRenderer(file, options)` → `{ pageCount, renderPage(pageNumber, options), close() }`.
- `supabase/functions/_shared/bankStatementOcrPrompt.js`: model, prompt, response schema, image validation, and bounded JSON parser shared by the Edge Function tests.

Persistence/service contracts are available but remain under active review in `src/lib/revenueImport/service.js`:

- `createRevenueImportSession(client, input)`
- `addRevenueImportPdf(client, { sessionId, file })`
- `createRevenueImportPageRows(client, { ownerId, sessionId, fileId, pageCount, sourceKind })`
- `refreshRevenueImportSessionStatus(client, sessionId)`
- `checkpointRevenueImportPage(client, pageId, next)`
- `saveRevenueImportRecords(client, { ownerId, sessionId, pageId, records })`
- `saveArchivedS2aPage(client, { ownerId, sessionId, pageId, pageNumber, parsedRows })`
- `requestBankStatementPageOcr(client, { image, mimeType, privacyAcknowledged, signal })`
- `processBankStatementPage(client, { renderer, page, privacyAcknowledged, signal })`
- `createRevenueImportFileSignedUrl`, `listRevenueImportSessions`, `getRevenueImportSessionProgress`, `saveDailyRevenueReconciliation`

The caller owns PDF lifecycle (`createPdfPageRenderer` and `close()`), schedules bounded page concurrency, asks for privacy acknowledgement before external OCR, and explicitly records validation/classification decisions. These contracts are a checkpoint for integration, not a claim that a complete import UI/job runner exists.

## Validation, deduplication, aggregation

- VND amounts are parsed to `BigInt`; ambiguous comma formats, unsafe JavaScript numbers, fractions, and invalid dates are rejected to `null` for review.
- OCR output is untrusted. Missing/invalid date, amount, balance, description, or debit/credit direction stays unknown and adds an uncertain-field marker. A page with no rows or truncated output cannot validate automatically.
- File duplicate detection uses owner + SHA-256. Page exact hash and perceptual hash are signals for review, not automatic deletion. Printed-page overlap is separately reported.
- Transaction candidates require a matching date, debit/credit, running balance, plus matching normalized description or reference. Candidate rows remain stored and require review. Same date/amount by itself is never enough to discard a legitimate transaction.
- Running balances use `previous balance + current credit − current debit`. They are checked only on adjacent rows or adjacent verified pages. Gaps are reported, never bridged. An opening balance is checked only when explicitly provided and the first printed page is page 1.
- `aggregateBankTransactions` is one pass over rows (expected O(n) time and O(k) daily-map space), keeping inflows, verified sales, previously-recorded cash deposits, other non-sales, unresolved credit, and debits separate. Confirmation and validation are required before a sales receipt contributes to verified bank sales.
- `reconcileDailyRevenue` compares independent totals and returns a report only. It never adds bank receipts to an existing S1A total and never writes a correction. Unsupported historical cash remains `null`/unknown.

## Apply and rollback safety

Apply only after owner approval and a reviewed deployment plan. First apply the additive migration to a disposable/local or staging PostgreSQL project, verify RLS/storage configuration, then deploy the application and Edge Function only after regression review. Production is explicitly out of scope for this branch.

Application rollback: disable/remove the import entry point and Edge Function invocation, leaving import tables, private PDFs, audit events, and parsed evidence intact for review. This migration intentionally has no automatic destructive `DROP` rollback. Delete/drop new tables or the storage bucket only under a separately approved retention decision after exporting/retaining evidence and confirming no session depends on it. No changes to `sales_tickets`, invoices, product records, or period locks are needed to roll back the application code.

## Verification evidence and limits

- Targeted tests cover strict amounts/dates, OCR validation, explicit page coverage, duplicates, running balances, classifications, S1A/S2A comparison, bounded work, S2A archive mapping, protected periods, and migration/RLS/idempotency behavior in PGlite.
- A separate disposable PostgreSQL 16 container smoke test applied the migration twice and checked owner isolation, private storage, whole-VND enforcement, source type, verified-page immutability, audit events, and unchanged pre-existing `sales_tickets` data. It was a local test database, not production.
- `npm run build` passed. Full `npm test` has one known unrelated baseline failure in `tests/quickCheckoutReleaseMigration.test.js` because the Quick Checkout group registry needs regeneration; this branch does not modify those unrelated files.
- The requested `BCT_Thang3.pdf` and Agribank statement image are not present in the accessible attachment directory or repository. Therefore real S2A extraction of 91 rows / 54,145,000 VND, real OCR accuracy, actual page latency/throughput, provider cost, browser end-to-end import, and real recovery during a provider interruption remain unverified. No such values are fabricated.
