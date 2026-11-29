import test from 'node:test'
import assert from 'node:assert/strict'
import { manifestCsv, researchSourcesCsv } from '../src/lib/manifestCsv.js'

test('CSV manifest quotes values and prevents formula evaluation', () => {
  const csv = manifestCsv([{
    product_id: 'p1',
    original_product_name: '=HYPERLINK("https://bad.test")',
    proposed_display_name: 'Bánh, "7Days"',
  }])

  assert.match(csv, /"'=?HYPERLINK\(""https:\/\/bad\.test""\)"/)
  assert.match(csv, /"Bánh, ""7Days"""/)
})

test('research-source CSV aggregates product IDs and names per unique URL', () => {
  const csv = researchSourcesCsv([
    { product_id: 'p2', proposed_display_name: 'Tên B', research_source: 'https://source.test/a; https://source.test/b' },
    { product_id: 'p1', proposed_display_name: 'Tên A', research_source: 'https://source.test/a' },
    { product_id: 'p1', proposed_display_name: 'Tên A', research_source: 'https://source.test/a' },
    { product_id: 'p3', proposed_display_name: '=SUM(A1:A2)', research_source: 'https://source.test/c' },
    { product_id: 'p4', proposed_display_name: 'Tên không URL', research_source: 'Nhãn product_name catalog' },
  ])
  assert.match(csv, /"https:\/\/source\.test\/a","2","p1; p2","Tên A; Tên B"/)
  assert.match(csv, /"https:\/\/source\.test\/b","1","p2","Tên B"/)
  assert.match(csv, /"'\=SUM\(A1:A2\)"/)
  assert.doesNotMatch(csv, /Nhãn product_name catalog/)
})
