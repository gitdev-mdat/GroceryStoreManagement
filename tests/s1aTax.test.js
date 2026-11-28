import test from 'node:test'
import assert from 'node:assert/strict'
import { policyForYear, thresholdState, thresholdMilestone, thresholdCrossing, revenueNoticeDeadline } from '../src/lib/taxPolicy.js'
import { summarizeYear, isMissingTable } from '../src/lib/s1aRecords.js'
import { bookPeriod, shiftBookPeriod, buildBook, bookToXlsx, BOOK_FORM } from '../src/lib/s1aBook.js'
import { crc32, zipStore } from '../src/lib/xlsx.js'
import { formatVnd } from '../src/lib/money.js'

const p2026 = policyForYear(2026)

test('2026 threshold is 1 billion, inclusive (NĐ 68 as amended by NĐ 141)', () => {
  assert.equal(p2026.annualRevenueThreshold, 1_000_000_000)
  assert.equal(p2026.verified, true)
  assert.equal(thresholdState(999_999_999, p2026), 'below')
  assert.equal(thresholdState(1_000_000_000, p2026), 'reached') // exactly 1 tỷ is NOT above
  assert.equal(thresholdState(1_000_000_001, p2026), 'exceeded')
})

test('later years reuse the last verified rule but are flagged as unverified; earlier years have none', () => {
  const p2027 = policyForYear(2027)
  assert.equal(p2027.annualRevenueThreshold, 1_000_000_000)
  assert.equal(p2027.verified, false)
  assert.equal(p2027.inheritedFrom, 2026)
  assert.equal(policyForYear(2025), null)
})

test('UX milestones are 80/90/100 % and above', () => {
  assert.equal(thresholdMilestone(799_999_999, p2026), 0)
  assert.equal(thresholdMilestone(800_000_000, p2026), 80)
  assert.equal(thresholdMilestone(900_000_000, p2026), 90)
  assert.equal(thresholdMilestone(1_000_000_000, p2026), 100)
  assert.equal(thresholdMilestone(1_000_000_001, p2026), 101)
})

test('revenue notice deadline is 31 January of the following year', () => {
  assert.equal(revenueNoticeDeadline(2026), '2027-01-31')
  assert.equal(revenueNoticeDeadline(2025), null)
})

test('crossing finds the first day cumulative revenue goes above the threshold, and its quarter', () => {
  const rows = [
    { sale_date: '2026-03-31', total_amount: 600_000_000 },
    { sale_date: '2026-04-01', total_amount: 400_000_000 }, // exactly 1 tỷ: not exceeded
    { sale_date: '2026-04-02', total_amount: 1 },
    { sale_date: '2025-12-31', total_amount: 5_000_000_000 }, // other year ignored
  ]
  const c = thresholdCrossing(rows, 2026, p2026)
  assert.equal(c.date, '2026-04-02')
  assert.equal(c.cumulative, 1_000_000_001)
  assert.equal(c.quarter, 2)
  assert.equal(c.quarterEnd, '2026-06-30')
  assert.equal(c.declarationDeadline, '2026-07-31')
  assert.equal(c.eInvoiceRegisterBy, '2026-07-30')
  assert.equal(thresholdCrossing(rows.slice(0, 2), 2026, p2026), null)
  const q4 = thresholdCrossing([{ sale_date: '2026-11-20', total_amount: 1_000_000_001 }], 2026, p2026)
  assert.equal(q4.declarationDeadline, '2027-01-31')
})

test('year summary keeps missing, zero and closed days apart and respects year boundaries', () => {
  const rows = [
    { sale_date: '2025-12-31', total_amount: 9 },
    { sale_date: '2026-01-01', total_amount: 100 },
    { sale_date: '2026-01-02', total_amount: 0 },
    { sale_date: '2026-02-01', total_amount: 50 },
    { sale_date: '2027-01-01', total_amount: 7 },
  ]
  const marks = new Map([['2026-01-03', { status: 'closed' }]])
  const s = summarizeYear(2026, rows, { today: '2026-01-05', marks })
  assert.equal(s.total, 150)
  assert.equal(s.recorded, 3)
  assert.equal(s.zero, 1)
  assert.equal(s.nonOperating, 1)
  assert.equal(s.elapsed, 5)
  assert.equal(s.missing, 2) // 04 and 05 January; 01/02 is after "today" but recorded
  assert.deepEqual(s.missingDates, ['2026-01-04', '2026-01-05'])
  assert.equal(s.months[0].total, 100)
  assert.equal(s.months[1].total, 50)
  const past = summarizeYear(2025, rows, { today: '2026-01-05' })
  assert.equal(past.elapsed, 365)
  assert.equal(past.total, 9)
  const future = summarizeYear(2027, rows, { today: '2026-01-05' })
  assert.equal(future.elapsed, 0)
})

test('missing-table errors are recognised so optional features degrade gracefully', () => {
  assert.equal(isMissingTable({ code: 'PGRST205', message: 'Could not find the table' }), true)
  assert.equal(isMissingTable({ code: '42P01' }), true)
  assert.equal(isMissingTable({ code: '23505', message: 'duplicate key' }), false)
})

test('book periods: month, quarter, year and navigation across year ends', () => {
  assert.deepEqual([bookPeriod('month', 2026, 2).from, bookPeriod('month', 2026, 2).to], ['2026-02-01', '2026-02-28'])
  assert.equal(bookPeriod('quarter', 2026, 4).to, '2026-12-31')
  assert.equal(bookPeriod('quarter', 2026, 1).label, 'Quý I năm 2026')
  assert.equal(bookPeriod('year', 2026).label, 'Năm 2026')
  assert.equal(shiftBookPeriod(bookPeriod('month', 2026, 12), 1).from, '2027-01-01')
  assert.equal(shiftBookPeriod(bookPeriod('month', 2026, 1), -1).from, '2025-12-01')
  assert.equal(shiftBookPeriod(bookPeriod('quarter', 2026, 1), -1).label, 'Quý IV năm 2025')
})

test('book lines are chronological, exact, de-duplicated and totalled', () => {
  const rows = [
    { sale_date: '2026-11-03', total_amount: '2000000', notes: 'b' },
    { sale_date: '2026-11-01', total_amount: 421412, notes: 'a' },
    { sale_date: '2026-11-01', total_amount: 5, notes: 'dup' },
    { sale_date: '2026-11-02', total_amount: 0, notes: 'zero' },
    { sale_date: '2026-12-01', total_amount: 99, notes: 'out' },
  ]
  const book = buildBook({ rows, period: bookPeriod('month', 2026, 11), business: { business_name: 'HKD', tax_code: '1', address: 'X' } })
  assert.deepEqual(book.lines.map(l => l.date), ['2026-11-01', '2026-11-02', '2026-11-03'])
  assert.equal(book.total, 2421412)
  assert.equal(book.lines[1].amount, 0)
  assert.equal(book.signText, BOOK_FORM.signDateBlank)
  assert.equal(buildBook({ rows, period: bookPeriod('year', 2026), business: {}, signDate: '2027-01-15' }).signText, 'Ngày 15 tháng 01 năm 2027')
  assert.equal(BOOK_FORM.title, 'SỔ DOANH THU BÁN HÀNG HÓA, DỊCH VỤ')
})

test('xlsx output is a valid stored zip with the book text', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926)
  const book = buildBook({ rows: [{ sale_date: '2026-11-01', total_amount: 1234567, notes: 'Doanh thu ngày 01/11/2026' }], period: bookPeriod('month', 2026, 11), business: { business_name: 'Hải Kiều' } })
  const bytes = bookToXlsx(book)
  assert.equal(bytes[0], 0x50); assert.equal(bytes[1], 0x4B)
  const text = new TextDecoder().decode(bytes)
  assert.match(text, /SỔ DOANH THU BÁN HÀNG HÓA, DỊCH VỤ/)
  assert.match(text, /<v>1234567<\/v>/)
  assert.match(text, /Hải Kiều/)
  assert.ok(zipStore([{ name: 'a.txt', data: new Uint8Array([1, 2]) }]).length > 40)
})

test('money display shows every đồng', () => {
  assert.equal(formatVnd(23570043), '23.570.043')
  assert.equal(formatVnd(0), '0')
  assert.equal(formatVnd(null), '0')
  assert.equal(formatVnd(undefined), '0')
})
