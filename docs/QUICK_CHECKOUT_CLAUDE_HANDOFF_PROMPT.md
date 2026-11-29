> **Đã ngừng (29/11/2026).** Tính năng Bán hàng nhanh (giỏ hàng, đơn hàng, quét mã vạch/QR, giá bán do người bán nhập) đã được gỡ khỏi ứng dụng. Thay thế bằng tra giá bằng ảnh trong Tra cứu giá: xem `docs/VISUAL_PRICE_LOOKUP.md`. Tài liệu này chỉ còn giá trị lịch sử.

# Claude Code Handoff — Quick Checkout

Copy this prompt into Claude Code after opening the repository and checking out the PR branch.

---

You are continuing the **Hai Kieu AI-powered Quick Checkout** implementation in repository `https://github.com/gitdev-mdat/GroceryStoreManagement`.

## Exact starting point

- Branch: `codex/quick-checkout-core`
- Codex technical implementation baseline: `682a8de360dde8ddc304cf98ebac0a1602fcc9bd`
- Pull request: https://github.com/gitdev-mdat/GroceryStoreManagement/pull/10 (draft technical PR). Review the current PR head because it includes later documentation commits.
- Related Claude UX specification/mockup PR: https://github.com/gitdev-mdat/GroceryStoreManagement/pull/9. Do not edit its isolated branch/worktree.
- Current shared main base: `96fe38048dbd6c9e601bdb2c53d764f093fa809b` (product display names, verified product groups, consolidated price book and minimum-price policy).
- Do not merge or deploy automatically. Do not apply the production migration. The owner explicitly permits you to edit, replace, refactor or remove any part of the Quick Checkout implementation if your audit justifies it. Do not edit another isolated worktree.

## Read first

1. `docs/QUICK_CHECKOUT_TECHNICAL_SPEC.md`
2. `docs/QUICK_CHECKOUT_PROGRESS.md`
3. `docs/QUICK_CHECKOUT_CODEX_REPORT.md`
4. `docs/QUICK_CHECKOUT_INTERFACES.md` (component/service contracts and stable vs active modules)
5. `docs/quick-checkout-recognition-candidate-index.json`
6. `src/pages/QuickCheckout.jsx`
7. `src/lib/quickCheckout/`
8. `src/lib/priceBook.js`, `src/lib/priceHistory.js`, `src/lib/pricingPolicy.js`, `src/lib/productGroups.js`, `src/data/verifiedProductGroups.js`, `src/lib/nonProductCatalogEntries.js`
9. `supabase/migrations/20261129063016_quick_checkout_core.sql`, `supabase/rollback/quick_checkout_core.sql`, `supabase/functions/recognize-checkout-product/`, `supabase/functions/_shared/quickCheckoutVision.js`
10. `tests/quickCheckout.test.js` and `tests/quickCheckoutMigration.test.js`

## Current implementation

- Route `/quick-checkout`, role guard for ADMIN/STAFF, lazy-loaded in `src/App.jsx`.
- Catalog lookup uses shared `queryPriceBook`, shared verified groups, latest purchase source and shared minimum-price policy. Grouping is presentation-only; stable UUIDs and history remain separate.
- Actual sale price starts blank and must be explicitly confirmed. Minimum price is reference/warning. Cart uses exact safe-integer VND arithmetic and preserves snapshots.
- Barcode: `@zxing/browser@0.2.1` (MIT), rear-camera preference, GTIN checksum, verified mapping lookup, unknown/corrected mapping confirmation, per-order duplicate-frame gate and explicit rearm.
- AI: server-side Gemini `gemini-3.8-flash` attribute extraction through `recognize-checkout-product`; local weighted token/size candidate ranking returns at most 3 suggestions; all results require human confirmation. No automatic AI add.
- Persistence: `complete_quick_checkout_order` is authenticated, role-checked, idempotent, validates current paid-price source and safe totals, and stores internal receipt snapshots. Barcode map corrections require ADMIN plus a reason and append an event. No S1A/VAT write path exists.
- Conservative rollback revokes new write RPC grants and retains all stored history.
- Dev-only preview at `/?quick-checkout-preview=1` uses synthetic products and in-memory receipt completion. It is not the database implementation.

## Evidence and honest limitations

Codex ran `npm test` (167 passed, 0 failed) and `npm run build` (passed; existing stale Browserslist and large-chunk warnings remain). Added regression checks cover bounded Vision request parsing, image/base64/MIME validation, packaging ranking, user-scoped drafts, Vision cancellation and locked-order restore. Edge Function TypeScript syntax passed esbuild; Deno CLI is unavailable. The SQL fixture ran in PGlite/PostgreSQL WASM and the exact migration also ran on a real PostgreSQL 17 server in an isolated Docker container with a minimal fixture for existing application tables. Native check covered price parity, GTIN, authenticated RPC receipt creation, idempotent replay, denied direct inserts, and safe rollback preserving history. It was not a full Supabase project/schema integration. The local browser preview completed Coca-Cola search, add, actual-price confirmation and simulated receipt. Horizontal overflow was absent at 360×640, 390×844, 430×932, 768×1024, 1440×900 and 1920×1080. No physical camera permission/device, real Gemini call, or production database was exercised. No screenshot file is committed.

The 32-row candidate index contains real catalog UUIDs but **no product photos, licenses, visual labels or dev/evaluation split**. Do not claim model accuracy from it. Collect owner-approved/licensed package images before building a true benchmark. No exact-match, top-3, false auto-add, confirmation, unknown rejection, barcode latency, AI latency, P95 or API-cost metric is currently measured. The UI does not auto-add AI results regardless.

## Your authorized audit and work

Independently verify repository, Supabase schema/configuration and PR state. Treat existing reports as claims to verify, not as authority. Review and correct the entire implementation, including:

1. Dependency pinning, license and maintenance of ZXing; current browser/camera compatibility and secure-context requirements.
2. Camera permission, rear-camera selection, capture size/compression, scanner teardown on every path, permission denial and real mobile device behavior.
3. Barcode decoding, GTIN validation, duplicate-frame gate, deliberate rearm, unknown barcode UX, unit mismatch and admin correction audit trail.
4. Edge Function JWT/profile authorization, request size/type validation, abuse/rate controls, CORS, timeout, API-key secrecy, model/response schema and Gemini terms/cost.
5. Candidate ranking correctness, size/packaging/flavor distinctions, ranking calibration, unknown rejection and safe operator confirmation. Do not invent product attributes or silently add a candidate.
6. Shared grouping, status visibility, non-product exclusion, latest valid purchase selection, source refresh and price-history semantics from current `main`. In particular, test whether the RPC must independently validate the client-supplied `product_ids_snapshot` against the static verified-group configuration; current SQL checks each supplied UUID is active but does not establish that the IDs form an approved group.
7. Shared minimum price rule and parity with SQL, actual-price input and confirmation, below-minimum warning and exact VND math.
8. Cart identity, multiple prices for one item, local draft handling, stale product/group snapshots, maximum sizes and idempotency under lost responses/concurrent calls.
9. Migration SQL on a real isolated PostgreSQL/Supabase project when one is available: policies/grants/RLS, `SECURITY DEFINER` search path, schema exposure, indexes, constraints, role checks, JSON validation, function execute privileges and migration/rollback ordering. Do not run it on production.
10. Verify internal receipt persistence and prove it never writes S1A, invoices, tax records, product identity or purchase history. Test all error/retry/rejection paths.
11. Improve or redesign the full mobile and desktop UI/UX in Hai Kieu's existing visual direction. Preserve the existing visual direction, reduce unnecessary explanation, improve scan feedback, candidate confirmation, quantity/price editing, order review and completion. You may change code architecture when justified; you are not restricted to CSS.
12. Capture before/after screenshots in your worktree and state the exact viewport/device used. Test at 360×640, 390×844, 430×932, 768×1024, 1440×900 and 1920×1080, plus physical iOS/Android camera flows if hardware is available.
13. Build a genuinely labeled 30–50 product image evaluation set with authorized/licensed photos and disjoint development/evaluation splits. Include same-brand size/flavor variants, multipacks, rotated/blurry/glare/occlusion/low light, unreadable/unknown barcodes and multiple products. Report sample counts and limitations. Do not fabricate data or benchmark scores.
14. Run relevant targeted tests, full regression and build. Report actual commands/results; distinguish PGlite from native Postgres and browser simulation from physical camera testing.
15. Update the Vietnamese Codex/Claude reports and provide concise Vietnamese owner-review notes. Commit and push a reviewable commit to this feature PR only if authorized by the user's current instructions. Do not merge or deploy.

## Product requirements that remain binding

- Keep product UUID/canonical `product_name` identity stable; `display_name` is for presentation.
- Use the current shared grouping and price services rather than creating a competing source of truth.
- Never invent barcodes, product attributes, costs or selling prices.
- No uncertain automatic add. Manual catalog search remains available when camera/AI fails.
- Exact owner price rule: retain 1.5% of revenue for tax reserve and round the break-even selling price upward to the next 1,000 VND. Keep minimum and actual sale price separate.
- Do not delete/merge product records, mutate invoice history, double-count S1A, issue legal tax documents, apply production migration, deploy or merge.

## Expected final response

Write in Vietnamese. Summarize your audit and any changes, exact commits, tests, screenshots, benchmark status, real database/device coverage, limitations, migration/rollback instructions and open owner decisions. Classify the result accurately as **READY FOR OWNER REVIEW** or **PARTIALLY READY**; never call it production-ready until the actual integration and device verification is complete.

---
