import test from 'node:test'
import assert from 'node:assert/strict'
import { buildInvoiceLines } from '../src/lib/invoiceSave.js'
import { filterPriceBook, mapPriceBook } from '../src/lib/priceBook.js'
import { getProductDisplayName } from '../src/lib/productPresentation.js'

const CSTS_ID = '80eb92da-f90a-405b-b19c-fb69a8084bdb'
const CSTS_SOURCE = 'Bánh CSTS MELON 23.5g_12p_5y26'
const CSTS_NAME = 'Bánh Custas Orion vị dưa lưới 23,5g x 12 cái'
const line = (over = {}) => ({ item_name: CSTS_SOURCE, unit: 'Hộp', quantity: 8, unit_price_after_vat: 50798, row_type: 'MUA',
  display_name_candidate: CSTS_NAME, name_status: 'SUPPORTED', ...over })
const product = (over = {}) => ({ id: CSTS_ID, product_code: null, product_name: CSTS_SOURCE, unit: 'Hộp', status: 'ACTIVE', group_key: 'G', display_name: null, ...over })

test('A: existing product with a name keeps it and gets no name payload', () => {
  const { lines } = buildInvoiceLines([line()], [product({ display_name: 'Tên đã có' })])
  assert.equal(lines[0].product_id, CSTS_ID)
  assert.equal('display_name' in lines[0], false)
  assert.equal(lines[0].unit_price_after_vat, 50798)
})

test('B: existing product without a name gets the validated candidate (once per invoice)', () => {
  const { lines } = buildInvoiceLines([line(), line({ quantity: 2 })], [product()])
  assert.equal(lines[0].display_name, CSTS_NAME)
  assert.equal(lines[0].display_name_source, 'AUTO')
  assert.equal('display_name' in lines[1], false)
})

test('C: manual name and MANUAL-cleared name are never replaced', () => {
  assert.equal('display_name' in buildInvoiceLines([line()], [product({ display_name: 'Custas dưa lưới (chủ sửa)', display_name_source: 'MANUAL' })]).lines[0], false)
  assert.equal('display_name' in buildInvoiceLines([line()], [product({ display_name: null, display_name_source: 'MANUAL' })]).lines[0], false)
})

test('C/new: a brand-new product carries the candidate; product_name stays the source text', () => {
  const { lines } = buildInvoiceLines([line({ item_name: 'Bánh CSTS STRAW 23.5g_12P_5Y26', product_code: 'NEW01', display_name_candidate: 'Bánh Custas Orion vị dâu 23,5g x 12 cái' })], [])
  assert.equal(lines[0].new_product.product_name, 'Bánh CSTS STRAW 23.5g_12P_5Y26')
  assert.equal(lines[0].new_product.display_name, 'Bánh Custas Orion vị dâu 23,5g x 12 cái')
  assert.equal(lines[0].new_product.display_name_source, 'AUTO')
})

test('D: uncertain or invented candidate → no name, invoice line still valid', () => {
  for (const extra of [{ name_status: 'UNCERTAIN' }, { display_name_candidate: 'Bánh Custas 282g' }, { display_name_candidate: null }]) {
    const { ambiguous, lines } = buildInvoiceLines([line({ item_name: 'Bánh QX ZZ 10g_3y26', product_code: 'Q1', ...extra })], [])
    assert.equal(ambiguous.length, 0)
    assert.equal(lines[0].new_product.product_name, 'Bánh QX ZZ 10g_3y26')
    assert.equal('display_name' in lines[0].new_product, false)
  }
})

test('operator-typed name wins and is stored as MANUAL; identity is unchanged by the name', () => {
  const { lines } = buildInvoiceLines([line({ _display_name_edited: true, _display_name: 'Custas dưa lưới hộp 12' })], [product()])
  assert.equal(lines[0].product_id, CSTS_ID)
  assert.deepEqual([lines[0].display_name, lines[0].display_name_source], ['Custas dưa lưới hộp 12', 'MANUAL'])
})

test('E: corrected CSTS product is found by "custas dua luoi" and by its supplier text', () => {
  const book = mapPriceBook([product({ display_name: CSTS_NAME })], [
    { id: 'h1', product_id: CSTS_ID, invoice_id: 'i1', import_date: '2026-07-11', unit_price_after_vat: 50798, row_type: 'MUA', created_at: '2026-07-11T00:00:00Z', invoices: { invoice_type: 'VAT' } },
  ])
  for (const query of ['custas dua luoi', 'csts melon', 'Bánh CSTS', 'dưa lưới']) {
    assert.equal(filterPriceBook(book, query).length, 1, query)
  }
  assert.equal(getProductDisplayName(book[0]), CSTS_NAME)
  assert.equal(book[0].purchase_price, 50798)
  // ceil(50798 / 0.985 / 1000) * 1000 — unchanged by the rename.
  assert.equal(book[0].minimum_selling_price, 52000)
})

test('F: a grouped card whose own record has no name shows the group member name', () => {
  const groups = [{ productIds: ['a', 'b'] }]
  const book = mapPriceBook([
    { id: 'a', product_name: 'BANH X 12P_3Y21', unit: 'Hộp', status: 'ACTIVE', display_name: null },
    { id: 'b', product_name: 'Bánh X 12P', unit: 'Hộp', status: 'ACTIVE', display_name: 'Bánh X 12 cái' },
  ], [], { groups })
  assert.equal(book.length, 1)
  assert.equal(book[0].display_name, null, 'the editor guard keeps using the card record value')
  assert.equal(getProductDisplayName(book[0]), 'Bánh X 12 cái')
})

test('H: camera lookup resolves the Custas melon photo to the same catalog id once the name is clean', async () => {
  const { buildVisualIndex, matchPackage } = await import('../src/lib/visualLookup/matcher.js')
  const history = [{ id: 'h1', product_id: CSTS_ID, invoice_id: 'i1', import_date: '2026-07-11', unit_price_after_vat: 50798, row_type: 'MUA', created_at: '2026-07-11T00:00:00Z', invoices: { invoice_type: 'VAT' } }]
  const others = [
    { id: '69c56e52-eb47-4fef-8b95-3f56d625b099', product_name: 'Bánh CUSTAS 12P', display_name: 'Bánh bông lan Custas 12 cái', unit: 'Hộp', status: 'ACTIVE' },
    { id: '06a321cb-6dc1-4b5a-881a-228262a9a14c', product_name: 'Bánh CUSTAS 06P', display_name: 'Bánh bông lan Custas 6 cái', unit: 'Hộp', status: 'ACTIVE' },
  ]
  const photo = { brand: 'Orion Custas', product_type: 'Bánh bông lan', flavor: 'dưa lưới', size: '23.5g', packaging: 'hộp', visible_text: 'Custas Melon' }
  const before = matchPackage(photo, buildVisualIndex(mapPriceBook([product(), ...others], history)))
  assert.ok(!before.candidates.some(c => c.product.id === CSTS_ID), 'raw "CSTS" name is invisible to a Custas photo')
  const after = matchPackage(photo, buildVisualIndex(mapPriceBook([product({ display_name: CSTS_NAME }), ...others], history)))
  assert.equal(after.outcome, 'MATCH')
  assert.equal(after.candidates[0].product.id, CSTS_ID)
  assert.equal(after.candidates[0].product.purchase_price, 50798)
})
