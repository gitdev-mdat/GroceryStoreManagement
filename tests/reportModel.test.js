import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildReport, comparisonWindow, formatChange, formatCompact, formatMoney, isLatestPeriod,
  reportPeriod, shiftAnchor, yearsNeeded,
} from '../src/lib/reportModel.js'

const pad = (n) => String(n).padStart(2, '0')
function year(y, { sales = [], vat = [], closed = [] } = {}) {
  return {
    year: y,
    sales: sales.filter(([d]) => d.startsWith(`${y}-`)).map(([sale_date, total_amount]) => ({ sale_date, total_amount })),
    vat: vat.filter(([d]) => d.startsWith(`${y}-`)).map(([issue_date, total_amount]) => ({ issue_date, total_amount })),
    marks: new Map(closed.filter(d => d.startsWith(`${y}-`)).map(d => [d, { sale_date: d, status: 'closed' }])),
  }
}
function days(from, to, amount = 1000) {
  const out = []
  for (let d = new Date(`${from}T00:00:00`); d <= new Date(`${to}T00:00:00`); d.setDate(d.getDate() + 1)) {
    out.push([`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, typeof amount === 'function' ? amount(d) : amount])
  }
  return out
}

test('periods, navigation and the years each view needs', () => {
  assert.deepEqual(reportPeriod('month', '2026-02-14'), { mode: 'month', anchor: '2026-02-14', from: '2026-02-01', to: '2026-02-28', label: 'Tháng 2/2026', key: '2026-02' })
  assert.equal(reportPeriod('year', '2024-02-29').to, '2024-12-31')
  assert.equal(shiftAnchor('month', '2026-03-31', -1), '2026-02-28')
  assert.equal(shiftAnchor('month', '2026-01-15', -1), '2025-12-15')
  assert.equal(shiftAnchor('day', '2026-01-01', -1), '2025-12-31')
  assert.equal(shiftAnchor('year', '2024-02-29', 1), '2025-02-28')
  assert.equal(shiftAnchor('month', '2026-10-29', 1, '2026-11-20'), '2026-11-20', 'never past today')
  assert.equal(isLatestPeriod('month', '2026-11-03', '2026-11-29'), true)
  assert.equal(isLatestPeriod('month', '2026-10-03', '2026-11-29'), false)
  assert.deepEqual(yearsNeeded('month', '2026-01-10'), [2025, 2026])
  assert.deepEqual(yearsNeeded('month', '2026-11-10'), [2026])
  assert.deepEqual(yearsNeeded('day', '2026-01-05'), [2025, 2026])
  assert.deepEqual(yearsNeeded('year', '2026-06-01'), [2025, 2026])
})

test('running month compares the same elapsed days, not the whole previous month', () => {
  const w = comparisonWindow(reportPeriod('month', '2026-11-28'), '2026-11-28')
  assert.deepEqual([w.curFrom, w.curTo, w.prevFrom, w.prevTo, w.label], ['2026-11-01', '2026-11-28', '2026-10-01', '2026-10-28', '1–28/10'])
  // 30/03 against February: February simply ends on the 28th.
  const m = comparisonWindow(reportPeriod('month', '2026-03-30'), '2026-03-30')
  assert.deepEqual([m.prevFrom, m.prevTo], ['2026-02-01', '2026-02-28'])
  // A finished month compares whole months.
  const f = comparisonWindow(reportPeriod('month', '2026-10-05'), '2026-11-28')
  assert.deepEqual([f.prevFrom, f.prevTo, f.label, f.partial], ['2026-09-01', '2026-09-30', 'tháng 9/2026', false])
  // Not started yet: no comparison.
  assert.equal(comparisonWindow(reportPeriod('month', '2026-12-01'), '2026-11-28'), null)
})

test('running year compares 1/1–today with the same span last year (leap day safe)', () => {
  const w = comparisonWindow(reportPeriod('year', '2028-02-29'), '2028-02-29')
  assert.deepEqual([w.prevFrom, w.prevTo, w.label], ['2027-01-01', '2027-02-28', '1/1–28/2/2027'])
  const done = comparisonWindow(reportPeriod('year', '2025-05-05'), '2026-11-28')
  assert.deepEqual([done.prevFrom, done.prevTo, done.label], ['2024-01-01', '2024-12-31', 'năm 2024'])
})

test('missing days are never zero; completeness counts recorded, zero, closed and missing', () => {
  const data = { sales: [['2026-11-01', 500], ['2026-11-02', 0], ['2026-11-04', 700]], closed: ['2026-11-03'] }
  const r = buildReport('month', '2026-11-06', [year(2026, data)], '2026-11-06')
  assert.equal(r.revenue.total, 1200)
  assert.equal(r.revenue.recorded, 3)
  assert.equal(r.revenue.zero, 1)
  assert.equal(r.revenue.nonOperating, 1)
  assert.equal(r.revenue.missing, 2) // 05 and 06 (today counts, like the S1A calendar)
  assert.equal(r.revenue.expected, 5)
  const byDay = Object.fromEntries(r.series.map(d => [d.day, [d.status, d.revenue]]))
  assert.deepEqual(byDay[2], ['zero', 0])
  assert.deepEqual(byDay[3], ['nonOperating', null])
  assert.deepEqual(byDay[5], ['missing', null])
  assert.deepEqual(byDay[7], ['future', null])
})

test('revenue comparison: equivalent days, today excluded until recorded, gaps block the percentage', () => {
  const sales = [...days('2026-10-01', '2026-10-31', 1000), ...days('2026-11-01', '2026-11-27', 1100)]
  const r = buildReport('month', '2026-11-28', [year(2026, { sales })], '2026-11-28')
  const c = r.compare.revenue
  assert.equal(c.kind, 'change')
  assert.deepEqual([c.window.curTo, c.window.prevTo], ['2026-11-27', '2026-10-27'])
  assert.equal(c.current, 27 * 1100)
  assert.equal(c.previous, 27 * 1000)
  assert.equal(Math.round(c.pct), 10)
  // The old page divided 1–28/11 by the whole of October: (29.700 − 31.000) / 31.000 = −4 % (wrong sign).
  // A gap in the previous span: no percentage.
  const gap = buildReport('month', '2026-11-28', [year(2026, { sales: sales.filter(([d]) => d !== '2026-10-10') })], '2026-11-28')
  assert.equal(gap.compare.revenue.kind, 'incomplete')
  assert.equal(gap.compare.revenue.prevMissing, 1)
  // A closed day is not a gap.
  const closed = buildReport('month', '2026-11-28', [year(2026, { sales: sales.filter(([d]) => d !== '2026-10-10'), closed: ['2026-10-10'] })], '2026-11-28')
  assert.equal(closed.compare.revenue.kind, 'change')
  // Nothing recorded before: no percentage.
  const none = buildReport('month', '2026-11-28', [year(2026, { sales: days('2026-11-01', '2026-11-28') })], '2026-11-28')
  assert.equal(none.compare.revenue.kind, 'noPrev')
  // Previous span all confirmed 0 đ.
  const zero = buildReport('month', '2026-11-28', [year(2026, { sales: [...days('2026-10-01', '2026-10-31', 0), ...days('2026-11-01', '2026-11-28')] })], '2026-11-28')
  assert.equal(zero.compare.revenue.kind, 'prevZero')
})

test('VAT invoice comparison uses the same equivalent span and never a completeness rule', () => {
  const vat = [['2026-10-03', 7_779_998], ['2026-10-09', 3_480_001], ['2026-10-30', 1_000_000], ['2026-11-06', 640_000]]
  const r = buildReport('month', '2026-11-29', [year(2026, { vat })], '2026-11-29')
  assert.equal(r.vat.total, 640_000)
  assert.equal(r.vat.count, 1)
  const c = r.compare.vat
  assert.equal(c.previous, 7_779_998 + 3_480_001, 'the 30/10 invoice is outside 1–29/10')
  assert.equal(c.window.label, '1–29/10')
  assert.equal(formatChange(c), '−94%')
  const empty = buildReport('month', '2026-11-29', [year(2026, { vat: [['2026-11-06', 5]] })], '2026-11-29')
  assert.equal(empty.compare.vat.kind, 'noPrev')
})

test('year view: monthly series, cumulative revenue and per-month gaps', () => {
  const y25 = year(2025, { sales: days('2025-01-01', '2025-12-31', 2000) })
  const y26 = year(2026, { sales: days('2026-01-01', '2026-03-31', 3000).filter(([d]) => d !== '2026-02-17'), vat: [['2026-02-02', 10], ['2026-02-20', 5]] })
  const r = buildReport('year', '2026-04-02', [y25, y26], '2026-04-02')
  assert.equal(r.series.length, 12)
  assert.equal(r.series[1].revenue, 27 * 3000)
  assert.equal(r.series[1].missing, 1)
  assert.equal(r.series[1].vat, 15)
  assert.equal(r.series[2].cumulative, (31 + 27 + 31) * 3000)
  assert.equal(r.series[3].missing, 2, 'April 1 and 2 are elapsed without a record')
  assert.equal(r.series[4].future, true)
  assert.equal(r.series[4].revenue, null)
  // 1/1–1/4 (today unrecorded) vs 1/1–1/4/2025; 17/02 missing → no percentage.
  assert.equal(r.compare.revenue.kind, 'incomplete')
  assert.equal(r.compare.revenue.window.prevTo, '2025-04-01')
})

test('day view: 14-day strip and the previous-day comparison', () => {
  const sales = [['2026-11-27', 4000], ['2026-11-28', 5000]]
  const r = buildReport('day', '2026-11-28', [year(2026, { sales })], '2026-11-29')
  assert.equal(r.series.length, 14)
  assert.equal(r.series.at(-1).iso, '2026-11-28')
  assert.equal(r.revenue.status, 'recorded')
  assert.equal(formatChange(r.compare.revenue), '+25%')
  const closed = buildReport('day', '2026-11-28', [year(2026, { sales: sales.slice(1), closed: ['2026-11-27'] })], '2026-11-29')
  assert.equal(closed.compare.revenue.kind, 'prevClosed')
  // Today with nothing saved yet: no comparison.
  const today = buildReport('day', '2026-11-29', [year(2026, { sales })], '2026-11-29')
  assert.equal(today.revenue.status, 'missing')
  assert.equal(today.compare.revenue.kind, 'none')
})

test('invalid rows are excluded and counted, never added', () => {
  const r = buildReport('month', '2026-09-10', [year(2026, { sales: [['2026-09-01', -5], ['2026-09-02', 'x'], ['2026-09-03', '10']], vat: [['2026-09-01', null], ['2026-09-02', 7]] })], '2026-09-30')
  assert.equal(r.revenue.total, 10)
  assert.equal(r.revenue.invalidCount, 2)
  assert.equal(r.vat.total, 7)
  assert.equal(r.vat.invalidCount, 1)
})

test('money formatting', () => {
  assert.equal(formatMoney(31094916), '31.094.916 đ')
  assert.equal(formatMoney(-0), '0 đ')
  assert.equal(formatMoney(null), '—')
  assert.equal(formatCompact(640000), '640 nghìn')
  assert.equal(formatCompact(31094916), '31,1 tr')
  assert.equal(formatCompact(113477263), '113 tr')
  assert.equal(formatCompact(1826180000), '1,83 tỷ')
  assert.equal(formatChange({ kind: 'change', direction: 'up', pct: 20624, ratio: 207.2 }), 'Gấp 207 lần')
  assert.equal(formatChange({ kind: 'noPrev' }), null)
})
