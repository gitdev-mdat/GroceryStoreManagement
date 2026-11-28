import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, Circle, FileSpreadsheet, FileText, History, Loader2, RotateCw, Scale, Archive } from 'lucide-react'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { useQuery, setQueryData } from '../lib/queryCache'
import { formatVnd } from '../components/FormatNumber'
import RevenueThresholdBar from '../components/RevenueThresholdBar'
import { formatDayVn, todayIso } from '../lib/dailyRevenue'
import {
  FILING_STATUSES, fetchDayMarks, fetchRevenueHistory, fetchTaxFiling, fetchYearRevenue,
  revenueYearKey, saveTaxFiling, summarizeYear, taxFilingKey,
} from '../lib/s1aRecords'
import { LEGAL_REVIEW_DATE, policyForYear, refLabel, revenueNoticeDeadline, thresholdCrossing, thresholdMilestone, thresholdState } from '../lib/taxPolicy'
import { buildXlsx, downloadBytes, XLSX_STYLE as S } from '../lib/xlsx'
import { readLegacyPurchaseArchive } from '../data/constants'

const MONTH_SHORT = ['Th1', 'Th2', 'Th3', 'Th4', 'Th5', 'Th6', 'Th7', 'Th8', 'Th9', 'Th10', 'Th11', 'Th12']

function daysBetween(fromIso, toIso) {
  const [a, b] = [fromIso, toIso].map(s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) })
  return Math.round((b - a) / 86_400_000)
}

/** Tax year to prepare by default: last year until its notice deadline has passed. */
function defaultYear(today) {
  const y = Number(today.slice(0, 4))
  const lastYearDeadline = revenueNoticeDeadline(y - 1)
  return lastYearDeadline && today <= lastYearDeadline ? y - 1 : y
}

function Section({ title, icon: Icon, children, tone = 'default', action }) {
  const border = tone === 'danger' ? 'border-rose-200' : tone === 'warn' ? 'border-amber-200' : 'border-slate-200'
  return (
    <section className={`rounded-xl border ${border} bg-white p-4 shadow-card sm:p-5`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">{Icon && <Icon size={18} className="text-slate-500" />}{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

function FilingStatus({ year, deadline }) {
  const filing = useQuery(taxFilingKey(year), () => fetchTaxFiling(supabase, year), { staleMs: 60_000 })
  const current = filing.data?.filing
  const [status, setStatus] = useState('not_prepared')
  const [submittedOn, setSubmittedOn] = useState('')
  const [reference, setReference] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)

  useEffect(() => {
    setStatus(current?.status || 'not_prepared')
    setSubmittedOn(current?.submitted_on || '')
    setReference(current?.reference || '')
  }, [current?.status, current?.submitted_on, current?.reference, year])

  if (filing.status === 'loading' || filing.status === 'idle') {
    return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={14} className="animate-spin" /> Đang tải…</p>
  }
  if (filing.data && !filing.data.available) {
    return <p className="text-sm text-slate-500">Lưu trạng thái nộp sẽ dùng được sau khi chạy bản cập nhật cơ sở dữ liệu 11/2026.</p>
  }
  if (filing.status === 'error') {
    return <p className="text-sm text-rose-700">Không tải được trạng thái. <button type="button" className="underline" onClick={() => filing.refetch().catch(() => {})}>Thử lại</button></p>
  }

  const dirty = status !== (current?.status || 'not_prepared') || submittedOn !== (current?.submitted_on || '') || reference !== (current?.reference || '')
  const needsDate = status === 'submitted'

  const save = async () => {
    setSaving(true)
    setMessage(null)
    try {
      const saved = await saveTaxFiling(supabase, { year, status, submittedOn: submittedOn || null, reference })
      setQueryData(taxFilingKey(year), { available: true, filing: saved })
      setMessage({ ok: true, text: 'Đã lưu trạng thái.' })
    } catch (err) {
      setMessage({ ok: false, text: err?.message || 'Không lưu được.' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="radiogroup" aria-label="Trạng thái thông báo doanh thu">
        {FILING_STATUSES.map(item => (
          <button
            key={item.value}
            type="button"
            role="radio"
            aria-checked={status === item.value}
            onClick={() => setStatus(item.value)}
            className={`min-h-10 rounded-lg border px-2 text-sm font-semibold ${status === item.value ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {(status === 'submitted' || status === 'needs_supplement') && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-sm text-slate-600">Ngày nộp{needsDate ? ' (bắt buộc)' : ''}
            <input type="date" value={submittedOn} max={todayIso()} onChange={e => setSubmittedOn(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-2" />
          </label>
          <label className="text-sm text-slate-600">Mã giao dịch / số tiếp nhận (nếu có)
            <input type="text" value={reference} maxLength={80} onChange={e => setReference(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-2" />
          </label>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={!dirty || saving || (needsDate && !submittedOn)} className="hk-btn-secondary px-4 text-sm disabled:opacity-50">
          {saving && <Loader2 size={14} className="animate-spin" />} Lưu trạng thái
        </button>
        {message && <span className={`text-sm ${message.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{message.text}</span>}
        {current?.updated_at && !message && <span className="text-xs text-slate-400">Cập nhật {formatDayVn(current.updated_at.slice(0, 10))}</span>}
      </div>
      <p className="text-xs text-slate-500">Ứng dụng chỉ ghi lại trạng thái do bạn chọn; không tự nộp hay gửi gì cho cơ quan thuế. Hạn: {formatDayVn(deadline)}.</p>
    </div>
  )
}

function exportPreparationSummary({ year, summary, policy, deadline }) {
  const t = (v, s) => ({ v, s })
  const rows = [
    [t(`BẢNG TỔNG HỢP DOANH THU NĂM ${year} — ĐỂ CHUẨN BỊ THÔNG BÁO DOANH THU`, S.title)],
    [t('Tài liệu tham khảo nội bộ do Hải Kiều lập. Không phải tờ khai và không thay thế Mẫu 01/TKN-CNKD.', S.italicCenter)],
    [],
    [t('Tháng', S.headCell), t('Số ngày đã ghi', S.headCell), t('Doanh thu (đồng)', S.headCell)],
    ...summary.months.map(m => [t(`Tháng ${m.month}`, S.cellCenter), t(m.recorded, S.cellMoney), t(m.total, S.cellMoney)]),
    [t('Cả năm', S.totalLabel), t(summary.recorded, S.totalMoney), t(summary.total, S.totalMoney)],
    [],
    [t('Ngày chưa ghi (tính đến ngày lập)'), null, t(summary.missing, S.right)],
    [t('Ngày ghi 0 đ (không bán được)'), null, t(summary.zero, S.right)],
    [t('Ngày nghỉ bán'), null, t(summary.nonOperating, S.right)],
    [t(`Ngưỡng doanh thu năm ${year}`), null, t(policy?.annualRevenueThreshold ?? '', S.right)],
    [t('Hạn thông báo doanh thu (Mẫu 01/TKN-CNKD)'), null, t(deadline ? formatDayVn(deadline) : '', S.right)],
    [t(`Lập ngày ${formatDayVn(todayIso())}. Chỉ gồm doanh thu đã ghi trong Hải Kiều; cần cộng các nguồn doanh thu khác nếu có.`, S.italicCenter)],
  ]
  const bytes = buildXlsx({ sheetName: `Doanh thu ${year}`, rows, cols: [36, 18, 24], merges: ['A1:C1', 'A2:C2', `A${rows.length}:C${rows.length}`] })
  downloadBytes(bytes, `Tong-hop-doanh-thu-${year}.xlsx`)
}

function LegacyArchive() {
  const archive = useMemo(() => {
    try { return readLegacyPurchaseArchive() } catch { return { monthly: [], daily: [] } }
  }, [])
  const count = archive.monthly.length + archive.daily.length
  if (!count) return <p className="text-sm text-slate-500">Máy này không còn dữ liệu Bảng kê / Tổng hợp mua vào (S2A cũ).</p>
  const download = () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ exportedAt: new Date().toISOString(), source: 'Bảng kê mua vào (S2A cũ) — chỉ đọc', ...archive }, null, 2))
    downloadBytes(bytes, `bang-ke-mua-vao-cu-${todayIso()}.json`, 'application/json')
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-slate-600">Máy này còn {count} dòng Bảng kê mua vào (S2A cũ) lưu trong trình duyệt. Dữ liệu được giữ nguyên.</p>
      <button type="button" onClick={download} className="hk-btn-secondary px-3 text-sm"><Archive size={15} /> Tải bản lưu (JSON)</button>
    </div>
  )
}

const ACTION_LABEL = { insert: 'Ghi mới', update: 'Sửa', delete: 'Xóa', close_period: 'Chốt sổ', reopen_period: 'Mở lại sổ' }

function RevenueHistory({ year }) {
  const history = useQuery(`report:history:${year}`, () => fetchRevenueHistory(supabase, { from: `${year}-01-01`, to: `${year}-12-31`, limit: 30 }), { staleMs: 60_000 })
  if (history.status !== 'success') return <p className="text-sm text-slate-500">{history.status === 'error' ? 'Không tải được lịch sử.' : 'Đang tải…'}</p>
  if (!history.data.available) return <p className="text-sm text-slate-500">Lịch sử sửa doanh thu được ghi tự động sau khi chạy bản cập nhật cơ sở dữ liệu 11/2026.</p>
  if (!history.data.rows.length) return <p className="text-sm text-slate-500">Chưa có thay đổi nào được ghi lại.</p>
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {history.data.rows.map(row => (
        <li key={row.id} className="flex flex-wrap justify-between gap-x-3 py-1.5">
          <span className="text-slate-700">
            <strong>{ACTION_LABEL[row.action] || row.action}</strong> {row.sale_date ? formatDayVn(row.sale_date) : ''}
            {row.action === 'update' && <> · {formatVnd(row.old_amount)} → {formatVnd(row.new_amount)} đ</>}
            {(row.action === 'insert') && <> · {formatVnd(row.new_amount)} đ</>}
            {row.action === 'delete' && <> · {formatVnd(row.old_amount)} đ</>}
            {row.reason && <span className="text-slate-500"> · {row.reason}</span>}
          </span>
          <span className="text-xs text-slate-400">{new Date(row.changed_at).toLocaleString('vi-VN')}</span>
        </li>
      ))}
    </ul>
  )
}

/**
 * "Thuế năm": everything the household needs once a year for S1a-HKD, in plain
 * words: annual revenue vs the legal threshold, data completeness, the revenue
 * notice deadline, an exportable book and a preparation checklist.
 */
export default function ThueNam() {
  const today = todayIso()
  const [year, setYear] = useState(() => defaultYear(today))
  const policy = policyForYear(year)
  const configured = isSupabaseConfigured()

  const revenue = useQuery(revenueYearKey(year), () => fetchYearRevenue(supabase, year), { staleMs: 30_000, enabled: configured })
  const marks = useQuery(`s1a-marks:${year}-01-01:${year}-12-31`, () => fetchDayMarks(supabase, `${year}-01-01`, `${year}-12-31`), { staleMs: 60_000, enabled: configured })

  const summary = useMemo(
    () => (revenue.data ? summarizeYear(year, revenue.data, { today, marks: marks.data?.byDate }) : null),
    [revenue.data, marks.data, year, today],
  )
  const state = summary ? thresholdState(summary.total, policy) : null
  const milestone = summary ? thresholdMilestone(summary.total, policy) : 0
  const crossing = summary && state === 'exceeded' ? thresholdCrossing(revenue.data, year, policy) : null
  const deadline = revenueNoticeDeadline(year, policy)
  const daysLeft = deadline ? daysBetween(today, deadline) : null
  const yearOver = today > `${year}-12-31`
  const maxMonth = summary ? Math.max(1, ...summary.months.map(m => m.total)) : 1

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 pb-10 sm:pt-2">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="hidden text-2xl font-bold text-slate-900 sm:block">Thuế năm</h1>
          <p className="text-sm text-slate-500">Doanh thu năm, ngưỡng, hạn thông báo và sổ S1a-HKD.</p>
        </div>
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-card">
          <button type="button" className="hk-icon-btn" aria-label="Năm trước" onClick={() => setYear(y => y - 1)}><ChevronLeft size={18} /></button>
          <span className="min-w-[88px] text-center text-base font-bold tabular-nums text-slate-900">Năm {year}</span>
          <button type="button" className="hk-icon-btn" aria-label="Năm sau" onClick={() => setYear(y => y + 1)} disabled={year >= Number(today.slice(0, 4))}><ChevronRight size={18} /></button>
        </div>
      </div>

      {!policy && (
        <Section title="Chưa có quy định áp dụng" icon={Scale}>
          <p className="text-sm text-slate-600">Năm {year} trở về trước áp dụng chế độ thuế cũ (thuế khoán). Ứng dụng chỉ hỗ trợ từ năm 2026. Bạn vẫn xem và xuất được sổ S1a-HKD của năm này.</p>
        </Section>
      )}

      {/* Revenue vs threshold */}
      <Section
        title="Doanh thu năm"
        icon={Scale}
        tone={state === 'exceeded' ? 'danger' : milestone >= 80 ? 'warn' : 'default'}
        action={revenue.isFetching && summary ? <Loader2 size={14} className="animate-spin text-slate-400" aria-label="Đang cập nhật" /> : null}
      >
        {revenue.status === 'error' && !summary && (
          <p className="text-sm text-rose-700">Không tải được doanh thu năm. <button type="button" className="underline" onClick={() => revenue.refetch().catch(() => {})}><RotateCw size={13} className="inline" /> Thử lại</button></p>
        )}
        {!summary && revenue.status !== 'error' && <div className="h-24 animate-pulse rounded-lg bg-slate-50" aria-label="Đang tải" />}
        {summary && (
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div>
              <p className="text-3xl font-bold tabular-nums tracking-tight text-emerald-700">{formatVnd(summary.total)} đ</p>
              <p className="mt-1 text-sm text-slate-500">
                Đã ghi {summary.recorded} ngày{summary.zero ? ` (${summary.zero} ngày 0 đ)` : ''}
                {summary.nonOperating ? ` · ${summary.nonOperating} ngày nghỉ` : ''}
                {summary.lastDate ? ` · mới nhất ${formatDayVn(summary.lastDate)}` : ''}
              </p>
              <div className="mt-3"><RevenueThresholdBar total={summary.total} policy={policy} /></div>
              {summary.missing > 0 ? (
                <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                  <span>Còn <strong>{summary.missing}</strong> ngày {yearOver ? 'trong năm' : 'đã qua'} chưa ghi doanh thu, nên số năm có thể chưa đủ. <Link to="/s1a" className="font-semibold underline">Ghi bổ sung</Link></span>
                </p>
              ) : (
                <p className="mt-3 flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 size={15} /> Đã ghi đủ các ngày {yearOver ? 'trong năm' : 'tới hôm nay'}.</p>
              )}
              <p className="mt-2 text-xs text-slate-500">Chỉ gồm doanh thu đã ghi trong Hải Kiều. Doanh thu từ nguồn khác (chuyển khoản, QR, địa điểm khác) phải được ghi vào đây hoặc cộng thêm khi kê khai.</p>
            </div>
            <div aria-label="Doanh thu theo tháng">
              <div className="flex h-28 items-end gap-1">
                {summary.months.map(m => (
                  <div key={m.month} className="flex h-full flex-1 flex-col justify-end" title={`Tháng ${m.month}: ${formatVnd(m.total)} đ, ${m.recorded} ngày`}>
                    <div className="rounded-t bg-emerald-400" style={{ height: `${m.total ? Math.max(3, (m.total / maxMonth) * 100) : 0}%` }} />
                  </div>
                ))}
              </div>
              <div className="mt-1 flex gap-1 text-center text-[10px] text-slate-400">
                {MONTH_SHORT.map(label => <span key={label} className="flex-1">{label.replace('Th', '')}</span>)}
              </div>
            </div>
          </div>
        )}
        {summary && milestone >= 80 && state !== 'exceeded' && (
          <p className="mt-3 text-sm text-amber-800">Doanh thu đã đạt {milestone}% ngưỡng. Nếu vượt ngưỡng, hộ phải kê khai thuế và dùng hóa đơn điện tử (xem dưới). Luôn ghi đúng doanh thu thực tế.</p>
        )}
      </Section>

      {/* Threshold exceeded: what changes (never automatic) */}
      {state === 'exceeded' && policy && (
        <Section title="Doanh thu đã vượt ngưỡng áp dụng" icon={AlertTriangle} tone="danger">
          <p className="text-sm font-medium text-rose-800">Vui lòng kiểm tra nghĩa vụ thuế, hóa đơn điện tử và chế độ sổ sách phù hợp với kế toán hoặc cơ quan thuế.</p>
          <ul className="mt-3 flex flex-col gap-2 text-sm text-slate-700">
            {crossing && <li>Vượt ngưỡng vào ngày <strong>{formatDayVn(crossing.date)}</strong> (quý {crossing.quarter}), theo số đã ghi.</li>}
            <li><strong>Thuế GTGT, TNCN:</strong> kê khai từ quý phát sinh doanh thu trên ngưỡng{crossing ? <>, dự kiến hạn nộp tờ khai quý {crossing.quarter} là <strong>{formatDayVn(crossing.declarationDeadline)}</strong></> : ''}.</li>
            <li><strong>Hóa đơn điện tử:</strong> đăng ký dùng hóa đơn điện tử có mã (hoặc từ máy tính tiền){crossing ? <> chậm nhất <strong>{formatDayVn(crossing.eInvoiceRegisterBy)}</strong></> : ' trong 30 ngày sau quý vượt ngưỡng'}.</li>
            <li><strong>Sổ sách:</strong> từ kỳ phải nộp thuế, sổ S1a-HKD không còn đủ; cần sổ S2a-HKD (nộp theo tỷ lệ trên doanh thu) hoặc nhóm sổ S2b–S2e-HKD.</li>
          </ul>
          <p className="mt-3 text-xs text-slate-500">Hải Kiều không tự đổi chế độ sổ và không sửa sổ S1a-HKD đã ghi. Các ngày hạn ở trên là ước tính từ {refLabel(policy.exceeded.declarationRef)} và {refLabel(policy.exceeded.eInvoiceRef)}; cần kế toán xác nhận.</p>
        </Section>
      )}

      {/* Annual revenue notice */}
      {policy && state !== 'exceeded' && (
        <Section title="Thông báo doanh thu năm" icon={CalendarClock}>
          <div className="mb-3 grid gap-2 sm:grid-cols-3">
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="text-xs text-slate-500">Mẫu</p>
              <p className="font-semibold text-slate-900">{policy.revenueNotice.form}</p>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="text-xs text-slate-500">Hạn thực hiện</p>
              <p className="font-semibold tabular-nums text-slate-900">{formatDayVn(deadline)}</p>
            </div>
            <div className={`rounded-lg p-3 ${daysLeft != null && daysLeft < 0 ? 'bg-rose-50' : daysLeft != null && daysLeft <= 31 ? 'bg-amber-50' : 'bg-slate-50'}`}>
              <p className="text-xs text-slate-500">Còn lại</p>
              <p className="font-semibold tabular-nums text-slate-900">{daysLeft == null ? '—' : daysLeft >= 0 ? `${daysLeft} ngày` : `Quá hạn ${-daysLeft} ngày`}</p>
            </div>
          </div>
          {!yearOver && <p className="mb-3 text-sm text-slate-600">Năm {year} chưa kết thúc. Thông báo doanh thu thực tế cả năm sau ngày 31/12/{year}.</p>}
          {configured && <FilingStatus year={year} deadline={deadline} />}
          <p className="mt-2 text-xs text-slate-500">Áp dụng cho hộ đang kinh doanh có doanh thu năm không vượt ngưỡng. Hộ mới ra kinh doanh trong năm có thể có hạn khác (NĐ 68/2026, Điều 9).</p>
        </Section>
      )}

      {/* Checklist + exports */}
      <Section title="Chuẩn bị hồ sơ" icon={FileText}>
        <ol className="flex flex-col gap-2 text-sm">
          {[
            { done: summary && summary.missing === 0, text: 'Ghi đủ doanh thu từng ngày (ngày không bán ghi 0 đ, ngày nghỉ đánh dấu nghỉ bán).' },
            { done: null, text: 'Cộng doanh thu từ nguồn khác nếu có: chuyển khoản, QR, địa điểm kinh doanh khác. Không tính tiền vốn góp hay tiền gửi không phải bán hàng.' },
            { done: null, text: 'In hoặc lưu PDF sổ S1a-HKD cả năm, người đại diện ký và ghi rõ họ tên.' },
            { done: null, text: 'Kiểm tra tài khoản ngân hàng / ví điện tử dùng cho kinh doanh đã thông báo với cơ quan thuế (Mẫu 01/BK-STK) nếu có thay đổi.' },
            { done: null, text: `Nộp ${policy?.revenueNotice?.form || 'thông báo doanh thu'} qua eTax / eTax Mobile hoặc tại cơ quan thuế, rồi cập nhật trạng thái ở trên.` },
            { done: null, text: `Lưu sổ và chứng từ tối thiểu ${policy?.retentionYears || 5} năm.` },
          ].map((item, i) => (
            <li key={i} className="flex items-start gap-2">
              {item.done ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-600" /> : <Circle size={16} className="mt-0.5 shrink-0 text-slate-300" />}
              <span className="text-slate-700">{item.text}</span>
            </li>
          ))}
        </ol>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link to={`/s1a?view=ledger&period=year&year=${year}`} className="hk-btn-secondary px-3 text-sm"><FileText size={15} /> Sổ S1a-HKD năm {year}</Link>
          <button type="button" disabled={!summary} onClick={() => exportPreparationSummary({ year, summary, policy, deadline })} className="hk-btn-secondary px-3 text-sm disabled:opacity-50">
            <FileSpreadsheet size={15} /> Bảng tổng hợp chuẩn bị (Excel)
          </button>
        </div>
        <p className="mt-2 text-xs text-slate-500">Bảng tổng hợp chỉ để chuẩn bị, không phải tờ khai nộp cho cơ quan thuế.</p>
      </Section>

      <details className="rounded-xl border border-slate-200 bg-white p-4 shadow-card">
        <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-800"><History size={16} className="text-slate-500" /> Lịch sử sửa doanh thu năm {year}</summary>
        <div className="mt-3">{configured && <RevenueHistory year={year} />}</div>
      </details>

      <details className="rounded-xl border border-slate-200 bg-white p-4 shadow-card">
        <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-800"><Scale size={16} className="text-slate-500" /> Căn cứ pháp lý</summary>
        {policy ? (
          <ul className="mt-3 flex flex-col gap-1.5 text-sm text-slate-600">
            {policy.thresholdRefs.map(ref => <li key={ref.number + ref.article}>Ngưỡng doanh thu: <a href={ref.url} target="_blank" rel="noreferrer" className="text-brand-700 underline">{refLabel(ref)}</a></li>)}
            <li>Thông báo doanh thu, hạn 31/01: <a href={policy.revenueNotice.ref.url} target="_blank" rel="noreferrer" className="text-brand-700 underline">{refLabel(policy.revenueNotice.ref)}</a>; mẫu {policy.revenueNotice.form}: <a href={policy.revenueNotice.formRef.url} target="_blank" rel="noreferrer" className="text-brand-700 underline">{refLabel(policy.revenueNotice.formRef)}</a></li>
            <li>Sổ S1a-HKD: <a href={policy.book.ref.url} target="_blank" rel="noreferrer" className="text-brand-700 underline">{refLabel(policy.book.ref)}</a>; lưu trữ: {refLabel(policy.retentionRef)}</li>
            <li className="text-xs text-slate-400">
              {policy.verified ? `Đã đối chiếu văn bản gốc ngày ${formatDayVn(LEGAL_REVIEW_DATE)}.` : `Năm ${year} đang dùng quy định của năm ${policy.inheritedFrom}; chưa xác minh lại cho năm này.`}
              {' '}Chi tiết: docs/S1A_LEGAL_REQUIREMENTS.md.
            </li>
          </ul>
        ) : <p className="mt-3 text-sm text-slate-500">Không có quy định được cấu hình cho năm này.</p>}
      </details>

      <details className="rounded-xl border border-slate-200 bg-white p-4 shadow-card">
        <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-800"><Archive size={16} className="text-slate-500" /> Lưu trữ dữ liệu cũ</summary>
        <div className="mt-3"><LegacyArchive /></div>
      </details>
    </div>
  )
}
