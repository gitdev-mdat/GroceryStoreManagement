import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, Printer, FileSpreadsheet, AlertTriangle, Loader2, RotateCw, Info } from 'lucide-react'
import { supabase, isSupabaseConfigured } from '../../lib/supabase'
import { useQuery } from '../../lib/queryCache'
import { fetchDayMarks, fetchRevenueRange, summarizeYear } from '../../lib/s1aRecords'
import { BOOK_FORM, PERIOD_MODES, bookFileName, bookPeriod, bookToXlsx, buildBook, formatMoney, shiftBookPeriod } from '../../lib/s1aBook'
import { downloadBytes } from '../../lib/xlsx'
import { todayIso } from '../../lib/dailyRevenue'

/** Used only when business_profiles cannot be read. */
const DEFAULT_BUSINESS = {
  business_name: 'Hộ Kinh Doanh Tạp hoá Hải Kiều',
  tax_code: '051179002157',
  address: 'Thôn 10, Xã Quảng Tín, Tỉnh Lâm Đồng, Việt Nam',
}

async function loadBusiness() {
  if (!isSupabaseConfigured()) return { ...DEFAULT_BUSINESS, fallback: true }
  const { data, error } = await supabase
    .from('business_profiles')
    .select('business_name, tax_code, address, owner_name')
    .limit(1)
    .maybeSingle()
  if (error || !data) return { ...DEFAULT_BUSINESS, fallback: true }
  return { ...data, fallback: false }
}

function initialPeriod({ initialMonth, initialPeriod: mode, initialYear }) {
  const now = todayIso()
  if (mode === 'year' && /^\d{4}$/.test(initialYear || '')) return bookPeriod('year', Number(initialYear))
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(initialMonth || '')
  if (m) return bookPeriod('month', Number(m[1]), Number(m[2]))
  return bookPeriod('month', Number(now.slice(0, 4)), Number(now.slice(5, 7)))
}

/**
 * Sổ doanh thu bán hàng hóa, dịch vụ — Mẫu số S1a-HKD (TT 152/2025/TT-BTC, Điều 4).
 * The same book model drives the preview, the A4 print / "Lưu PDF" and the Excel file.
 */
export default function SoS1aHKD({ onBack, initialMonth, initialPeriod: mode, initialYear }) {
  const [period, setPeriod] = useState(() => initialPeriod({ initialMonth, initialPeriod: mode, initialYear }))
  const [signMode, setSignMode] = useState('blank') // 'blank' | 'date'
  const [signDate, setSignDate] = useState(todayIso())
  const today = todayIso()

  const business = useQuery('business-profile', loadBusiness, { staleMs: 10 * 60_000 })
  const rowsKey = `report:book:${period.from}:${period.to}`
  const rows = useQuery(rowsKey, () => fetchRevenueRange(supabase, period.from, period.to), { staleMs: 30_000 })
  const marks = useQuery(`s1a-marks:${period.from}:${period.to}`, () => fetchDayMarks(supabase, period.from, period.to), { staleMs: 60_000 })

  // Print only the book: hide the app around it while this screen is open.
  useEffect(() => {
    document.body.classList.add('hk-print-book')
    return () => document.body.classList.remove('hk-print-book')
  }, [])

  const book = useMemo(() => buildBook({
    rows: rows.data || [],
    period,
    business: business.data || DEFAULT_BUSINESS,
    signDate: signMode === 'date' ? signDate : null,
  }), [rows.data, period, business.data, signMode, signDate])

  // Completeness of the period (missing days are reported, never filled in).
  const completeness = useMemo(() => {
    if (!rows.data) return null
    const s = summarizeYear(period.year, rows.data, { today: today < period.to ? today : period.to, marks: marks.data?.byDate })
    // summarizeYear counts from 1 January; restrict to the period.
    const missing = s.missingDates.filter(d => d >= period.from && d <= period.to)
    return { missing: missing.length, first: missing.slice(0, 6) }
  }, [rows.data, marks.data, period, today])

  const ready = rows.status === 'success'
  const isFuturePeriod = period.from > today

  const changeMode = (next) => {
    const month = period.mode === 'month' ? period.index : period.mode === 'quarter' ? (period.index - 1) * 3 + 1 : Number(today.slice(5, 7))
    if (next === 'year') setPeriod(bookPeriod('year', period.year))
    else if (next === 'quarter') setPeriod(bookPeriod('quarter', period.year, Math.ceil(month / 3)))
    else setPeriod(bookPeriod('month', period.year, month))
  }

  const exportExcel = () => {
    downloadBytes(bookToXlsx(book), bookFileName(book, 'xlsx'))
  }

  return (
    <div className="s1a-book-screen mx-auto w-full max-w-[900px] pb-10 sm:pt-2">
      {/* Toolbar (never printed) */}
      <div className="hk-no-print mb-3 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={onBack} className="hk-back-btn !mb-0">
            <ArrowLeft size={16} /> Doanh thu S1A
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={exportExcel} disabled={!ready} className="hk-btn-secondary px-3 text-sm">
              <FileSpreadsheet size={16} /> <span>Excel</span>
            </button>
            <button type="button" onClick={() => window.print()} disabled={!ready} className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-3 text-sm font-semibold text-white hover:bg-brand-700 disabled:bg-slate-300">
              <Printer size={16} /> In / Lưu PDF
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-card">
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5" role="tablist" aria-label="Kỳ của sổ">
            {PERIOD_MODES.map(item => (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={period.mode === item.value}
                onClick={() => changeMode(item.value)}
                className={`h-9 rounded-md px-3 text-sm font-semibold ${period.mode === item.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="flex flex-1 items-center justify-center gap-1">
            <button type="button" className="hk-icon-btn" aria-label="Kỳ trước" onClick={() => setPeriod(p => shiftBookPeriod(p, -1))}><ChevronLeft size={18} /></button>
            <span className="min-w-[150px] text-center text-sm font-semibold text-slate-900">{period.label}</span>
            <button type="button" className="hk-icon-btn" aria-label="Kỳ sau" onClick={() => setPeriod(p => shiftBookPeriod(p, 1))}><ChevronRight size={18} /></button>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <span className="whitespace-nowrap">Ngày lập</span>
            <select value={signMode} onChange={e => setSignMode(e.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm">
              <option value="blank">Để trống, ghi tay</option>
              <option value="date">Điền ngày</option>
            </select>
            {signMode === 'date' && (
              <input type="date" value={signDate} onChange={e => e.target.value && setSignDate(e.target.value)} className="h-9 rounded-lg border border-slate-200 px-2 text-sm" aria-label="Ngày lập sổ" />
            )}
          </label>
        </div>

        {period.mode !== 'year' && (
          <p className="flex items-start gap-2 text-xs text-slate-500">
            <Info size={14} className="mt-0.5 shrink-0" />
            Doanh thu được thông báo với cơ quan thuế theo năm. Sổ tháng, quý dùng để theo dõi và đối chiếu.
          </p>
        )}
        {ready && completeness && completeness.missing > 0 && !isFuturePeriod && (
          <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>
              Còn {completeness.missing} ngày chưa ghi doanh thu trong kỳ này
              {completeness.first.length ? ` (ví dụ ${completeness.first.map(d => d.slice(8, 10) + '/' + d.slice(5, 7)).join(', ')}${completeness.missing > completeness.first.length ? '…' : ''})` : ''}.
              Sổ chỉ in những ngày đã ghi.
            </span>
          </p>
        )}
        {business.data?.fallback && (
          <p className="text-xs text-amber-700">Chưa đọc được thông tin hộ kinh doanh từ máy chủ; đang dùng thông tin mặc định.</p>
        )}
      </div>

      {/* The book itself: this is what is printed. */}
      <article className="s1a-book" aria-label={`Sổ S1a-HKD ${period.label}`}>
        <header className="s1a-book-head">
          <div className="s1a-book-owner">
            <p><strong>HỘ, CÁ NHÂN KINH DOANH:</strong> {book.business.name}</p>
            <p>Địa chỉ: {book.business.address}</p>
            <p>Mã số thuế: {book.business.taxCode}</p>
          </div>
          <div className="s1a-book-form">
            <p className="s1a-book-code">{BOOK_FORM.code}</p>
            <p className="s1a-book-legal">{BOOK_FORM.legalLine}</p>
          </div>
        </header>

        <h1 className="s1a-book-title">{BOOK_FORM.title}</h1>
        <p className="s1a-book-sub">Địa điểm kinh doanh: {book.business.location}</p>
        <p className="s1a-book-sub">Kỳ kê khai: {period.label}</p>
        <p className="s1a-book-unit">{BOOK_FORM.unit}</p>

        <table className="s1a-book-table">
          <colgroup><col className="w-date" /><col /><col className="w-amount" /></colgroup>
          <thead>
            <tr>{BOOK_FORM.columns.map(c => <th key={c}>{c}</th>)}</tr>
            <tr className="codes">{BOOK_FORM.columnCodes.map(c => <th key={c}>{c}</th>)}</tr>
          </thead>
          <tbody>
            {!ready && (
              <tr className="hk-no-print"><td colSpan={3} className="state">
                {rows.status === 'error'
                  ? <span className="inline-flex items-center gap-2 text-rose-700">Không tải được doanh thu. <button type="button" className="underline" onClick={() => rows.refetch().catch(() => {})}><RotateCw size={13} className="inline" /> Thử lại</button></span>
                  : <span className="inline-flex items-center gap-2 text-slate-500"><Loader2 size={14} className="animate-spin" /> Đang tải…</span>}
              </td></tr>
            )}
            {ready && book.lines.length === 0 && (
              <tr><td colSpan={3} className="state">Kỳ này chưa ghi doanh thu.</td></tr>
            )}
            {ready && book.lines.map(line => (
              <tr key={line.date}>
                <td className="c">{line.dateText}</td>
                <td>{line.description}</td>
                <td className="r">{formatMoney(line.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td />
              <td className="c"><strong>{BOOK_FORM.totalLabel}</strong></td>
              <td className="r"><strong>{ready ? formatMoney(book.total) : ''}</strong></td>
            </tr>
          </tfoot>
        </table>

        <footer className="s1a-book-sign">
          <p className="i">{book.signText}</p>
          <p className="b">{BOOK_FORM.signer}</p>
          <p className="i">{BOOK_FORM.signHint}</p>
          <div className="s1a-book-sign-space" aria-hidden="true" />
        </footer>
      </article>

      <p className="hk-no-print mt-3 text-center text-xs text-slate-400">
        Bản do ứng dụng lập, chưa có chữ ký. Người đại diện hộ kinh doanh ký, ghi rõ họ tên trên bản in.
      </p>
    </div>
  )
}
