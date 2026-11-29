import { useEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { isLatestPeriod, reportPeriod, shiftAnchor } from '../../lib/reportModel'
import { daysInMonth, isoFromParts, weekdayVn } from '../../lib/dailyRevenue'

const MODES = [['day', 'Ngày'], ['month', 'Tháng'], ['year', 'Năm']]
const btn = 'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-600 outline-none hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-brand-600 disabled:opacity-30 disabled:hover:bg-transparent'

/** Month grid / year grid in a small popover; the day uses the native date picker. */
function Picker({ mode, anchor, today, onPick, onClose }) {
  const ref = useRef(null)
  const ty = Number(today.slice(0, 4))
  const [year, setYear] = useState(Number(anchor.slice(0, 4)))
  const [yearPage, setYearPage] = useState(0)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const away = (e) => { if (ref.current && !ref.current.contains(e.target) && !e.target.closest?.('[aria-haspopup="dialog"]')) close.current() }
    const esc = (e) => { if (e.key === 'Escape') close.current() }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    ref.current?.querySelector('[aria-current="true"], button:not([disabled])')?.focus()
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [])
  const cell = (active, disabled) => `h-10 rounded-lg text-sm font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${active ? 'bg-brand-700 text-white' : disabled ? 'text-slate-300' : 'text-slate-700 hover:bg-slate-100'}`
  const keepDay = (y, m) => isoFromParts(y, m, Math.min(Number(anchor.slice(8)), daysInMonth(y, m)))
  const clamp = (iso) => (iso > today ? today : iso)

  return (
    <div ref={ref} role="dialog" aria-label={mode === 'month' ? 'Chọn tháng' : 'Chọn năm'} className="absolute left-1/2 top-full z-30 mt-2 w-[min(18rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-slate-200 bg-white p-3 shadow-cardLg">
      {mode === 'month' ? <>
        <div className="mb-2 flex items-center justify-between">
          <button type="button" className={btn} onClick={() => setYear(y => y - 1)} aria-label="Năm trước"><ChevronLeft size={18} /></button>
          <span className="text-sm font-bold tabular-nums text-slate-900">{year}</span>
          <button type="button" className={btn} onClick={() => setYear(y => y + 1)} disabled={year >= ty} aria-label="Năm sau"><ChevronRight size={18} /></button>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {Array.from({ length: 12 }, (_, i) => {
            const m = i + 1
            const future = `${year}-${String(m).padStart(2, '0')}` > today.slice(0, 7)
            const active = anchor.slice(0, 7) === `${year}-${String(m).padStart(2, '0')}`
            return <button key={m} type="button" disabled={future} aria-current={active ? 'true' : undefined} className={cell(active, future)} onClick={() => onPick(clamp(keepDay(year, m)))}>T{m}</button>
          })}
        </div>
      </> : <>
        <div className="mb-2 flex items-center justify-between">
          <button type="button" className={btn} onClick={() => setYearPage(p => p + 1)} aria-label="Các năm trước"><ChevronLeft size={18} /></button>
          <span className="text-sm font-bold text-slate-900">Chọn năm</span>
          <button type="button" className={btn} onClick={() => setYearPage(p => p - 1)} disabled={yearPage <= 0} aria-label="Các năm sau"><ChevronRight size={18} /></button>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {Array.from({ length: 9 }, (_, i) => ty - 8 + i - yearPage * 9).filter(y => y >= 2000).map(y => {
            const active = Number(anchor.slice(0, 4)) === y
            return <button key={y} type="button" aria-current={active ? 'true' : undefined} className={cell(active, false)} onClick={() => onPick(clamp(keepDay(y, Number(anchor.slice(5, 7)))))}>{y}</button>
          })}
        </div>
      </>}
    </div>
  )
}

/**
 * Day/Month/Year switch, ‹ period › navigation with a picker on the label,
 * a jump back to the current period, and refresh. One anchor date drives all
 * three modes, so switching keeps the context (Tháng 7 → Năm 2026 → Ngày …/07).
 */
export default function PeriodBar({ mode, anchor, today, onMode, onAnchor, onRefresh, refreshing }) {
  const [open, setOpen] = useState(false)
  const dateInput = useRef(null)
  const period = reportPeriod(mode, anchor)
  const latest = isLatestPeriod(mode, anchor, today)
  const label = mode === 'day' ? `${anchor === today ? 'Hôm nay' : weekdayVn(anchor)}, ${period.label.slice(0, 5)}${anchor.slice(0, 4) === today.slice(0, 4) ? '' : `/${anchor.slice(0, 4)}`}` : period.label
  const openPicker = () => {
    if (mode !== 'day') { setOpen(o => !o); return }
    const input = dateInput.current
    try { input.showPicker() } catch { input.focus(); input.click() }
  }
  const currentLabel = mode === 'day' ? 'Hôm nay' : mode === 'month' ? 'Tháng này' : 'Năm nay'

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
      <div className="flex items-center gap-2">
        <div className="flex h-10 flex-1 rounded-xl bg-slate-200/60 p-1 sm:w-56 sm:flex-none" role="group" aria-label="Xem theo">
          {MODES.map(([id, text]) => (
            <button key={id} type="button" aria-pressed={mode === id} onClick={() => onMode(id)}
              className={`flex-1 rounded-lg text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand-600 ${mode === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>{text}</button>
          ))}
        </div>
        <button type="button" onClick={onRefresh} disabled={refreshing} aria-label="Tải lại số liệu" title="Tải lại số liệu" className={`${btn} border border-slate-200 bg-white sm:order-last`}>
          <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
        </button>
      </div>
      <div className="relative flex h-10 items-center rounded-xl border border-slate-200 bg-white sm:min-w-[19rem]">
        <button type="button" className={btn} onClick={() => onAnchor(shiftAnchor(mode, anchor, -1))} aria-label={`${mode === 'day' ? 'Ngày' : mode === 'month' ? 'Tháng' : 'Năm'} trước`}><ChevronLeft size={19} /></button>
        <button type="button" onClick={openPicker} aria-haspopup="dialog" aria-expanded={open}
          className="flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-1 text-[15px] font-bold text-slate-900 outline-none hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-brand-600">
          <CalendarDays size={15} className="shrink-0 text-slate-400" aria-hidden="true" />
          <span className="truncate">{label}</span>
        </button>
        {mode === 'day' && <input ref={dateInput} type="date" tabIndex={-1} aria-hidden="true" className="pointer-events-none absolute bottom-0 left-1/2 h-px w-px opacity-0" max={today} min="2000-01-01" value={anchor} onChange={e => e.target.value && onAnchor(e.target.value > today ? today : e.target.value)} />}
        {!latest && <button type="button" onClick={() => onAnchor(today)} className="mr-0.5 h-8 shrink-0 rounded-lg bg-brand-50 px-2.5 text-xs font-semibold text-brand-700 outline-none hover:bg-brand-100 focus-visible:ring-2 focus-visible:ring-brand-600">{currentLabel}</button>}
        <button type="button" className={btn} onClick={() => onAnchor(shiftAnchor(mode, anchor, 1, today))} disabled={latest} aria-label={`${mode === 'day' ? 'Ngày' : mode === 'month' ? 'Tháng' : 'Năm'} sau`}><ChevronRight size={19} /></button>
        {open && <Picker mode={mode} anchor={anchor} today={today} onPick={(iso) => { onAnchor(iso); setOpen(false) }} onClose={() => setOpen(false)} />}
      </div>
    </div>
  )
}
