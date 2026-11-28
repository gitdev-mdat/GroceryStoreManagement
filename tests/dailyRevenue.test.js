import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildMonthCalendar,
  buildRevenueNote,
  deleteDailyRevenue,
  formatThousands,
  friendlyRevenueError,
  isValidIsoDate,
  ledgerAmount,
  buildZeroRevenueNote,
  monthRange,
  saveDailyRevenue,
  shiftDate,
  shiftMonth,
  todayIso,
} from '../src/lib/dailyRevenue.js'

test('date helpers never cross a day boundary', () => {
  assert.equal(shiftDate('2026-02-28', 1), '2026-03-01')
  assert.equal(shiftDate('2026-03-01', -1), '2026-02-28')
  assert.equal(shiftDate('2024-12-31', 1), '2025-01-01')
  assert.equal(shiftMonth('2026-12', 1), '2027-01')
  assert.equal(shiftMonth('2026-01', -1), '2025-12')
  assert.deepEqual(monthRange('2026-11'), { from: '2026-11-01', to: '2026-12-01' })
  assert.deepEqual(monthRange('2026-12'), { from: '2026-12-01', to: '2027-01-01' })
  assert.equal(todayIso(new Date(2026, 10, 30, 23, 59)), '2026-11-30')
  assert.equal(isValidIsoDate('2026-02-29'), false)
  assert.equal(isValidIsoDate('2028-02-29'), true)
  assert.equal(isValidIsoDate('29/02/2028'), false)
})

test('description and exact amounts (no rounding to thousands)', () => {
  assert.equal(buildRevenueNote('2026-07-09'), 'Doanh thu bán lẻ tạp hóa ngày 09/07/2026 theo bảng kê ngày 09/07/2026')
  assert.equal(buildZeroRevenueNote('2026-07-09'), 'Không phát sinh doanh thu bán hàng ngày 09/07/2026')
  assert.equal(ledgerAmount(23570043), 23570043)
  assert.equal(ledgerAmount(999), 999)
  assert.equal(ledgerAmount('3120000'), 3120000)
  assert.equal(ledgerAmount(-5), 0)
  assert.equal(ledgerAmount('abc'), 0)
  assert.equal(formatThousands(3120000), '3.120')
  assert.equal(formatThousands(3120500), '3.120,5')
  assert.equal(formatThousands(421412), '421,412')
})

test('month calendar marks recorded, missing and future days', () => {
  const rows = [
    { sale_date: '2026-11-02', total_amount: 1000000 },
    { sale_date: '2026-11-03', total_amount: 2500000 },
  ]
  const cal = buildMonthCalendar('2026-11', rows, '2026-11-04')
  assert.equal(cal.daysInMonth, 30)
  assert.equal(cal.leadingBlanks, 6) // 01/11/2026 is a Sunday; weeks start Monday
  assert.equal(cal.recorded, 2)
  assert.equal(cal.missing, 2) // 01 and 04
  assert.equal(cal.total, 3500000)
  assert.equal(cal.days[4].status, 'future')
  assert.equal(cal.days[3].status, 'missing')
})

test('calendar keeps confirmed zero, store-closed and missing days apart', () => {
  const rows = [
    { sale_date: '2026-11-02', total_amount: 1000000 },
    { sale_date: '2026-11-03', total_amount: 0 },
  ]
  const marks = new Map([['2026-11-04', { sale_date: '2026-11-04', status: 'closed' }]])
  const cal = buildMonthCalendar('2026-11', rows, '2026-11-05', marks)
  assert.equal(cal.days[1].status, 'recorded')
  assert.equal(cal.days[2].status, 'zero')
  assert.equal(cal.days[3].status, 'nonOperating')
  assert.equal(cal.days[4].status, 'missing')
  assert.equal(cal.days[0].status, 'missing')
  assert.equal(cal.recorded, 2)
  assert.equal(cal.zero, 1)
  assert.equal(cal.nonOperating, 1)
  assert.equal(cal.missing, 2)
  assert.equal(cal.total, 1000000)
})

test('friendly errors explain closed periods and races', () => {
  assert.match(friendlyRevenueError(new Error('PERIOD_CLOSED:2026-09')), /Tháng 09\/2026 đã chốt sổ/)
  assert.match(friendlyRevenueError({ message: 'duplicate key value violates unique constraint "sales_tickets_sale_date_key"' }), /vừa được người khác/)
  assert.match(friendlyRevenueError(new TypeError('Failed to fetch')), /Mất kết nối/)
})

function fakeClient(result) {
  const calls = []
  const builder = {
    upsert(payload, options) { calls.push(['upsert', payload, options]); return builder },
    delete() { calls.push(['delete']); return builder },
    eq(...args) { calls.push(['eq', ...args]); return builder },
    select(fields) { calls.push(['select', fields]); return builder },
    single() { return Promise.resolve(result) },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject) },
  }
  return { calls, from(table) { calls.push(['from', table]); return builder } }
}

test('save upserts by date with the exact amount and generated description', async () => {
  const client = fakeClient({ data: { id: 'x', sale_date: '2026-11-05', total_amount: 3120456 }, error: null })
  await saveDailyRevenue(client, { date: '2026-11-05', amount: 3120456 })
  const upsert = client.calls.find(c => c[0] === 'upsert')
  assert.deepEqual(upsert[1], {
    sale_date: '2026-11-05',
    total_amount: 3120456,
    notes: 'Doanh thu bán lẻ tạp hóa ngày 05/11/2026 theo bảng kê ngày 05/11/2026',
  })
  assert.deepEqual(upsert[2], { onConflict: 'sale_date' })
})

test('save rejects invalid input before touching the database', async () => {
  const client = fakeClient({ data: null, error: null })
  await assert.rejects(saveDailyRevenue(client, { date: '2026-02-30', amount: 5000 }), /Ngày không hợp lệ/)
  await assert.rejects(saveDailyRevenue(client, { date: '2026-02-03', amount: 0 }), /lớn hơn 0/)
  await assert.rejects(saveDailyRevenue(client, { date: '2026-02-03', amount: '' }), /lớn hơn 0/)
  assert.equal(client.calls.length, 0)
})

test('zero is saved only when explicitly confirmed, with its own description', async () => {
  const client = fakeClient({ data: { id: 'z', sale_date: '2026-11-06', total_amount: 0 }, error: null })
  await saveDailyRevenue(client, { date: '2026-11-06', amount: 0, confirmZero: true })
  const upsert = client.calls.find(c => c[0] === 'upsert')
  assert.deepEqual(upsert[1], { sale_date: '2026-11-06', total_amount: 0, notes: 'Không phát sinh doanh thu bán hàng ngày 06/11/2026' })
})

test('save surfaces database errors instead of reporting success', async () => {
  const client = fakeClient({ data: null, error: { message: 'PERIOD_CLOSED:2026-09' } })
  await assert.rejects(saveDailyRevenue(client, { date: '2026-09-05', amount: 5000 }), /PERIOD_CLOSED/)
})

test('delete reports when nothing was deleted', async () => {
  const client = fakeClient({ data: [], error: null })
  await assert.rejects(deleteDailyRevenue(client, '2026-11-05'), /Không tìm thấy/)
})
