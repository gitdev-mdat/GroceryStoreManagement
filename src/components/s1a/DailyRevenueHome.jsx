import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Lock, Loader2, Check, AlertCircle, Trash2, FileText, Upload, RotateCw } from 'lucide-react'
import { supabase, isSupabaseConfigured } from '../../lib/supabase'
import { useApp } from '../../context/AppContext'
import { formatVnd, formatVndInputDisplay } from '../FormatNumber'
import ConfirmDialog from '../ConfirmDialog'
import {
  buildMonthCalendar,
  buildRevenueNote,
  deleteDailyRevenue,
  fetchMonthRevenue,
  formatDayVn,
  formatMonthVn,
  formatThousands,
  friendlyRevenueError,
  ledgerAmount,
  monthOf,
  saveDailyRevenue,
  shiftDate,
  shiftMonth,
  todayIso,
  weekdayVn,
} from '../../lib/dailyRevenue'

const WEEK_HEADER = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']

/**
 * S1A home: record today's revenue in one step and see the whole month at a glance.
 * Replaces the old hub → "Ghi nhận" → "Danh sách" round trip.
 */
export default function DailyRevenueHome({ onOpen }) {
  const { isPeriodClosed } = useApp()
  const today = todayIso()

  const [date, setDate] = useState(today)
  const [viewMonth, setViewMonth] = useState(monthOf(today))
  const [rows, setRows] = useState([])
  const [loadState, setLoadState] = useState('loading') // loading | ready | error
  const [loadError, setLoadError] = useState('')
  const [amountRaw, setAmountRaw] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [notice, setNotice] = useState(null) // { type, text }
  const requestRef = useRef(0)
  const amountRef = useRef(null)

  const loadMonth = useCallback(async (ym) => {
    const requestId = ++requestRef.current
    setLoadState('loading')
    setLoadError('')
    try {
      if (!isSupabaseConfigured()) throw new Error('Chưa kết nối máy chủ dữ liệu.')
      const data = await fetchMonthRevenue(supabase, ym)
      if (requestId !== requestRef.current) return null // a newer month was requested
      setRows(data)
      setLoadState('ready')
      return data
    } catch (err) {
      if (requestId !== requestRef.current) return null
      setRows([])
      setLoadState('error')
      setLoadError(err?.message || 'Không tải được doanh thu.')
      return null
    }
  }, [])

  useEffect(() => { loadMonth(viewMonth) }, [viewMonth, loadMonth])

  // The selected day's existing row always comes from the freshly loaded month,
  // so the form can never show (or save over) another day's value.
  const selectedRow = useMemo(
    () => (monthOf(date) === viewMonth && loadState === 'ready' ? rows.find(r => r.sale_date === date) || null : null),
    [rows, date, viewMonth, loadState],
  )
  const dayReady = monthOf(date) === viewMonth && loadState === 'ready'

  useEffect(() => {
    if (!dayReady) return
    setAmountRaw(selectedRow ? String(Math.round(Number(selectedRow.total_amount) || 0)) : '')
    setDirty(false)
  }, [dayReady, selectedRow, date])

  const calendar = useMemo(() => buildMonthCalendar(viewMonth, rows, today), [viewMonth, rows, today])
  const closed = isPeriodClosed?.(date)
  const monthClosed = isPeriodClosed?.(`${viewMonth}-01`)

  const flash = (type, text) => {
    setNotice({ type, text })
    if (type === 'success') setTimeout(() => setNotice(n => (n?.text === text ? null : n)), 3500)
  }

  const selectDate = (iso) => {
    if (iso === date) return
    if (dirty && !window.confirm('Số tiền vừa nhập chưa được lưu. Bỏ qua và chuyển ngày?')) return
    setNotice(null)
    setDate(iso)
    if (monthOf(iso) !== viewMonth) setViewMonth(monthOf(iso))
  }

  const amount = Number(amountRaw) || 0
  const recordedAmount = ledgerAmount(amount)
  const roundsDown = amount > 0 && recordedAmount !== amount
  const unchanged = selectedRow && ledgerAmount(Number(selectedRow.total_amount)) === recordedAmount && !dirty
  const canSave = dayReady && !closed && !saving && recordedAmount > 0 && !unchanged

  const handleSave = async (event) => {
    event.preventDefault()
    if (!canSave) return
    setSaving(true)
    setNotice(null)
    const savedDate = date
    try {
      const saved = await saveDailyRevenue(supabase, { date: savedDate, amount })
      setRows(prev => {
        const others = prev.filter(r => r.sale_date !== saved.sale_date)
        return monthOf(saved.sale_date) === viewMonth
          ? [...others, saved].sort((a, b) => a.sale_date.localeCompare(b.sale_date))
          : prev
      })
      setDirty(false)
      flash('success', `${selectedRow ? 'Đã cập nhật' : 'Đã lưu'} ${formatVnd(saved.total_amount)} đ cho ngày ${formatDayVn(saved.sale_date)}.`)
    } catch (err) {
      flash('error', friendlyRevenueError(err))
      if (/duplicate key|sales_tickets_sale_date_key/i.test(String(err?.message))) loadMonth(viewMonth)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    setDeleting(true)
    try {
      await deleteDailyRevenue(supabase, date)
      setRows(prev => prev.filter(r => r.sale_date !== date))
      setConfirmDelete(false)
      flash('success', `Đã xóa doanh thu ngày ${formatDayVn(date)}.`)
    } catch (err) {
      setConfirmDelete(false)
      flash('error', friendlyRevenueError(err))
    } finally {
      setDeleting(false)
    }
  }

  const passedDays = calendar.days.filter(d => d.status !== 'future').length

  return (
    <div className="flex flex-col gap-4">
      {/* Title row */}
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="hidden sm:block">
          <h1 className="text-2xl font-bold text-slate-900">Doanh thu S1A</h1>
          <p className="text-sm text-slate-500">Mỗi ngày ghi một số tổng doanh thu bán lẻ.</p>
        </div>
        <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto">
          <button type="button" onClick={() => onOpen('ledger')} className="hk-btn-secondary justify-center px-2 text-[13px] sm:px-3 sm:text-sm">
            <FileText size={16} className="shrink-0" /> Sổ &amp; in
          </button>
          <button type="button" onClick={() => onOpen('closeBook')} className="hk-btn-secondary justify-center px-2 text-[13px] sm:px-3 sm:text-sm">
            <Lock size={16} /> Chốt sổ
          </button>
          <button type="button" onClick={() => onOpen('importHistory')} className="hk-btn-secondary justify-center px-2 text-[13px] sm:px-3 sm:text-sm">
            <Upload size={16} /> Nhập sổ cũ
          </button>
        </div>
      </div>

      {/* Entry card */}
      <form onSubmit={handleSave} className="rounded-xl border border-slate-200 bg-white p-4 shadow-card sm:p-5" aria-label="Ghi doanh thu">
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Ngày trước" onClick={() => selectDate(shiftDate(date, -1))} className="hk-icon-btn">
            <ChevronLeft size={20} />
          </button>
          <label className="relative flex h-11 flex-1 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-slate-50 px-3 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
            <span className="text-base font-semibold tabular-nums text-slate-900">{formatDayVn(date)}</span>
            <CalendarDays size={16} className="ml-2 text-slate-400" aria-hidden="true" />
            {/* Native picker kept for the phone's own calendar UI; the visible text is always dd/mm/yyyy. */}
            <input
              type="date"
              aria-label="Chọn ngày ghi doanh thu"
              value={date}
              max="2099-12-31"
              onChange={e => e.target.value && selectDate(e.target.value)}
              onClick={e => e.currentTarget.showPicker?.()}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </label>
          <button type="button" aria-label="Ngày sau" onClick={() => selectDate(shiftDate(date, 1))} className="hk-icon-btn">
            <ChevronRight size={20} />
          </button>
        </div>

        <div className="mt-2 flex min-h-[24px] flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-slate-500">
            {weekdayVn(date)}
            {date === today ? ' · Hôm nay' : ''}
          </span>
          {date !== today && (
            <button type="button" onClick={() => selectDate(today)} className="font-semibold text-brand-600 hover:underline">
              Về hôm nay
            </button>
          )}
        </div>

        <div className="mt-3" aria-live="polite">
          {!dayReady && loadState !== 'error' && (
            <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={14} className="animate-spin" /> Đang kiểm tra ngày này…</p>
          )}
          {dayReady && closed && (
            <p className="flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">
              <Lock size={14} /> Tháng này đã chốt sổ. Chỉ xem, không sửa được.
            </p>
          )}
          {dayReady && !closed && selectedRow && (
            <p className="text-sm text-slate-700">
              Đã ghi <strong className="text-emerald-700">{formatVnd(selectedRow.total_amount)} đ</strong>. Sửa số bên dưới rồi bấm Cập nhật.
            </p>
          )}
          {dayReady && !closed && !selectedRow && (
            <p className="text-sm text-amber-700">Ngày này chưa có doanh thu.</p>
          )}
        </div>

        <label className="mt-3 block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Tổng doanh thu trong ngày</span>
          <div className="relative">
            <input
              ref={amountRef}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="0"
              disabled={!dayReady || closed}
              value={formatVndInputDisplay(amountRaw)}
              onChange={e => { setAmountRaw(e.target.value.replace(/\D/g, '').slice(0, 13)); setDirty(true) }}
              className="h-14 w-full rounded-lg border border-slate-300 bg-white pl-4 pr-10 text-right text-2xl font-bold tabular-nums text-slate-900 placeholder:text-slate-300 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100 disabled:text-slate-500"
            />
            <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-lg font-semibold text-slate-400">đ</span>
          </div>
        </label>
        {roundsDown && !closed && (
          <p className="mt-1.5 text-sm text-slate-600">
            Ghi sổ: <strong>{formatVnd(recordedAmount)} đ</strong> (làm tròn xuống hàng nghìn)
          </p>
        )}

        <p className="mt-3 text-xs leading-relaxed text-slate-500">
          <span className="font-medium text-slate-600">Diễn giải tự động:</span> {selectedRow?.notes || buildRevenueNote(date)}
        </p>

        {notice && (
          <div
            role={notice.type === 'error' ? 'alert' : 'status'}
            className={`mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${notice.type === 'error' ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}
          >
            {notice.type === 'error' ? <AlertCircle size={16} className="mt-0.5 shrink-0" /> : <Check size={16} className="mt-0.5 shrink-0" />}
            <span>{notice.text}</span>
          </div>
        )}

        <div className="mt-4 flex items-center gap-3">
          {selectedRow && !closed && (
            <button type="button" onClick={() => setConfirmDelete(true)} className="inline-flex h-12 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-rose-600 hover:bg-rose-50">
              <Trash2 size={16} /> Xóa
            </button>
          )}
          <button
            type="submit"
            disabled={!canSave}
            className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-brand-600 px-5 text-base font-semibold text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {saving && <Loader2 size={18} className="animate-spin" />}
            {saving ? 'Đang lưu…' : selectedRow ? 'Cập nhật doanh thu' : 'Lưu doanh thu'}
          </button>
        </div>
      </form>

      {/* Month overview */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-card" aria-label="Doanh thu trong tháng">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2">
          <button type="button" aria-label="Tháng trước" onClick={() => setViewMonth(m => shiftMonth(m, -1))} className="hk-icon-btn">
            <ChevronLeft size={18} />
          </button>
          <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
            {formatMonthVn(viewMonth)}
            {monthClosed && <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600"><Lock size={11} /> Đã chốt</span>}
          </h2>
          <button type="button" aria-label="Tháng sau" onClick={() => setViewMonth(m => shiftMonth(m, 1))} className="hk-icon-btn">
            <ChevronRight size={18} />
          </button>
        </div>

        <dl className="grid grid-cols-2 gap-px border-b border-slate-100 bg-slate-100 text-center">
          <div className="bg-white px-3 py-3">
            <dt className="text-xs text-slate-500">Tổng doanh thu tháng</dt>
            <dd className="mt-0.5 text-lg font-bold tabular-nums text-emerald-700 sm:text-xl">
              {loadState === 'ready' ? `${formatVnd(calendar.total)} đ` : '—'}
            </dd>
          </div>
          <div className="bg-white px-3 py-3">
            <dt className="text-xs text-slate-500">Ngày đã ghi</dt>
            <dd className="mt-0.5 text-lg font-bold tabular-nums text-slate-900 sm:text-xl">
              {loadState === 'ready' ? `${calendar.recorded}/${passedDays || calendar.daysInMonth}` : '—'}
              {loadState === 'ready' && calendar.missing > 0 && (
                <span className="ml-1.5 align-middle text-xs font-semibold text-amber-700">thiếu {calendar.missing}</span>
              )}
            </dd>
          </div>
        </dl>

        {loadState === 'error' ? (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
            <p className="text-sm text-rose-700">Không tải được doanh thu tháng này. {loadError}</p>
            <button type="button" onClick={() => loadMonth(viewMonth)} className="hk-btn-secondary"><RotateCw size={15} /> Thử lại</button>
          </div>
        ) : (
          <div className={`p-2 sm:p-3 ${loadState === 'loading' ? 'opacity-50' : ''}`}>
            <div className="grid grid-cols-7 gap-1 pb-1 text-center text-[11px] font-semibold text-slate-400">
              {WEEK_HEADER.map(d => <div key={d}>{d}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: calendar.leadingBlanks }).map((_, i) => <div key={`b${i}`} />)}
              {calendar.days.map(cell => {
                const selected = cell.iso === date
                const tone = cell.status === 'recorded'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : cell.status === 'missing'
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-slate-100 bg-white text-slate-400'
                return (
                  <button
                    key={cell.iso}
                    type="button"
                    onClick={() => selectDate(cell.iso)}
                    aria-label={`${formatDayVn(cell.iso)}: ${cell.row ? `${formatVnd(cell.row.total_amount)} đồng` : cell.status === 'missing' ? 'chưa ghi' : 'chưa tới'}`}
                    aria-pressed={selected}
                    className={`flex h-12 flex-col items-center justify-center rounded-md border text-center leading-tight sm:h-14 ${tone} ${selected ? 'ring-2 ring-brand-500 ring-offset-1' : ''} ${cell.iso === today ? 'font-bold' : ''}`}
                  >
                    <span className="text-xs">{cell.day}</span>
                    <span className="text-[10px] font-semibold tabular-nums sm:text-xs">
                      {cell.row ? formatThousands(cell.row.total_amount) : cell.status === 'missing' ? '—' : ''}
                    </span>
                  </button>
                )
              })}
            </div>
            <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 px-1 text-[11px] text-slate-500">
              <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-300" />Đã ghi (nghìn đồng)</span>
              <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-amber-300" />Chưa ghi</span>
              <span>Chạm vào ngày để xem hoặc sửa.</span>
            </p>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => !deleting && setConfirmDelete(false)}
        onConfirm={handleDelete}
        title="Xóa doanh thu?"
        confirmLabel="Xóa doanh thu"
        variant="danger"
        loading={deleting}
      >
        <p>Xóa doanh thu ngày <strong>{formatDayVn(date)}</strong> ({selectedRow ? `${formatVnd(selectedRow.total_amount)} đ` : ''})? Không thể hoàn tác.</p>
      </ConfirmDialog>
    </div>
  )
}
