import test from 'node:test'
import assert from 'node:assert/strict'
import {
  bookPeriod, shiftBookPeriod, bookPeriodShortLabel, currentBookPeriod, canShiftForward, changeBookMode,
  bookPeriodFromParams, bookPeriodToParams, bookCompleteness, paginateBook, periodMonths,
} from '../src/lib/s1aBook.js'
import { buildMonthCalendar } from '../src/lib/dailyRevenue.js'

const TODAY = '2026-11-29'

test('short labels for the period switcher', () => {
  assert.equal(bookPeriodShortLabel(bookPeriod('month', 2026, 7)), '07/2026')
  assert.equal(bookPeriodShortLabel(bookPeriod('quarter', 2026, 3)), 'Quý III/2026')
  assert.equal(bookPeriodShortLabel(bookPeriod('year', 2025)), 'Năm 2025')
  // The book's own "Kỳ kê khai" label is unchanged.
  assert.equal(bookPeriod('month', 2026, 7).label, 'Tháng 07 năm 2026')
})

test('month / quarter / year boundaries', () => {
  assert.equal(shiftBookPeriod(bookPeriod('month', 2026, 1), -1).label, 'Tháng 12 năm 2025')
  assert.equal(shiftBookPeriod(bookPeriod('quarter', 2026, 1), -1).label, 'Quý IV năm 2025')
  assert.equal(shiftBookPeriod(bookPeriod('quarter', 2025, 4), 1).label, 'Quý I năm 2026')
  assert.equal(bookPeriod('month', 2028, 2).to, '2028-02-29')
  assert.equal(bookPeriod('quarter', 2026, 4).to, '2026-12-31')
})

test('no navigation into a period that has not started', () => {
  assert.equal(canShiftForward(currentBookPeriod('month', TODAY), TODAY), false)
  assert.equal(canShiftForward(currentBookPeriod('quarter', TODAY), TODAY), false)
  assert.equal(canShiftForward(currentBookPeriod('year', TODAY), TODAY), false)
  assert.equal(canShiftForward(bookPeriod('month', 2026, 10), TODAY), true)
  assert.equal(canShiftForward(bookPeriod('month', 2026, 11), '2026-12-01'), true)
})

test('switching Tháng / Quý / Năm keeps the context', () => {
  const jul = bookPeriod('month', 2026, 7)
  assert.equal(changeBookMode(jul, 'quarter', TODAY).label, 'Quý III năm 2026')
  assert.equal(changeBookMode(jul, 'year', TODAY).label, 'Năm 2026')
  // Quarter → month: today's month if inside, else the last month of a past quarter.
  assert.equal(changeBookMode(bookPeriod('quarter', 2026, 4), 'month', TODAY).label, 'Tháng 11 năm 2026')
  assert.equal(changeBookMode(bookPeriod('quarter', 2026, 2), 'month', TODAY).label, 'Tháng 06 năm 2026')
  // Year → month: current month for this year, December for a past year.
  assert.equal(changeBookMode(bookPeriod('year', 2026), 'month', TODAY).label, 'Tháng 11 năm 2026')
  assert.equal(changeBookMode(bookPeriod('year', 2025), 'month', TODAY).label, 'Tháng 12 năm 2025')
  assert.equal(changeBookMode(bookPeriod('year', 2025), 'quarter', TODAY).label, 'Quý IV năm 2025')
})

test('period round-trips through the URL', () => {
  for (const p of [bookPeriod('month', 2025, 12), bookPeriod('quarter', 2026, 3), bookPeriod('year', 2024)]) {
    assert.deepEqual(bookPeriodFromParams(bookPeriodToParams(p), TODAY), p)
  }
  assert.equal(bookPeriodFromParams({}, TODAY).label, 'Tháng 11 năm 2026')
  assert.equal(bookPeriodFromParams({ period: 'quarter', year: '2026', q: '7' }, TODAY).mode, 'month')
  assert.equal(bookPeriodFromParams({ month: '2026-13' }, TODAY).label, 'Tháng 11 năm 2026')
  assert.deepEqual(periodMonths(bookPeriod('quarter', 2026, 2)), ['2026-04', '2026-05', '2026-06'])
})

test('completeness: missing vs 0 đ vs store closed vs today vs future; never fills in', () => {
  const rows = [
    { sale_date: '2026-11-01', total_amount: 5000 },
    { sale_date: '2026-11-02', total_amount: 0 },
  ]
  const marks = new Map([['2026-11-03', { status: 'closed' }]])
  const c = bookCompleteness({ rows, marks, period: bookPeriod('month', 2026, 11), today: '2026-11-06', closedMonths: [], buildMonthCalendar })
  assert.equal(c.recorded, 2)
  assert.equal(c.zero, 1)
  assert.equal(c.nonOperating, 1)
  assert.deepEqual(c.missingDates, ['2026-11-04', '2026-11-05']) // 06 is today: not yet due
  assert.equal(c.todayPending, true)
  assert.equal(c.finished, false)
  assert.equal(c.months[0].days.filter(d => d.status === 'future').length, 24)
  assert.equal(rows.length, 2, 'rows are not modified')
})

test('completeness of a quarter / past year counts every month; closed months reported', () => {
  const q = bookCompleteness({ rows: [], period: bookPeriod('quarter', 2026, 3), today: TODAY, closedMonths: ['2026-09'], buildMonthCalendar })
  assert.equal(q.missing, 31 + 31 + 30)
  assert.equal(q.closedCount, 1)
  assert.equal(q.monthCount, 3)
  assert.equal(q.finished, true)
  const future = bookCompleteness({ rows: [], period: bookPeriod('month', 2026, 12), today: TODAY, buildMonthCalendar })
  assert.equal(future.started, false)
  assert.equal(future.missing, 0)
  const year = bookCompleteness({ rows: [], period: bookPeriod('year', 2026), today: TODAY, buildMonthCalendar })
  assert.equal(year.months.length, 11, 'December has not started')
  assert.equal(year.missing, 332) // 1/1 – 28/11
})

test('A4 pagination: header on page 1, rows never split, total + signature with the last rows', () => {
  const base = { pageHeight: 1000, headHeight: 300, theadHeight: 50, tfootHeight: 40, signHeight: 160 }
  assert.deepEqual(paginateBook({ ...base, rowHeights: [] }), [[0, 0]])
  assert.deepEqual(paginateBook({ ...base, rowHeights: Array(5).fill(50) }), [[0, 5]])
  // 13 rows fill page 1 (300 + 50 + 13·50 = 1000); the 14th starts page 2.
  assert.deepEqual(paginateBook({ ...base, rowHeights: Array(23).fill(50) }), [[0, 13], [13, 23]])
  // Page 2 holds 17 rows but then has no room for total + signature: the last row moves with them.
  const tight = paginateBook({ ...base, rowHeights: Array(30).fill(50) })
  assert.deepEqual(tight, [[0, 13], [13, 29], [29, 30]])
  assert.equal(tight.flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => a + i)).join(), Array.from({ length: 30 }, (_, i) => i).join(), 'every row printed once, in order')
  // Rows of different heights (wrapped descriptions).
  const mixed = paginateBook({ ...base, rowHeights: [400, 400, 400, 30] })
  assert.deepEqual(mixed, [[0, 1], [1, 3], [3, 4]])
})
