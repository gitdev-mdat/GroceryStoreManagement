// Datasets for the S1a-HKD book browser checks. They run against the in-browser
// mock Supabase (tests/perf/mockSupabase.mjs), so the browser never reads or
// writes the real household database.
//
// - real:  a read-only snapshot of the production revenue rows and business
//          profile (SELECT only), kept OUTSIDE the repository in the JSON file
//          named by BOOK_SNAPSHOT ({ business, sales: [{ sale_date, total_amount, notes }] }).
// - dense: SYNTHETIC daily revenue from 01/10/2025 to yesterday with missing
//          days, confirmed 0 đ days, store-closed days, closed months and a
//          very large amount, to exercise multi-page books and completeness.
// - long:  dense data with a very long business name and address.
import fs from 'node:fs'
import { seedData } from '../perf/mockSupabase.mjs'

const pad = (n) => String(n).padStart(2, '0')
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 } }
const id = (prefix, i) => `${prefix}-0000-4000-8000-${String(i).padStart(12, '0')}`

export const MISSING = ['2026-11-12', '2026-11-20', '2026-10-20', '2026-02-17']
export const CLOSED_DAYS = ['2026-11-16', '2026-02-16', '2026-02-18']
export const ZERO_DAYS = ['2026-11-03', '2026-06-02']
export const BIG_DAY = ['2026-06-15', 987_654_321]

export function buildBookDataset(kind = 'dense', { today = '2026-11-29' } = {}) {
  const base = seedData({ today })
  const t = base.tables
  Object.assign(t, { closed_periods: [], revenue_day_marks: [], tax_year_filings: [], revenue_audit_log: [] })
  t.business_profiles = [{ id: 'bp-1', business_name: 'Hộ Kinh Doanh Tạp hoá Hải Kiều', tax_code: '051179002157', address: 'Thôn 10, Xã Quảng Tín, Tỉnh Lâm Đồng, Việt Nam', owner_name: null }]
  if (kind === 'real') {
    const file = process.env.BOOK_SNAPSHOT
    if (!file || !fs.existsSync(file)) throw new Error('Set BOOK_SNAPSHOT to the JSON snapshot of the real rows')
    const snap = JSON.parse(fs.readFileSync(file, 'utf8'))
    t.business_profiles = [{ id: 'bp-1', ...snap.business }]
    t.sales_tickets = snap.sales.map((r, i) => ({ id: id('5a1e0000', i), group_key: null, created_at: `${r.sale_date}T12:00:00Z`, ...r }))
    return base
  }
  const r = rng(29)
  t.sales_tickets = []
  const end = new Date(`${today}T00:00:00`)
  let n = 0
  for (let d = new Date('2025-10-01T00:00:00'); d < end; d.setDate(d.getDate() + 1)) {
    const iso = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    if (MISSING.includes(iso)) continue
    if (CLOSED_DAYS.includes(iso)) { t.revenue_day_marks.push({ sale_date: iso, status: 'closed', note: null }); continue }
    const day = d.getDate()
    const weekend = d.getDay() === 0 || d.getDay() === 6
    let amount = 1000 * Math.round((weekend ? 5200 : 3800) + r() * 2600) + Math.round(r() * 999)
    if (ZERO_DAYS.includes(iso)) amount = 0
    if (iso === BIG_DAY[0]) amount = BIG_DAY[1]
    const dm = `${pad(day)}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
    const notes = ZERO_DAYS.includes(iso) ? `Không phát sinh doanh thu ngày ${dm}` : `Doanh thu bán lẻ tạp hóa ngày ${dm} theo bảng kê ngày ${dm}`
    t.sales_tickets.push({ id: id('5a1e0000', n++), sale_date: iso, total_amount: amount, notes, group_key: null, created_at: `${iso}T12:00:00Z` })
  }
  t.closed_periods = ['2026-09', '2026-10'].map((m, i) => ({ id: `cp-${i}`, period_month: m, closed_at: '2026-11-05T00:00:00Z', snapshot_total: null, snapshot_days: null, snapshot: null, reopen_reason: null }))
  if (kind === 'long') {
    t.business_profiles = [{ id: 'bp-1', business_name: 'Hộ Kinh Doanh Tạp hoá Tổng hợp và Dịch vụ Ăn uống Giải khát Hải Kiều Chi nhánh Quảng Tín', tax_code: '051179002157-001', address: 'Số 1234, Tổ dân phố 10, Thôn 10, Đường liên xã Quảng Tín – Đắk Ru, Xã Quảng Tín, Tỉnh Lâm Đồng, Việt Nam', owner_name: null }]
  }
  return base
}
