// S1A daily revenue: one calendar day = one row in `sales_tickets`.
// All date handling works on plain 'YYYY-MM-DD' strings so that no timezone
// conversion can move a revenue entry to another day.


const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const ISO_MONTH = /^(\d{4})-(\d{2})$/

const pad = (n) => String(n).padStart(2, '0')

export function isoFromParts(year, month, day) {
  return `${year}-${pad(month)}-${pad(day)}`
}

export function isValidIsoDate(value) {
  const match = ISO_DATE.exec(String(value || ''))
  if (!match) return false
  const [, y, m, d] = match.map(Number)
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m)
}

export function daysInMonth(year, month) {
  return new Date(Number(year), Number(month), 0).getDate()
}

/** Today's date in the device's local time zone (the shop is in Asia/Saigon). */
export function todayIso(now = new Date()) {
  return isoFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

export function monthOf(isoDate) {
  return String(isoDate || '').slice(0, 7)
}

export function shiftDate(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number)
  const date = new Date(y, m - 1, d + days)
  return isoFromParts(date.getFullYear(), date.getMonth() + 1, date.getDate())
}

export function shiftMonth(ym, delta) {
  const match = ISO_MONTH.exec(ym)
  if (!match) throw new Error('INVALID_MONTH')
  const date = new Date(Number(match[1]), Number(match[2]) - 1 + delta, 1)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`
}

/** Same day number in another month, clamped (31/10 → 30/11). Used by the month arrows. */
export function shiftMonthKeepDay(isoDate, delta) {
  const ym = shiftMonth(monthOf(isoDate), delta)
  const [y, m] = ym.split('-').map(Number)
  return isoFromParts(y, m, Math.min(Number(isoDate.slice(8, 10)), daysInMonth(y, m)))
}

/** Half-open range [from, to) covering a whole month, for range queries. */
export function monthRange(ym) {
  return { from: `${ym}-01`, to: `${shiftMonth(ym, 1)}-01` }
}

export function formatDayVn(isoDate) {
  const match = ISO_DATE.exec(String(isoDate || ''))
  if (!match) return ''
  return `${match[3]}/${match[2]}/${match[1]}`
}

export function formatMonthVn(ym) {
  const match = ISO_MONTH.exec(String(ym || ''))
  if (!match) return ''
  return `Tháng ${match[2]}/${match[1]}`
}

const WEEKDAYS = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy']
export function weekdayVn(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number)
  return WEEKDAYS[new Date(y, m - 1, d).getDay()]
}

/** Fixed accounting description ("Diễn giải") — users never type it. */
export function buildRevenueNote(isoDate) {
  const day = formatDayVn(isoDate)
  return `Doanh thu bán lẻ tạp hóa ngày ${day} theo bảng kê ngày ${day}`
}

/** Description for a day the owner explicitly confirmed had no sales (0 đ). */
export function buildZeroRevenueNote(isoDate) {
  return `Không phát sinh doanh thu bán hàng ngày ${formatDayVn(isoDate)}`
}

/**
 * Amount written to the ledger: the exact whole-đồng revenue the user typed.
 * (Until 11/2026 the app rounded DOWN to thousands; that silently dropped real
 * revenue and has no basis in TT 152/2025, so new records keep every đồng.
 * Historical rows are never rewritten.)
 */
export function ledgerAmount(rawAmount) {
  const n = Math.trunc(Number(rawAmount) || 0)
  return n > 0 ? n : 0
}

/**
 * Calendar model for one month.
 * status: 'recorded' | 'zero' (owner confirmed 0 đ) | 'nonOperating' (store closed,
 * no revenue row) | 'missing' (past or current day without any record) | 'future'.
 * A missing day is never treated as 0 đ. `marks` maps 'YYYY-MM-DD' → { status: 'closed' }.
 */
export function buildMonthCalendar(ym, rows = [], today = todayIso(), marks = null) {
  const [year, month] = ym.split('-').map(Number)
  const byDate = new Map(rows.map(row => [row.sale_date, row]))
  const total = daysInMonth(year, month)
  const firstWeekday = new Date(year, month - 1, 1).getDay() // 0 = Sunday
  const leadingBlanks = (firstWeekday + 6) % 7 // weeks start on Monday
  const days = []
  let recorded = 0
  let zero = 0
  let nonOperating = 0
  let missing = 0
  let sum = 0
  for (let day = 1; day <= total; day += 1) {
    const iso = isoFromParts(year, month, day)
    const row = byDate.get(iso) || null
    const mark = marks?.get?.(iso) || null
    let status = 'future'
    if (row) {
      const amount = Number(row.total_amount) || 0
      status = amount === 0 ? 'zero' : 'recorded'
      recorded += 1
      if (amount === 0) zero += 1
      sum += amount
    } else if (mark?.status === 'closed') {
      status = 'nonOperating'
      nonOperating += 1
    } else if (iso <= today) {
      status = 'missing'
      missing += 1
    }
    days.push({ iso, day, status, row, mark })
  }
  return { ym, leadingBlanks, days, recorded, zero, nonOperating, missing, total: sum, daysInMonth: total }
}

/** Short amount for calendar cells, in thousands of đồng (lossless for whole-đồng amounts). */
export function formatThousands(amount) {
  const value = Number(amount) / 1000
  if (!Number.isFinite(value)) return ''
  return value.toLocaleString('vi-VN', { maximumFractionDigits: 3 })
}

export function friendlyRevenueError(error) {
  const message = String(error?.message || error || '')
  const closed = /PERIOD_CLOSED:(\d{4})-(\d{2})/.exec(message)
  if (closed) return `Tháng ${closed[2]}/${closed[1]} đã chốt sổ nên không thể thay đổi doanh thu.`
  if (/sales_tickets_sale_date_key|duplicate key/i.test(message)) {
    return 'Ngày này vừa được người khác ghi doanh thu. Đã tải lại số liệu, vui lòng kiểm tra rồi lưu lại.'
  }
  if (/Failed to fetch|NetworkError|network/i.test(message)) {
    return 'Mất kết nối mạng. Doanh thu chưa được lưu, vui lòng thử lại.'
  }
  return message ? `Không lưu được: ${message}` : 'Không lưu được doanh thu. Vui lòng thử lại.'
}

// ── Data access ──────────────────────────────────────────────────────────────

function asError(error) {
  return error instanceof Error ? error : Object.assign(new Error(error?.message || 'Lỗi không xác định'), error)
}

const REVENUE_FIELDS = 'id, sale_date, total_amount, notes'

/**
 * Index one month of rows by date for O(1) lookups (built once per load, O(n)).
 * More than one row for a date breaks the one-day-one-row rule; such dates are
 * reported in `conflicts` and never silently collapsed into one value.
 */
export function indexMonthRows(ym, rows = []) {
  const byDate = new Map()
  const conflicts = []
  for (const row of rows) {
    if (!row?.sale_date) continue
    if (byDate.has(row.sale_date)) {
      if (!conflicts.includes(row.sale_date)) conflicts.push(row.sale_date)
      continue
    }
    byDate.set(row.sale_date, row)
  }
  return { ym, rows, byDate, conflicts }
}

/** Replace (or add) the confirmed row of one day in an indexed month. */
export function withSavedRow(month, saved) {
  const others = (month?.rows || []).filter(row => row.sale_date !== saved.sale_date)
  const rows = [...others, saved].sort((a, b) => a.sale_date.localeCompare(b.sale_date))
  return indexMonthRows(month?.ym || monthOf(saved.sale_date), rows)
}

export function withoutDay(month, isoDate) {
  return indexMonthRows(month.ym, month.rows.filter(row => row.sale_date !== isoDate))
}

export const revenueMonthKey = (ym) => `sales-month:${ym}`

export async function loadRevenueMonth(client, ym) {
  return indexMonthRows(ym, await fetchMonthRevenue(client, ym))
}

export async function fetchMonthRevenue(client, ym) {
  const { from, to } = monthRange(ym)
  const { data, error } = await client
    .from('sales_tickets')
    .select(REVENUE_FIELDS)
    .gte('sale_date', from)
    .lt('sale_date', to)
    .order('sale_date', { ascending: true })
  if (error) throw asError(error)
  return data || []
}

/**
 * Create or update the single revenue row of a day. The database enforces one
 * row per date (unique index) and blocks closed periods (trigger), so a stale
 * screen can never write to another day's row or create a duplicate.
 */
export async function saveDailyRevenue(client, { date, amount, confirmZero = false }) {
  if (!isValidIsoDate(date)) throw new Error('Ngày không hợp lệ.')
  const total = ledgerAmount(amount)
  // 0 đ is only written when the owner explicitly confirms "không bán được";
  // an empty box is never saved as zero.
  if (total <= 0 && !confirmZero) throw new Error('Số tiền phải lớn hơn 0.')
  const note = total === 0 ? buildZeroRevenueNote(date) : buildRevenueNote(date)
  const { data, error } = await client
    .from('sales_tickets')
    .upsert({ sale_date: date, total_amount: total, notes: note }, { onConflict: 'sale_date' })
    .select(REVENUE_FIELDS)
    .single()
  if (error) throw asError(error)
  return data
}

export async function deleteDailyRevenue(client, date) {
  const { data, error } = await client
    .from('sales_tickets')
    .delete()
    .eq('sale_date', date)
    .select('id')
  if (error) throw asError(error)
  if (!data || data.length === 0) throw new Error('Không tìm thấy doanh thu của ngày này (có thể đã bị xóa).')
  return data.length
}
