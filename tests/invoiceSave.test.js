import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildInvoiceLines,
  fetchAllRows,
  friendlyInvoiceError,
  normalizeInvoiceDateToIso,
  saveInvoiceAtomic,
} from '../src/lib/invoiceSave.js'

test('invoice dates are normalized to ISO and invalid dates are rejected', () => {
  assert.equal(normalizeInvoiceDateToIso('05/11/2026'), '2026-11-05') // never read as May 11
  assert.equal(normalizeInvoiceDateToIso('5/1/2026'), '2026-01-05')
  assert.equal(normalizeInvoiceDateToIso('2026-11-05'), '2026-11-05')
  assert.equal(normalizeInvoiceDateToIso('31/02/2026'), null)
  assert.equal(normalizeInvoiceDateToIso('Ngày 05 tháng 11'), null)
  assert.equal(normalizeInvoiceDateToIso(''), null)
})

const catalog = [
  { id: 'p-dau', product_code: 'TA1L', product_name: 'Dầu ăn Tường An 1L', unit: 'Chai', status: 'ACTIVE' },
]

test('lines reference existing products and create each new product once', () => {
  const items = [
    { item_name: 'Dầu ăn Tường An 1L', unit: 'Chai', product_code: 'TA1L', quantity: 2, unit_price_after_vat: 56000, row_type: 'MUA' },
    { item_name: 'Bánh quy bơ', unit: 'Hộp', product_code: 'BQ01', quantity: 3, unit_price_after_vat: 30000, row_type: 'MUA' },
    { item_name: 'Bánh quy bơ', unit: 'Hộp', product_code: 'BQ01', quantity: 1, unit_price_after_vat: 0, row_type: 'KM' },
  ]
  const { ambiguous, lines } = buildInvoiceLines(items, catalog, { groupKey: 'tpdg', suggestedPriceFor: () => 1000 })
  assert.equal(ambiguous.length, 0)
  assert.equal(lines[0].product_id, 'p-dau')
  assert.equal(lines[1].new_product.product_name, 'Bánh quy bơ')
  assert.equal(lines[1].new_product.group_key, 'tpdg')
  assert.equal(lines[1].new_product_key, lines[2].new_product_key) // server creates it once
  assert.equal(lines[2].row_type, 'KM')
  assert.equal(lines[2].unit_price_after_vat, 0)
})

test('unclear products stop the save for the user to choose', () => {
  const { ambiguous, lines } = buildInvoiceLines([{ item_name: 'Hàng không mã', unit: '', quantity: 1, unit_price_after_vat: 10000 }], catalog)
  assert.equal(ambiguous.length, 1)
  assert.equal(lines.length, 0)
})

test('fetchAllRows reads past the 1000-row API limit', async () => {
  const all = Array.from({ length: 2345 }, (_, i) => ({ id: i }))
  const ranges = []
  const rows = await fetchAllRows(() => ({
    range(from, to) { ranges.push([from, to]); return Promise.resolve({ data: all.slice(from, to + 1), error: null }) },
  }))
  assert.equal(rows.length, 2345)
  assert.deepEqual(ranges, [[0, 999], [1000, 1999], [2000, 2999]])
})

test('save reports duplicates and rejects unconfirmed responses', async () => {
  const dupClient = { rpc: async () => ({ data: { status: 'DUPLICATE', duplicate: { id: 'x' } }, error: null }) }
  assert.equal((await saveInvoiceAtomic(dupClient, {}, [])).status, 'DUPLICATE')
  const badClient = { rpc: async () => ({ data: null, error: null }) }
  await assert.rejects(saveInvoiceAtomic(badClient, {}, []), /không xác nhận/)
  const errClient = { rpc: async () => ({ data: null, error: { message: 'INVALID_ISSUE_DATE:05/11/2026' } }) }
  await assert.rejects(saveInvoiceAtomic(errClient, {}, []), (err) => /Ngày hóa đơn không hợp lệ/.test(friendlyInvoiceError(err)))
})
