# Tra giá bằng ảnh (Visual price lookup)

Status: released 2026-11-29. Replaces Quick Checkout (withdrawn the same day).

## What it does

In **Tra cứu giá**, the camera button next to the search box opens a full-screen
scanner with one mode, "Ảnh sản phẩm". The operator photographs a package (or
picks a photo) and immediately sees the matching price-book rows with their
**latest purchase price, date and minimum selling price**. Nothing is written:
no cart, order, quantity, selling price, barcode or product is created.

## Flow

```
Tra cứu giá -> camera button -> scanner (rear camera preview, frame guide,
shutter, gallery, torch when supported)
  -> one still frame, JPEG <= 1024 px (src/lib/visualLookup/camera.js)
  -> Edge Function recognize-checkout-product (AI key server-side only;
     name kept from Quick Checkout so the endpoint does not move)
  -> structured attributes per visible package (brand, product_type,
     product_family, flavor, variant, size, promotion, packaging, visible_text)
  -> deterministic matcher against the cached ACTIVE price book
     (src/lib/visualLookup/matcher.js)
  -> result sheet with prices; "Chụp sản phẩm khác" keeps the same camera
```

No video frame is uploaded continuously. A newer photo or closing the
scanner aborts the older request; its answer is ignored. The camera stops on
close, unmount and when the tab is hidden.

## Matching rules (matcher.js)

1. **Family** is read from the first type words of a name ("Nước tương … tỏi ớt"
   is soy sauce, "Tương ớt … (tặng tương cà)" is chili sauce). Different
   families contradict, except closely related drinks and bakery/snack/candy.
2. **Brand**: when the photo shows a brand the catalogue carries, only that
   brand's products are considered.
3. **Contradictions** (shown under "Khác quy cách" with a reason, never as a
   normal result): another family, another printed net size, another flavour,
   another single-unit package form.
4. **Missing information is never a contradiction**: no readable size means all
   sizes stay listed, with one hint "Chọn đúng quy cách".
5. **Gift bundles** ("tặng", "khuyến mãi", "+30%") rank after the plain pack
   unless a gift is printed on the photo, and are never the single match
   otherwise.
6. **Outcomes**: `MATCH` (exactly one product with matching family, size,
   flavour and gift status), `CHOOSE` (several compatible), `NOT_FOUND`
   (with related products when useful). No confidence numbers are shown.
   Up to 20 rows per package; never a hidden top-3 cut.

## Prices

Taken unchanged from the shared price book (`src/lib/priceBook.js`).
Minimum price policy: `ceil(latestPurchasePrice / 0.985 / 1000) * 1000`.
`suggested_retail_price` is not used.

## Deprecated database objects (kept, not dropped)

Migration `20261129120000_retire_quick_checkout_writes.sql` revokes execute on
`complete_quick_checkout_order`, `confirm_quick_checkout_barcode` and
`set_quick_checkout_selling_price`. All `quick_checkout_*` tables stay with
their rows (0 orders, 0 barcode mappings, 0 saved prices on 2026-11-29).

## Tests

- `tests/visualLookup.test.js`: Chin-Su regression, AFC real-output
  regression, families, sizes, packaging, gifts, price-book integration,
  vision schema and parser, request limits.
- `tests/quickCheckoutReleaseMigration.test.js`: retired write paths and data
  preservation (PGlite).
- Dev preview without login: `npm run dev`, open
  `/tra-cuu-gia?price-lookup-preview=1` (sample prices, stubbed recogniser via
  `window.__previewRecognition`).
