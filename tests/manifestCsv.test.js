import test from 'node:test'
import assert from 'node:assert/strict'
import { manifestCsv } from '../src/lib/manifestCsv.js'

test('CSV manifest quotes values and prevents formula evaluation', () => {
  const csv = manifestCsv([{
    product_id: 'p1',
    original_product_name: '=HYPERLINK("https://bad.test")',
    proposed_display_name: 'Bánh, "7Days"',
  }])

  assert.match(csv, /"'=?HYPERLINK\(""https:\/\/bad\.test""\)"/)
  assert.match(csv, /"Bánh, ""7Days"""/)
})
