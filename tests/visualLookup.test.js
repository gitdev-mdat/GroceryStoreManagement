import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildVisualIndex, detectFamily, extractSizes, matchPackage, matchRecognition, PRODUCT_FAMILIES,
} from '../src/lib/visualLookup/matcher.js'
import { recognizeProductImage } from '../src/lib/visualLookup/recognition.js'
import {
  parseQuickCheckoutVisionResponse, PRODUCT_FAMILY_VALUES, QUICK_CHECKOUT_VISION_SCHEMA, quickCheckoutVisionModels,
  readQuickCheckoutJsonBody, validateQuickCheckoutImagePayload,
} from '../supabase/functions/_shared/quickCheckoutVision.js'
import { mapPriceBook } from '../src/lib/priceBook.js'

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const chinsu = buildVisualIndex(read('./fixtures/visual-lookup/chinsu-catalog.json'))
const names = result => result.candidates.map(item => item.product.display_name)
const ORDINARY_500 = 'edecd241-f96a-4aab-b6a6-425e6084bcae'

test('Chin-Su regression: the owner\'s photo (brand + "cay", type tương ớt, no size) lists every chili sauce and no soy sauce', () => {
  // Before: token overlap scored "Nước tương ... tỏi ớt" like "Tương ớt", five
  // products tied, the UUID broke the tie and a top-3 cut hid the plain 500g.
  const result = matchPackage({ brand: 'CHIN-SU', product_type: 'tương ớt', flavor: 'cay', packaging: 'bottle', size: '' }, chinsu)
  assert.equal(result.outcome, 'CHOOSE')
  assert.equal(result.needsSize, true)
  assert.deepEqual(names(result), [
    'Tương ớt Chin-Su 500g',
    'Tương ớt Chin-Su 1kg',
    'Tương ớt CHIN-SU 500g (tặng 250g)',
    'Tương ớt CHIN-SU 500g (tặng tương cà 250g)',
  ])
  const soy = result.different.find(item => item.product.display_name.startsWith('Nước tương CHIN-SU tỏi ớt'))
  assert.deepEqual(soy.reasons, ['TYPE'])
  assert.ok(result.candidates.every(item => item.product.display_name.startsWith('Tương ớt')))
})

test('Chin-Su: English product type gives the same families', () => {
  const result = matchPackage({ brand: 'Chinsu', product_type: 'Chili Sauce', packaging: 'bottle' }, chinsu)
  assert.equal(names(result).length, 4)
  assert.ok(names(result).every(name => name.startsWith('Tương ớt')))
})

test('Chin-Su: a readable plain 500g is one match; 1kg is a contradiction; gift bundles stay as other options', () => {
  const result = matchPackage({ brand: 'CHIN-SU', product_type: 'Tương ớt', product_family: 'chili_sauce', size: '500g', packaging: 'bottle' }, chinsu)
  assert.equal(result.outcome, 'MATCH')
  assert.equal(result.candidates[0].product.id, ORDINARY_500)
  assert.ok(result.candidates.slice(1).every(item => item.promo && !item.strong), 'bundles never ranked as the exact match')
  assert.deepEqual(result.different.find(item => item.product.display_name === 'Tương ớt Chin-Su 1kg').reasons, ['SIZE'])
})

test('Chin-Su: a printed gift puts bundles first and never the plain bottle as exact', () => {
  const result = matchPackage({ brand: 'CHIN-SU', product_type: 'Tương ớt', size: '500g', promotion: 'Tặng 250g', packaging: 'bottle' }, chinsu)
  assert.equal(result.outcome, 'CHOOSE', 'two bundles fit; the operator picks')
  assert.ok(result.candidates[0].promo && result.candidates[1].promo)
  assert.equal(result.candidates.at(-1).product.id, ORDINARY_500)
})

test('Chin-Su: missing type keeps uncertainty instead of inventing one', () => {
  const result = matchPackage({ brand: 'CHIN-SU', packaging: 'bottle' }, chinsu)
  assert.equal(result.outcome, 'CHOOSE')
  assert.ok(names(result).includes('Tương ớt Chin-Su 500g'))
  assert.ok(names(result).includes('Nước tương CHIN-SU tỏi ớt 330ml (tặng dầu hào 400g)'), 'soy sauce is possible when the type was not read')
})

test('soy sauce photo does not return chili sauce', () => {
  const result = matchPackage({ brand: 'CHIN-SU', product_type: 'Nước tương', flavor: 'tỏi ớt', size: '330ml', packaging: 'bottle' }, chinsu)
  // The only 330ml garlic-chili soy sauce is a gift bundle: shown, but as a
  // choice, because no gift was seen on the photo.
  assert.equal(result.outcome, 'CHOOSE')
  assert.deepEqual(names(result), ['Nước tương CHIN-SU tỏi ớt 330ml (tặng dầu hào 400g)'])
  assert.deepEqual(result.different.find(item => item.product.display_name.includes('Shiitake')).reasons, ['FLAVOR'])
})

test('product family is read from the first type words, never as a bag of tokens', () => {
  assert.equal(detectFamily('Nước tương CHIN-SU tỏi ớt 330ml'), 'soy_sauce')
  assert.equal(detectFamily('Tương ớt CHIN-SU 500g (tặng tương cà 250g)'), 'chili_sauce')
  assert.equal(detectFamily('Xốt muối ớt Chin-Su đỏ 200g'), 'chili_salt')
  assert.equal(detectFamily('AFC lúa mì 215.6grx16'), null, 'wheat flavour is not noodles')
  assert.equal(detectFamily('Mì Hảo Hảo tôm chua cay 75g'), 'instant_noodles')
  assert.equal(detectFamily('Sữa tắm Lifebuoy 850g'), 'personal_care')
  assert.equal(detectFamily('crackers'), 'bakery')
  assert.equal(detectFamily(''), null)
})

test('sizes parse supplier abbreviations and decimal commas', () => {
  assert.deepEqual(extractSizes('AFC lúa mì 215.6GRX16'), [{ kind: 'mass', value: 215.6 }])
  assert.deepEqual(extractSizes('258 g (12 packs x 21,5 g)').map(size => size.value), [258, 21.5])
  assert.deepEqual(extractSizes('Tương ớt 1kg').map(size => size.value), [1000])
})

for (const fixture of ['afc-gemini-2026-11-29.json', 'afc-gemini-v3-2026-11-29.json']) test(`real recognition output (${fixture}) for the 3 AFC photos never offers the 215.6g box as a 258g bag`, () => {
  const index = buildVisualIndex(read('./fixtures/quick-checkout/afc-catalog.json').products)
  const results = Object.fromEntries(read('./fixtures/quick-checkout/' + fixture).results.map(r => [r.image, matchRecognition(r.recognition, index)]))
  const afc = 'a316c61f-0f91-4c71-acd9-699ba4043293'

  const two = results['01-afc-wheat-and-vegetable']
  assert.equal(two.groups.length, 2)
  assert.ok(two.groups.every(group => group.outcome === 'NOT_FOUND'))
  assert.deepEqual(two.groups[0].different.find(item => item.product.id === afc).reasons, ['SIZE', 'PACKAGING'])
  assert.ok(two.groups[1].different.find(item => item.product.id === afc).reasons.includes('FLAVOR'), 'vegetable is not wheat')

  const veg = results['03-afc-vegetable']
  assert.equal(veg.groups[0].outcome, 'NOT_FOUND', '21.3g vegetable pack is not in the catalogue')
  assert.ok(veg.groups.every(group => group.candidates.every(item => item.product.status === 'ACTIVE')), 'inactive vegetable item never offered')
  assert.equal(veg.groups[1].outcome, 'CHOOSE', 'background AFC box without size is a possible match, never exact')
  assert.ok(!veg.groups[1].candidates[0].strong)

  assert.equal(results['02-afc-wheat'].groups[0].outcome, 'NOT_FOUND')
})

test('package form decides between a can and a bottle of the same drink', () => {
  const base = { status: 'ACTIVE', purchase_price: 7000, minimum_selling_price: 8000 }
  const index = buildVisualIndex([
    { ...base, id: 'can', product_name: 'Nước ngọt Coca-Cola nguyên bản lon 330ml', display_name: 'Nước ngọt Coca-Cola lon 330ml', unit: 'Lon' },
    { ...base, id: 'bottle', product_name: 'Nước ngọt Coca-Cola nguyên bản chai 330ml', display_name: 'Nước ngọt Coca-Cola chai 330ml', unit: 'Chai' },
  ])
  const result = matchPackage({ brand: 'Coca-Cola', product_type: 'soft drink', size: '330ml', packaging: 'can' }, index)
  assert.equal(result.outcome, 'MATCH')
  assert.deepEqual(result.candidates.map(item => item.product.id), ['can'])
  assert.deepEqual(result.different.find(item => item.product.id === 'bottle').reasons, ['PACKAGING'])
})

test('no brand on the photo: only the same family with matching size is shown', () => {
  const base = { status: 'ACTIVE', unit: 'Gói' }
  const index = buildVisualIndex([
    { ...base, id: 'noodle', product_name: 'Mì Hảo Hảo tôm chua cay 75g' },
    { ...base, id: 'noodle-big', product_name: 'Mì Hảo Hảo tôm chua cay 100g' },
    { ...base, id: 'cracker', product_name: 'Bánh quy Cosy 75g' },
  ])
  const result = matchPackage({ product_type: 'Mì ăn liền', size: '75g', packaging: 'bag' }, index)
  assert.deepEqual(result.candidates.map(item => item.product.id), ['noodle'])
  assert.equal(matchPackage({ product_type: 'unknown thing' }, index).outcome, 'NOT_FOUND')
})

test('results carry the shared price-book prices; hidden and non-product rows are never offered', () => {
  const book = mapPriceBook([
    { id: 'p1', product_name: 'Tương ớt CHIN-SU MN 2BL X 6CHAI X 500GR', display_name: 'Tương ớt Chin-Su 500g', unit: 'Chai', status: 'ACTIVE' },
    { id: 'p2', product_name: 'Tương ớt CHIN-SU 250g', unit: 'Chai', status: 'INACTIVE' },
    { id: '497938de-54a0-4841-9971-1621648490ab', product_name: 'Chiết khấu Chin-Su', unit: 'Chai', status: 'ACTIVE' },
  ], [
    { id: 'h1', product_id: 'p1', import_date: '2026-11-20', unit_price_after_vat: 28_200, row_type: 'MUA', created_at: '2026-11-20T00:00:00Z' },
  ], { groups: [] })
  const result = matchPackage({ brand: 'Chin-Su', product_type: 'Tương ớt', packaging: 'bottle' }, buildVisualIndex(book))
  assert.deepEqual(result.candidates.map(item => item.product.id), ['p1'])
  assert.equal(result.candidates[0].product.purchase_price, 28_200)
  assert.equal(result.candidates[0].product.minimum_selling_price, 29_000, 'ceil(28200 / 0.985 / 1000) * 1000')
})

test('a missing price stays missing, never zero', () => {
  const index = buildVisualIndex([{ id: 'x', product_name: 'Tương ớt Chin-Su 2kg', unit: 'Chai', status: 'ACTIVE', purchase_price: null, minimum_selling_price: null }])
  const [candidate] = matchPackage({ brand: 'Chin-Su', product_type: 'Tương ớt' }, index).candidates
  assert.equal(candidate.product.minimum_selling_price, null)
})

test('vision schema: matcher families and server enum agree; no barcode field is requested', () => {
  const server = PRODUCT_FAMILY_VALUES.filter(value => value !== 'other' && value !== 'unknown')
  assert.deepEqual([...server].sort(), Object.keys(PRODUCT_FAMILIES).sort())
  const fields = Object.keys(QUICK_CHECKOUT_VISION_SCHEMA.properties.products.items.properties)
  assert.ok(!fields.includes('barcode'))
  assert.ok(fields.includes('product_family') && fields.includes('promotion'))
})

test('vision parser bounds strings, drops unknown families, accepts several packages and rejects malformed output', () => {
  const parsed = parseQuickCheckoutVisionResponse('```json\n' + JSON.stringify({
    product_count: 2,
    products: [
      { brand: '  TH  ', product_type: 'Sữa', product_family: 'dairy', size: '180ml', packaging: 'box', barcode: '123', visible_text: 'x'.repeat(600) },
      { brand: 'AFC', product_type: 'cracker', product_family: 'made_up', flavor: 'Vị Rau', packaging: 'bag' },
    ],
  }) + '\n```')
  assert.equal(parsed.product_count, 2)
  assert.equal(parsed.products[0].brand, 'TH')
  assert.equal(parsed.products[0].product_family, 'dairy')
  assert.equal(parsed.products[1].product_family, '')
  assert.equal('barcode' in parsed.products[0], false)
  assert.equal(parsed.products[0].visible_text.length, 300)
  assert.throws(() => parseQuickCheckoutVisionResponse('no structured answer'))
  assert.throws(() => parseQuickCheckoutVisionResponse(JSON.stringify({ products: [{ brand: 9 }] })))
  assert.deepEqual(quickCheckoutVisionModels(undefined), ['gemini-2.5-flash', 'gemini-2.5-flash-lite'])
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
    recognizeProductImage(client, new Blob(['gif'], { type: 'image/gif' })),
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
    const request = recognizeProductImage(client, new Blob(['jpeg'], { type: 'image/jpeg' }), { signal: controller.signal })
    controller.abort()
    await assert.rejects(request, error => error.name === 'AbortError')
    assert.equal(invoked, false)
  } finally {
    if (originalReader === undefined) delete globalThis.FileReader
    else globalThis.FileReader = originalReader
  }
})
