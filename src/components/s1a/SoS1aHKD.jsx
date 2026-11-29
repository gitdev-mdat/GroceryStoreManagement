import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Printer, FileSpreadsheet, AlertTriangle, CheckCircle2, Info, Lock, CalendarDays } from 'lucide-react'
import { supabase, isSupabaseConfigured } from '../../lib/supabase'
import { prefetchQuery, useQuery } from '../../lib/queryCache'
import { useApp } from '../../context/AppContext'
import { fetchDayMarks, fetchRevenueRange } from '../../lib/s1aRecords'
import {
  PERIOD_MODES, bookCompleteness, bookFileName, bookPeriodFromParams, bookPeriodShortLabel, bookPeriodToParams,
  bookToXlsx, buildBook, canShiftForward, changeBookMode, formatDateVn, formatMoney, shiftBookPeriod,
} from '../../lib/s1aBook'
import { buildMonthCalendar, todayIso } from '../../lib/dailyRevenue'
import { downloadBytes } from '../../lib/xlsx'
import { useToast } from '../Toast'
import BookDocument from './BookDocument'
import BookViewer from './BookViewer'
import BookPopover from './BookPopover'
import BookCompleteness from './BookCompleteness'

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

// One query per table per period; the summary, the completeness check, the
// preview, the print and the Excel file all read these same rows.
const rowsKey = p => `report:book:${p.from}:${p.to}`
const marksKey = p => `s1a-marks:${p.from}:${p.to}`
const rowsFetcher = p => () => fetchRevenueRange(supabase, p.from, p.to)
const marksFetcher = p => () => fetchDayMarks(supabase, p.from, p.to)

function PeriodSwitcher({ period, today, onChange }) {
  const canNext = canShiftForward(period, today)
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="inline-flex rounded-lg bg-slate-100 p-0.5" role="radiogroup" aria-label="Kỳ báo cáo">
        {PERIOD_MODES.map(item => (
          <button
            key={item.value}
            type="button"
            role="radio"
            aria-checked={period.mode === item.value}
            onClick={() => onChange(changeBookMode(period, item.value, today))}
            className={`h-8 rounded-md px-2.5 text-sm font-semibold min-[430px]:px-3 ${period.mode === item.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-0.5">
        <button type="button" className="s1a-tool" aria-label="Kỳ trước" onClick={() => onChange(shiftBookPeriod(period, -1))}><ChevronLeft size={18} /></button>
        <span className="min-w-[5.75rem] whitespace-nowrap text-center text-sm font-semibold tabular-nums text-slate-900" aria-live="polite">{bookPeriodShortLabel(period)}</span>
        <button type="button" className="s1a-tool" aria-label="Kỳ sau" disabled={!canNext} onClick={() => onChange(shiftBookPeriod(period, 1))}><ChevronRight size={18} /></button>
      </div>
    </div>
  )
}

function CompletenessChip({ c, onOpen, buttonRef, open }) {
  if (!c) return <span className="h-8 w-32 animate-pulse rounded-full bg-slate-100" aria-hidden="true" />
  if (!c.started) return <span className="text-xs text-slate-500">Kỳ chưa bắt đầu</span>
  const common = { ref: buttonRef, type: 'button', onClick: onOpen, 'aria-expanded': open, 'aria-haspopup': 'dialog' }
  if (c.missing > 0) {
    return (
      <button {...common} className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-amber-50 pl-2.5 pr-2 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-200 hover:bg-amber-100">
        <AlertTriangle size={14} /> {c.missing} ngày chưa ghi <ChevronRight size={14} className="-ml-0.5" />
      </button>
    )
  }
  return (
    <button {...common} className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-emerald-50 pl-2.5 pr-2 text-xs font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200 hover:bg-emerald-100">
      <CheckCircle2 size={14} /> {c.finished ? 'Đủ ngày' : 'Đủ đến hôm nay'} <ChevronRight size={14} className="-ml-0.5" />
    </button>
  )
}

function SignDateControl({ signMode, signDate, today, onChange }) {
  const ref = useRef(null)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const label = signMode === 'date' ? formatDateVn(signDate) : 'Để trống'
  const option = (mode, date, text, sub) => {
    const active = mode === 'blank' ? signMode === 'blank' : signMode === 'date' && signDate === date
    return (
      <button
        type="button"
        role="menuitemradio"
        aria-checked={active}
        onClick={() => { onChange(mode, date); close() }}
        className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left text-sm ${active ? 'bg-brand-50 text-brand-800' : 'text-slate-700 hover:bg-slate-50'}`}
      >
        <span className={`mt-1 h-3 w-3 shrink-0 rounded-full border ${active ? 'border-4 border-brand-600' : 'border-slate-300'}`} aria-hidden="true" />
        <span><span className="block font-medium">{text}</span>{sub && <span className="block text-xs text-slate-500">{sub}</span>}</span>
      </button>
    )
  }
  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="inline-flex h-8 min-w-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
      >
        <CalendarDays size={14} className="shrink-0 text-slate-500 max-[359px]:hidden" />
        <span className="text-slate-500">Ngày lập:</span>
        <span className="font-semibold text-slate-800">{label}</span>
        <ChevronDown size={14} className="shrink-0 text-slate-400" />
      </button>
      <BookPopover open={open} onClose={close} anchorRef={ref} title="Ngày lập sổ" width={300}>
        <div className="flex flex-col gap-1" role="menu">
          {option('blank', null, 'Để trống', 'In "Ngày ..... tháng ..... năm ......." để ghi tay khi ký')}
          {option('date', today, `Hôm nay, ${formatDateVn(today)}`)}
          <label className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm ${signMode === 'date' && signDate !== today ? 'bg-brand-50 text-brand-800' : 'text-slate-700'}`}>
            <span className="font-medium">Ngày khác</span>
            <input
              type="date"
              value={signMode === 'date' ? signDate : ''}
              onChange={e => e.target.value && onChange('date', e.target.value)}
              className="ml-auto h-9 rounded-lg border border-slate-200 px-2 text-sm"
              aria-label="Chọn ngày lập sổ"
            />
          </label>
        </div>
      </BookPopover>
    </>
  )
}

function AboutBook({ year }) {
  const ref = useRef(null)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <>
      <button ref={ref} type="button" className="s1a-tool !h-9 !w-9" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label="Về sổ này" title="Về sổ này">
        <Info size={18} />
      </button>
      <BookPopover open={open} onClose={close} anchorRef={ref} title="Về sổ S1a-HKD" width={340}>
        <ul className="flex list-disc flex-col gap-2 pl-4 text-sm leading-relaxed text-slate-600">
          <li>Mẫu số S1a-HKD theo Thông tư 152/2025/TT-BTC.</li>
          <li>Sổ tháng, quý để theo dõi. Thông báo doanh thu với cơ quan thuế làm theo năm, xem <Link to={`/thue-nam?year=${year}`} className="font-medium text-brand-700 underline" onClick={close}>Thuế năm</Link>.</li>
          <li>Sổ chỉ có những ngày đã ghi. Ngày chưa ghi không tính là 0 đ; ngày nghỉ bán không vào sổ.</li>
          <li>Ngày lập để trống thì ghi tay khi ký.</li>
        </ul>
      </BookPopover>
    </>
  )
}

/**
 * Sổ doanh thu bán hàng hóa, dịch vụ — Mẫu số S1a-HKD (TT 152/2025/TT-BTC, Điều 4).
 * The same book model drives the preview, the A4 print / "Lưu PDF" and the Excel file.
 */
export default function SoS1aHKD({ onBack }) {
  const today = todayIso()
  const [params, setParams] = useSearchParams()
  const { closedPeriods } = useApp()
  const { showToast, ToastContainer } = useToast()

  // The period and full-screen state live in the URL: reload and Back keep them.
  const period = useMemo(
    () => bookPeriodFromParams({ month: params.get('month'), period: params.get('period'), year: params.get('year'), q: params.get('q') }, today),
    [params, today],
  )
  const full = params.get('full') === '1'
  const enteredFull = useRef(false)
  const setPeriod = useCallback(next => {
    setParams(prev => {
      const out = { view: 'ledger', ...bookPeriodToParams(next) }
      if (prev.get('full') === '1') out.full = '1'
      return out
    }, { replace: true })
  }, [setParams])
  const toggleFull = useCallback(on => {
    if (on) {
      enteredFull.current = true
      setParams(prev => { const out = new URLSearchParams(prev); out.set('full', '1'); return out })
    } else if (enteredFull.current && window.history.state?.idx > 0) {
      enteredFull.current = false
      window.history.back()
    } else {
      setParams(prev => { const out = new URLSearchParams(prev); out.delete('full'); return out }, { replace: true })
    }
  }, [setParams])

  const [signMode, setSignMode] = useState('blank') // 'blank' | 'date' — blank by default, written by hand
  const [signDate, setSignDate] = useState(today)
  const changeSign = useCallback((mode, date) => { setSignMode(mode); if (date) setSignDate(date) }, [])

  const business = useQuery('business-profile', loadBusiness, { staleMs: 10 * 60_000 })
  const rows = useQuery(rowsKey(period), rowsFetcher(period), { staleMs: 30_000 })
  const marks = useQuery(marksKey(period), marksFetcher(period), { staleMs: 60_000 })

  // Warm the previous period once this one is shown: "Kỳ trước" then opens at once.
  const loaded = rows.status === 'success'
  useEffect(() => {
    if (!loaded || !isSupabaseConfigured()) return undefined
    const timer = setTimeout(() => {
      const prev = shiftBookPeriod(period, -1)
      prefetchQuery(rowsKey(prev), rowsFetcher(prev), { staleMs: 30_000 })
      prefetchQuery(marksKey(prev), marksFetcher(prev), { staleMs: 60_000 })
    }, 300)
    return () => clearTimeout(timer)
  }, [loaded, period])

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

  const completeness = useMemo(() => {
    if (!rows.data || marks.status === 'loading') return null
    return bookCompleteness({ rows: rows.data, marks: marks.data?.byDate, period, today, closedMonths: closedPeriods, buildMonthCalendar })
  }, [rows.data, marks.data, marks.status, period, today, closedPeriods])

  const ready = rows.status === 'success'
  const docState = rows.status === 'error' && !rows.data ? 'error' : !ready ? 'loading' : book.lines.length ? 'ready' : 'empty'
  const refetchRef = useRef(rows.refetch)
  refetchRef.current = rows.refetch
  const retry = useCallback(() => { refetchRef.current().catch(() => {}) }, [])

  const [missingOpen, setMissingOpen] = useState(false)
  const missingRef = useRef(null)
  const closeMissing = useCallback(() => setMissingOpen(false), [])
  const [pageCount, setPageCount] = useState(1)

  const warnIfIncomplete = (done) => {
    if (completeness?.missing > 0) showToast(`${done} Sổ chưa có ${completeness.missing} ngày chưa ghi.`)
    else showToast(done)
  }
  const exportExcel = () => {
    downloadBytes(bookToXlsx(book), bookFileName(book, 'xlsx'))
    warnIfIncomplete('Đã tải file Excel.')
  }
  const print = () => {
    window.print()
    if (completeness?.missing > 0) showToast(`Sổ in chưa có ${completeness.missing} ngày chưa ghi.`)
  }

  const excelButton = (cls = '') => (
    <button type="button" onClick={exportExcel} disabled={!ready} className={`hk-btn-secondary whitespace-nowrap ${cls}`}>
      <FileSpreadsheet size={16} className="shrink-0" /> Xuất Excel
    </button>
  )
  const printButton = (cls = '') => (
    <button type="button" onClick={print} disabled={!ready} className={`inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:bg-slate-300 ${cls}`}>
      <Printer size={16} className="shrink-0" /> In / Lưu PDF
    </button>
  )

  const closedText = completeness && completeness.closedCount > 0
    ? (completeness.monthCount === 1 ? 'Đã chốt' : `Đã chốt ${completeness.closedCount}/${completeness.monthCount} tháng`)
    : null

  // Phone header: the info action sits in the app's top bar, next to the title.
  const [topbarSlot, setTopbarSlot] = useState(null)
  useEffect(() => { setTopbarSlot(document.getElementById('hk-topbar-actions')) }, [])

  return (
    <div className="s1a-book-screen mx-auto w-full max-w-[1100px] sm:pt-2">
      {topbarSlot && createPortal(<AboutBook year={period.year} />, topbarSlot)}

      {/* Header (computers and tablets; phones use the app's top bar) */}
      <div className="hk-no-print mb-3 hidden items-center gap-2 min-[769px]:flex">
        <button type="button" onClick={onBack} className="s1a-tool !h-9 !w-9" aria-label="Quay lại Doanh thu S1A" title="Doanh thu S1A">
          <ArrowLeft size={18} />
        </button>
        <h1 className="text-xl font-bold text-slate-900">Sổ S1a-HKD</h1>
        <AboutBook year={period.year} />
        <div className="ml-auto flex items-center gap-2">
          {excelButton()}
          {printButton()}
        </div>
      </div>

      {/* Period + summary: one card */}
      <div className="hk-no-print mb-3 rounded-xl border border-slate-200 bg-white shadow-card lg:flex lg:items-center">
        <div className="p-2 lg:flex-none lg:pr-3">
          <PeriodSwitcher period={period} today={today} onChange={setPeriod} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-slate-100 px-3 py-2 lg:ml-auto lg:flex-1 lg:justify-end lg:gap-5 lg:border-l lg:border-t-0 lg:py-2.5">
          <div className="min-w-0 lg:text-right">
            <p className="flex items-center gap-1.5 whitespace-nowrap text-xs text-slate-500 lg:justify-end">
              Tổng doanh thu
              {closedText && <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-slate-500"><Lock size={11} /> {closedText}</span>}
            </p>
            <p className="whitespace-nowrap text-base font-bold tabular-nums text-slate-900">
              {ready ? `${formatMoney(book.total)} đ` : <span className="inline-block h-5 w-28 animate-pulse rounded bg-slate-100 align-middle" />}
            </p>
          </div>
          <CompletenessChip c={completeness} open={missingOpen} buttonRef={missingRef} onOpen={() => setMissingOpen(o => !o)} />
        </div>
      </div>
      {completeness && (
        <BookPopover open={missingOpen} onClose={closeMissing} anchorRef={missingRef} title={completeness.missing ? `${completeness.missing} ngày chưa ghi doanh thu` : 'Đã ghi đủ ngày'} width={330}>
          <BookCompleteness completeness={completeness} />
        </BookPopover>
      )}

      {business.data?.fallback && (
        <p className="hk-no-print mb-2 text-xs text-amber-700">Chưa đọc được thông tin hộ kinh doanh; đang dùng thông tin mặc định.</p>
      )}

      <BookViewer
        pageCount={pageCount}
        full={full}
        onToggleFull={toggleFull}
        fullTitle={`Sổ S1a-HKD · ${bookPeriodShortLabel(period)}`}
        toolbarStart={<SignDateControl signMode={signMode} signDate={signDate} today={today} onChange={changeSign} />}
        fullActions={(
          <>
            <button type="button" className="s1a-tool" onClick={exportExcel} disabled={!ready} aria-label="Xuất Excel" title="Xuất Excel"><FileSpreadsheet size={16} /></button>
            <button type="button" className="s1a-tool !border-brand-600 !bg-brand-600 !text-white" onClick={print} disabled={!ready} aria-label="In / Lưu PDF" title="In / Lưu PDF"><Printer size={16} /></button>
          </>
        )}
      >
        <BookDocument book={book} state={docState} onRetry={retry} onPages={setPageCount} />
      </BookViewer>

      <p className="hk-no-print mt-2 px-1 text-center text-xs text-slate-400">
        Bản do ứng dụng lập, chưa có chữ ký. Người đại diện hộ kinh doanh ký, ghi rõ họ tên trên bản in.
      </p>

      {/* Phone / small tablet: export actions stay in reach above the tab bar. */}
      <div className="s1a-actionbar hk-no-print">
        {excelButton('flex-1 justify-center')}
        {printButton('flex-1')}
      </div>
      <ToastContainer />
    </div>
  )
}
