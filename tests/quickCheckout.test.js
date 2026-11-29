import test from 'node:test'
import assert from 'node:assert/strict'
import {
  lineTotal, minimumSellingPrice, orderTotal, parseVnd, toSafeVnd,
} from '../src/lib/quickCheckout/money.js'
import {
  addProductToCart, confirmCartPrice, createCheckoutDraft, getCartSummary,
  restoreCheckoutDraft, setCartPrice, setCartQuantity,
} from '../src/lib/quickCheckout/cart.js'
import {
  buildCatalogIndex, isValidGtin, normalizeBarcode, rankCatalogCandidates,
  resolveVerifiedBarcode, searchCatalog,
} from '../src/lib/quickCheckout/catalog.js'
import { ScanEventGate, stopMediaTracks } from '../src/lib/quickCheckout/scanEventGate.js'
import {
  parseQuickCheckoutVisionResponse, readQuickCheckoutJsonBody, validateQuickCheckoutImagePayload,
} from '../supabase/functions/_shared/quickCheckoutVision.js'
import { isDefinitiveCheckoutRejection } from '../src/lib/quickCheckout/repository.js'
import { recognizeCheckoutImage } from '../src/lib/quickCheckout/recognition.js'
import { getCheckoutDraftStorageKey } from '../src/lib/quickCheckout/draftStorage.js'
import { mapPriceBook } from '../src/lib/priceBook.js'

const product = {
  id: 'p-1', product_name: 'Mì Hảo Hảo tôm chua cay 75g', unit: 'Gói',
  product_ids: ['p-1'], status: 'ACTIVE', purchase_price: 3500, minimum_selling_price: 4000,
}

test('money uses exact VND, safe bounds, and rounds the minimum price upward', () => {
  assert.equal(minimumSellingPrice(14_000), 15_000)
  assert.equal(minimumSellingPrice(14_775), 15_000)
  assert.equal(minimumSellingPrice(14_776), 16_000)
  assert.equal(minimumSellingPrice('14775.01'), 16_000)
  assert.equal(minimumSellingPrice(1), 1_000)
  assert.equal(minimumSellingPrice(Number.MAX_SAFE_INTEGER), null)
  assert.equal(lineTotal(3, 5_000), 15_000)
  assert.equal(lineTotal(999, Number.MAX_SAFE_INTEGER), null)
  assert.equal(orderTotal([{ quantity: 2, unit_price_vnd: 5_000 }]), 10_000)
  assert.equal(toSafeVnd(1.2), null)
  assert.equal(parseVnd('15.000 ₫'), 15_000)
  assert.equal(parseVnd('15,000'), 15_000)
  assert.equal(parseVnd('-15000'), null)
})

test('cart requires explicit price confirmation and keeps distinct sale-price lines', () => {
  let items = addProductToCart([], product, { idFactory: () => 'line-1' })
  assert.equal(items[0].unit_price_vnd, null, 'minimum price is never silently used as the retail price')
  assert.equal(items[0].price_confirmed, false)
  assert.equal(items[0].minimum_price_snapshot_vnd, 4_000)
  assert.equal(getCartSummary(items).canComplete, false)
  assert.throws(() => confirmCartPrice(items, 'line-1'), /SELLING_PRICE_REQUIRED/)
  items = setCartPrice(items, 'line-1', 5_000)
  items = confirmCartPrice(items, 'line-1')
  assert.equal(getCartSummary(items).canComplete, true)
  items = setCartPrice(items, 'line-1', 3_500)
  items = confirmCartPrice(items, 'line-1')
  assert.equal(getCartSummary(items).canComplete, true, 'below-minimum prices remain an operator warning')
  items = setCartPrice(items, 'line-1', 4_500)
  assert.equal(items[0].price_confirmed, false)
  assert.equal(getCartSummary(items).unconfirmedCount, 1)
  items = confirmCartPrice(items, 'line-1')
  const repeated = addProductToCart(items, product, { idFactory: () => 'line-repeat' })
  assert.equal(repeated.length, 1)
  assert.equal(repeated[0].quantity, 2)
  const separate = addProductToCart(items, { ...product, actual_selling_price: 6_000 }, { idFactory: () => 'line-2' })
  assert.equal(separate.length, 2)
  assert.throws(() => setCartQuantity(separate, 'line-1', 1_000), /INVALID_QUANTITY/)
})

test('invoice discount and sales accumulation rows are never sellable catalog products', () => {
  const nonProductId = '497938de-54a0-4841-9971-1621648490ab'
  assert.deepEqual(buildCatalogIndex([
    { ...product, id: nonProductId, product_name: 'Discount' },
    product,
  ]).map(item => item.id), ['p-1'])
  assert.throws(() => addProductToCart([], { ...product, id: nonProductId }), /PRODUCT_NOT_SELLABLE/)
})

test('draft restore preserves idempotency but rejects malformed cart rows', () => {
  const draft = createCheckoutDraft(() => '12345678-1234-4234-8234-123456789abc')
  const restored = restoreCheckoutDraft(JSON.stringify({
    ...draft,
    completion_pending: true,
    items: [
      { line_id: 'good', product_id: 'p-1', product_name_snapshot: 'Mì', unit_snapshot: 'Gói', quantity: 1, unit_price_vnd: 5_000 },
      { line_id: 'bad', product_id: 'p-2', quantity: -1 },
    ],
  }), () => 'new-draft')
  assert.equal(restored.idempotencyKey, draft.idempotencyKey)
  assert.equal(restored.completion_pending, true, 'uncertain orders stay locked after a page reload')
  assert.deepEqual(restored.items.map(item => item.line_id), ['good'])
  assert.equal(restoreCheckoutDraft('{broken', () => 'fallback').idempotencyKey, 'fallback')
})

test('checkout drafts are isolated by authenticated user and preview namespace', () => {
  const firstUser = getCheckoutDraftStorageKey('11111111-1111-4111-8111-111111111111')
  const secondUser = getCheckoutDraftStorageKey('99999999-9999-4999-8999-999999999999')
  assert.ok(firstUser)
  assert.notEqual(firstUser, secondUser)
  assert.equal(getCheckoutDraftStorageKey(null), null)
  assert.equal(getCheckoutDraftStorageKey(null, { preview: true }), 'haikieu.quick-checkout.preview-draft.v1')
})

test('GTIN checksum, accent-insensitive search, and barcode mapping gate are deterministic', () => {
  assert.equal(isValidGtin('036000291452'), true)
  assert.equal(isValidGtin('036000291453'), false)
  assert.equal(normalizeBarcode('036 000-291452'), '036000291452')
  const catalog = buildCatalogIndex([product, { ...product, id: 'inactive', status: 'INACTIVE' }])
  assert.deepEqual(searchCatalog(catalog, 'mi hao hao chua cay').map(item => item.id), ['p-1'])
  assert.equal(resolveVerifiedBarcode('036000291452', {}, new Map()).outcome, 'NEEDS_CONFIRMATION')
  const verified = resolveVerifiedBarcode('036000291452', {
    '036000291452': { product_id: 'p-1', unit_snapshot: 'Gói' },
  }, new Map([['p-1', product]]))
  assert.equal(verified.outcome, 'MATCHED')
  assert.equal(resolveVerifiedBarcode('036000291452', {
    '036000291452': { product_id: 'p-1', unit_snapshot: 'Thùng' },
  }, new Map([['p-1', product]])).reason, 'UNIT_CHANGED')
})

test('image candidate ranking only returns suggestions for operator confirmation', () => {
  const catalog = buildCatalogIndex([
    product,
    { ...product, id: 'p-2', product_name: 'Mì Hảo Hảo sa tế hành 75g' },
    { ...product, id: 'p-3', product_name: 'Mì Kokomi tôm chua cay 75g' },
  ])
  const result = rankCatalogCandidates({ brand: 'Hảo Hảo', product_type: 'Mì', flavor: 'tôm chua cay', size: '75g' }, catalog)
  assert.equal(result.outcome, 'NEEDS_CONFIRMATION')
  assert.equal(result.candidates[0].id, 'p-1')
  assert.ok(result.candidates[0].score > result.candidates[1].score)
})

test('image candidate ranking uses packaging as a tie-breaker for matching variants', () => {
  const catalog = buildCatalogIndex([
    { ...product, id: 'can', product_name: 'Nước ngọt Coca-Cola nguyên bản lon 330ml', display_name: 'Coca-Cola nguyên bản lon 330ml', unit: 'Lon' },
    { ...product, id: 'bottle', product_name: 'Nước ngọt Coca-Cola nguyên bản chai 330ml', display_name: 'Coca-Cola nguyên bản chai 330ml', unit: 'Chai' },
  ])
  const result = rankCatalogCandidates({
    brand: 'Coca-Cola', product_type: 'Nước ngọt', flavor: 'nguyên bản',
    size: '330ml', packaging: 'lon',
  }, catalog)
  assert.equal(result.candidates[0].id, 'can')
  assert.ok(result.candidates[0].score > result.candidates[1].score)
})

test('Quick Checkout consumes shared grouped identity, latest source, and minimum price', () => {
  const grouped = mapPriceBook([
    { id: 'group-a', product_name: 'Bánh quy ABC 100g', display_name: 'Bánh quy ABC 100g', product_code: 'ABC100', unit: 'Gói', status: 'ACTIVE' },
    { id: 'group-b', product_name: 'ABC COOKIE PACK 100G', product_code: 'SUPPLIER-ABC', unit: 'Gói', status: 'ACTIVE' },
  ], [
    { id: 'history-a', product_id: 'group-a', import_date: '2026-11-20', unit_price_after_vat: 14_000, row_type: 'MUA', created_at: '2026-11-20T12:00:00Z' },
    { id: 'history-b', product_id: 'group-b', import_date: '2026-11-28', unit_price_after_vat: 14_776, row_type: 'MUA', created_at: '2026-11-28T12:00:00Z' },
  ], { groups: [{ productIds: ['group-a', 'group-b'] }] })
  assert.equal(grouped.length, 1)
  assert.equal(grouped[0].id, 'group-a')
  assert.deepEqual(grouped[0].product_ids, ['group-a', 'group-b'])
  assert.equal(grouped[0].purchase_price, 14_776)
  assert.equal(grouped[0].minimum_selling_price, 16_000)
  assert.equal(grouped[0].latest_purchase_source.productId, 'group-b')

  const index = buildCatalogIndex(grouped)
  assert.equal(searchCatalog(index, 'supplier abc').length, 1)
  const items = addProductToCart([], index[0], { idFactory: () => 'group-line' })
  assert.equal(items[0].product_id, 'group-a', 'order keeps the stable representative UUID')
  assert.deepEqual(items[0].product_ids_snapshot, ['group-a', 'group-b'])
  assert.equal(items[0].purchase_source_product_id, 'group-b', 'price source stays separate from selling identity')
  assert.equal(items[0].purchase_source_history_id, 'history-b')
})

test('scanner event gate accepts once until explicitly rearmed and cleans every track', () => {
  const gate = new ScanEventGate('order-a')
  const accepted = []
  assert.equal(gate.accept('x', event => accepted.push(event)), true)
  assert.equal(gate.accept('y', event => accepted.push(event)), false)
  gate.rearm('order-b')
  assert.equal(gate.accept('z', event => accepted.push(event)), true)
  assert.equal(accepted[1].eventId, 'order-b:1')
  const stopped = []
  const video = { srcObject: { getTracks: () => [{ stop: () => stopped.push(1) }, { stop: () => stopped.push(2) }] } }
  stopMediaTracks(video, { stop() { stopped.push(0) } })
  assert.deepEqual(stopped, [0, 1, 2])
  assert.equal(video.srcObject, null)
})

test('vision parser bounds strings and never accepts malformed model attributes', () => {
  const parsed = parseQuickCheckoutVisionResponse('```json\n' + JSON.stringify({
    brand: '  TH  ', product_type: 'Sữa', flavor: '', variant: '', size: '180ml',
    packaging: 'hộp', barcode: '123', visible_text: 'x'.repeat(600),
  }) + '\n```')
  assert.equal(parsed.brand, 'TH')
  assert.equal(parsed.barcode, '')
  assert.equal(parsed.visible_text.length, 500)
  assert.throws(() => parseQuickCheckoutVisionResponse('no structured answer'))
  assert.throws(() => parseQuickCheckoutVisionResponse(JSON.stringify({ brand: 9 })))
})

test('Vision request JSON is read with a byte ceiling before parsing', async () => {
  const request = new Request('https://example.test/recognize', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ image: 'YWJj', mimeType: 'image/jpeg' }),
  })
  assert.deepEqual(await readQuickCheckoutJsonBody(request, 128), {
    image: 'YWJj', mimeType: 'image/jpeg',
  })
  const oversized = new Request('https://example.test/recognize', {
    method: 'POST', body: 'x'.repeat(129),
  })
  await assert.rejects(readQuickCheckoutJsonBody(oversized, 128), /REQUEST_TOO_LARGE/)
  const malformed = new Request('https://example.test/recognize', { method: 'POST', body: '{broken' })
  await assert.rejects(readQuickCheckoutJsonBody(malformed, 128), /INVALID_JSON_BODY/)
})

test('Vision payload validation rejects malformed base64, oversized images and unsupported MIME', () => {
  assert.deepEqual(validateQuickCheckoutImagePayload('YWJj', 'image/jpeg'), {
    ok: true, image: 'YWJj', mimeType: 'image/jpeg',
  })
  assert.equal(validateQuickCheckoutImagePayload('@@@@', 'image/jpeg').status, 400)
  assert.equal(validateQuickCheckoutImagePayload('A'.repeat(5_592_412), 'image/jpeg').status, 413)
  assert.equal(validateQuickCheckoutImagePayload('YWJj', 'image/gif').status, 415)
})

test('Vision upload rejects unsupported image MIME types before invoking the function', async () => {
  let invoked = false
  const client = { functions: { invoke: async () => { invoked = true; return { data: {}, error: null } } } }
  await assert.rejects(
    recognizeCheckoutImage(client, new Blob(['gif'], { type: 'image/gif' })),
    /INVALID_IMAGE_TYPE/,
  )
  assert.equal(invoked, false)
})

test('Vision image read is cancelled before upload when its signal aborts', async () => {
  const originalReader = globalThis.FileReader
  let invoked = false
  globalThis.FileReader = class FakeFileReader {
    readAsDataURL() {}
    abort() { this.onabort?.() }
  }
  try {
    const client = { functions: { invoke: async () => { invoked = true; return { data: {}, error: null } } } }
    const controller = new AbortController()
    const request = recognizeCheckoutImage(client, new Blob(['jpeg'], { type: 'image/jpeg' }), { signal: controller.signal })
    controller.abort()
    await assert.rejects(request, error => error.name === 'AbortError')
    assert.equal(invoked, false)
  } finally {
    if (originalReader === undefined) delete globalThis.FileReader
    else globalThis.FileReader = originalReader
  }
})

test('only explicit rolled-back checkout errors unlock the pending draft', () => {
  assert.equal(isDefinitiveCheckoutRejection({ code: '23503' }), true)
  assert.equal(isDefinitiveCheckoutRejection({ code: 'PGRST202' }), true)
  assert.equal(isDefinitiveCheckoutRejection(new TypeError('Failed to fetch')), false)
  assert.equal(isDefinitiveCheckoutRejection({ message: 'gateway timeout' }), false)
})
