> **Đã ngừng (29/11/2026).** Tính năng Bán hàng nhanh (giỏ hàng, đơn hàng, quét mã vạch/QR, giá bán do người bán nhập) đã được gỡ khỏi ứng dụng. Thay thế bằng tra giá bằng ảnh trong Tra cứu giá: xem `docs/VISUAL_PRICE_LOOKUP.md`. Tài liệu này chỉ còn giá trị lịch sử.

# Quick Checkout — Component and Service Interfaces

This note is for the parallel UI/UX and QA work. Public JavaScript call shapes below are the current integration contract for PR #10; component markup and implementation details may still change.

## React component

`src/pages/QuickCheckout.jsx`

```ts
type QuickCheckoutProps = {
  preview?: boolean                 // Synthetic in-memory catalog and receipt; default false
  userId?: string | null             // Scopes a persisted draft to the signed-in employee
  userRole?: 'ADMIN' | 'STAFF'      // Used for the admin-only barcode correction UI
  repository?: QuickCheckoutRepository // Optional service injection for tests/host integration
  client?: SupabaseClient           // Defaults to the app's shared Supabase client
}
```

The normal application route is `/quick-checkout` and is guarded for ADMIN/STAFF. The route passes the signed-in profile ID and keys the component by user identity so another account on the same terminal cannot inherit the previous user's cart. If no user ID is available, a live route does not persist to shared local storage. `preview` is enabled only by the development preview route and uses a separate preview-only draft key; it must not be used to represent a persisted receipt. The component owns its current draft and scanner lifecycle. Claude can change layout, labels and component decomposition while preserving the props and repository contract.

## Repository contract

`src/lib/quickCheckout/repository.js`

```ts
type QuickCheckoutRepository = {
  loadCatalog(): Promise<PriceBookCard[]>
  loadBarcodeMappings(): Promise<Array<{
    barcode: string
    product_id: string
    product_name_snapshot: string
    unit_snapshot: string
    verified_at: string
  }>>
  completeOrder(draft: CheckoutDraft): Promise<{
    orderId: string
    total: number
    status: 'completed' | 'already_completed'
    completedAt: string
  }>
  confirmBarcodeMapping(barcode: string, productId: string, correctionReason?: string | null): Promise<{
    status: 'created' | 'already_verified' | 'corrected'
    barcode: string
    product_id: string
  }>
}
```

`loadCatalog` returns active, sellable cards from the shared price book, including stable representative `id`, `product_ids`, `members`, display/canonical names, unit, current purchase source and minimum-price metadata. Do not resolve identity from display text. `completeOrder` sends the exact confirmed price and snapshot to `complete_quick_checkout_order`; it does not write invoice, S1A or tax tables. Network/timeout failures leave the exact payload and idempotency key pending for retry.

## Cart and price modules

`src/lib/quickCheckout/draftStorage.js` exports `getCheckoutDraftStorageKey(userId, { preview? })`. It returns a user-scoped key for a valid Supabase UUID, a separate development preview key, or `null` when a live route has no authenticated ID.

`src/lib/quickCheckout/cart.js` exports:

- `createCheckoutDraft(idFactory?) -> CheckoutDraft`
- `addProductToCart(items, product, { idFactory?, barcode? }) -> CheckoutLine[]`
- `setCartQuantity(items, lineId, quantity)`, `setCartPrice(items, lineId, price)`, `confirmCartPrice(items, lineId)`, `removeCartLine(items, lineId)`
- `getCartSummary(items) -> { total, itemCount, lineCount, unconfirmedCount, invalidQuantityCount, canComplete }`
- `restoreCheckoutDraft(raw, idFactory?) -> CheckoutDraft`; the idempotency key and `completion_pending` survive reload.

`CheckoutDraft` has `idempotencyKey`, `startedAt`, `completion_pending`, and `items`. Lines use snake_case snapshot fields: product identity/name/unit, group UUID list, quantity, confirmed sale price, purchase/minimum snapshots, purchase source IDs and optional barcode. Minimum selling price is never substituted for the actual selling price. Arithmetic is integer VND with safe-integer bounds.

`src/lib/quickCheckout/money.js` exports `toSafeVnd`, `toSafePurchasePrice`, `lineTotal`, `orderTotal`, `parseVnd` and `minimumSellingPrice`. The minimum-price calculation delegates to the shared `pricingPolicy.js` rule.

## Catalog, barcode and camera modules

`src/lib/quickCheckout/catalog.js` exports `normalizeCatalogText`, `normalizeBarcode`, `isValidGtin`, `buildCatalogIndex`, `searchCatalog`, `rankCatalogCandidates` and `resolveVerifiedBarcode`.

- Search returns product cards; barcode mappings point to an original member UUID and are resolved back to the containing sellable price-book card.
- AI ranking returns `{ outcome: 'NEEDS_CONFIRMATION' | 'NOT_FOUND', candidates, attributes }`. A candidate is only a suggestion; integration must never auto-add it.
- Packaging is now a ranking signal alongside visible text, brand, product type, flavor, variant and compatible size. Scores are heuristic and uncalibrated; do not render them as probabilities.

`src/lib/quickCheckout/cameraScanner.js` exports `startBarcodeScanner(video, onBarcode) -> Promise<{ stop() }>` and `captureVideoFrame(video, options?) -> Promise<Blob>`. Scanner stop must run on camera close and component teardown. `scanEventGate.js` exports `ScanEventGate` and `stopMediaTracks`; repeated scan acceptance requires explicit rearm.

## Vision service and endpoint

`src/lib/quickCheckout/recognition.js` exports `validateRecognitionAttributes(value)` and `recognizeCheckoutImage(client, blob, { signal? }) -> Promise<RecognitionAttributes>`. Attributes are bounded strings (`brand`, `product_type`, `flavor`, `variant`, `size`, `packaging`, `barcode`, `visible_text`). Supported images are JPEG, PNG and WebP up to 4 MiB. Cancellation applies while reading the Blob and to the Supabase Functions request.

`supabase/functions/recognize-checkout-product` accepts authenticated JSON `{ image: base64, mimeType }` and returns `{ attributes }`. The endpoint checks user role, bounded request bytes, image encoding/type, per-isolate request limits, output shape and server-only Gemini credentials. It receives no product UUID, price or cost. AI/model output is not product identity evidence.

## Database RPC contract

Migration: `supabase/migrations/20261129063016_quick_checkout_core.sql`.

- `complete_quick_checkout_order(p_idempotency_key uuid, p_items jsonb) -> jsonb`: authenticated ADMIN/STAFF only. Each item contains `product_id`, `product_ids_snapshot`, `display_name_snapshot`, `quantity`, `unit_price_vnd`, optional paired purchase source UUIDs and optional verified `barcode`. Response contains `status`, `order_id`, `total_amount_vnd`, `completed_at`.
- `confirm_quick_checkout_barcode(p_barcode text, p_product_id uuid, p_correction_reason text default null) -> jsonb`: authenticated ADMIN/STAFF only; an existing conflicting mapping requires ADMIN and a reason. Every create/correction appends an audit event.
- Receipt tables grant authenticated reads under RLS and no direct writes. `supabase/rollback/quick_checkout_core.sql` revokes the two write RPC grants while retaining receipt and barcode history.

## Integration stability for Claude

### Stable enough to integrate against

- Repository method names, arguments and return shapes in `repository.js`.
- Cart draft/line snapshot fields and pure operations in `cart.js`.
- Exact VND and shared minimum-price behavior in `money.js`.
- Draft storage-key policy in `draftStorage.js`.
- Catalog and barcode resolver function signatures and outcome names.
- Scanner start/stop and frame-capture signatures.
- Vision request/response field names and both database RPC names/payloads.

These are current PR contracts, not a promise that Claude cannot propose a better contract; coordinate changes before changing a signature used by the UI.

### Actively being modified in this checkpoint

- `src/pages/QuickCheckout.jsx`, `src/App.jsx`, and `draftStorage.js`: synchronous cart lock around an in-flight/uncertain save, duplicate submit guard, mounted-state protection for async Vision work, and user-scoped draft persistence/remounting.
- `src/lib/quickCheckout/cart.js`: persist/restore `completion_pending` so a lost-response order stays locked after reload.
- `src/lib/quickCheckout/recognition.js` and `supabase/functions/_shared/quickCheckoutVision.js`: cancellable image read, strict image type/size and bounded JSON-body reader.
- `supabase/functions/recognize-checkout-product/index.ts`: enforce the bounded JSON request and reject unsupported image encodings before calling Gemini.
- `src/lib/quickCheckout/catalog.js`: heuristic packaging signal; score calibration remains open and scores are not confidence.

`cameraScanner.js`, `repository.js`, migration/RPC signatures and `money.js` are not being changed in this checkpoint. Camera implementation still requires real iOS/Android permission and lifecycle verification. The SQL RPC currently validates all submitted IDs are active but does not prove the full submitted group against a database-backed verified-group registry; keep that documented audit item open.
