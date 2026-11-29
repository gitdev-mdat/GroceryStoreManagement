// Pure model of the S1a-HKD book (Mẫu số S1a-HKD, TT 152/2025/TT-BTC, Điều 4)
// shared by the screen preview, the printed/PDF copy and the Excel file, so the
// three can never disagree.

import { buildXlsx, XLSX_STYLE as S } from './xlsx.js'

const pad = n => String(n).padStart(2, '0')

export const BOOK_FORM = {
  code: 'Mẫu số S1a-HKD',
  legalLine: '(Kèm theo Thông tư số 152/2025/TT-BTC ngày 31 tháng 12 năm 2025 của Bộ trưởng Bộ Tài chính)',
  title: 'SỔ DOANH THU BÁN HÀNG HÓA, DỊCH VỤ',
  unit: 'Đơn vị tính: đồng',
  columns: ['Ngày tháng', 'Diễn giải', 'Số tiền'],
  columnCodes: ['A', 'B', '1'],
  totalLabel: 'Tổng cộng',
  signDateBlank: 'Ngày ..... tháng ..... năm .......',
  signer: 'NGƯỜI ĐẠI DIỆN HỘ KINH DOANH/ CÁ NHÂN KINH DOANH',
  signHint: '(Ký, ghi rõ họ tên, đóng dấu (nếu có))',
}

export const PERIOD_MODES = [
  { value: 'month', label: 'Tháng' },
  { value: 'quarter', label: 'Quý' },
  { value: 'year', label: 'Năm' },
]

/** { mode, year, index } → inclusive date range + labels. index = month (1–12) or quarter (1–4). */
export function bookPeriod(mode, year, index = 1) {
  const y = Number(year)
  if (mode === 'year') {
    return { mode, year: y, index: 1, from: `${y}-01-01`, to: `${y}-12-31`, label: `Năm ${y}`, file: `${y}` }
  }
  if (mode === 'quarter') {
    const q = Math.min(4, Math.max(1, Number(index) || 1))
    const startMonth = (q - 1) * 3 + 1
    const endMonth = startMonth + 2
    return {
      mode, year: y, index: q,
      from: `${y}-${pad(startMonth)}-01`,
      to: `${y}-${pad(endMonth)}-${pad(new Date(y, endMonth, 0).getDate())}`,
      label: `Quý ${['I', 'II', 'III', 'IV'][q - 1]} năm ${y}`,
      file: `${y}-Q${q}`,
    }
  }
  const m = Math.min(12, Math.max(1, Number(index) || 1))
  return {
    mode: 'month', year: y, index: m,
    from: `${y}-${pad(m)}-01`,
    to: `${y}-${pad(m)}-${pad(new Date(y, m, 0).getDate())}`,
    label: `Tháng ${pad(m)} năm ${y}`,
    file: `${y}-${pad(m)}`,
  }
}

export function shiftBookPeriod(period, delta) {
  if (period.mode === 'year') return bookPeriod('year', period.year + delta)
  const per = period.mode === 'quarter' ? 4 : 12
  const zero = period.year * per + (period.index - 1) + delta
  return bookPeriod(period.mode, Math.floor(zero / per), (zero % per + per) % per + 1)
}

export function formatDateVn(iso) {
  const [y, m, d] = String(iso || '').slice(0, 10).split('-')
  return y && m && d ? `${d}/${m}/${y}` : ''
}

export function formatMoney(n) {
  const v = Math.trunc(Number(n) || 0)
  return (v < 0 ? '-' : '') + Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

/**
 * Book lines in chronological order. One line per recorded day (the household's
 * internal one-day-one-line rule); explicitly confirmed 0 đ days are listed so the
 * book matches the calendar, missing days are not invented.
 */
export function buildBook({ rows, period, business, signDate = null }) {
  const seen = new Set()
  const lines = [...(rows || [])]
    .filter(row => row.sale_date >= period.from && row.sale_date <= period.to)
    .sort((a, b) => a.sale_date.localeCompare(b.sale_date))
    .filter(row => (seen.has(row.sale_date) ? false : (seen.add(row.sale_date), true)))
    .map(row => ({
      date: row.sale_date,
      dateText: formatDateVn(row.sale_date),
      description: row.notes || `Doanh thu bán hàng hóa, dịch vụ ngày ${formatDateVn(row.sale_date)}`,
      amount: Math.trunc(Number(row.total_amount) || 0),
    }))
  const total = lines.reduce((sum, line) => sum + line.amount, 0)
  let signText = BOOK_FORM.signDateBlank
  if (signDate) {
    const [y, m, d] = signDate.split('-')
    signText = `Ngày ${d} tháng ${m} năm ${y}`
  }
  return {
    form: BOOK_FORM,
    period,
    business: {
      name: business?.business_name || '',
      address: business?.address || '',
      taxCode: business?.tax_code || '',
      location: business?.business_location || business?.address || '',
    },
    lines,
    total,
    signText,
  }
}

export function bookFileName(book, ext) {
  return `So-S1a-HKD_${book.period.file}.${ext}`
}

/** Excel workbook of the same book (same text, same lines, same total). */
export function bookToXlsx(book) {
  const t = (v, s) => ({ v, s })
  const rows = [
    [t(`HỘ, CÁ NHÂN KINH DOANH: ${book.business.name}`, S.bold), null, t(BOOK_FORM.code, S.boldCenter)],
    [t(`Địa chỉ: ${book.business.address}`), null, t(BOOK_FORM.legalLine, S.italicCenter)],
    [t(`Mã số thuế: ${book.business.taxCode}`)],
    [],
    [t(BOOK_FORM.title, S.title)],
    [t(`Địa điểm kinh doanh: ${book.business.location}`, S.center)],
    [t(`Kỳ kê khai: ${book.period.label}`, S.center)],
    [null, null, t(BOOK_FORM.unit, S.right)],
    BOOK_FORM.columns.map(c => t(c, S.headCell)),
    BOOK_FORM.columnCodes.map(c => t(c, S.headCell)),
    ...book.lines.map(line => [t(line.dateText, S.cellCenter), t(line.description, S.cellText), t(line.amount, S.cellMoney)]),
    [t('', S.cellText), t(BOOK_FORM.totalLabel, S.totalLabel), t(book.total, S.totalMoney)],
    [],
    [null, null, t(book.signText, S.italicCenter)],
    [null, null, t(BOOK_FORM.signer, S.boldCenter)],
    [null, null, t(BOOK_FORM.signHint, S.italicCenter)],
  ]
  return buildXlsx({
    sheetName: 'S1a-HKD',
    rows,
    cols: [13, 52, 22],
    merges: ['A1:B1', 'A2:B2', 'A5:C5', 'A6:C6', 'A7:C7'],
    printTitles: { from: 9, to: 10 },
  })
}

// ── Period navigation (app UI only; the book's own "Kỳ kê khai" uses period.label) ──

const ROMAN = ['I', 'II', 'III', 'IV']

/** Short label for the period switcher: "11/2026", "Quý III/2026", "Năm 2026". */
export function bookPeriodShortLabel(period) {
  if (period.mode === 'year') return `Năm ${period.year}`
  if (period.mode === 'quarter') return `Quý ${ROMAN[period.index - 1]}/${period.year}`
  return `${pad(period.index)}/${period.year}`
}

/** The period of `mode` that contains `today`. */
export function currentBookPeriod(mode, today) {
  const y = Number(today.slice(0, 4))
  const m = Number(today.slice(5, 7))
  if (mode === 'year') return bookPeriod('year', y)
  if (mode === 'quarter') return bookPeriod('quarter', y, Math.ceil(m / 3))
  return bookPeriod('month', y, m)
}

/** Whether the next period has already started (the switcher never opens an empty future book). */
export function canShiftForward(period, today) {
  return shiftBookPeriod(period, 1).from <= today
}

/**
 * Switch Tháng / Quý / Năm keeping the context: a month opens its quarter or
 * year; a quarter or year opens its current month (or its last started month).
 */
export function changeBookMode(period, mode, today) {
  if (mode === period.mode) return period
  if (mode === 'year') return bookPeriod('year', period.year)
  // The month to anchor on: the period's own month, else today's month if it
  // lies inside the period, else the period's last month that has started.
  let month
  if (period.mode === 'month') month = period.index
  else {
    const first = period.mode === 'quarter' ? (period.index - 1) * 3 + 1 : 1
    const last = period.mode === 'quarter' ? first + 2 : 12
    const ty = Number(today.slice(0, 4))
    const tm = Number(today.slice(5, 7))
    if (ty === period.year && tm >= first && tm <= last) month = tm
    else if (ty === period.year && tm < first) month = first
    else month = last
  }
  if (mode === 'quarter') return bookPeriod('quarter', period.year, Math.ceil(month / 3))
  return bookPeriod('month', period.year, month)
}

/** Period from URL parameters (?month=YYYY-MM | ?period=quarter&year=&q= | ?period=year&year=). */
export function bookPeriodFromParams({ month, period: mode, year, q } = {}, today) {
  const y = /^\d{4}$/.test(year || '') ? Number(year) : null
  if (mode === 'year' && y) return bookPeriod('year', y)
  if (mode === 'quarter' && y && /^[1-4]$/.test(q || '')) return bookPeriod('quarter', y, Number(q))
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month || '')
  if (m) return bookPeriod('month', Number(m[1]), Number(m[2]))
  return currentBookPeriod('month', today)
}

export function bookPeriodToParams(period) {
  if (period.mode === 'year') return { period: 'year', year: String(period.year) }
  if (period.mode === 'quarter') return { period: 'quarter', year: String(period.year), q: String(period.index) }
  return { month: `${period.year}-${pad(period.index)}` }
}

// ── Completeness (missing days are reported, never filled in) ─────────────────

/** Months 'YYYY-MM' covered by the period, in order. */
export function periodMonths(period) {
  const first = Number(period.from.slice(5, 7))
  const last = Number(period.to.slice(5, 7))
  return Array.from({ length: last - first + 1 }, (_, i) => `${period.year}-${pad(first + i)}`)
}

/**
 * Day-by-day status of the period, from the same rows the book is built from.
 * `buildMonthCalendar` (the S1A calendar's own function) decides each day:
 * recorded, zero (confirmed 0 đ, in the book), nonOperating (store closed, not in
 * the book), missing (passed, nothing recorded), future. Today without a record
 * is reported as `today` (not yet due), not as missing.
 */
export function bookCompleteness({ rows = [], marks = null, period, today, closedMonths = [], buildMonthCalendar }) {
  const closed = new Set(closedMonths)
  const months = periodMonths(period)
    .filter(ym => `${ym}-01` <= today)
    .map(ym => {
      const cal = buildMonthCalendar(ym, rows.filter(r => r.sale_date.startsWith(ym)), today, marks)
      const days = cal.days.map(d => (d.iso === today && d.status === 'missing' ? { ...d, status: 'today' } : d))
      return { ...cal, days, missing: days.filter(d => d.status === 'missing').length, closed: closed.has(ym) }
    })
  const all = months.flatMap(m => m.days)
  const count = status => all.filter(d => d.status === status).length
  const missingDates = all.filter(d => d.status === 'missing').map(d => d.iso)
  return {
    months,
    recorded: count('recorded') + count('zero'),
    zero: count('zero'),
    nonOperating: count('nonOperating'),
    missing: missingDates.length,
    missingDates,
    todayPending: count('today') > 0,
    started: period.from <= today,
    finished: period.to < today,
    monthCount: periodMonths(period).length,
    closedCount: periodMonths(period).filter(ym => closed.has(ym)).length,
  }
}

// ── A4 pagination of the preview (the printed copy uses the same pages) ──────

/**
 * Splits the book's rows over A4 pages from measured heights (CSS px).
 * Page 1 carries the form header; every page repeats the column header; the
 * "Tổng cộng" row and the signature block always share the last page with at
 * least one revenue row, so the signature is never alone on a page.
 * Returns [[start, end), …] row ranges, at least one page.
 */
export function paginateBook({ pageHeight, headHeight, theadHeight, rowHeights, tfootHeight, signHeight }) {
  const pages = []
  let start = 0
  let used = headHeight + theadHeight
  rowHeights.forEach((h, i) => {
    if (i > start && used + h > pageHeight) {
      pages.push([start, i])
      start = i
      used = theadHeight
    }
    used += h
  })
  pages.push([start, rowHeights.length])
  const last = pages[pages.length - 1]
  if (used + tfootHeight + signHeight > pageHeight && last[1] - last[0] >= 2) {
    // Carry the last row over so the total and signature have room with it.
    pages.push([last[1] - 1, last[1]])
    last[1] -= 1
  }
  return pages
}
