import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PRODUCT_RESOLUTION, resolveProduct } from '../src/lib/productResolver.js'
import { buildInvoiceLines } from '../src/lib/invoiceSave.js'

// Whole-catalog OCR regression on the read-only catalog snapshot shipped with
// the display-name manifest (653 products, real IDs and supplier names).
const manifest = JSON.parse(readFileSync(new URL('../artifacts/product-display-name-normalization/product-display-name-manifest.json', import.meta.url), 'utf8'))
const catalog = manifest.rows.map(row => ({
  id: row.product_id,
  product_code: row.sku || null,
  product_name: row.original_product_name,
  unit: row.unit,
  status: row.product_status,
  group_key: row.group_key,
}))
const withDisplayNames = catalog.map((product, index) => ({ ...product, display_name: manifest.rows[index].proposed_display_name || null }))

function invoiceLinesFor(product) {
  return [
    { product_code: product.product_code, item_name: product.product_name, unit: product.unit },
    { product_code: product.product_code, item_name: product.product_code ? `${product.product_code}-${product.product_name}` : product.product_name, unit: product.unit },
    { item_name: `  ${product.product_name.toUpperCase()}. `, unit: String(product.unit).toLowerCase() },
  ]
}

const outcome = result => [result.status, result.product?.id || '', result.reason || '', result.candidates.map(c => c.id).sort().join(',')].join('|')

test('display names never change which product an invoice line resolves to', () => {
  let checked = 0
  for (const product of catalog) {
    for (const line of invoiceLinesFor(product)) {
      assert.equal(outcome(resolveProduct(line, withDisplayNames)), outcome(resolveProduct(line, catalog)), product.id)
      checked += 1
    }
  }
  assert.equal(checked, catalog.length * 3)
})

test('a normalized display name typed as invoice text is not treated as a known product name', () => {
  // OCR keeps resolving on product_name: the clean name must not silently
  // capture lines that used to need confirmation or create a new product.
  for (const [index, product] of withDisplayNames.entries()) {
    if (!product.display_name || product.display_name === product.product_name) continue
    const line = { item_name: product.display_name, unit: product.unit }
    assert.equal(outcome(resolveProduct(line, withDisplayNames)), outcome(resolveProduct(line, catalog)), catalog[index].id)
  }
})

test('every active product with a unique name and unit resolves to its own ID', () => {
  const key = product => `${product.product_name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[.,;:]+$/g, '').replace(/\s+/g, ' ').trim()}|${String(product.unit).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()}`
  const counts = new Map()
  for (const product of catalog.filter(p => p.status === 'ACTIVE')) counts.set(key(product), (counts.get(key(product)) || 0) + 1)
  let unique = 0
  for (const product of withDisplayNames) {
    if (product.status !== 'ACTIVE' || !String(product.unit).trim() || counts.get(key(product)) !== 1) continue
    const result = resolveProduct({ item_name: product.product_name, unit: product.unit }, withDisplayNames)
    assert.equal(result.status, PRODUCT_RESOLUTION.MATCHED, product.product_name)
    assert.equal(result.product.id, product.id)
    unique += 1
  }
  assert.ok(unique > 500, `expected most of the catalog to be uniquely resolvable, got ${unique}`)
})

test('an invoice with an accounting row still builds save lines with the existing ID', () => {
  const lines = [
    { item_name: 'Tích lũy doanh số - KC (Kỳ trước)', unit: 'Kỳ', quantity: 1, unit_price_after_vat: -120000 },
    { item_name: 'Sản phẩm NDFC (trừ HN o, bn25, MAYO simply, meizan): 5t/2%, 10t/3% chiết khấu', unit: 'VND', quantity: 1, unit_price_after_vat: -5000 },
  ]
  const result = buildInvoiceLines(lines, withDisplayNames)
  assert.deepEqual(result.ambiguous, [])
  assert.deepEqual(result.lines.map(line => line.product_id), ['213b75fa-2d10-44dc-8070-a23b33915795', '497938de-54a0-4841-9971-1621648490ab'])
})
