> **Đã ngừng (29/11/2026).** Tính năng Bán hàng nhanh (giỏ hàng, đơn hàng, quét mã vạch/QR, giá bán do người bán nhập) đã được gỡ khỏi ứng dụng. Thay thế bằng tra giá bằng ảnh trong Tra cứu giá: xem `docs/VISUAL_PRICE_LOOKUP.md`. Tài liệu này chỉ còn giá trị lịch sử.

# Quick Checkout — Progress

**Branch:** `codex/quick-checkout-core`
**Origin base:** `96fe38048dbd6c9e601bdb2c53d764f093fa809b` (`origin/main`, fetched 2026-11-29)
**Original implementation baseline:** `682a8de360dde8ddc304cf98ebac0a1602fcc9bd`; current checkpoint is the latest commit on the PR branch.
**Review PR:** [#10 — Quick Checkout technical foundation](https://github.com/gitdev-mdat/GroceryStoreManagement/pull/10) (draft); Claude's separate UX PR is [#9](https://github.com/gitdev-mdat/GroceryStoreManagement/pull/9).

## Milestones

| Milestone | Status | Evidence / remaining work |
|---|---|---|
| Manual checkout core | IMPLEMENTED | Search, cart, quantity/price edits, explicit price confirmation, total, preview completion verified in browser. Real persistence is RPC-backed and requires the migration to be applied in an approved non-production environment first. |
| Camera and barcode | IMPLEMENTED | ZXing rear-camera flow, GTIN validation, duplicate-frame gate, mapping confirmation/correction policy and stream cleanup implemented. No physical camera permission/device test was run. |
| AI packaging recognition | IMPLEMENTED | Edge Function authenticates, bounds request bytes and validates image type/encoding; Gemini extracts visible attributes, deterministic local candidates always require confirmation. Packaging is a ranking signal. No live API call or accuracy benchmark was run. |
| Shared catalog and pricing | VERIFIED | Uses latest main price-book grouping and pricing policy; group/source/minimum parity covered by unit and PGlite tests. |
| Regression and safety | VERIFIED_PARTIAL | `npm test`: 167/167 passed. Migration/RPC and conservative rollback passed under PGlite and a separate PostgreSQL 17 container with a minimal application-schema fixture. Preview flow and horizontal overflow checks passed at 360, 390, 430, 768, 1440 and 1920px. Full Supabase project integration and real-device tests remain open. |
| Claude handoff | READY_FOR_AUDIT | Technical spec, component/service interface map, Vietnamese implementation report, progress file, 32-item candidate index and project-specific English handoff are on PR #10. |

## Current decisions

- Keep canonical `product_name`, product UUIDs and purchase history untouched.
- Start actual sale price blank; require operator input and confirmation.
- Keep minimum price as shared-policy reference/warning, not a forced sale price.
- Use only shared verified groups and shared latest-paid-price selection.
- The checkout RPC validates submitted product UUIDs and latest source, but does not yet verify the submitted group membership against a database registry; see the technical report and Claude handoff.
- A save attempt locks the exact draft synchronously and writes its pending snapshot before the request; uncertain retries keep the same key. Draft storage is scoped to the authenticated profile ID; no shared fallback key is used when that ID is absent.
- AI suggests candidates only; uncertain identities are never silently added.
- Orders are internal receipts; there is no S1A, invoice or tax write path.
- Keep rollback additive: revoke writes and preserve all history.

## Verification just run

- `npm test`: 167 passed, 0 failed (2026-11-29).
- `npm run build`: passed; Vite reports stale Browserslist metadata and pre-existing large chunks (`S2aImportWizard` ~519 KB; main chunks ~457–458 KB). Quick Checkout chunk ~41.4 KB / 13.8 KB gzip in the current checkpoint build.
- PGlite: full migration fixture, role checks, GTIN, price parity, grouped source snapshot, idempotency (including another user's replay rejection), append-only access and rollback passed.
- New regression coverage checks bounded Vision JSON reads, base64/image byte limits, unsupported MIME rejection, package-form ranking tie-breaks, user-scoped draft keys, pending-order lock restoration after reload, and cancellation before Vision upload.
- Edge Function TypeScript syntax transpilation via the installed esbuild passed. Deno CLI is not installed, so `deno check` was not run.
- Native PostgreSQL 17: applied the exact migration to an isolated `--network none` container using a minimal fixture for the existing application tables; confirmed minimum-price parity (14,000 → 15,000), valid GTIN, authenticated receipt RPC (10,000 VND total), same-user idempotent replay, no direct authenticated INSERT privilege, and rollback revoking RPC writes while retaining the receipt row. This is a real PostgreSQL engine check, not a full Supabase project/schema integration.
- Browser preview: manual Coca-Cola search/add, actual-price confirmation, simulated receipt completion passed. The preview uses in-memory data and is not a database checkout.
- Responsive viewport check: no horizontal document overflow measured at 360×640, 390×844, 430×932, 768×1024, 1440×900 and 1920×1080.

## Blockers and next actions

1. Obtain package photographs with owner-approved use/license, then run a separately split and labeled recognition benchmark. Current 32-item file is catalog identity metadata only; accuracy, top-3 accuracy, false auto-add rate, confirmation rate, rejection rate, latency and API cost are **not measured**.
2. Run a full Supabase project integration against the actual project schema/configuration when a non-production project is approved. The standalone PostgreSQL 17 fixture passed; production migration was not attempted.
3. Test camera permission, rear-camera selection, repeated scan/rearm and teardown on target Android/iOS browsers.
4. Claude should independently review integration and redesign UX. Owner must approve any production migration or release.

The current component props, repository methods, cart snapshot and RPC contracts are documented in [`QUICK_CHECKOUT_INTERFACES.md`](./QUICK_CHECKOUT_INTERFACES.md). Public call shapes are stable for integration; the active modules and in-flight edits are listed there.

No production migration, catalog update, production deployment or merge was performed. The repository's PR integration can generate an automatic Vercel preview when this branch is pushed; no manual deploy command was run.
