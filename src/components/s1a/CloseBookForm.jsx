import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Lock, LockOpen, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react'
import { supabase, isSupabaseConfigured } from '../../lib/supabase'
import { useApp } from '../../context/AppContext'
import { formatVnd } from '../FormatNumber'
import ConfirmDialog from '../ConfirmDialog'
import { buildMonthCalendar, fetchMonthRevenue, todayIso } from '../../lib/dailyRevenue'
import { removeQueries } from '../../lib/queryCache'

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)
const pad = (n) => String(n).padStart(2, '0')

/**
 * Close an accounting month. Locking is a Hải Kiều internal control against
 * accidental edits (TT 152/2025 does not require monthly locking). Once the
 * 11/2026 database update is run, closing stores a snapshot of the month and a
 * month can be reopened with a written reason; both events stay in the history.
 */
export default function CloseBookForm() {
  const { closedPeriods, setClosedPeriods } = useApp()
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [summary, setSummary] = useState(null)
  const [summaryError, setSummaryError] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [notice, setNotice] = useState(null)
  const [reopening, setReopening] = useState(false)
  const [reopenReason, setReopenReason] = useState('')

  const ym = `${year}-${pad(month)}`
  const isClosed = closedPeriods.includes(ym)
  const isFuture = ym > todayIso().slice(0, 7)

  useEffect(() => {
    let active = true
    setSummary(null)
    setSummaryError('')
    if (!isSupabaseConfigured()) return
    fetchMonthRevenue(supabase, ym)
      .then(rows => { if (active) setSummary(buildMonthCalendar(ym, rows)) })
      .catch(err => { if (active) setSummaryError(err?.message || 'Không tải được số liệu tháng.') })
    return () => { active = false }
  }, [ym])

  const handleClose = async () => {
    setSubmitting(true)
    setNotice(null)
    try {
      if (!isSupabaseConfigured()) throw new Error('Chưa kết nối máy chủ dữ liệu.')
      const { error } = await supabase.from('closed_periods').insert([{ period_month: ym }])
      if (error && !/duplicate key|unique_period/i.test(error.message)) throw error
      setClosedPeriods([...new Set([...closedPeriods, ym])].sort())
      removeQueries('report:')
      setNotice({ type: 'success', text: `Đã chốt sổ tháng ${pad(month)}/${year}. Muốn sửa sau này phải mở lại sổ và ghi lý do.` })
    } catch (err) {
      setNotice({ type: 'error', text: `Chưa chốt được sổ: ${err?.message || 'lỗi không xác định'}` })
    } finally {
      setSubmitting(false)
      setConfirming(false)
    }
  }

  const handleReopen = async () => {
    const reason = reopenReason.trim()
    if (reason.length < 5) return
    setSubmitting(true)
    setNotice(null)
    try {
      // 1) store the reason on the row, 2) delete it: the database keeps the old
      // snapshot and the reason in the change history (migration 20261128100000).
      const { error: reasonError } = await supabase.from('closed_periods').update({ reopen_reason: reason }).eq('period_month', ym)
      if (reasonError) {
        if (/reopen_reason|PGRST204|column/i.test(`${reasonError.code} ${reasonError.message}`)) {
          throw new Error('Cần chạy bản cập nhật cơ sở dữ liệu 11/2026 trước khi mở lại sổ (để giữ lịch sử và lý do).')
        }
        throw reasonError
      }
      const { error } = await supabase.from('closed_periods').delete().eq('period_month', ym)
      if (error) throw error
      setClosedPeriods(closedPeriods.filter(p => p !== ym))
      removeQueries('report:')
      setReopenReason('')
      setNotice({ type: 'success', text: `Đã mở lại sổ tháng ${pad(month)}/${year}. Lý do và bản sổ lúc chốt đã được lưu vào lịch sử.` })
    } catch (err) {
      setNotice({ type: 'error', text: `Chưa mở lại được sổ: ${err?.message || 'lỗi không xác định'}` })
    } finally {
      setSubmitting(false)
      setReopening(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        {/* Phone header already shows "Chốt sổ". */}
        <h1 className="hidden text-2xl font-bold text-slate-900 sm:block">Chốt sổ</h1>
        <p className="text-sm text-slate-500">Khóa tháng để tránh sửa nhầm (quy định nội bộ, luật không bắt buộc).</p>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="mb-3 flex items-center justify-between">
          <button type="button" className="hk-icon-btn" aria-label="Năm trước" onClick={() => setYear(y => y - 1)}><ChevronLeft size={18} /></button>
          <span className="text-base font-semibold text-slate-900">Năm {year}</span>
          <button type="button" className="hk-icon-btn" aria-label="Năm sau" onClick={() => setYear(y => y + 1)}><ChevronRight size={18} /></button>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {MONTHS.map(m => {
            const key = `${year}-${pad(m)}`
            const closed = closedPeriods.includes(key)
            const selected = m === month
            return (
              <button
                key={m}
                type="button"
                onClick={() => { setMonth(m); setNotice(null) }}
                aria-pressed={selected}
                className={`flex h-12 flex-col items-center justify-center rounded-lg border text-sm font-semibold ${selected ? 'border-brand-600 bg-brand-600 text-white' : closed ? 'border-slate-200 bg-slate-100 text-slate-500' : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'}`}
              >
                <span>Th {m}</span>
                {closed && <Lock size={11} className={selected ? 'text-white' : 'text-slate-400'} />}
              </button>
            )
          })}
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-card">
        <h2 className="text-base font-semibold text-slate-900">Tháng {pad(month)}/{year}</h2>
        {summaryError && <p className="mt-2 text-sm text-rose-700">{summaryError}</p>}
        {!summaryError && !summary && <p className="mt-2 flex items-center gap-2 text-sm text-slate-500"><Loader2 size={14} className="animate-spin" /> Đang tải số liệu…</p>}
        {summary && (
          <dl className="mt-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-3">
            <div className="col-span-2 rounded-lg bg-slate-50 p-2 sm:col-span-1"><dt className="text-xs text-slate-500">Tổng doanh thu</dt><dd className="font-bold tabular-nums text-emerald-700">{formatVnd(summary.total)} đ</dd></div>
            <div className="rounded-lg bg-slate-50 p-2"><dt className="text-xs text-slate-500">Ngày đã ghi</dt><dd className="font-bold tabular-nums">{summary.recorded}/{summary.daysInMonth}</dd></div>
            <div className="rounded-lg bg-slate-50 p-2"><dt className="text-xs text-slate-500">Ngày chưa ghi</dt><dd className={`font-bold tabular-nums ${summary.missing ? 'text-amber-700' : ''}`}>{summary.missing}</dd></div>
          </dl>
        )}

        {notice && (
          <p role={notice.type === 'error' ? 'alert' : 'status'} className={`mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${notice.type === 'error' ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>
            {notice.type === 'error' ? <AlertTriangle size={16} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={16} className="mt-0.5 shrink-0" />}
            {notice.text}
          </p>
        )}

        {isClosed ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-100 px-3 py-3 text-sm font-medium text-slate-700">
            <span className="flex items-center gap-2"><Lock size={16} /> Đã chốt sổ</span>
            <button type="button" onClick={() => setReopening(true)} disabled={submitting} className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline">
              <LockOpen size={15} /> Mở lại để sửa
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={submitting || isFuture || !summary}
            onClick={() => setConfirming(true)}
            className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-slate-900 text-base font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            <Lock size={16} /> {isFuture ? 'Chưa thể chốt tháng chưa tới' : `Chốt sổ tháng ${pad(month)}/${year}`}
          </button>
        )}
      </section>

      <ConfirmDialog
        open={confirming}
        onClose={() => !submitting && setConfirming(false)}
        onConfirm={handleClose}
        title={`Chốt sổ tháng ${pad(month)}/${year}?`}
        confirmLabel="Chốt sổ"
        variant="warning"
        loading={submitting}
      >
        {summary && (
          <p>Tổng doanh thu <strong>{formatVnd(summary.total)} đ</strong> từ {summary.recorded} ngày.</p>
        )}
        {summary?.missing > 0 && (
          <p className="mt-2 font-medium text-amber-700">Còn {summary.missing} ngày chưa ghi doanh thu.</p>
        )}
        <p className="mt-2">Muốn sửa sau khi chốt phải mở lại sổ và ghi lý do; lịch sử thay đổi được giữ lại.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={reopening}
        onClose={() => !submitting && setReopening(false)}
        onConfirm={handleReopen}
        title={`Mở lại sổ tháng ${pad(month)}/${year}?`}
        confirmLabel="Mở lại sổ"
        variant="warning"
        loading={submitting}
        confirmDisabled={reopenReason.trim().length < 5}
      >
        <p>Chỉ mở lại khi cần sửa sai sót có chứng từ. Bản sổ lúc chốt vẫn được giữ trong lịch sử.</p>
        <label className="mt-3 block text-sm font-medium text-slate-700">
          Lý do sửa (bắt buộc)
          <textarea
            value={reopenReason}
            onChange={e => setReopenReason(e.target.value.slice(0, 300))}
            rows={2}
            placeholder="Ví dụ: ghi nhầm doanh thu ngày 12, theo bảng kê bán hàng"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"
          />
        </label>
      </ConfirmDialog>
    </div>
  )
}
