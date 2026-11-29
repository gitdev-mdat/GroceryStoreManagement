// Financial report model for /bao-cao: pure functions, no I/O (unit-tested).
//
// Input is the raw rows of whole calendar years (see reportService.loadReportYears):
//   { sales: [{ sale_date, total_amount }], vat: [{ issue_date, total_amount }], marks: Map }
// Output is everything the page draws: KPI totals, equivalent-period
// comparisons, chart series and revenue-recording completeness.
//
// Rules kept from the S1A module (dailyRevenue.buildMonthCalendar):
// - a day without a revenue row is "missing", never 0 đ;
// - 0 đ only when the owner saved 0 (status "zero");
// - a store-closed mark is "nonOperating";
// - today counts as an elapsed day, future days are never missing.

import { buildMonthCalendar, daysInMonth, isoFromParts, shiftDate } from './dailyRevenue.js'

const pad = (n) => String(n).padStart(2, '0')

export const REPORT_MODES = ['day', 'month', 'year']

/** Amount of a stored row, or null when it is not a valid non-negative number (excluded, like before). */
export function validAmount(raw) {
  if (raw === null || raw === undefined || raw === '') return null
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : null
}

// ── Periods ───────────────────────────────────────────────────────────────────

export function lastDayOf(mode, anchor) {
  const [y, m] = anchor.split('-').map(Number)
  if (mode === 'day') return anchor
  if (mode === 'month') return isoFromParts(y, m, daysInMonth(y, m))
  return `${y}-12-31`
}

export function firstDayOf(mode, anchor) {
  if (mode === 'day') return anchor
  if (mode === 'month') return `${anchor.slice(0, 7)}-01`
  return `${anchor.slice(0, 4)}-01-01`
}

/** Inclusive period of `mode` around `anchor` (YYYY-MM-DD). */
export function reportPeriod(mode, anchor) {
  const from = firstDayOf(mode, anchor)
  const to = lastDayOf(mode, anchor)
  const [y, m, d] = anchor.split('-')
  const label = mode === 'day' ? `${d}/${m}/${y}` : mode === 'month' ? `Tháng ${Number(m)}/${y}` : `Năm ${y}`
  return { mode, anchor, from, to, label, key: mode === 'day' ? anchor : mode === 'month' ? anchor.slice(0, 7) : y }
}

/** Move the anchor one period back/forward, clamped to `max` (today). */
export function shiftAnchor(mode, anchor, delta, max = null) {
  const [y, m, d] = anchor.split('-').map(Number)
  let next
  if (mode === 'day') next = shiftDate(anchor, delta)
  else if (mode === 'month') {
    const date = new Date(y, m - 1 + delta, 1)
    const ny = date.getFullYear(); const nm = date.getMonth() + 1
    next = isoFromParts(ny, nm, Math.min(d, daysInMonth(ny, nm)))
  } else {
    const ny = y + delta
    next = isoFromParts(ny, m, Math.min(d, daysInMonth(ny, m)))
  }
  return max && next > max ? max : next
}

/** True when the next period would start after `today` (nothing to show there yet). */
export function isLatestPeriod(mode, anchor, today) {
  return lastDayOf(mode, anchor) >= today
}

/** Calendar years whose rows a view needs (its own and its comparison period). */
export function yearsNeeded(mode, anchor) {
  const y = Number(anchor.slice(0, 4))
  if (mode === 'year') return [y - 1, y]
  const earliest = mode === 'month' ? shiftDate(`${anchor.slice(0, 7)}-01`, -1) : shiftDate(anchor, -13)
  const ey = Number(earliest.slice(0, 4))
  return ey === y ? [y] : [ey, y]
}

// ── Row access across loaded years ────────────────────────────────────────────

function collect(years) {
  const sales = new Map() // date → summed amount of valid rows
  const salesCount = new Map()
  const vat = new Map() // date → { total, count }
  const marks = new Map()
  let salesInvalid = []
  let vatInvalid = []
  for (const data of years) {
    if (!data) continue
    for (const row of data.sales || []) {
      const amount = validAmount(row.total_amount)
      if (amount === null) { salesInvalid.push(row.sale_date); continue }
      sales.set(row.sale_date, (sales.get(row.sale_date) || 0) + amount)
      salesCount.set(row.sale_date, (salesCount.get(row.sale_date) || 0) + 1)
    }
    for (const row of data.vat || []) {
      const amount = validAmount(row.total_amount)
      if (amount === null) { vatInvalid.push(row.issue_date); continue }
      const cur = vat.get(row.issue_date) || { total: 0, count: 0 }
      cur.total += amount; cur.count += 1
      vat.set(row.issue_date, cur)
    }
    for (const [date, mark] of data.marks || []) marks.set(date, mark)
  }
  return { sales, salesCount, vat, marks, salesInvalid, vatInvalid }
}

function eachDay(from, to, fn) {
  for (let d = from; d <= to; d = shiftDate(d, 1)) fn(d)
}

function dayStatus(idx, iso, today) {
  if (idx.sales.has(iso)) return idx.sales.get(iso) === 0 ? 'zero' : 'recorded'
  if (idx.marks.get(iso)?.status === 'closed') return 'nonOperating'
  return iso <= today ? 'missing' : 'future'
}

/** Revenue and completeness over an inclusive date range. */
function revenueOver(idx, from, to, today) {
  const r = { total: 0, count: 0, recorded: 0, zero: 0, nonOperating: 0, missing: 0, elapsed: 0, invalidCount: 0 }
  eachDay(from, to, iso => {
    const status = dayStatus(idx, iso, today)
    if (iso <= today) r.elapsed += 1
    if (status === 'recorded' || status === 'zero') {
      r.total += idx.sales.get(iso); r.count += idx.salesCount.get(iso); r.recorded += 1
      if (status === 'zero') r.zero += 1
    } else if (status === 'nonOperating') r.nonOperating += 1
    else if (status === 'missing') r.missing += 1
  })
  r.invalidCount = idx.salesInvalid.filter(d => d >= from && d <= to).length
  return r
}

function vatOver(idx, from, to) {
  const r = { total: 0, count: 0, days: 0, invalidCount: 0 }
  for (const [date, v] of idx.vat) {
    if (date < from || date > to) continue
    r.total += v.total; r.count += v.count; r.days += 1
  }
  r.invalidCount = idx.vatInvalid.filter(d => d >= from && d <= to).length
  return r
}

// ── Equivalent-period comparison ──────────────────────────────────────────────

/** Same month/day one year earlier (29/02 → 28/02). */
function sameDayLastYear(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return isoFromParts(y - 1, m, Math.min(d, daysInMonth(y - 1, m)))
}

function shortRange(from, to, mode) {
  const f = from.split('-'); const t = to.split('-')
  if (from === to) return `${f[2]}/${f[1]}${mode === 'year' ? `/${f[0]}` : ''}`
  if (mode === 'year') return `${Number(f[2])}/${Number(f[1])}–${Number(t[2])}/${Number(t[1])}/${t[0]}`
  return `${Number(f[2])}–${Number(t[2])}/${t[1]}`
}

/**
 * Comparison window for the current period.
 * - finished period → whole previous period;
 * - running period → from its start to `end` against the same elapsed span of
 *   the previous period (1–28/11 vs 1–28/10; 1/1–28/11/2026 vs 1/1–28/11/2025);
 * - not started → none.
 * `end` for revenue stops at yesterday while today has no record yet, so a
 * morning view does not compare a day that is still running.
 */
export function comparisonWindow(period, today, end = today) {
  const { mode, from, to } = period
  if (from > today) return null
  const running = to >= today
  const curTo = running ? (end < to ? end : to) : to
  if (curTo < from) return null
  let prevFrom; let prevTo; let label
  if (mode === 'day') {
    prevFrom = prevTo = shiftDate(from, -1)
    label = 'hôm trước'
  } else if (mode === 'month') {
    const [y, m] = from.split('-').map(Number)
    const pm = m === 1 ? 12 : m - 1; const py = m === 1 ? y - 1 : y
    prevFrom = isoFromParts(py, pm, 1)
    const fullPrev = isoFromParts(py, pm, daysInMonth(py, pm))
    prevTo = curTo === to ? fullPrev : isoFromParts(py, pm, Math.min(Number(curTo.slice(8)), daysInMonth(py, pm)))
    label = prevTo === fullPrev && curTo === to ? `tháng ${pm}/${py}` : shortRange(prevFrom, prevTo, 'month')
  } else {
    prevFrom = sameDayLastYear(from)
    prevTo = curTo === to ? `${Number(from.slice(0, 4)) - 1}-12-31` : sameDayLastYear(curTo)
    label = curTo === to ? `năm ${prevFrom.slice(0, 4)}` : shortRange(prevFrom, prevTo, 'year')
  }
  return { curFrom: from, curTo, prevFrom, prevTo, partial: curTo < to, label }
}

function change(cur, prev) {
  const pct = ((cur - prev) / prev) * 100
  return { kind: 'change', direction: cur > prev ? 'up' : cur < prev ? 'down' : 'flat', pct, ratio: cur / prev }
}

function revenueComparison(idx, period, today) {
  // Stop at yesterday while today is still unrecorded.
  const todayKnown = idx.sales.has(today) || idx.marks.get(today)?.status === 'closed'
  const end = todayKnown ? today : shiftDate(today, -1)
  const w = comparisonWindow(period, today, end)
  if (!w) return { kind: 'none' }
  const cur = revenueOver(idx, w.curFrom, w.curTo, today)
  const prev = revenueOver(idx, w.prevFrom, w.prevTo, today)
  const base = { window: w, current: cur.total, previous: prev.total, curMissing: cur.missing, prevMissing: prev.missing, prevRecorded: prev.recorded }
  if (period.mode === 'day') {
    if (dayStatus(idx, w.prevFrom, today) === 'nonOperating') return { ...base, kind: 'prevClosed' }
    if (dayStatus(idx, w.curFrom, today) === 'nonOperating') return { ...base, kind: 'curClosed' }
  }
  if (cur.recorded === 0) return { ...base, kind: 'none' }
  if (prev.recorded === 0) return { ...base, kind: 'noPrev' }
  if (cur.missing > 0 || prev.missing > 0) return { ...base, kind: 'incomplete' }
  if (prev.total === 0) return { ...base, kind: 'prevZero' }
  return { ...base, ...change(cur.total, prev.total) }
}

function vatComparison(idx, period, today) {
  const w = comparisonWindow(period, today)
  if (!w) return { kind: 'none' }
  const cur = vatOver(idx, w.curFrom, w.curTo)
  const prev = vatOver(idx, w.prevFrom, w.prevTo)
  const base = { window: w, current: cur.total, previous: prev.total }
  if (prev.count === 0) return { ...base, kind: 'noPrev' }
  if (prev.total === 0) return { ...base, kind: 'prevZero' }
  return { ...base, ...change(cur.total, prev.total) }
}

// ── Chart series ──────────────────────────────────────────────────────────────

function daySeries(idx, from, to, today) {
  const out = []
  eachDay(from, to, iso => {
    const status = dayStatus(idx, iso, today)
    const v = idx.vat.get(iso)
    out.push({ key: iso, iso, day: Number(iso.slice(8)), status, revenue: idx.sales.has(iso) ? idx.sales.get(iso) : null, vat: v ? v.total : 0, vatCount: v ? v.count : 0, future: iso > today })
  })
  return out
}

function monthSeries(idx, year, today) {
  const out = []
  let cumulative = 0
  for (let m = 1; m <= 12; m += 1) {
    const ym = `${year}-${pad(m)}`
    const rows = []
    for (const [date, total] of idx.sales) if (date.startsWith(ym)) rows.push({ sale_date: date, total_amount: total })
    const cal = buildMonthCalendar(ym, rows, today, idx.marks)
    const vat = vatOver(idx, `${ym}-01`, `${ym}-${pad(cal.daysInMonth)}`)
    const future = `${ym}-01` > today
    cumulative += cal.total
    out.push({
      key: ym, month: m, future,
      revenue: cal.recorded ? cal.total : null, recorded: cal.recorded, zero: cal.zero, nonOperating: cal.nonOperating, missing: cal.missing,
      elapsed: cal.days.filter(d => d.iso <= today).length, daysInMonth: cal.daysInMonth,
      cumulative: future ? null : cumulative, vat: vat.total, vatCount: vat.count,
    })
  }
  return out
}

/**
 * Build the whole report for one view. `years` is an array of year datasets
 * covering yearsNeeded(mode, anchor). Returns null while data is missing.
 */
export function buildReport(mode, anchor, years, today) {
  if (!years || years.some(y => !y)) return null
  const idx = collect(years)
  const period = reportPeriod(mode, anchor)
  const revenue = revenueOver(idx, period.from, period.to, today)
  const vat = vatOver(idx, period.from, period.to)
  let series
  if (mode === 'year') series = monthSeries(idx, Number(anchor.slice(0, 4)), today)
  else if (mode === 'month') series = daySeries(idx, period.from, period.to, today)
  else series = daySeries(idx, shiftDate(anchor, -13), anchor, today)
  return {
    period,
    revenue: { ...revenue, status: mode === 'day' ? dayStatus(idx, anchor, today) : null, expected: revenue.elapsed - revenue.nonOperating },
    vat,
    compare: { revenue: revenueComparison(idx, period, today), vat: vatComparison(idx, period, today) },
    series,
    marksAvailable: years.every(y => y.marksAvailable !== false),
  }
}

// ── Formatting ────────────────────────────────────────────────────────────────

/** Exact amount, whole đồng, "đ" like the rest of the app (no ₫ glyph: it renders underlined). */
export function formatMoney(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—'
  const n = Math.round(Number(value))
  return `${(Object.is(n, -0) ? 0 : n).toLocaleString('vi-VN')} đ`
}

/** Short amount for chart axes and small screens: 640 nghìn, 31,1 tr, 1,83 tỷ. */
export function formatCompact(value, { unit = true } = {}) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  const abs = Math.abs(n)
  const fmt = (x, digits) => x.toLocaleString('vi-VN', { maximumFractionDigits: digits })
  if (abs >= 1e9) return `${fmt(n / 1e9, abs >= 1e11 ? 0 : 2)}${unit ? ' tỷ' : 't'}`
  if (abs >= 1e6) return `${fmt(n / 1e6, abs >= 1e8 ? 0 : 1)}${unit ? ' tr' : 'tr'}`
  if (abs >= 1e3) return `${fmt(n / 1e3, 0)}${unit ? ' nghìn' : 'k'}`
  return unit ? `${fmt(n, 0)} đ` : fmt(n, 0)
}

/** "−98%", "+12%", "gấp 208 lần"; null when there is no number to show. */
export function formatChange(c) {
  if (!c || c.kind !== 'change') return null
  if (c.direction === 'flat') return 'Không đổi'
  if (c.ratio >= 3) return `Gấp ${c.ratio.toLocaleString('vi-VN', { maximumFractionDigits: c.ratio >= 10 ? 0 : 1 })} lần`
  const pct = Math.round(Math.abs(c.pct))
  return `${c.direction === 'up' ? '+' : '−'}${pct === 0 ? '<1' : pct.toLocaleString('vi-VN')}%`
}
