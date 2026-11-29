import test from 'node:test'
import assert from 'node:assert/strict'
import {
  lineTotal, minimumSellingPrice, orderTotal, parseVnd, toSafeVnd,
} from '../src/lib/quickCheckout/money.js'
import { readFileSync } from 'node:fs'
import {
  addProductToCart, createCheckoutDraft, fillMissingPrices, getCartSummary,
  restoreCheckoutDraft, setCartPrice, setCartQuantity,
} from '../src/lib/quickCheckout/cart.js'
import {
  buildCatalogIndex, extractSizes, isValidGtin, normalizeBarcode, rankCatalogCandidates,
  rankRecognition, resolveVerifiedBarcode, searchCatalog,
} from '../src/lib/quickCheckout/catalog.js'
import { ScanGate, classifyScanPayload, expandUpcE, stopMediaTracks } from '../src/lib/quickCheckout/scanEventGate.js'
import {
  parseQuickCheckoutVisionResponse, quickCheckoutVisionModels, readQuickCheckoutJsonBody, validateQuickCheckoutImagePayload,
} from '../supabase/functions/_shared/quickCheckoutVision.js'
import { recognizeCheckoutImage } from '../src/lib/quickCheckout/recognition.js'
import { getCheckoutDraftStorageKey } from '../src/lib/quickCheckout/draftStorage.js'
import { attachSavedPrices, isDefinitiveCheckoutRejection, sellingPriceKeyOf } from '../src/lib/quickCheckout/repository.js'
import { VERIFIED_PRODUCT_GROUPS } from '../src/data/verifiedProductGroups.js'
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

test('cart: saved price fills in, typed price is final, minimum is only a reference', () => {
  let items = addProductToCart([], product, { idFactory: () => 'line-1' })
  assert.equal(items[0].unit_price_vnd, null, 'minimum price is never silently used as the selling price')
  assert.equal(items[0].minimum_price_snapshot_vnd, 4_000)
  assert.equal(getCartSummary(items).canComplete, false)
  assert.equal(getCartSummary(items).missingPriceCount, 1)
  items = setCartPrice(items, 'line-1', 5_000)
  assert.equal(items[0].price_source, 'entered')
  assert.equal(getCartSummary(items).canComplete, true, 'no separate confirmation tap')
  items = setCartPrice(items, 'line-1', 3_500)
  assert.equal(getCartSummary(items).canComplete, true, 'below-minimum prices remain a non-blocking warning')
  assert.equal(getCartSummary(items).belowMinimumCount, 1)
  items = addProductToCart(items, product, { idFactory: () => 'line-repeat' })
  assert.equal(items.length, 1)
  assert.equal(items[0].quantity, 2)
  assert.equal(items[0].unit_price_vnd, 3_500, 'a repeat scan keeps the agreed price')
  assert.throws(() => setCartQuantity(items, 'line-1', 1_000), /INVALID_QUANTITY/)

  const saved = addProductToCart([], { ...product, saved_selling_price: 6_000 }, { idFactory: () => 'line-s' })
  assert.equal(saved[0].unit_price_vnd, 6_000)
  assert.equal(saved[0].price_source, 'saved')
  assert.equal(getCartSummary(saved).canComplete, true)

  let two = addProductToCart([], product, { idFactory: () => 'a' })
  two = addProductToCart(two, { ...product, id: 'p-9' }, { idFactory: () => 'b' })
  two = setCartPrice(two, 'b', 9_000)
  two = fillMissingPrices(two, ['p-1', 'p-9'], 7_000)
  assert.deepEqual(two.map(item => item.unit_price_vnd), [7_000, 9_000], 'saving a default never overwrites an agreed price')
})

test('selling-price keys match the server group registry', () => {
  const group = VERIFIED_PRODUCT_GROUPS[0]
  assert.equal(sellingPriceKeyOf(group.productIds[1]), group.productIds[0])
  assert.equal(sellingPriceKeyOf('lonely-id'), 'lonely-id')
  const [withPrice] = attachSavedPrices(
    [{ id: group.productIds[0], product_ids: group.productIds }],
    [{ price_key: group.productIds[0], price_vnd: 12_000 }],
  )
  assert.equal(withPrice.saved_selling_price, 12_000)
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
  assert.ok(result.candidates.every(candidate => candidate.id !== 'p-3'), 'another brand is never offered')
  const other = result.candidates.find(candidate => candidate.id === 'p-2')
  assert.ok(!other || other.score < result.candidates[0].score)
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

test('scan gate: continuous, one add per presentation, repeat after lifting, pause while asking', () => {
  const gate = new ScanGate('order-a', { releaseMs: 700 })
  const events = []
  const feed = (code, t) => { const e = gate.frame(code, t); if (e) events.push(e) }
  feed('A', 0); feed('A', 100); feed('A', 200); feed(null, 300); feed('A', 400)
  assert.equal(events.length, 1, 'a pack held in view adds once, even with dropped frames')
  feed(null, 1200)
  feed('A', 1300)
  assert.equal(events.length, 2, 'lifting and showing again counts another unit')
  feed('B', 1350)
  assert.equal(events.length, 3, 'a different product is accepted at once')
  gate.pause(); feed('C', 1400); gate.resume()
  assert.equal(events.length, 3)
  assert.equal(events[2].eventId, 'order-a:3')
  gate.reset('order-b')
  feed('B', 1500)
  assert.equal(events[3].eventId, 'order-b:1', 'events are tied to the order they were scanned for')
  const stopped = []
  const video = { srcObject: { getTracks: () => [{ stop: () => stopped.push(1) }, { stop: () => stopped.push(2) }] } }
  stopMediaTracks(video, { stop() { stopped.push(0) } })
  assert.deepEqual(stopped, [0, 1, 2])
  assert.equal(video.srcObject, null)
})

test('scan payloads: retail GTINs only; payment and arbitrary QR codes are refused', () => {
  assert.deepEqual(classifyScanPayload('8934588012112', 'ean_13'), { kind: 'GTIN', gtin: '8934588012112' })
  assert.deepEqual(classifyScanPayload('036000291452', 'upc_a'), { kind: 'GTIN', gtin: '0036000291452' })
  assert.equal(expandUpcE('04252614'), '042100005264')
  assert.equal(classifyScanPayload('04252614', 'upc_e').gtin, '0042100005264')
  assert.equal(classifyScanPayload('https://id.gs1.org/01/08934588012112', 'qr_code').gtin, '8934588012112')
  assert.equal(classifyScanPayload('00020101021238570010A000000727', 'qr_code').kind, 'PAYMENT_QR')
  assert.equal(classifyScanPayload('https://shop.example/promo', 'qr_code').kind, 'OTHER_QR')
  assert.equal(classifyScanPayload('8934588012113', 'ean_13').kind, 'INVALID_GTIN')
  const mapped = resolveVerifiedBarcode('0036000291452', { '036000291452': { product_id: 'p-1', unit_snapshot: 'Gói' } }, new Map([['p-1', product]]))
  assert.equal(mapped.outcome, 'MATCHED', 'UPC-A and its EAN-13 form are one code')
})

test('sizes parse supplier abbreviations and decimal commas', () => {
  assert.deepEqual(extractSizes('AFC lúa mì 215.6GRX16'), [{ kind: 'mass', value: 215.6 }])
  assert.deepEqual(extractSizes('258 g (12 packs x 21,5 g)').map(size => size.value), [258, 21.5])
  assert.deepEqual(extractSizes('Bia 330ml').map(size => size.kind), ['volume'])
})

test('real Gemini output for the 3 AFC photos never matches the 215.6g catalog item silently', () => {
  const read = name => JSON.parse(readFileSync(new URL('./fixtures/quick-checkout/' + name, import.meta.url), 'utf8'))
  const index = buildCatalogIndex(read('afc-catalog.json').products)
  const results = Object.fromEntries(read('afc-gemini-2026-11-29.json').results.map(r => [r.image, rankRecognition(r.recognition, index)]))
  const afc = 'a316c61f-0f91-4c71-acd9-699ba4043293'

  const two = results['01-afc-wheat-and-vegetable']
  assert.equal(two.outcome, 'MULTIPLE', 'two bags: nothing preselected')
  assert.equal(two.groups[0].candidates.length, 0)
  assert.deepEqual(two.groups[0].rejected.find(item => item.id === afc).reasons, ['SIZE', 'PACKAGING'], '258g bag is not the 215.6g box')
  assert.ok(two.groups[1].rejected.find(item => item.id === afc).reasons.includes('FLAVOR'), 'vegetable is not wheat')

  const veg = results['03-afc-vegetable']
  assert.ok(veg.groups.every(group => group.candidates.every(candidate => candidate.id !== afc)))
  assert.ok(!veg.groups.some(group => group.candidates.some(candidate => candidate.status !== 'ACTIVE')), 'inactive vegetable item never offered')

  const wheat = results['02-afc-wheat']
  assert.equal(wheat.outcome, 'NOT_FOUND')
  assert.ok(wheat.groups[0].rejected.find(item => item.id === afc).reasons.includes('PACKAGING'))
})

test('vision parser bounds strings, accepts several packages and never accepts malformed output', () => {
  const parsed = parseQuickCheckoutVisionResponse('```json\n' + JSON.stringify({
    product_count: 2,
    products: [
      { brand: '  TH  ', product_type: 'Sữa', flavor: '', variant: '', size: '180ml', packaging: 'box', barcode: '123', visible_text: 'x'.repeat(600) },
      { brand: 'AFC', product_type: 'cracker', flavor: 'Vị Rau', variant: '', size: '', packaging: 'bag', barcode: '', visible_text: '' },
    ],
  }) + '\n```')
  assert.equal(parsed.product_count, 2)
  assert.equal(parsed.products[0].brand, 'TH')
  assert.equal(parsed.products[0].barcode, '')
  assert.equal(parsed.products[0].visible_text.length, 300)
  assert.equal(parseQuickCheckoutVisionResponse(JSON.stringify({ brand: 'Old', size: '1kg' })).products[0].brand, 'Old')
  assert.throws(() => parseQuickCheckoutVisionResponse('no structured answer'))
  assert.throws(() => parseQuickCheckoutVisionResponse(JSON.stringify({ products: [{ brand: 9 }] })))
  assert.deepEqual(quickCheckoutVisionModels(undefined), ['gemini-2.5-flash', 'gemini-2.5-flash-lite'])
  assert.deepEqual(quickCheckoutVisionModels('gemini-3.8-flash'), ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'])
  assert.deepEqual(quickCheckoutVisionModels('bad model/../x'), ['gemini-2.5-flash', 'gemini-2.5-flash-lite'])
})

test('only explicit rolled-back checkout errors unlock the pending draft', () => {
  assert.equal(isDefinitiveCheckoutRejection({ code: '23503' }), true)
  assert.equal(isDefinitiveCheckoutRejection({ code: 'PGRST202' }), true)
  assert.equal(isDefinitiveCheckoutRejection(new TypeError('Failed to fetch')), false)
  assert.equal(isDefinitiveCheckoutRejection({ message: 'gateway timeout' }), false)
})

test('checkout drafts are isolated by authenticated user and preview namespace', () => {
  const firstUser = getCheckoutDraftStorageKey('11111111-1111-4111-8111-111111111111')
  const secondUser = getCheckoutDraftStorageKey('99999999-9999-4999-8999-999999999999')
  assert.ok(firstUser)
  assert.notEqual(firstUser, secondUser)
  assert.equal(getCheckoutDraftStorageKey(null), null)
  assert.equal(getCheckoutDraftStorageKey(null, { preview: true }), 'haikieu.quick-checkout.preview-draft.v1')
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

test('package form decides between a can and a bottle of the same drink', () => {
  const catalog = buildCatalogIndex([
    { ...product, id: 'can', product_name: 'Nước ngọt Coca-Cola nguyên bản lon 330ml', display_name: 'Coca-Cola nguyên bản lon 330ml', unit: 'Lon' },
    { ...product, id: 'bottle', product_name: 'Nước ngọt Coca-Cola nguyên bản chai 330ml', display_name: 'Coca-Cola nguyên bản chai 330ml', unit: 'Chai' },
  ])
  const result = rankCatalogCandidates({
    brand: 'Coca-Cola', product_type: 'Nước ngọt', flavor: 'nguyên bản', size: '330ml', packaging: 'lon',
  }, catalog)
  assert.deepEqual(result.candidates.map(candidate => candidate.id), ['can'])
  assert.deepEqual(result.rejected.find(item => item.id === 'bottle').reasons, ['PACKAGING'])
})
