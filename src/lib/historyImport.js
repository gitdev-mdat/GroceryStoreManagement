// Importing an old S2a-HKD revenue book (PDF) into the daily revenue ledger.
//
// Rules (docs/PDF_FORMAT_SPECIFICATION.md §7, owner guardrails):
// - One sales_tickets row per calendar day, total = sum of that day's PDF rows.
// - Never overwrite: a day that already has revenue is skipped, and a
//   different amount is shown as a conflict for the owner to resolve by hand.
// - Closed months are not touched (the database also refuses them).
// - Rows the parser flagged for review, zero days and amounts that are not
//   whole đồng are not imported, so nothing is silently rounded. Exact amounts
//   (e.g. 1.234.567 đ) are imported as they are (no rounding since 11/2026).
// - The insert is a single statement with ON CONFLICT DO NOTHING, so running
//   the same import twice adds nothing the second time.

import { buildRevenueNote, isValidIsoDate } from './dailyRevenue.js'
import { fetchAllRows, toError } from './invoiceSave.js'
import { isProtectedReportedS2aDate } from './revenueImport/domain.js'

export const IMPORT_SOURCE_TAG = 'NHAP-SO-CU-S2A'

export const PLAN_STATUS = {
  INSERT: 'insert',
  SAME: 'same',
  CONFLICT: 'conflict',
  CLOSED: 'closed',
  REVIEW: 'review',
  ZERO: 'zero',
  NOT_THOUSANDS: 'not_thousands',
  PROTECTED: 'protected',
}

export const PLAN_STATUS_LABEL = {
  insert: 'Sẽ nhập',
  same: 'Đã có, trùng số',
  conflict: 'Đã có, khác số',
  closed: 'Tháng đã chốt',
  review: 'Cần xác nhận',
  zero: 'Doanh thu 0',
  not_thousands: 'Số tiền lẻ (không phải đồng nguyên)',
  protected: 'S2a đã báo cáo — chỉ lưu hồ sơ riêng',
}

/**
 * Decide, day by day, what the import would do. Pure function.
 * @param days       aggregated days from aggregateDaily (saleDate, totalAmount, status)
 * @param existing   sales_tickets rows in the same date range (sale_date, total_amount)
 * @param closedMonths iterable of 'YYYY-MM'
 */
export function buildImportPlan(days = [], existing = [], closedMonths = []) {
  const existingByDate = new Map(existing.map(row => [row.sale_date, Number(row.total_amount)]))
  const closed = new Set(closedMonths)
  const items = days.map(day => {
    const date = day.saleDate
    const amount = Number(day.totalAmount)
    const current = existingByDate.has(date) ? existingByDate.get(date) : null
    let status
    if (!isValidIsoDate(date)) status = PLAN_STATUS.REVIEW
    else if (isProtectedReportedS2aDate(date)) status = PLAN_STATUS.PROTECTED
    else if (closed.has(date.slice(0, 7))) status = PLAN_STATUS.CLOSED
    else if (day.status !== 'ready') status = PLAN_STATUS.REVIEW
    else if (current !== null) status = current === amount ? PLAN_STATUS.SAME : PLAN_STATUS.CONFLICT
    else if (!(amount > 0)) status = PLAN_STATUS.ZERO
    else if (!Number.isInteger(amount)) status = PLAN_STATUS.NOT_THOUSANDS
    else status = PLAN_STATUS.INSERT
    return { date, displayDate: day.displayDate, amount, existingAmount: current, status }
  })
  const toInsert = items.filter(item => item.status === PLAN_STATUS.INSERT)
  const counts = Object.fromEntries(Object.values(PLAN_STATUS).map(status => [status, 0]))
  for (const item of items) counts[item.status] += 1
  return {
    items,
    counts,
    insertCount: toInsert.length,
    insertTotal: toInsert.reduce((sum, item) => sum + item.amount, 0),
    sourceTotal: items.reduce((sum, item) => sum + (Number.isFinite(item.amount) ? item.amount : 0), 0),
  }
}

/** Read what the ledger already has for the dates in the PDF. */
export async function loadImportContext(client, days = []) {
  const dates = days.map(day => day.saleDate).filter(isValidIsoDate).sort()
  if (!dates.length) return { existing: [], closedMonths: [] }
  const months = [...new Set(dates.map(date => date.slice(0, 7)))]
  const [existing, closedResult] = await Promise.all([
    fetchAllRows(() => client
      .from('sales_tickets')
      .select('id, sale_date, total_amount')
      .gte('sale_date', dates[0])
      .lte('sale_date', dates[dates.length - 1])
      .order('sale_date')),
    client.from('closed_periods').select('period_month').in('period_month', months),
  ])
  if (closedResult.error) throw toError(closedResult.error)
  return { existing, closedMonths: (closedResult.data || []).map(row => row.period_month) }
}

/**
 * Insert the planned days. Days that appeared in the meantime are left as they
 * are (ON CONFLICT DO NOTHING). Returns how many rows were really added.
 */
export async function runHistoryImport(client, plan) {
  const skippedProtected = plan.items.filter(item => isProtectedReportedS2aDate(item.date)).length
  const rows = plan.items
    .filter(item => item.status === PLAN_STATUS.INSERT && !isProtectedReportedS2aDate(item.date))
    .map(item => ({
      sale_date: item.date,
      total_amount: item.amount,
      notes: buildRevenueNote(item.date),
      ticket_number: IMPORT_SOURCE_TAG,
    }))
  if (!rows.length) return { inserted: 0, insertedTotal: 0, skippedConcurrent: 0, skippedProtected, dates: [] }
  const { data, error } = await client
    .from('sales_tickets')
    .upsert(rows, { onConflict: 'sale_date', ignoreDuplicates: true })
    .select('sale_date, total_amount')
  if (error) throw toError(error)
  const inserted = data || []
  return {
    inserted: inserted.length,
    insertedTotal: inserted.reduce((sum, row) => sum + Number(row.total_amount || 0), 0),
    skippedConcurrent: rows.length - inserted.length,
    skippedProtected,
    dates: inserted.map(row => row.sale_date),
  }
}
