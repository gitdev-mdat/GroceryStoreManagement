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

## Scanner states and motion

`src/lib/visualLookup/scanState.js` maps the real request phase to the frame
state; `productPhotoScanner.css` holds the motion (lazy scanner chunk only).

| State | Frame | Feedback |
| --- | --- | --- |
| ready | white frame, corner brackets, no motion | "Đưa sản phẩm vào khung hình" |
| capturing | photo freezes in the preview | 220 ms white shutter flash (camera only) |
| processing | blue corners, static soft glow, one scan line sweeping top to bottom (1.8 s cycle) | "Đang nhận diện…" + **Hủy**; shutter and gallery disabled |
| success (every package `MATCH`) | green frame that fades out by itself (0.9 s) | green check on the photo thumbnail, one 30 ms vibration where `navigator.vibrate` exists (not iOS) |
| needs_confirmation (`CHOOSE`) | frame removed at once | amber hint, candidate list unchanged |
| not_found | frame removed at once | "Chưa tìm thấy sản phẩm phù hợp" |
| failed | frame removed at once | error text, **Chụp lại** / **Thử lại** (re-sends the same photo) |
| cancelled (Hủy, close, Esc) | animation element unmounted | request aborted, late answers ignored, camera released on close |

The sweep element exists only while a request runs, so a result is shown the
moment it arrives (no waiting for a cycle). Only `transform`/`opacity` animate,
no JS timers or per-frame React state. `prefers-reduced-motion: reduce` keeps
the blue frame and a static tint but removes the sweep, flash, fade and sheet
slide. Dev preview: `window.__previewDelayMs`, `window.__previewRecognition`,
`window.__previewErrorStatus = 504` (failure), `window.__previewCalls`.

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
