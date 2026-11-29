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
import { parseQuickCheckoutVisionResponse } from '../supabase/functions/_shared/quickCheckoutVision.js'
import { isDefinitiveCheckoutRejection } from '../src/lib/quickCheckout/repository.js'

const product = {
  id: 'p-1', product_name: 'Mì Hảo Hảo tôm chua cay 75g', unit: 'Gói',
  status: 'ACTIVE', purchase_price: 3500, suggested_retail_price: 5000,
}

test('money uses exact VND, safe bounds, and rounds the minimum price upward', () => {
  assert.equal(minimumSellingPrice(14_000), 15_000)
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
  assert.equal(items[0].unit_price_vnd, 5_000)
  assert.equal(items[0].price_confirmed, false)
  assert.equal(items[0].minimum_price_snapshot_vnd, 4_000)
  assert.equal(getCartSummary(items).canComplete, false)
  items = confirmCartPrice(items, 'line-1')
  assert.equal(getCartSummary(items).canComplete, true)
  items = setCartPrice(items, 'line-1', 3_500)
  items = confirmCartPrice(items, 'line-1')
  assert.equal(getCartSummary(items).canComplete, true, 'below-minimum prices remain an operator warning')
  items = setCartPrice(items, 'line-1', 4_500)
  assert.equal(items[0].price_confirmed, false)
  assert.equal(getCartSummary(items).unconfirmedCount, 1)
  items = confirmCartPrice(items, 'line-1')
  const separate = addProductToCart(items, { ...product, suggested_retail_price: 5_000 }, { idFactory: () => 'line-2' })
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
    items: [
      { line_id: 'good', product_id: 'p-1', product_name_snapshot: 'Mì', unit_snapshot: 'Gói', quantity: 1, unit_price_vnd: 5_000 },
      { line_id: 'bad', product_id: 'p-2', quantity: -1 },
    ],
  }), () => 'new-draft')
  assert.equal(restored.idempotencyKey, draft.idempotencyKey)
  assert.deepEqual(restored.items.map(item => item.line_id), ['good'])
  assert.equal(restoreCheckoutDraft('{broken', () => 'fallback').idempotencyKey, 'fallback')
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

test('only explicit rolled-back checkout errors unlock the pending draft', () => {
  assert.equal(isDefinitiveCheckoutRejection({ code: '23503' }), true)
  assert.equal(isDefinitiveCheckoutRejection({ code: 'PGRST202' }), true)
  assert.equal(isDefinitiveCheckoutRejection(new TypeError('Failed to fetch')), false)
  assert.equal(isDefinitiveCheckoutRejection({ message: 'gateway timeout' }), false)
})
