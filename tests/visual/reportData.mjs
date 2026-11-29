// Datasets for the /bao-cao browser checks. Both run against the in-browser
// mock Supabase, so the real household database is never read or written by
// the browser.
//
// - real: a read-only snapshot of the production revenue and invoice rows,
//   taken with SELECT queries and kept OUTSIDE the repository (path in
//   REPORT_SNAPSHOT_DIR). The snapshot has, per invoice, only date, type and
//   total; ids and suppliers are generated here.
// - dense: the same real invoices plus SYNTHETIC daily revenue (Oct 2025 to
//   yesterday) with missing days, confirmed 0 đ days and store-closed days, to
//   exercise the charts and comparisons that the sparse real revenue cannot.
import fs from 'node:fs'
import path from 'node:path'
import { seedData } from '../perf/mockSupabase.mjs'

const pad = (n) => String(n).padStart(2, '0')
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 } }
const id = (prefix, i) => `${prefix}-0000-4000-8000-${String(i).padStart(12, '0')}`

export function loadSnapshot(dir = process.env.REPORT_SNAPSHOT_DIR) {
  if (!dir || !fs.existsSync(path.join(dir, 'invoices.txt'))) throw new Error('Set REPORT_SNAPSHOT_DIR to the folder holding invoices.txt and sales.json')
  const invoices = fs.readFileSync(path.join(dir, 'invoices.txt'), 'utf8').trim().split(/\s+/).map((t, i) => ({
    id: id('1a000000', i), serial_number: `1C26T${pad(i % 90)}`, invoice_number: String(1000 + i),
    issue_date: `20${t.slice(0, 2)}-${t.slice(2, 4)}-${t.slice(4, 6)}`, invoice_type: t[6] === 'V' ? 'VAT' : 'RETAIL',
    total_amount: Number(t.slice(7)), notes: null, image_url: null, supplier_id: id('5b000000', i % 12), created_at: '2026-07-01T00:00:00Z',
  }))
  const sales = JSON.parse(fs.readFileSync(path.join(dir, 'sales.json'), 'utf8'))
  return { invoices, sales }
}

export function buildDataset(kind, { today = '2026-11-29' } = {}) {
  const base = seedData({ today })
  const snap = loadSnapshot()
  const suppliers = Array.from({ length: 12 }, (_, i) => ({ id: id('5b000000', i), company_name: `Nhà cung cấp ${i + 1}`, tax_code: String(6400000000 + i) }))
  const t = base.tables
  Object.assign(t, { suppliers, invoices: snap.invoices, sales_tickets: snap.sales.map(r => ({ ...r })), closed_periods: [], revenue_day_marks: [], tax_year_filings: [], revenue_audit_log: [] })
  t.business_profiles = [{ id: 'bp-1', business_name: 'Hộ kinh doanh thử', tax_code: '0000000000', address: 'Địa chỉ thử', owner_name: 'Chủ hộ (thử)' }]
  if (kind === 'dense') {
    const r = rng(29)
    t.sales_tickets = []
    const end = new Date(`${today}T00:00:00`)
    let n = 0
    for (let d = new Date('2025-10-01T00:00:00'); d < end; d.setDate(d.getDate() + 1)) {
      const iso = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      const day = d.getDate()
      if (iso === '2026-11-12' || iso === '2026-10-20' || iso === '2026-02-17') continue // missing
      if (iso === '2026-11-16' || iso === '2026-02-16' || iso === '2026-02-18') { t.revenue_day_marks.push({ sale_date: iso, status: 'closed', note: null }); continue }
      const weekend = d.getDay() === 0 || d.getDay() === 6
      const amount = iso === '2026-11-03' ? 0 : 1000 * Math.round((weekend ? 5200 : 3800) + r() * 2600 + (day > 25 ? 600 : 0))
      t.sales_tickets.push({ id: id('5a1e0000', n++), sale_date: iso, total_amount: amount, notes: `Doanh thu bán lẻ tạp hóa ngày ${pad(day)}/${pad(d.getMonth() + 1)}/${d.getFullYear()} theo bảng kê ngày ${pad(day)}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`, group_key: null, created_at: `${iso}T12:00:00Z` })
    }
    t.closed_periods = [{ id: 'cp-1', period_month: '2026-09', closed_at: '2026-10-05T00:00:00Z' }]
  }
  return base
}
