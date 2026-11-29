# Price book, price history and minimum selling price

Status: implemented on branch `claude/project-thread-6olapw`, the integrated release candidate (PR #5 + PR #7 + this work) targeting `main`.
Owner decisions: 29/11/2026. Data reviewed: production catalogue, read-only, 29/11/2026.

## 1. Owner decisions (fixed)

1. One verified physical product = one card in Tra cứu giá.
2. The card shows only the latest valid purchase price.
3. Older purchase prices stay available through "Lịch sử giá".
4. "Giá bán gợi ý" is removed from the price book and replaced by "Giá bán tối thiểu".
5. The minimum selling price always reserves 1.5% of selling revenue and is always rounded **up** to 1,000 VND.
6. This applies whether or not the household is currently tax-exempt. No daily rate selector, no rounding selector, no markup.

## 2. Pricing policy vs. statutory tax

| | Owner pricing reserve (this feature) | Statutory tax (S1A, Thuế năm) |
|---|---|---|
| Where | `src/lib/pricingPolicy.js` | `src/lib/taxPolicy.js`, `s1aBook.js`, Thuế năm screen |
| Rate | Always 1.5% of selling revenue | Depends on law, year and annual revenue threshold |
| Purpose | Keep retail prices stable if the household becomes taxable | What the household actually owes |
| Changes with revenue / exemption? | Never | Yes |

The reserve is an internal pricing rule. It is **not** a tax liability, it does not
classify the household as taxable and it is not shown or used on the S1A or tax screens.
No S1A, threshold or tax code was changed.

## 3. Formula

Let C = latest valid acquisition cost **including input VAT** (`price_history.unit_price_after_vat`,
the per-unit amount the store paid; VAT is not added again), r = 1.5%, R = 1,000 VND.

    exact break-even  P* = C / (1 − r)            (P·(1 − r) ≥ C)
    minimum price     P  = ceil(P* / R) · R = ceil(C · 200 / (197 · 1000)) · 1000

`C × 1.015` is not used: it is below break-even (14,000 × 1.015 = 14,210, and 14,210 × 0.985 = 13,996.85 < 14,000).

Exact arithmetic: amounts are parsed from their decimal text into a scaled BigInt
(`units / 10^scale`), so the ceiling is computed with integers only.

Input domain (`parseVndAmount`): `null`, empty, zero, negative, non-numeric, more than 6 decimals,
and amounts above `Number.MAX_SAFE_INTEGER` (a real corrupted import exists: 18,791,670,833,333,336 ₫
for one can) all return **no** price. A missing cost is never treated as 0.

API (one source of truth, used by the price book and ready for Quick Checkout):

```js
PRICING_POLICY                       // { taxReserveBasisPoints: 150, roundingIncrementVnd: 1000 }, frozen
calculateMinimumSellingPrice(cost)   // number | null
calculateTaxReserve(sellingPrice)    // 1.5% of the price
calculateNetProceedsAfterReserve(p)  // p − reserve
getProductPricing({ latestPurchasePrice, actualSellingPrice })
  // { latestPurchasePrice, minimumSellingPrice, actualSellingPrice, taxReserve, netProceedsAfterReserve }
```

The minimum price is derived on read, never stored: a new purchase changes it automatically.
`actualSellingPrice` is never filled from the minimum price.

| Cost | Minimum | Reserve | Net after reserve |
|---:|---:|---:|---:|
| 4,500 | 5,000 | 75 | 4,925 |
| 8,600 | 9,000 | 135 | 8,865 |
| 10,000 | 11,000 | 165 | 10,835 |
| 14,000 | 15,000 | 225 | 14,775 |
| 15,200 | 16,000 | 240 | 15,760 |
| 18,000 | 19,000 | 285 | 18,715 |
| 20,600 | 21,000 | 315 | 20,685 |
| 50,000 | 51,000 | 765 | 50,235 |
| 100,000 | 102,000 | 1,530 | 100,470 |

The test suite checks every integer cost from 1 to 2,000,000 ₫: the price covers the cost after the
reserve and the next lower 1,000 step does not.

## 4. Latest purchase price

Eligible rows (`isPaidPurchaseRow`): `row_type` is not `KM` and the cost is valid and positive.
Promotional 0 ₫ lines and corrupted amounts never become the price. Accounting entries
(`nonProductCatalogEntries.js`) keep their recorded amount but get no minimum price and stay out of
checkout candidates.

Date precedence (`comparePurchasesNewestFirst`):
1. `import_date` desc. It is the invoice issue date (`save_invoice` writes it from the invoice,
   editing the invoice date rewrites it); in production it equals `invoices.issue_date` on all 1,025 rows.
   `invoices.issue_date` is the fallback when it is missing.
2. `created_at` desc: on the same business date the later entry wins.
3. `id` desc: total, deterministic order.

This is the same order as `refresh_active_prices` in migration `20261128092000` (not yet applied in production).
Insertion time never beats a business date, so an old invoice typed in today cannot replace a newer purchase.

`is_active_price` is **not** used. In production it is stale for 9 products, e.g. "Dầu COOK đô MT 1L"
has an active 48,500 ₫ row and an active 0 ₫ promotional row created 4 s later on the same invoice:
the old screen showed 0 ₫. "TANG LUC THUONG PET 24X330ML" and "Xmen hương gỗ 2 IN 1" have no active row
and showed "Chưa có".

Algorithm (`mapPriceBook`): one pass over all purchase rows; each row is mapped to its card
(product or verified group) through a `Map`; the card keeps its newest and second-newest paid row
(for the change indicator) and its set of invoices. O(n) time, O(k) memory, independent of row order.
Measured on the production snapshot (643 products, 1,025 rows): ~30 ms including first-run JIT.

Loading: two parallel requests (`products`, `price_history` with lean columns and
`invoices(id, invoice_type)`), the history read two 1,000-row pages at once (`fetchAllRows(..., { parallelPages: 2 })`).
The `get_product_vat_source_summaries` RPC is no longer called. No per-product requests.
When the catalogue grows well past ~5,000 purchase rows, the same rule can move into a
`DISTINCT ON (group)` SQL function (additive migration) without changing the UI.

## 5. Logical product groups

Smallest safe design: a reviewed list in code, `src/data/verifiedProductGroups.js`.
No table, no column, no migration, no write.

- Each group lists real product UUIDs. The first id is the group id (the member with the most
  recent paid purchase at review time); it is a stable product UUID for Quick Checkout.
- `resolveProductGroups` applies a group only to members loaded in the same tab (status) **and**
  with the same selling unit (`normalizeUnitKey`). A member whose unit is edited later falls out
  of the group automatically, so incompatible units are never compared.
- Products, invoices and `price_history` keep their own `product_id`. Nothing is merged, deleted
  or reassigned. `product_name` is not modified. Removing an entry undoes the grouping.
- The card is named after its group id record; the name editor writes to that record
  (concurrency guard unchanged). Hiding a grouped card sets `status` on each member.
- Search covers the display name, every member's original name and SKU.

Verification rule (all required): same selling unit, same brand, same variant/flavour, same size/pack
spec after expanding supplier abbreviations ("KD BMT" = "Kinh Đô bánh mì tươi") and obvious OCR slips
("dầu/dâu", "đèo/dẻo", "tim/tím"), and purchase prices on the same level from the same supplier family.
Matching `display_name` alone is never enough.

Review result (production, 643 active products):

| | Count |
|---|---:|
| Display-name + unit collisions | 70 groups / 153 records |
| Verified and consolidated | 66 groups / 143 records |
| Kept separate (ambiguous) | 6 groups (2 of them partly consolidated) |
| Cards before → after | 643 → 566 |

Ambiguous, kept separate (`AMBIGUOUS_PRODUCT_GROUPS`):
- Hủ tiếu Cung Đình "bò khô" vs "bò KHO": may be two flavours.
- Mì Gấu Đỏ chay "SP" vs "RN": unknown suffixes, 13% price gap.
- Sữa chua nha đam Vinamilk 100g: 14,904 vs 7,452 ₫ (exactly 2×): different price basis.
- Trà đào sả Cozy 320ml "tết" vs regular: different prices on the same invoice (special packaging).
- Mentos vị đào / vị nho: the two records with identical prices on two invoices
  (150,040 ₫ / 138,987 ₫, same supplier and unit) are grouped; the 12×12×1.75g record
  (42,036 ₫ / 34,910 ₫, ~3.6× cheaper) stays separate.

Ambiguous cards show their original supplier name ("Tên gốc: …") so they can be told apart.

## 6. Price history ("Lịch sử giá")

Opened from each card; a bottom sheet on phones, a dialog on wider screens.
One request for all records of the card (`queryPriceHistory`, `.in('product_id', ids)`), cached
for the session. Rows newest first with: date, purchase price, change versus the previous paid
purchase (amount and %), supplier, invoice number, original record name (grouped cards), and
"Xem HĐ", which opens that exact invoice and line (`invoiceId` + that row's `productId`).
Promotional lines show as "Hàng tặng", invalid amounts as "Giá lỗi"; neither counts in changes.
"Tối thiểu theo giá này" (today's policy applied to an old cost) is shown only when it differs from
the current minimum and is labelled as a recalculation, not a historical selling price.

A small step chart (price held until the next purchase, only real points, no interpolation) is shown
only with 3+ paid purchases whose price changed; otherwise the list alone is clearer.
"Tên trên hóa đơn" (collapsed) lists the supplier names of all records.

## 7. Screen

Card: display name, unit (and SKU if any), **Giá nhập mới nhất** (with date and ▲/▼ % versus the
previous purchase) and **Giá bán tối thiểu** (emphasised), then "Lịch sử giá (n)" and "VAT nguồn"
(latest purchase invoice; "Hóa đơn nguồn" for retail receipts). Supplier names are not on cards.
The formula is explained once, behind the ⓘ button next to the product count.
Removed: "Giá bán gợi ý" column/label, per-card VAT count list.
`suggested_retail_price` stays in the database and is still written on invoice save (compatibility);
it is no longer read by the price book. Actual retail prices are not touched.

## 8. Visual price lookup (photo search)

Quick Checkout was withdrawn on 2026-11-29. The photo search in Tra cứu giá
(`docs/VISUAL_PRICE_LOOKUP.md`) reads this same price book: each item exposes `id` (stable
group/product UUID), `product_ids`, `purchase_price`, `minimum_selling_price`,
`latest_purchase_date`, `is_non_product`. Photo results show those values as they are; a missing
price stays "Chưa có giá" and is never zero. `isSellableCatalogProduct` keeps the discount rows out.

## 9. Database changes

The price book itself needs no migration. The release also carries the display-name work (PR #5),
which needs the additive column `products.display_name` (migration `20261128151753`). Without it the
app keeps showing `product_name` (fallback, tested).

Display-name rollout (owner approval required, nothing applied yet):

1. `node scripts/normalize-product-display-names.mjs dry-run` on the latest catalogue snapshot
   (reviewed rules, no research redone): 624 READY+HIGH, 22 MANUAL_REVIEW (kept as is), 4 CLEAN_EXISTING, 3 NON_PRODUCT.
2. `node scripts/build-display-name-release-sql.mjs <manifest.json> <outDir>` writes
   `01_migration_add_display_name.sql`, `02_apply_display_names.sql` (one transaction, full identity
   guard per row, aborts on any catalogue change, skips manual edits, aborts on count mismatch),
   `03_verify.sql`, `04_rollback_display_names.sql` (clears only untouched reviewed values),
   `05_rollback_schema.sql` (last resort) and `backup-display-names.json` (same format as the script's backup).
3. Order: 01 → 02 → 03 → merge the release → browser check with real data.
   Rollback: revert the merge, run 04; run 05 only after the app is reverted.

Only `display_name` is written. `id`, `product_name`, `product_code`, `unit`, prices, invoices and
price history are never written. The atomic-save migration `20261128092000` is unrelated and unchanged.

## 10. Tests

- `tests/pricingPolicy.test.js`: owner examples, 14,000 ₫ breakdown, exhaustive 1–2,000,000 ₫
  sufficiency/minimality, boundaries, decimal strings, invalid domain, tax-status independence.
- `tests/priceBookGrouping.test.js`: scenarios A (3 records → 1 card, 14,000 → 15,000), B (15,200 → 16,000),
  C (backdated invoice), D (units/variants, real ambiguous groups), G (promotional rows), H (invalid
  costs, corrupted amount), E/F (tax status), accounting entries, search, status tabs, edit guard,
  group data integrity, one-request history.
- `tests/visual/checkPriceBook.mjs <dist> <out> <snapshot.json>`: real catalogue snapshot through the
  in-browser mock at 360×640, 375×667, 390×844, 430×932, 768×1024, 1440×900, 1920×1080, with the reviewed display names applied (status tabs on one line, 7Days and Mentos groups).
- `tests/priceBookGrouping.test.js` also checks the release SQL generator (READY+HIGH only, guards, rollback).
- `tests/visual/checkCatalog.mjs`: display-name regression (81 checks), updated for grouped cards.
