import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DISPLAY_NAME_WRITE_ALLOWLIST,
  buildDisplayNameManifest,
  categorizeProduct,
  fetchAllCatalogProducts,
  hasSameDisplayNameIdentity,
  manifestIdentity,
} from '../src/lib/displayNameNormalization.js'
import { filterByExactProductIdentity } from '../src/lib/productIdentityGuard.js'

test('manifest keeps verified proposals ready, reports display-name collisions, and preserves manual names', () => {
  const products = [
    { id: 'p1', product_code: null, product_name: 'RAW CHOCO 55GR', display_name: null, unit: 'Cái', status: 'ACTIVE', group_key: 'Snack' },
    { id: 'p2', product_code: 'P2', product_name: 'Tên gốc B', display_name: 'Tên người dùng đã sửa', unit: 'Hộp', status: 'INACTIVE', group_key: 'Bánh' },
    { id: 'p3', product_code: null, product_name: 'Tên gốc C', display_name: null, unit: 'Chai', status: 'ACTIVE', group_key: 'Nước' },
    { id: 'p4', product_code: null, product_name: 'Tên trùng', display_name: null, unit: 'Chai', status: 'ACTIVE', group_key: 'Nước' },
    { id: 'p5', product_code: null, product_name: 'Chưa rõ', display_name: null, unit: 'Bao', status: 'ACTIVE', group_key: 'Khác' },
  ]
  const recommendations = [
    { product_id: 'p1', expected_product_name: 'RAW CHOCO 55GR', proposed_display_name: 'Bánh socola 55g', confidence: 'HIGH', research_source: 'https://example.test/product', reason: 'Tên và kích cỡ đã xác minh.' },
    { product_id: 'p2', expected_product_name: 'Tên gốc B', proposed_display_name: 'Tên mới B', confidence: 'HIGH', reason: 'Đề xuất khác tên thủ công hiện có.' },
    { product_id: 'p3', expected_product_name: 'Tên gốc C', proposed_display_name: 'Tên trùng', confidence: 'HIGH', reason: 'Tên này xung đột với tên của p4.' },
    { product_id: 'p4', expected_product_name: 'product_name sai', proposed_display_name: 'Tên khác', confidence: 'HIGH' },
  ]
  const rows = buildDisplayNameManifest(products, recommendations)
  const byId = new Map(rows.map(row => [row.product_id, row]))

  assert.equal(byId.get('p1').status, 'READY')
  assert.equal(byId.get('p2').status, 'PRESERVE_EXISTING')
  assert.equal(byId.get('p3').status, 'READY')
  assert.deepEqual(byId.get('p3').potential_conflict_product_ids, ['p4'])
  assert.equal(byId.get('p4').status, 'SOURCE_NAME_MISMATCH')
  assert.equal(byId.get('p5').status, 'MANUAL_REVIEW')
  assert.equal(byId.get('p2').existing_display_name, 'Tên người dùng đã sửa')
  assert.equal(byId.get('p2').product_status, 'INACTIVE')
  assert.deepEqual(DISPLAY_NAME_WRITE_ALLOWLIST, ['display_name'])
  assert.equal(rows.every(row => 'unit' in row), true)
  assert.equal(rows.every(row => 'group_key' in row), true)
  assert.equal(rows.some(row => 'price' in row || 'purchase_price' in row), false)
})

test('manifest identity guards require exact SKU, source name, unit, status, and group', () => {
  const expected = manifestIdentity({
    product_id: 'p1',
    sku: 'SKU-1',
    original_product_name: 'Original name',
    unit: 'Chai',
    product_status: 'ACTIVE',
    group_key: 'Beverages',
  })
  const product = { ...expected }

  assert.equal(hasSameDisplayNameIdentity(product, expected), true)
  for (const field of ['id', 'product_code', 'product_name', 'unit', 'status', 'group_key']) {
    const changed = { ...product, [field]: `${product[field]}-changed` }
    assert.equal(hasSameDisplayNameIdentity(changed, expected), false, `${field} mismatch must block writes`)
  }
  assert.equal(hasSameDisplayNameIdentity(product, { ...expected, group_key: undefined }), false)
})

test('identity-filtered updates constrain every identifier and use IS NULL for nullable identifiers', () => {
  const applied = []
  const query = {
    eq(field, value) { applied.push(['eq', field, value]); return query },
    is(field, value) { applied.push(['is', field, value]); return query },
  }
  const filtered = filterByExactProductIdentity(query, {
    id: 'p1', product_code: null, product_name: 'Original', unit: 'Chai', status: 'ACTIVE', group_key: null,
  })

  assert.equal(filtered, query)
  assert.deepEqual(applied, [
    ['eq', 'id', 'p1'],
    ['is', 'product_code', null],
    ['eq', 'product_name', 'Original'],
    ['eq', 'unit', 'Chai'],
    ['eq', 'status', 'ACTIVE'],
    ['is', 'group_key', null],
  ])
  assert.throws(() => filterByExactProductIdentity(query, { id: 'p1' }), /product_code/)
})

test('manifest reports exact name and unit duplicates without blocking display-name suggestions', () => {
  const products = [
    { id: 'p1', product_name: 'MÌ KOKOMI tôm chua cay 65g', display_name: null, unit: 'Gói', status: 'ACTIVE' },
    { id: 'p2', product_name: 'MÌ KOKOMI tôm chua cay 65G', display_name: null, unit: 'Gói', status: 'ACTIVE' },
  ]
  const recommendations = products.map(product => ({
    product_id: product.id,
    expected_product_name: product.product_name,
    proposed_display_name: 'Mì Kokomi tôm chua cay 65g',
    confidence: 'HIGH',
    reason: 'Chuẩn hóa tên từ catalog.',
  }))
  const rows = buildDisplayNameManifest(products, recommendations)

  assert.equal(rows.every(row => row.status === 'READY'), true)
  assert.equal(rows.every(row => row.potential_duplicate_identity), true)
  assert.deepEqual(rows[0].potential_duplicate_product_ids, ['p2'])
  assert.deepEqual(rows[0].potential_conflict_product_ids, ['p2'])
})

test('catalog categories distinguish groceries, household supplies and personal care', () => {
  assert.equal(categorizeProduct({ product_name: 'Mì Kokomi tôm chua cay 65g' }), 'Instant noodles')
  assert.equal(categorizeProduct({ product_name: 'Bột giặt ABA xanh 2kg' }), 'Household cleaning')
  assert.equal(categorizeProduct({ product_name: 'Băng vệ sinh Kotex Soft' }), 'Personal care')
  assert.equal(categorizeProduct({ product_name: 'Thuốc lá điếu War Horse' }), 'Cigarettes')
})

test('catalog reader fetches every page in stable ID order', async () => {
  const rows = Array.from({ length: 5 }, (_, index) => ({ id: String(index + 1), product_name: `P${index + 1}` }))
  const ranges = []
  const client = {
    from(table) {
      assert.equal(table, 'products')
      const query = {
        select() { return query },
        order(column, options) { assert.equal(column, 'id'); assert.deepEqual(options, { ascending: true }); return query },
        range(from, to) {
          ranges.push([from, to])
          return Promise.resolve({ data: rows.slice(from, to + 1), error: null })
        },
      }
      return query
    },
  }
  const result = await fetchAllCatalogProducts(client, 2)
  assert.deepEqual(result, rows)
  assert.deepEqual(ranges, [[0, 1], [2, 3], [4, 5]])
  assert.equal(result.displayNameAvailable, true)
})

test('catalog reader falls back to the current schema without display_name and flags it as read-only', async () => {
  const rows = [{ id: '1', product_name: 'P1' }, { id: '2', product_name: 'P2' }]
  const requested = []
  const client = {
    from() {
      let fields
      const query = {
        select(value) { fields = value; requested.push(value); return query },
        order() { return query },
        range(from, to) {
          if (fields.includes('display_name')) return Promise.resolve({ data: null, error: { code: '42703', message: 'column display_name does not exist' } })
          return Promise.resolve({ data: rows.slice(from, to + 1), error: null })
        },
      }
      return query
    },
  }
  const result = await fetchAllCatalogProducts(client, 2)

  assert.equal(result.length, 2)
  assert.equal(result.every(product => product.display_name === null), true)
  assert.equal(result.displayNameAvailable, false)
  assert.deepEqual(requested, [
    'id, product_code, product_name, display_name, unit, status, group_key',
    'id, product_code, product_name, unit, status, group_key',
    'id, product_code, product_name, unit, status, group_key',
  ])
})
