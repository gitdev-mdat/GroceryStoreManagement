import test from 'node:test'
import assert from 'node:assert/strict'

import { separateProductIdentity } from '../src/lib/productIdentity.js'
import { filterPriceBook, mapPriceBook } from '../src/lib/priceBook.js'

const REAL_INVOICE_FIXTURE = {
  productCode: '01SB10',
  ocrName: '01sb10-creamer đặc có đường NSPN XANH biển 1284G.',
  productName: 'Creamer đặc có đường NSPN XANH biển 1284G.',
  unit: 'Thùng',
  purchasePrice: 55404,
  suggestedRetailPrice: 64000,
}

test('INO23637 keeps the real SKU separate from its human-readable name', () => {
  assert.deepEqual(
    separateProductIdentity(REAL_INVOICE_FIXTURE.productCode, REAL_INVOICE_FIXTURE.ocrName),
    {
      productCode: REAL_INVOICE_FIXTURE.productCode,
      productName: REAL_INVOICE_FIXTURE.productName,
    }
  )
})

test('does not guess from arbitrary hyphenated names or OCR-confused codes', () => {
  assert.equal(separateProductIdentity('', 'Sữa-chua có đường').productName, 'Sữa-chua có đường')
  assert.equal(
    separateProductIdentity('O1SB1O', REAL_INVOICE_FIXTURE.ocrName).productName,
    REAL_INVOICE_FIXTURE.ocrName
  )
})

test('price book preserves and searches the separate SKU', () => {
  const items = mapPriceBook(
    [{ id: 'fixture-a', product_code: REAL_INVOICE_FIXTURE.productCode, product_name: REAL_INVOICE_FIXTURE.productName, unit: REAL_INVOICE_FIXTURE.unit, status: 'ACTIVE' }],
    [{ id: 'history-a', product_id: 'fixture-a', unit_price_after_vat: REAL_INVOICE_FIXTURE.purchasePrice, suggested_retail_price: REAL_INVOICE_FIXTURE.suggestedRetailPrice, is_active_price: true }]
  )

  const [item] = items
  assert.equal(item.id, 'fixture-a')
  assert.equal(item.product_code, REAL_INVOICE_FIXTURE.productCode)
  assert.equal(item.product_name, REAL_INVOICE_FIXTURE.productName)
  assert.equal(item.display_name, null)
  assert.equal(item.unit, REAL_INVOICE_FIXTURE.unit)
  assert.equal(item.purchase_price, REAL_INVOICE_FIXTURE.purchasePrice)
  // The stored suggested price is kept in the database but is no longer part
  // of the price book.
  assert.equal(Object.hasOwn(item, 'suggested_retail_price'), false)
  assert.deepEqual(item.product_ids, ['fixture-a'])
  assert.equal(item.display_name_supported, true)
  assert.equal(item.is_non_product, false)
  assert.deepEqual(item.identity, {
    id: 'fixture-a',
    product_code: REAL_INVOICE_FIXTURE.productCode,
    product_name: REAL_INVOICE_FIXTURE.productName,
    unit: REAL_INVOICE_FIXTURE.unit,
    status: 'ACTIVE',
    group_key: null,
  })
  assert.equal(filterPriceBook(items, '01sb10').length, 1)
})

test('price search matches every word in any order, without accents', () => {
  const items = [
    { product_name: 'Dầu ăn Tường An 1L', product_code: 'TA1L' },
    { product_name: 'Dầu gội Clear 650g', product_code: 'CLR650' },
  ]
  assert.deepEqual(filterPriceBook(items, 'dau an 1l').map(i => i.product_code), ['TA1L'])
  assert.deepEqual(filterPriceBook(items, '1l  tuong').map(i => i.product_code), ['TA1L'])
  assert.equal(filterPriceBook(items, 'dau').length, 2)
  assert.equal(filterPriceBook(items, '   ').length, 2)
})

test('price search matches display name, original product name, and product code', () => {
  const items = mapPriceBook([
    {
      id: 'croissant',
      product_code: '7D-CHOCO',
      product_name: '7DAYS CROISSANT CHOCO 55GR X 24G',
      display_name: 'Bánh croissant 7Days socola 55g',
      unit: 'Cái',
      status: 'ACTIVE',
    },
  ])

  assert.equal(filterPriceBook(items, 'banh 7days socola')[0].id, 'croissant')
  assert.equal(filterPriceBook(items, '7DAYS CROISSANT CHOCO')[0].id, 'croissant')
  assert.equal(filterPriceBook(items, '7d-choco')[0].id, 'croissant')
})
