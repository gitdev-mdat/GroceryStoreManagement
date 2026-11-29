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
