import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildDisplayNameUpdate,
  getProductDisplayName,
  normalizeProductDisplayName,
} from '../src/lib/productPresentation.js'

test('display name falls back to the canonical name for null, blank, and missing values', () => {
  assert.equal(getProductDisplayName({ product_name: 'Tên gốc', display_name: 'Tên hiển thị' }), 'Tên hiển thị')
  assert.equal(getProductDisplayName({ product_name: 'Tên gốc', display_name: '   ' }), 'Tên gốc')
  assert.equal(getProductDisplayName({ product_name: 'Tên gốc', display_name: null }), 'Tên gốc')
  assert.equal(getProductDisplayName({ product_name: 'Tên gốc' }), 'Tên gốc')
  assert.equal(getProductDisplayName(null), '')
})

test('display name input is normalized without touching product identity fields', () => {
  assert.equal(normalizeProductDisplayName('  Bánh   7Days  '), 'Bánh 7Days')
  assert.deepEqual(buildDisplayNameUpdate('  Bánh   7Days  '), { display_name: 'Bánh 7Days' })
  assert.deepEqual(buildDisplayNameUpdate('   '), { display_name: null })
  assert.deepEqual(Object.keys(buildDisplayNameUpdate('Tên mới')), ['display_name'])
})

import {
  buildDisplayNameEdit,
  compareProductsByDisplayName,
  findAmbiguousDisplayIds,
  hasCustomDisplayName,
  isDisplayNameEditUnchanged,
} from '../src/lib/productPresentation.js'
import { filterPriceBook, mapPriceBook, matchesOnlyHiddenName } from '../src/lib/priceBook.js'

test('the routine name editor writes only display_name and clears it when equal to the original', () => {
  const product = { id: 'p', product_name: 'KD BMT CHA BONG 70GR X40G', display_name: null }
  assert.deepEqual(buildDisplayNameEdit('  Bánh mì   chà bông 70g ', product), { display_name: 'Bánh mì chà bông 70g' })
  assert.deepEqual(buildDisplayNameEdit('KD BMT CHA BONG 70GR X40G', product), { display_name: null })
  assert.deepEqual(buildDisplayNameEdit('', product), { display_name: null })
  assert.equal(isDisplayNameEditUnchanged('KD BMT CHA BONG 70GR X40G', product), true)
  assert.equal(isDisplayNameEditUnchanged('Bánh mì', { ...product, display_name: 'Bánh mì' }), true)
  assert.equal(isDisplayNameEditUnchanged('Bánh mì mới', { ...product, display_name: 'Bánh mì' }), false)
  assert.equal(hasCustomDisplayName({ product_name: 'A', display_name: ' A ' }), false)
})

test('products with the same visible name and unit are flagged so their cards can be told apart', () => {
  const ids = findAmbiguousDisplayIds([
    { id: '1', product_name: 'MT PEACH 12X12X1.75G', display_name: 'Kẹo ngậm Mentos vị đào', unit: 'Hộp' },
    { id: '2', product_name: 'MT PEACH 12X1.7G-5G', display_name: 'Kẹo ngậm Mentos vị đào', unit: 'hộp' },
    { id: '3', product_name: 'MT PEACH thùng', display_name: 'Kẹo ngậm Mentos vị đào', unit: 'Thùng' },
    { id: '4', product_name: 'Bia', display_name: null, unit: 'Lon' },
  ])
  assert.deepEqual([...ids].sort(), ['1', '2'])
})

test('the price book is ordered by the visible name and remembers whether display_name exists', () => {
  const items = mapPriceBook([
    { id: 'b', product_name: 'ZZZ supplier text', display_name: 'Bánh quy', unit: 'Hộp', status: 'ACTIVE' },
    { id: 'a', product_name: 'Đường', display_name: null, unit: 'Kg', status: 'ACTIVE' },
    { id: 'c', product_name: 'aaa supplier', display_name: 'Sữa', unit: 'Hộp', status: 'ACTIVE' },
  ], [], { displayNameSupported: false })
  assert.deepEqual(items.map(item => item.id), ['b', 'a', 'c'])
  assert.ok(items.every(item => item.display_name_supported === false))
  assert.equal(compareProductsByDisplayName(items[0], items[0]), 0)
})

test('a search that only matches the supplier name is reported so the card can show it', () => {
  const [item] = mapPriceBook([{ id: 'x', product_code: 'SP1', product_name: 'KD BMT CHA BONG 70GR X40G', display_name: 'Bánh mì tươi Kinh Đô chà bông 70g', unit: 'Cái', status: 'ACTIVE' }])
  assert.equal(filterPriceBook([item], 'kd bmt').length, 1)
  assert.equal(matchesOnlyHiddenName(item, 'kd bmt'), true)
  assert.equal(matchesOnlyHiddenName(item, 'cha bong'), false)
  assert.equal(matchesOnlyHiddenName(item, ''), false)
  assert.equal(matchesOnlyHiddenName({ ...item, display_name: null }, 'kd bmt'), false)
})

test('accounting rows are marked in the price book', () => {
  const [item] = mapPriceBook([{ id: '213b75fa-2d10-44dc-8070-a23b33915795', product_name: 'Tích lũy doanh số - KC (Kỳ trước)', unit: 'Kỳ', status: 'ACTIVE' }])
  assert.equal(item.is_non_product, true)
})

test('the price book keeps NULL identity fields as NULL for the edit guard', () => {
  // Most catalogue rows have no SKU. The card shows '', but the concurrency
  // guard must send product_code=is.null, never product_code=eq.'' (which
  // matches nothing in PostgreSQL and made every save look like a conflict).
  const [item] = mapPriceBook([{ id: 'n', product_code: null, product_name: 'Bánh', unit: null, status: 'ACTIVE', group_key: null }])
  assert.equal(item.product_code, '')
  assert.deepEqual(item.identity, { id: 'n', product_code: null, product_name: 'Bánh', unit: null, status: 'ACTIVE', group_key: null })
})
