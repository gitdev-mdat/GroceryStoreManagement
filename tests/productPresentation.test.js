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
