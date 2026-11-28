import test from 'node:test'
import assert from 'node:assert/strict'
import { buildImportPlan, runHistoryImport, PLAN_STATUS } from '../src/lib/historyImport.js'

const day = (saleDate, totalAmount, status = 'ready') => ({ saleDate, displayDate: saleDate, totalAmount, status })

test('plan never overwrites, skips closed months, review rows, zero and fractional amounts; imports exact đồng', () => {
  const plan = buildImportPlan(
    [
      day('2026-01-01', 1350000),
      day('2026-01-02', 1000000),
      day('2026-01-03', 900000),
      day('2026-01-04', 500000, 'needsReview'),
      day('2026-01-05', 0),
      day('2026-01-06', 1234567.5),
      day('2025-12-31', 700000),
      day('2026-01-07', 1234567),
    ],
    [{ sale_date: '2026-01-02', total_amount: 1000000 }, { sale_date: '2026-01-03', total_amount: 950000 }],
    ['2025-12'],
  )
  assert.deepEqual(plan.items.map(i => i.status), [
    PLAN_STATUS.INSERT, PLAN_STATUS.SAME, PLAN_STATUS.CONFLICT, PLAN_STATUS.REVIEW,
    PLAN_STATUS.ZERO, PLAN_STATUS.NOT_THOUSANDS, PLAN_STATUS.CLOSED, PLAN_STATUS.INSERT,
  ])
  assert.equal(plan.insertCount, 2)
  assert.equal(plan.insertTotal, 1350000 + 1234567)
  assert.equal(plan.items[2].existingAmount, 950000)
})

test('second run of the same file plans nothing new', () => {
  const days = [day('2026-01-01', 1350000), day('2026-01-02', 1000000)]
  const existing = days.map(d => ({ sale_date: d.saleDate, total_amount: d.totalAmount }))
  const plan = buildImportPlan(days, existing, [])
  assert.equal(plan.insertCount, 0)
  assert.equal(plan.counts.same, 2)
})

test('import inserts with ON CONFLICT DO NOTHING and reports what was really added', async () => {
  let call
  const client = {
    from(table) {
      assert.equal(table, 'sales_tickets')
      return {
        upsert(rows, options) {
          call = { rows, options }
          return { select: async () => ({ data: rows.slice(0, 1), error: null }) }
        },
      }
    },
  }
  const plan = buildImportPlan([day('2026-01-01', 1350000), day('2026-01-02', 1000000)], [], [])
  const result = await runHistoryImport(client, plan)
  assert.deepEqual(call.options, { onConflict: 'sale_date', ignoreDuplicates: true })
  assert.equal(call.rows[0].notes, 'Doanh thu bán lẻ tạp hóa ngày 01/01/2026 theo bảng kê ngày 01/01/2026')
  assert.equal(result.inserted, 1)
  assert.equal(result.skippedConcurrent, 1)
})
