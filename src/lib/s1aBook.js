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
