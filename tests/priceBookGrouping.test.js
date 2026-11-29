import test from 'node:test'
import assert from 'node:assert/strict'
import { mapPriceBook, filterPriceBook } from '../src/lib/priceBook.js'
import { buildPriceHistory, comparePurchasesNewestFirst, queryPriceHistory } from '../src/lib/priceHistory.js'
import { resolveProductGroups } from '../src/lib/productGroups.js'
import { AMBIGUOUS_PRODUCT_GROUPS, VERIFIED_PRODUCT_GROUPS } from '../src/data/verifiedProductGroups.js'
import { NON_PRODUCT_CATALOG_ENTRIES } from '../src/lib/nonProductCatalogEntries.js'

const product = (id, name, unit = 'Hộp', extra = {}) => ({ id, product_code: null, product_name: name, display_name: 'Kẹo ngậm Mentos vị đào', unit, status: 'ACTIVE', group_key: 'Hàng hóa tổng hợp', ...extra })
let seq = 0
const row = (productId, date, price, extra = {}) => ({
  id: `h-${String(++seq).padStart(4, '0')}`,
  product_id: productId,
  invoice_id: `inv-${productId}-${date}`,
  import_date: date,
  unit_price_after_vat: price,
  row_type: 'MUA',
  created_at: '2026-11-28T10:00:00Z',
  invoices: { id: `inv-${productId}-${date}`, invoice_number: `HD-${date}`, issue_date: date, invoice_type: 'VAT' },
  ...extra,
})

// Scenario A fixture: three records of one physical product.
const A = product('mentos-a', 'Kẹo ngậm MT PEACH DISP 12X1.7G-5G')
const B = product('mentos-b', 'Kẹo ngậm MT PEACH DISP 12X12X17.5G')
const C = product('mentos-c', 'Kẹo ngậm MT PEACH 12X12X17.5G (OCR)')
const groups = [{ label: 'test', productIds: ['mentos-c', 'mentos-a', 'mentos-b'] }]
const purchases = () => [
  row('mentos-a', '2026-09-01', 18_000),
  row('mentos-b', '2026-11-18', 20_600),
  row('mentos-c', '2026-11-24', 14_000),
]

test('A. verified equivalent records show as one card with the latest price and full history', () => {
  const items = mapPriceBook([A, B, C], purchases(), { groups })
  assert.equal(items.length, 1)
  const [card] = items
  assert.equal(card.id, 'mentos-c') // group id = first listed member, a real product UUID
  assert.deepEqual(card.product_ids, ['mentos-c', 'mentos-a', 'mentos-b'])
  assert.equal(card.purchase_price, 14_000)
  assert.equal(card.latest_purchase_date, '2026-11-24')
  assert.equal(card.minimum_selling_price, 15_000)
  assert.equal(card.previous_purchase_price, 20_600)
  assert.equal(card.purchase_record_count, 3)
  assert.equal(card.latest_purchase_source.productId, 'mentos-c')
  const history = buildPriceHistory(purchases(), { products: new Map([A, B, C].map(p => [p.id, p])) })
  assert.deepEqual(history.map(entry => [entry.date, entry.purchasePrice]), [['2026-11-24', 14_000], ['2026-11-18', 20_600], ['2026-09-01', 18_000]])
  assert.equal(history[0].isLatest, true)
  assert.deepEqual(history[0].change, { amount: -6_600, percent: (-6_600 / 20_600) * 100 })
  assert.deepEqual(history.map(entry => entry.minimumSellingPrice), [15_000, 21_000, 19_000])
  // Each row keeps its own invoice and product.
  assert.deepEqual(history.map(entry => entry.productId), ['mentos-c', 'mentos-b', 'mentos-a'])
})

test('B. a new valid purchase becomes the latest price; the previous one stays in history', () => {
  const rows = [...purchases(), row('mentos-a', '2026-11-28', 15_200)]
  const [card] = mapPriceBook([A, B, C], rows, { groups })
  assert.equal(card.purchase_price, 15_200)
  assert.equal(card.minimum_selling_price, 16_000)
  assert.equal(card.previous_purchase_price, 14_000)
  assert.equal(buildPriceHistory(rows).length, 4)
})

test('C. a backdated invoice typed in later never replaces a newer purchase', () => {
  const rows = [
    ...purchases(),
    row('mentos-b', '2026-10-05', 9_000, { created_at: '2026-11-29T08:00:00Z' }), // entered today, dated October
  ]
  for (const order of [rows, [...rows].reverse()]) {
    const [card] = mapPriceBook([A, B, C], order, { groups })
    assert.equal(card.purchase_price, 14_000)
    assert.equal(card.latest_purchase_date, '2026-11-24')
  }
})

test('same business date: the later entry wins, then the higher id (deterministic)', () => {
  const early = row('mentos-a', '2026-11-24', 13_000, { id: 'x-1', created_at: '2026-11-24T01:00:00Z' })
  const late = row('mentos-b', '2026-11-24', 13_500, { id: 'x-0', created_at: '2026-11-24T02:00:00Z' })
  const tieA = row('mentos-a', '2026-11-25', 12_000, { id: 'y-1' })
  const tieB = row('mentos-b', '2026-11-25', 12_500, { id: 'y-2' })
  assert.ok(comparePurchasesNewestFirst(late, early) < 0)
  assert.ok(comparePurchasesNewestFirst(tieB, tieA) < 0)
  for (const order of [[early, late, tieA, tieB], [tieB, tieA, late, early]]) {
    assert.equal(mapPriceBook([A, B], order, { groups })[0].purchase_price, 12_500)
  }
})

test('D. different units, sizes or flavours that share a display name are never consolidated', () => {
  const box = product('unit-box', 'Kẹo ngậm MT PEACH DISP', 'Hộp')
  const pack = product('unit-pack', 'Kẹo ngậm MT PEACH DISP', 'Thùng')
  const items = mapPriceBook([box, pack], [row('unit-box', '2026-11-01', 14_000), row('unit-pack', '2026-11-02', 160_000)], { groups: [{ productIds: ['unit-box', 'unit-pack'] }] })
  assert.equal(items.length, 2) // a listed group still splits on unit
  assert.deepEqual(items.map(item => item.purchase_price).sort((a, b) => a - b), [14_000, 160_000])
  // Same display name and unit but not verified: stays separate (default groups).
  const same = mapPriceBook([product('x1', 'Trà đào sả (tết 320ml)', 'Lon'), product('x2', 'Trà đào sả (320ml)', 'Lon')], [])
  assert.equal(same.length, 2)
})

test('D. real ambiguous collisions from the catalogue review are not grouped', () => {
  const verifiedIds = new Set(VERIFIED_PRODUCT_GROUPS.flatMap(group => group.productIds))
  for (const ambiguous of AMBIGUOUS_PRODUCT_GROUPS) {
    const fixtures = ambiguous.productIds.map(id => product(id, `${ambiguous.label} ${id}`, 'Hộp', { display_name: ambiguous.label }))
    const assignment = resolveProductGroups(fixtures)
    const groupIds = new Set(ambiguous.productIds.map(id => assignment.get(id)?.groupId || id))
    // At most one verified sub-group may exist (Mentos); never all of them together.
    assert.ok(groupIds.size >= 2, ambiguous.label)
    const separate = ambiguous.productIds.filter(id => !verifiedIds.has(id))
    assert.ok(separate.length >= 1, `${ambiguous.label} keeps at least one record separate`)
  }
  // Mentos vị đào: the 42,036 VND record (12x12x1.75g) stays on its own card.
  const peach = AMBIGUOUS_PRODUCT_GROUPS.find(group => group.label === 'Kẹo ngậm Mentos vị đào')
  assert.ok(peach.productIds.includes('35de22eb-a7df-42af-9de0-8d21e390e26c'))
  assert.equal(verifiedIds.has('35de22eb-a7df-42af-9de0-8d21e390e26c'), false)
})

test('G. a later 0 VND promotional row never replaces the paid price', () => {
  const rows = [
    row('mentos-a', '2026-11-20', 14_000),
    row('mentos-a', '2026-11-20', 0, { created_at: '2026-11-28T11:00:00Z' }), // same invoice, newer entry
    row('mentos-b', '2026-11-26', 0, { row_type: 'KM' }),
    row('mentos-b', '2026-11-27', 0),
  ]
  const [card] = mapPriceBook([A, B], rows, { groups })
  assert.equal(card.purchase_price, 14_000)
  assert.equal(card.minimum_selling_price, 15_000)
  const history = buildPriceHistory(rows)
  assert.equal(history.filter(entry => entry.promo).length, 3)
  assert.equal(history.find(entry => entry.isLatest).purchasePrice, 14_000)
  // A KM row with a price is still a promotion, not a purchase cost.
  const km = mapPriceBook([A], [row('mentos-a', '2026-11-01', 14_000), row('mentos-a', '2026-11-02', 9_000, { row_type: 'KM' })])
  assert.equal(km[0].purchase_price, 14_000)
})

test('G. a product with only promotional rows has no price, not a 0 VND price', () => {
  const [card] = mapPriceBook([A], [row('mentos-a', '2026-11-01', 0)])
  assert.equal(card.purchase_price, null)
  assert.equal(card.minimum_selling_price, null)
  assert.equal(card.purchase_record_count, 1)
})

test('H. missing, invalid, negative, zero and corrupted costs produce no minimum price', () => {
  for (const bad of [null, undefined, '', 'abc', -14_000, 0, Number.NaN, '18791670833333336']) {
    const [card] = mapPriceBook([A], [row('mentos-a', '2026-11-01', bad)])
    assert.equal(card.purchase_price, null, String(bad))
    assert.equal(card.minimum_selling_price, null, String(bad))
  }
  // A corrupted newer row does not hide the older valid one.
  const [card] = mapPriceBook([A], [row('mentos-a', '2026-04-28', '18791670833333336'), row('mentos-a', '2026-01-01', '18792')])
  assert.equal(card.purchase_price, 18_792)
  assert.equal(card.minimum_selling_price, 20_000)
})

test('E/F. the minimum price does not depend on the household tax status', () => {
  const exempt = mapPriceBook([A], [row('mentos-a', '2026-11-01', 20_600)], { taxStatus: 'below' })
  const taxable = mapPriceBook([A], [row('mentos-a', '2026-11-01', 20_600)], { taxStatus: 'exceeded' })
  assert.equal(exempt[0].minimum_selling_price, 21_000)
  assert.equal(taxable[0].minimum_selling_price, 21_000)
})

test('accounting entries keep their amount but never get a selling price', () => {
  const entry = NON_PRODUCT_CATALOG_ENTRIES[0]
  const [card] = mapPriceBook([{ id: entry.id, product_name: entry.product_name, unit: 'Kỳ', status: 'ACTIVE' }], [row(entry.id, '2026-11-01', 50_000)])
  assert.equal(card.is_non_product, true)
  assert.equal(card.purchase_price, 50_000)
  assert.equal(card.minimum_selling_price, null)
})

test('search finds a grouped card by any member original name, display name or SKU', () => {
  const coded = { ...B, product_code: 'MT-PEACH-24' }
  const items = mapPriceBook([A, coded, C], purchases(), { groups })
  assert.equal(filterPriceBook(items, '12x1.7g').length, 1)
  assert.equal(filterPriceBook(items, 'keo ngam mentos dao').length, 1)
  assert.equal(filterPriceBook(items, 'mt-peach-24').length, 1)
  assert.equal(filterPriceBook(items, 'heineken').length, 0)
})

test('grouping is limited to one status tab and needs two loaded members', () => {
  const hidden = { ...B, status: 'INACTIVE' }
  const active = mapPriceBook([A, hidden], purchases(), { groups })
  assert.equal(active.length, 1)
  assert.deepEqual(active[0].product_ids, ['mentos-a'])
  assert.equal(active[0].purchase_price, 18_000) // the hidden record's prices are not mixed in
})

test('the card name edit guard targets the group record itself', () => {
  const named = { ...C, display_name: null }
  const [card] = mapPriceBook([A, B, named], purchases(), { groups })
  assert.equal(card.id, 'mentos-c')
  assert.equal(card.display_name, null) // its own stored value, not another member's
  assert.equal(card.identity.id, 'mentos-c')
  assert.equal(card.identity.product_code, null)
})

test('verified group data: unique real UUIDs, each record in at most one group, at least two members', () => {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
  const seen = new Set()
  for (const group of VERIFIED_PRODUCT_GROUPS) {
    assert.ok(group.productIds.length >= 2, group.label)
    assert.ok(group.evidence, group.label)
    for (const id of group.productIds) {
      assert.match(id, uuid)
      assert.equal(seen.has(id), false, `${id} appears in two groups`)
      seen.add(id)
    }
  }
  const nonProducts = new Set(NON_PRODUCT_CATALOG_ENTRIES.map(entry => entry.id))
  assert.equal([...seen].some(id => nonProducts.has(id)), false)
  assert.equal(VERIFIED_PRODUCT_GROUPS.length, 66)
  assert.equal(seen.size, 143)
})

test('price history loads every member in one request', async () => {
  const calls = []
  const builder = {
    select(fields) { calls.push(['select', fields]); return builder },
    in(column, ids) { calls.push(['in', column, ids]); return builder },
    order() { return builder },
    then(resolve) { return Promise.resolve({ data: [], error: null }).then(resolve) },
  }
  const client = { from(table) { calls.push(['from', table]); return builder } }
  await queryPriceHistory(client, ['a', 'b', 'a'])
  assert.deepEqual(calls.filter(call => call[0] !== 'select'), [['from', 'price_history'], ['in', 'product_id', ['a', 'b']]])
  assert.deepEqual(await queryPriceHistory(client, []), [])
})

test('release SQL: only READY/HIGH rows, identity-guarded, quotes escaped, never touches identity columns', async () => {
  const { selectReleaseRows, buildApplySql, buildRollbackSql, buildBackup } = await import('../scripts/build-display-name-release-sql.mjs')
  const row = (id, extra = {}) => ({ product_id: id, sku: null, original_product_name: `Tên gốc ${id}`, unit: 'Hộp', product_status: 'ACTIVE', group_key: null, existing_display_name: null, proposed_display_name: `Tên mới ${id}`, status: 'READY', confidence: 'HIGH', ...extra })
  const manifest = { identity_guard_version: 2, rows: [
    row('00000000-0000-4000-8000-000000000001', { proposed_display_name: "Bánh O'Star  55g " }),
    row('00000000-0000-4000-8000-000000000002', { status: 'MANUAL_REVIEW', confidence: 'LOW' }),
    row('00000000-0000-4000-8000-000000000003', { status: 'NON_PRODUCT' }),
    row('00000000-0000-4000-8000-000000000004', { status: 'CLEAN_EXISTING' }),
  ] }
  const items = selectReleaseRows(manifest)
  assert.equal(items.length, 1)
  assert.equal(items[0].name, "Bánh O'Star 55g")
  const apply = buildApplySql(items, { label: 'test' })
  assert.match(apply, /'Bánh O''Star 55g'/)
  assert.match(apply, /SET display_name = v\.display_name/)
  assert.match(apply, /p\.product_code IS NOT DISTINCT FROM v\.product_code/)
  assert.match(apply, /AND p\.display_name IS NULL;/)
  assert.match(apply, /UPDATE_COUNT_MISMATCH/)
  assert.doesNotMatch(apply, /SET (product_name|unit|product_code|status|group_key)/)
  assert.match(buildRollbackSql(items, { label: 'test' }), /SET display_name = NULL[\s\S]*AND p\.display_name = v\.display_name/)
  const backup = buildBackup(items, { createdAt: 'x', projectRef: 'ref' })
  assert.deepEqual(backup.writable_columns, ['display_name'])
  assert.equal(backup.items[0].previous_display_name, null)
  assert.throws(() => selectReleaseRows({ identity_guard_version: 1, rows: [] }))
  assert.throws(() => selectReleaseRows({ identity_guard_version: 2, rows: [row('a', { proposed_display_name: ' ' })] }))
})
