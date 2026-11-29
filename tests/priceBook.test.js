import test from 'node:test'
import assert from 'node:assert/strict'
import { queryPriceBook } from '../src/lib/priceBook.js'
import { isMissingDisplayNameColumnError } from '../src/lib/productPresentation.js'

function queryFor(table, selectedFields, queries) {
  const query = {
    eq() { return query },
    order() { return query },
    range: async () => {
      queries.push({ table, selectedFields })
      if (table === 'products' && selectedFields.split(',').some(field => field.trim() === 'display_name')) {
        return { data: null, error: { code: '42703', message: 'column products.display_name does not exist' } }
      }
      return {
        data: table === 'products'
          ? [{ id: 'p1', product_code: 'SKU-1', product_name: 'Tên gốc', unit: 'Chai', status: 'ACTIVE', group_key: null }]
          : [],
        error: null,
      }
    },
  }
  return query
}

test('price book retries the canonical product fields while display_name is not migrated', async () => {
  const queries = []
  const client = {
    from(table) {
      return {
        select(fields) { return queryFor(table, fields, queries) },
      }
    },
    async rpc() { return { data: [], error: null } },
  }

  const items = await queryPriceBook(client)

  assert.deepEqual(queries.map(({ table, selectedFields }) => [table, selectedFields.includes('display_name')]), [
    ['products', true],
    // Purchase rows are read two pages at a time (~1,025 rows, 1,000 per page).
    ['price_history', false],
    ['price_history', false],
    ['products', false],
  ])
  assert.equal(items[0].id, 'p1')
  assert.equal(items[0].display_name, null)
  assert.equal(items[0].product_name, 'Tên gốc')
})

test('missing display_name detection is limited to column-specific database errors', () => {
  assert.equal(isMissingDisplayNameColumnError({ code: '42703', message: 'column products.display_name does not exist' }), true)
  assert.equal(isMissingDisplayNameColumnError({ code: 'PGRST204', message: "Could not find the 'display_name' column in the schema cache" }), true)
  assert.equal(isMissingDisplayNameColumnError({ code: '42703', message: 'column products.unit does not exist' }), false)
  assert.equal(isMissingDisplayNameColumnError({ code: '42501', message: 'permission denied for products' }), false)
})

test('fetchAllRows with parallel pages keeps every row in order and stops at the first short page', async () => {
  const { fetchAllRows } = await import('../src/lib/invoiceSave.js')
  const all = Array.from({ length: 2500 }, (_, index) => index)
  const ranges = []
  const makeQuery = () => ({ range: async (from, to) => { ranges.push([from, to]); return { data: all.slice(from, to + 1), error: null } } })
  const rows = await fetchAllRows(makeQuery, 1000, { parallelPages: 2 })
  assert.deepEqual(rows, all)
  assert.deepEqual(ranges, [[0, 999], [1000, 1999], [2000, 2999], [3000, 3999]])
  ranges.length = 0
  assert.deepEqual(await fetchAllRows(makeQuery, 1000), all) // default stays one page at a time
  assert.deepEqual(ranges, [[0, 999], [1000, 1999], [2000, 2999]])
})
