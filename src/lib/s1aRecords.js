// Year-level S1a-HKD data: one bounded query per year, plus the optional
// records added by migration 20261128100000 (store-closed days, filing status,
// change history, close snapshots). Every optional feature degrades gracefully
// while that migration has not been run: the app keeps working without them.

import { isValidIsoDate } from './dailyRevenue.js'

function asError(error) {
  return error instanceof Error ? error : Object.assign(new Error(error?.message || 'Lỗi không xác định'), error)
}

/** PostgREST answers PGRST205 (or Postgres 42P01) when a table does not exist yet. */
export function isMissingTable(error) {
  const code = String(error?.code || '')
  return code === 'PGRST205' || code === '42P01' || /could not find the table|does not exist/i.test(String(error?.message || ''))
}

export const revenueYearKey = (year) => `report:year:${year}`
export const dayMarksKey = (ym) => `s1a-marks:${ym}`
export const taxFilingKey = (year) => `s1a-filing:${year}`

/** All revenue rows of a calendar year (≤ 366 rows), oldest first. */
export async function fetchYearRevenue(client, year) {
  const y = Number(year)
  const { data, error } = await client
    .from('sales_tickets')
    .select('id, sale_date, total_amount, notes')
    .gte('sale_date', `${y}-01-01`)
    .lt('sale_date', `${y + 1}-01-01`)
    .order('sale_date', { ascending: true })
  if (error) throw asError(error)
  return data || []
}

/** Revenue rows for any [from, to] inclusive date range (used by the S1a-HKD book). */
export async function fetchRevenueRange(client, from, to) {
  const { data, error } = await client
    .from('sales_tickets')
    .select('id, sale_date, total_amount, notes')
    .gte('sale_date', from)
    .lte('sale_date', to)
    .order('sale_date', { ascending: true })
  if (error) throw asError(error)
  return data || []
}

// ── Store-closed (non-operating) days ─────────────────────────────────────────

/** Returns { available, byDate: Map } — available=false before the migration. */
export async function fetchDayMarks(client, from, to) {
  const { data, error } = await client
    .from('revenue_day_marks')
    .select('sale_date, status, note')
    .gte('sale_date', from)
    .lte('sale_date', to)
  if (error) {
    if (isMissingTable(error)) return { available: false, byDate: new Map() }
    throw asError(error)
  }
  return { available: true, byDate: new Map((data || []).map(row => [row.sale_date, row])) }
}

export async function markStoreClosed(client, date, note = null) {
  if (!isValidIsoDate(date)) throw new Error('Ngày không hợp lệ.')
  const { data, error } = await client
    .from('revenue_day_marks')
    .upsert({ sale_date: date, status: 'closed', note }, { onConflict: 'sale_date' })
    .select('sale_date, status, note')
    .single()
  if (error) throw asError(error)
  return data
}

export async function clearDayMark(client, date) {
  const { error } = await client.from('revenue_day_marks').delete().eq('sale_date', date)
  if (error && !isMissingTable(error)) throw asError(error)
}

// ── Annual filing status (user-maintained; the app never files anything) ──────

export const FILING_STATUSES = [
  { value: 'not_prepared', label: 'Chưa chuẩn bị' },
  { value: 'prepared', label: 'Đã chuẩn bị' },
  { value: 'submitted', label: 'Đã nộp' },
  { value: 'needs_supplement', label: 'Cần bổ sung' },
]

export async function fetchTaxFiling(client, year) {
  const { data, error } = await client
    .from('tax_year_filings')
    .select('tax_year, status, submitted_on, reference, note, updated_at')
    .eq('tax_year', Number(year))
    .maybeSingle()
  if (error) {
    if (isMissingTable(error)) return { available: false, filing: null }
    throw asError(error)
  }
  return { available: true, filing: data || null }
}

export async function saveTaxFiling(client, { year, status, submittedOn = null, reference = null, note = null }) {
  if (!FILING_STATUSES.some(s => s.value === status)) throw new Error('Trạng thái không hợp lệ.')
  if (status === 'submitted' && !submittedOn) throw new Error('Nhập ngày đã nộp.')
  const { data, error } = await client
    .from('tax_year_filings')
    .upsert({
      tax_year: Number(year),
      status,
      submitted_on: status === 'submitted' || status === 'needs_supplement' ? submittedOn : null,
      reference: reference || null,
      note: note || null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'tax_year' })
    .select('tax_year, status, submitted_on, reference, note, updated_at')
    .single()
  if (error) throw asError(error)
  return data
}

// ── Change history (written by a database trigger, read-only here) ────────────

export async function fetchRevenueHistory(client, { from, to, limit = 50 } = {}) {
  let query = client
    .from('revenue_audit_log')
    .select('id, sale_date, action, old_amount, new_amount, reason, changed_at')
    .order('changed_at', { ascending: false })
    .limit(limit)
  if (from) query = query.gte('sale_date', from)
  if (to) query = query.lte('sale_date', to)
  const { data, error } = await query
  if (error) {
    if (isMissingTable(error)) return { available: false, rows: [] }
    throw asError(error)
  }
  return { available: true, rows: data || [] }
}

// ── Year summary (pure) ────────────────────────────────────────────────────────

const pad = n => String(n).padStart(2, '0')

/**
 * Totals and data completeness for one year. Missing days are counted, never
 * filled with zero. `today` bounds "days that should have a record".
 */
export function summarizeYear(year, rows, { today, marks = new Map() } = {}) {
  const y = Number(year)
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, total: 0, recorded: 0, zero: 0 }))
  const seen = new Set()
  let total = 0
  let recorded = 0
  let zero = 0
  let lastDate = null
  for (const row of rows) {
    if (!String(row.sale_date).startsWith(`${y}-`) || seen.has(row.sale_date)) continue
    seen.add(row.sale_date)
    const amount = Number(row.total_amount) || 0
    const m = months[Number(row.sale_date.slice(5, 7)) - 1]
    m.total += amount
    m.recorded += 1
    total += amount
    recorded += 1
    if (amount === 0) { zero += 1; m.zero += 1 }
    if (!lastDate || row.sale_date > lastDate) lastDate = row.sale_date
  }
  // Days that have passed in this year and carry neither revenue nor a closed mark.
  const end = today && today.startsWith(`${y}-`) ? today : (today && today < `${y}-01-01` ? null : `${y}-12-31`)
  let elapsed = 0
  let missing = 0
  let nonOperating = 0
  const missingDates = []
  if (end) {
    for (let d = new Date(y, 0, 1); ; d.setDate(d.getDate() + 1)) {
      const iso = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      if (iso > end) break
      elapsed += 1
      if (seen.has(iso)) continue
      if (marks.get(iso)?.status === 'closed') { nonOperating += 1; continue }
      missing += 1
      if (missingDates.length < 400) missingDates.push(iso)
    }
  }
  return { year: y, total, recorded, zero, nonOperating, missing, missingDates, elapsed, lastDate, months }
}
