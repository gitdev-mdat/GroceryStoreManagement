import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Lock, Loader2, Check, AlertCircle, Trash2, FileText, Upload, RotateCw, Store, Ban } from 'lucide-react'
import { supabase, isSupabaseConfigured } from '../../lib/supabase'
import { useApp } from '../../context/AppContext'
import { formatVnd, formatVndInputDisplay } from '../FormatNumber'
import ConfirmDialog from '../ConfirmDialog'
import { prefetchQuery, removeQueries, setQueryData, useQuery } from '../../lib/queryCache'
import { clearDayMark, dayMarksKey, fetchDayMarks, markStoreClosed } from '../../lib/s1aRecords'
import {
  buildMonthCalendar,
  buildRevenueNote,
  buildZeroRevenueNote,
  deleteDailyRevenue,
  daysInMonth,
  formatDayVn,
  formatMonthVn,
  formatThousands,
  friendlyRevenueError,
  ledgerAmount,
  loadRevenueMonth,
  monthOf,
  revenueMonthKey,
  saveDailyRevenue,
  shiftDate,
  shiftMonth,
  shiftMonthKeepDay,
  todayIso,
  weekdayVn,
  withSavedRow,
  withoutDay,
} from '../../lib/dailyRevenue'

const WEEK_HEADER = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
// A month on screen is re-read in the background after this long (and whenever
// the app comes back to the foreground), so entries from another phone appear.
const MONTH_STALE_MS = 30_000

function marksFetcher(ym) {
  return () => {
    if (!isSupabaseConfigured()) return Promise.resolve({ available: false, byDate: new Map() })
    const [y, m] = ym.split('-').map(Number)
    return fetchDayMarks(supabase, `${ym}-01`, `${ym}-${String(daysInMonth(y, m)).padStart(2, '0')}`)
  }
}

function monthFetcher(ym) {
  return () => {
    if (!isSupabaseConfigured()) return Promise.reject(new Error('Chưa kết nối máy chủ dữ liệu.'))
    return loadRevenueMonth(supabase, ym)
  }
}

/**
 * S1A home: record a day's revenue in one step and see the whole month at a glance.
 *
 * Data: one bounded query per month (≤ 31 rows) feeds the editor, the calendar,
 * the month total and the recorded/missing counts. Rows are indexed by date
 * (Map), so switching days inside a loaded month is a lookup, not a request.
 * The calendar always shows the month of the selected day.
 */
export default function DailyRevenueHome({ onOpen }) {
  const { isPeriodClosed } = useApp()
  const today = todayIso()

  const [date, setDate] = useState(today)
  const viewMonth = monthOf(date)
  const [amountRaw, setAmountRaw] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [notice, setNotice] = useState(null) // { type, text }
  const amountRef = useRef(null)
  const dateRef = useRef(date)
  const savingRef = useRef(false)
  dateRef.current = date

  const month = useQuery(revenueMonthKey(viewMonth), monthFetcher(viewMonth), { staleMs: MONTH_STALE_MS })
  // "Nghỉ bán" marks (optional table; empty until the 11/2026 database update is run).
  const marksQuery = useQuery(dayMarksKey(viewMonth), marksFetcher(viewMonth), { staleMs: MONTH_STALE_MS })
  const marks = marksQuery.data?.byDate || null
  const marksAvailable = Boolean(marksQuery.data?.available)
  const [marking, setMarking] = useState(false)
  const [confirmZero, setConfirmZero] = useState(false)
  const monthData = month.data // { rows, byDate, conflicts } once loaded
  const loadState = monthData ? 'ready' : month.status === 'error' ? 'error' : 'loading'

  // Warm the neighbouring months once this one is on screen: the day arrows and
  // month arrows then open instantly.
  useEffect(() => {
    if (loadState !== 'ready') return
    const timer = setTimeout(() => {
      for (const ym of [shiftMonth(viewMonth, -1), shiftMonth(viewMonth, 1)]) {
        prefetchQuery(revenueMonthKey(ym), monthFetcher(ym), { staleMs: MONTH_STALE_MS })
      }
    }, 150)
    return () => clearTimeout(timer)
  }, [loadState, viewMonth])

  const selectedRow = monthData ? monthData.byDate.get(date) || null : null
  const selectedMark = !selectedRow ? marks?.get(date) || null : null
  const conflict = monthData ? monthData.conflicts.includes(date) : false
  const dayReady = loadState === 'ready'

  // Fill the field from the confirmed record whenever the day (or its stored
  // value) changes, but never overwrite what the user is typing.
  const storedAmount = selectedRow ? String(Math.round(Number(selectedRow.total_amount) || 0)) : ''
  useEffect(() => {
    if (!dayReady || dirty) return
    setAmountRaw(storedAmount)
  }, [dayReady, storedAmount, date]) // eslint-disable-line react-hooks/exhaustive-deps

  const calendar = useMemo(() => buildMonthCalendar(viewMonth, monthData?.rows || [], today, marks), [viewMonth, monthData, today, marks])
  const closed = isPeriodClosed?.(date)

  const flash = (type, text) => {
    setNotice({ type, text })
    if (type === 'success') setTimeout(() => setNotice(n => (n?.text === text ? null : n)), 3500)
  }

  const selectDate = (iso) => {
    if (iso === date) return
    if (dirty && !window.confirm('Số tiền vừa nhập chưa được lưu. Bỏ qua và chuyển ngày?')) return
    setNotice(null)
    setDirty(false)
    setDate(iso)
  }

  const amount = Number(amountRaw) || 0
  // Saved exactly as typed (whole đồng); no rounding.
  const recordedAmount = ledgerAmount(amount)
  const unchanged = selectedRow && ledgerAmount(Number(selectedRow.total_amount)) === recordedAmount && !dirty
  const canSave = dayReady && !conflict && !closed && !saving && recordedAmount > 0 && !unchanged
  const isFutureDay = date > today
  // 0 đ needs its own explicit action: an empty box is "chưa ghi", never zero.
  const canConfirmZero = dayReady && !conflict && !closed && !saving && !isFutureDay
    && (!selectedRow || Number(selectedRow.total_amount) !== 0) && !amountRaw

  const handleSave = async (event, { zero = false } = {}) => {
    event?.preventDefault?.()
    if ((zero ? !canConfirmZero : !canSave) || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setNotice(null)
    const savedDate = date
    const wasUpdate = Boolean(selectedRow)
    try {
      // The screen only changes after the database confirms the row.
      const saved = await saveDailyRevenue(supabase, zero ? { date: savedDate, amount: 0, confirmZero: true } : { date: savedDate, amount })
      setQueryData(revenueMonthKey(monthOf(saved.sale_date)), old => withSavedRow(old, saved))
      // The database drops a "nghỉ bán" mark when revenue is recorded; mirror that.
      if (marks?.has(saved.sale_date)) {
        setQueryData(dayMarksKey(monthOf(saved.sale_date)), old => {
          const byDate = new Map(old?.byDate || [])
          byDate.delete(saved.sale_date)
          return { available: old?.available ?? true, byDate }
        })
      }
      removeQueries('report:')
      if (dateRef.current === savedDate) setDirty(false)
      setConfirmZero(false)
      flash('success', Number(saved.total_amount) === 0
        ? `Đã ghi ngày ${formatDayVn(saved.sale_date)}: không phát sinh doanh thu (0 đ).`
        : `${wasUpdate ? 'Đã cập nhật' : 'Đã lưu'} ${formatVnd(saved.total_amount)} đ cho ngày ${formatDayVn(saved.sale_date)}.`)
    } catch (err) {
      // Typed amount is kept so the user can retry.
      flash('error', friendlyRevenueError(err))
      if (/duplicate key|sales_tickets_sale_date_key/i.test(String(err?.message))) month.refetch().catch(() => {})
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    setDeleting(true)
    const deletedDate = date
    try {
      await deleteDailyRevenue(supabase, deletedDate)
      setQueryData(revenueMonthKey(monthOf(deletedDate)), old => withoutDay(old, deletedDate))
      removeQueries('report:')
      setConfirmDelete(false)
      setDirty(false)
      flash('success', `Đã xóa doanh thu ngày ${formatDayVn(deletedDate)}.`)
    } catch (err) {
      setConfirmDelete(false)
      flash('error', friendlyRevenueError(err))
    } finally {
      setDeleting(false)
    }
  }

  const toggleStoreClosed = async () => {
    if (marking || !dayReady || selectedRow || closed) return
    setMarking(true)
    setNotice(null)
    const target = date
    try {
      if (selectedMark) {
        await clearDayMark(supabase, target)
        setQueryData(dayMarksKey(monthOf(target)), old => {
          const byDate = new Map(old?.byDate || [])
          byDate.delete(target)
          return { available: true, byDate }
        })
        flash('success', `Đã bỏ đánh dấu nghỉ bán ngày ${formatDayVn(target)}.`)
      } else {
        const mark = await markStoreClosed(supabase, target)
        setQueryData(dayMarksKey(monthOf(target)), old => {
          const byDate = new Map(old?.byDate || [])
          byDate.set(target, mark)
          return { available: true, byDate }
        })
        flash('success', `Đã đánh dấu ngày ${formatDayVn(target)} là ngày nghỉ bán (không ghi vào sổ S1a-HKD).`)
      }
      removeQueries('report:')
    } catch (err) {
      flash('error', /DAY_HAS_REVENUE/.test(String(err?.message))
        ? 'Ngày này đã có doanh thu nên không đánh dấu nghỉ bán được.'
        : friendlyRevenueError(err))
      marksQuery.refetch().catch(() => {})
    } finally {
      setMarking(false)
    }
  }

  const passedDays = calendar.days.filter(d => d.status !== 'future').length
  const loadError = month.error?.message || ''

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

      <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[auto_1fr] lg:items-start">
        {/* Entry card */}
        <form onSubmit={handleSave} className="rounded-xl border border-slate-200 bg-white p-4 shadow-card sm:p-5 lg:col-start-1 lg:row-start-1" aria-label="Ghi doanh thu">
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

          {/* Fixed-height status line: no layout jump between days. */}
          <div className="mt-3 min-h-[40px]" aria-live="polite">
            {loadState === 'loading' && (
              <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={14} className="animate-spin" /> Đang tải doanh thu {formatMonthVn(viewMonth).toLowerCase()}…</p>
            )}
            {loadState === 'error' && (
              <p className="flex flex-wrap items-center gap-2 text-sm text-rose-700">
                <AlertCircle size={14} /> Chưa tải được số liệu nên chưa biết ngày này đã ghi hay chưa.
                <button type="button" onClick={() => month.refetch().catch(() => {})} className="font-semibold underline">Thử lại</button>
              </p>
            )}
            {dayReady && conflict && (
              <p className="flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
                <AlertCircle size={14} className="mt-0.5 shrink-0" /> Ngày này có nhiều hơn một dòng doanh thu. Cần xử lý trong cơ sở dữ liệu trước khi sửa.
              </p>
            )}
            {dayReady && !conflict && closed && (
              <p className="flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">
                <Lock size={14} /> Tháng này đã chốt sổ. Chỉ xem, không sửa được.
              </p>
            )}
            {dayReady && !conflict && !closed && selectedRow && Number(selectedRow.total_amount) > 0 && (
              <p className="text-sm text-slate-700">
                Đã ghi <strong className="text-emerald-700">{formatVnd(selectedRow.total_amount)} đ</strong>. Sửa số bên dưới rồi bấm Cập nhật.
              </p>
            )}
            {dayReady && !conflict && !closed && selectedRow && Number(selectedRow.total_amount) === 0 && (
              <p className="text-sm text-sky-800">Đã xác nhận ngày này <strong>không bán được (0 đ)</strong>. Có doanh thu thì nhập số rồi bấm Cập nhật.</p>
            )}
            {dayReady && !conflict && !closed && !selectedRow && selectedMark && (
              <p className="flex items-center gap-2 text-sm text-slate-700"><Store size={14} /> Ngày nghỉ bán, không ghi vào sổ.</p>
            )}
            {dayReady && !conflict && !closed && !selectedRow && !selectedMark && (
              <p className="text-sm text-amber-700">{isFutureDay ? 'Ngày này chưa tới.' : 'Ngày này chưa ghi doanh thu.'}</p>
            )}
          </div>

          <label className="mt-2 block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Tổng doanh thu trong ngày</span>
            <div className="relative">
              <input
                ref={amountRef}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder={dayReady ? '0' : ''}
                disabled={!dayReady || closed || conflict}
                value={formatVndInputDisplay(amountRaw)}
                onChange={e => { setAmountRaw(e.target.value.replace(/\D/g, '').slice(0, 13)); setDirty(true) }}
                className={`h-14 w-full rounded-lg border border-slate-300 bg-white pl-4 pr-10 text-right text-2xl font-bold tabular-nums text-slate-900 placeholder:text-slate-300 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100 disabled:text-slate-500 ${loadState === 'loading' ? 'animate-pulse' : ''}`}
              />
              <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-lg font-semibold text-slate-400">đ</span>
            </div>
          </label>
          {/* Less common outcomes of a day, kept small under the main field. */}
          {dayReady && !conflict && !closed && !isFutureDay && (!selectedRow || Number(selectedRow.total_amount) === 0) && (
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {canConfirmZero && !selectedMark && (
                <button type="button" onClick={() => setConfirmZero(true)} className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900 hover:underline">
                  <Ban size={14} /> Không bán được (0 đ)
                </button>
              )}
              {marksAvailable && !selectedRow && (
                <button type="button" onClick={toggleStoreClosed} disabled={marking} className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900 hover:underline disabled:opacity-50">
                  {marking ? <Loader2 size={14} className="animate-spin" /> : <Store size={14} />} {selectedMark ? 'Bỏ đánh dấu nghỉ bán' : 'Nghỉ bán'}
                </button>
              )}
            </div>
          )}

          <p className="mt-3 text-xs leading-relaxed text-slate-500">
            <span className="font-medium text-slate-600">Diễn giải tự động:</span> {selectedRow?.notes || (amountRaw === '' && confirmZero ? buildZeroRevenueNote(date) : buildRevenueNote(date))}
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
            {selectedRow && !closed && !conflict && (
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

        {/* Wide screens: the days still to enter, one click away (same month data). */}
        {dayReady && (
          <section className="hidden rounded-xl border border-slate-200 bg-white p-4 shadow-card lg:col-start-1 lg:row-start-2 lg:block" aria-label="Ngày chưa ghi">
            <h2 className="text-sm font-semibold text-slate-900">
              {calendar.missing > 0 ? `Còn ${calendar.missing} ngày chưa ghi trong ${formatMonthVn(viewMonth).toLowerCase()}` : `Đã ghi đủ các ngày đã qua của ${formatMonthVn(viewMonth).toLowerCase()}`}
            </h2>
            {calendar.missing > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {calendar.days.filter(d => d.status === 'missing').map(d => (
                  <button
                    key={d.iso}
                    type="button"
                    onClick={() => selectDate(d.iso)}
                    aria-pressed={d.iso === date}
                    className={`h-9 rounded-lg border px-3 text-sm font-semibold tabular-nums ${d.iso === date ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'}`}
                  >
                    {formatDayVn(d.iso).slice(0, 5)}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Month overview: always the month of the selected day. */}
        <section className="rounded-xl border border-slate-200 bg-white shadow-card lg:col-start-2 lg:row-span-2 lg:row-start-1" aria-label="Doanh thu trong tháng">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2">
            <button type="button" aria-label="Tháng trước" onClick={() => selectDate(shiftMonthKeepDay(date, -1))} className="hk-icon-btn">
              <ChevronLeft size={18} />
            </button>
            <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
              {formatMonthVn(viewMonth)}
              {isPeriodClosed?.(`${viewMonth}-01`) && <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600"><Lock size={11} /> Đã chốt</span>}
              {month.isFetching && dayReady && <Loader2 size={13} className="animate-spin text-slate-400" aria-label="Đang cập nhật" />}
            </h2>
            <button type="button" aria-label="Tháng sau" onClick={() => selectDate(shiftMonthKeepDay(date, 1))} className="hk-icon-btn">
              <ChevronRight size={18} />
            </button>
          </div>

          <dl className="grid grid-cols-2 gap-px border-b border-slate-100 bg-slate-100 text-center">
            <div className="bg-white px-3 py-3">
              <dt className="text-xs text-slate-500">Tổng doanh thu tháng</dt>
              <dd className="mt-0.5 text-lg font-bold tabular-nums text-emerald-700 sm:text-xl">
                {dayReady ? `${formatVnd(calendar.total)} đ` : '—'}
              </dd>
            </div>
            <div className="bg-white px-3 py-3">
              <dt className="text-xs text-slate-500">Ngày đã ghi</dt>
              <dd className="mt-0.5 text-lg font-bold tabular-nums text-slate-900 sm:text-xl">
                {dayReady ? `${calendar.recorded + calendar.nonOperating}/${passedDays || calendar.daysInMonth}` : '—'}
                {dayReady && calendar.missing > 0 && (
                  <span className="ml-1.5 align-middle text-xs font-semibold text-amber-700">thiếu {calendar.missing}</span>
                )}
              </dd>
            </div>
          </dl>

          {loadState === 'error' ? (
            <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
              <p className="text-sm text-rose-700">Không tải được doanh thu tháng này. {loadError}</p>
              <button type="button" onClick={() => month.refetch().catch(() => {})} className="hk-btn-secondary"><RotateCw size={15} /> Thử lại</button>
            </div>
          ) : (
            <div className="p-2 sm:p-3">
              <div className="grid grid-cols-7 gap-1 pb-1 text-center text-[11px] font-semibold text-slate-400">
                {WEEK_HEADER.map(d => <div key={d}>{d}</div>)}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {Array.from({ length: calendar.leadingBlanks }).map((_, i) => <div key={`b${i}`} />)}
                {calendar.days.map(cell => {
                  const selected = cell.iso === date
                  const tone = !dayReady
                    ? 'border-slate-100 bg-slate-50 text-slate-400'
                    : cell.status === 'recorded'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : cell.status === 'zero'
                        ? 'border-sky-200 bg-sky-50 text-sky-900'
                        : cell.status === 'nonOperating'
                          ? 'border-slate-200 bg-slate-100 text-slate-500'
                          : cell.status === 'missing'
                            ? 'border-amber-200 bg-amber-50 text-amber-900'
                            : 'border-slate-100 bg-white text-slate-400'
                  const state = !dayReady ? 'đang tải'
                    : cell.status === 'zero' ? 'không bán được, 0 đồng'
                      : cell.row ? `${formatVnd(cell.row.total_amount)} đồng`
                        : cell.status === 'nonOperating' ? 'nghỉ bán'
                          : cell.status === 'missing' ? 'chưa ghi' : 'chưa tới'
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      onClick={() => selectDate(cell.iso)}
                      aria-label={`${formatDayVn(cell.iso)}: ${state}`}
                      aria-pressed={selected}
                      className={`flex h-12 flex-col items-center justify-center rounded-md border text-center leading-tight sm:h-14 ${tone} ${selected ? 'ring-2 ring-brand-500 ring-offset-1' : ''} ${cell.iso === today ? 'font-bold' : ''}`}
                    >
                      <span className="text-xs">{cell.day}</span>
                      <span className="text-[10px] font-semibold tabular-nums sm:text-xs">
                        {dayReady ? (cell.row ? formatThousands(cell.row.total_amount) : cell.status === 'nonOperating' ? 'Nghỉ' : cell.status === 'missing' ? '—' : '') : ''}
                      </span>
                    </button>
                  )
                })}
              </div>
              <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 px-1 text-[11px] text-slate-500">
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-300" />Đã ghi (nghìn đồng)</span>
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-sky-300" />0 đ</span>
                {marksAvailable && <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-slate-300" />Nghỉ bán</span>}
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-amber-300" />Chưa ghi</span>
              </p>
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={confirmZero}
        onClose={() => !saving && setConfirmZero(false)}
        onConfirm={() => handleSave(null, { zero: true })}
        title="Ghi 0 đ cho ngày này?"
        confirmLabel="Ghi 0 đ"
        loading={saving}
      >
        <p>Xác nhận ngày <strong>{formatDayVn(date)}</strong> cửa hàng có mở nhưng <strong>không bán được</strong>. Sổ sẽ ghi 0 đ, khác với ngày chưa ghi.</p>
      </ConfirmDialog>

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
