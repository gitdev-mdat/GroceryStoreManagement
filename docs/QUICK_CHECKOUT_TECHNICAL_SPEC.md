> **Đã ngừng (29/11/2026).** Tính năng Bán hàng nhanh (giỏ hàng, đơn hàng, quét mã vạch/QR, giá bán do người bán nhập) đã được gỡ khỏi ứng dụng. Thay thế bằng tra giá bằng ảnh trong Tra cứu giá: xem `docs/VISUAL_PRICE_LOOKUP.md`. Tài liệu này chỉ còn giá trị lịch sử.

# Quick Checkout — Technical Specification

**Status:** implemented foundation; requires independent Claude audit and owner approval before production use.
**Branch:** `codex/quick-checkout-core`
**Implementation baseline:** `682a8de360dde8ddc304cf98ebac0a1602fcc9bd`

## Scope and invariants

Quick Checkout records an itemised internal receipt for an existing product. Product UUIDs remain the identity; `product_name` remains canonical for invoice OCR; `display_name` is presentation-only. The feature does not create products, merge catalog records, update purchase history, write S1A revenue, or issue a tax invoice.

Actual sale prices are required and explicitly confirmed by the operator. Minimum selling price is a reference and warning threshold only. A missing or invalid purchase cost produces no minimum price. A sale below the threshold is recorded with `below_minimum = true`; it is not silently blocked.

## Runtime architecture

```mermaid
flowchart LR
  UI[QuickCheckout.jsx] --> PB[shared queryPriceBook]
  PB --> GROUP[verified product groups]
  PB --> POLICY[shared pricingPolicy]
  UI --> SEARCH[local normalized catalog index]
  UI --> SCAN[ZXing browser scanner]
  UI --> VISION[Supabase Edge Function]
  VISION --> GEMINI[Gemini Vision attributes]
  UI --> RANK[local candidate ranking; operator confirms]
  UI --> RPC[complete_quick_checkout_order]
  RPC --> ORDERS[(internal receipts)]
  UI --> MAPRPC[confirm_quick_checkout_barcode]
  MAPRPC --> MAP[(verified barcode mapping + event log)]
```

### Main modules

- `src/pages/QuickCheckout.jsx` — route-level page, search, scan lifecycle, confirmation and internal receipt display. The `?quick-checkout-preview=1` route is development-only and uses synthetic products/in-memory completion.
- `src/lib/quickCheckout/catalog.js` — accent-insensitive text search, GTIN checksum validation, barcode mapping gate and image candidate ranking.
- `src/lib/quickCheckout/cart.js` — immutable cart operations, UUID identity snapshots, quantity/price checks and local draft restore.
- `src/lib/quickCheckout/money.js` — safe integer VND arithmetic and wrappers around the shared pricing parser/policy.
- `src/lib/quickCheckout/cameraScanner.js` and `scanEventGate.js` — rear-camera stream lifecycle, ZXing decode loop, frame capture and one-event-until-rearmed duplicate protection.
- `src/lib/quickCheckout/repository.js` — shared price-book query and authenticated RPC calls.
- `supabase/functions/recognize-checkout-product/` — authenticated, bounded image-to-attributes proxy; the API key stays server-side.
- `supabase/migrations/20261129063016_quick_checkout_core.sql` — internal receipt and barcode schema/RPCs.
- `supabase/rollback/quick_checkout_core.sql` — conservative write-disable rollback; preserves receipt and mapping history.

## Product and price integration

`queryPriceBook(client, { status: 'ACTIVE' })` supplies the current shared catalogue view. One verified logical group is one checkout card; its representative UUID remains the receipt's product identity, and `product_ids_snapshot` preserves its current members. Search includes all member names, codes and units. Known accounting-only rows are filtered through the shared non-product catalog helper.

The latest paid purchase source and minimum price come from shared `priceBook.js`, `priceHistory.js` and `pricingPolicy.js`; checkout does not select a competing retail-price rule. At completion, PostgreSQL re-reads the latest valid paid row across the submitted member UUIDs and verifies source product/history UUIDs. The RPC verifies every submitted UUID is an active sellable product, but the current group membership list is generated in the shared client configuration and is not independently matched against a database group table. Treat the group UUID snapshot as client-supplied presentation metadata until that trust boundary is audited or backed by a server-readable group registry. A changed source returns `CHECKOUT_PRICE_BOOK_CHANGED`; the operator can refresh the price book, review the current item and confirm the actual sale price again.

The owner policy reserves 1.5% of revenue and rounds the minimum up to 1,000 VND. The exact parity formula is `ceil(cost * 200 / (197 * 1000)) * 1000`; for example, a 14,000 VND cost yields a 15,000 VND minimum. Actual selling price is stored separately from both cost and minimum.

## Matching and scan lifecycle

Text search normalizes Unicode, case, accents, punctuation and whitespace, then requires every query term to occur as a substring in the product search text. Barcode matching validates GTIN-8/12/13/14 checksums. A verified mapping can identify an existing catalog UUID; unknown, stale or unit-mismatched mappings stop for operator confirmation. Staff can add a new confirmed mapping. Correcting an existing mapping requires ADMIN and a reason of at least eight characters; both actions are recorded in an append-only event table.

ZXing is loaded on demand. The scanner requests the environment-facing camera and limits formats to EAN-8/EAN-13/UPC-A/UPC-E. The scan gate accepts one event until the operator rearms it, so repeated frames do not add repeated quantities. Intentional repeated scans require a deliberate rearm. Search remains available if camera or mapping access fails.

AI returns bounded visible attributes only: brand, product type, flavor, variant, size, packaging, barcode and short visible text. The local matcher compares brand/type/flavor/variant/text tokens and exact normalized size; known unequal sizes are rejected. It sorts up to three candidates. A score floor of 0.14 is a candidate-display filter only, not a confidence or accuracy threshold. Every AI result requires operator confirmation; no model response adds a cart line by itself. Packaging is currently captured but is not a ranking signal. The ranking has not been calibrated against labeled package images.

For `N` loaded products and `T` observed text tokens, a search is `O(N*T)` in the simple substring scan. Ranking is `O(N*K + N log N)` for `K` observed attribute tokens and top-result sorting. Barcode lookup is expected `O(1)` from the mapping map. Catalog data is loaded once per page; no network request is made per candidate.

## Data and RPC contracts

### `complete_quick_checkout_order(p_idempotency_key uuid, p_items jsonb)`

Each item contains `product_id`, `product_ids_snapshot`, `display_name_snapshot`, `quantity`, `unit_price_vnd`, `purchase_source_product_id`, `purchase_source_history_id` and optional verified `barcode`. PostgreSQL validates the active profile role (`ADMIN`/`STAFF`), active sellable products, bounded group snapshot, current paid-price source, verified barcode mapping, safe line/order totals, and idempotency. It snapshots the canonical name, unit, display name, product group, cost, minimum price, source IDs and below-minimum flag. The response carries `status`, `order_id`, exact `total_amount_vnd` and `completed_at`.

The idempotency key is unique and bound to `created_by` and an MD5 fingerprint of the JSONB item array. A repeat by the same user with the same request returns the stored receipt; another user cannot replay that key, and a different payload is rejected. Unknown/network failures keep the draft locked for same-key retry because the server may already have committed. Definitive database rejections unlock the draft.

### `confirm_quick_checkout_barcode(p_barcode, p_product_id, p_correction_reason)`

Requires an active authenticated profile and valid GTIN. New mappings bind a GTIN to an existing active, sellable product and snapshot its name/unit. Mapping corrections require ADMIN and a non-empty reason; changes append an event. The client never creates a catalog product from a barcode.

## Database access and rollback

All five new public tables have RLS enabled. Authenticated users have read-only table grants; client inserts/updates/deletes are revoked. RPC writes are exposed only to `authenticated`, and the two write functions check `auth.uid()` plus active profile role. Security-definer functions use a pinned `pg_catalog`-first search path and schema-qualified application objects. Apply requires an owner-approved migration in the intended Supabase project; it has not been applied to production.

Rollback first disables/removes the client route and then revokes the two authenticated write RPC grants with `supabase/rollback/quick_checkout_core.sql`. It deliberately retains orders, lines, barcode mappings and audit events. Dropping tables is not a safe rollback after receipts exist.

The order item stores the representative product FK, while purchase-source UUIDs are snapshots without FKs so deleting an invoice/history record cannot be blocked by an internal receipt. Do not purge product identities that have internal receipts or confirmed mappings without an explicit data-retention plan.

## Recognition sample status

`docs/quick-checkout-recognition-candidate-index.json` contains 32 real catalog UUIDs across nine grocery categories. It is only a candidate index: there are no package photos, usage licenses, image labels or train/evaluation splits. It must not be cited as a benchmark dataset or used to claim accuracy. Collect owner-approved or licensed images, include variants and difficult conditions, then assign disjoint development/evaluation sets before measuring.

## Sources and technology notes

- ZXing browser package `@zxing/browser@0.2.1` is pinned by the lockfile and declares MIT: [package](https://github.com/zxing-js/browser) and [license](https://github.com/zxing-js/browser/blob/master/LICENSE).
- Native `BarcodeDetector` was not selected as the only decoder because support varies: [MDN BarcodeDetector](https://developer.mozilla.org/en-US/docs/Web/API/BarcodeDetector).
- Vision uses Gemini API model `gemini-3.8-flash`, called from the Edge Function rather than the browser: [official model/pricing page](https://ai.google.dev/gemini-api/docs/pricing).
- Supabase requires explicit RLS and least-privilege grants for public tables: [Securing your API](https://supabase.com/docs/guides/api/securing-your-api) and [Row Level Security guide](https://supabase.com/docs/guides/database/postgres/row-level-security). The 2026 Data API rollout makes grants explicit for new public tables; this migration includes its table and RPC grants ([changelog](https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically)).
