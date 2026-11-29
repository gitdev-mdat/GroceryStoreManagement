import { Lock } from 'lucide-react'
import { Link } from 'react-router-dom'

const WEEK = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
const STATUS_TEXT = {
  recorded: 'đã ghi',
  zero: 'đã ghi 0 đ',
  nonOperating: 'nghỉ bán',
  missing: 'chưa ghi',
  today: 'hôm nay, chưa ghi',
  future: 'chưa tới',
}

function Legend({ c }) {
  const items = [
    ['recorded', `Đã ghi ${c.recorded - c.zero}`],
    c.zero > 0 && ['zero', `0 đ ${c.zero}`],
    c.nonOperating > 0 && ['nonOperating', `Nghỉ bán ${c.nonOperating}`],
    ['missing', `Chưa ghi ${c.missing}`],
  ].filter(Boolean)
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
      {items.map(([status, text]) => (
        <li key={status} className="inline-flex items-center gap-1.5"><span className={`s1a-cal-dot s1a-cal-${status}`} aria-hidden="true" />{text}</li>
      ))}
    </ul>
  )
}

/**
 * Day-by-day completeness of the period, opened from the "… ngày chưa ghi"
 * indicator. A missing day links to the S1A entry screen for that day.
 */
export default function BookCompleteness({ completeness: c }) {
  return (
    <div className="flex flex-col gap-3">
      <Legend c={c} />
      <p className="text-xs leading-relaxed text-slate-500">
        Sổ chỉ có những ngày đã ghi. Ngày chưa ghi không tính là 0 đ; ngày nghỉ bán không vào sổ.
        {c.missing > 0 && ' Chạm ngày chưa ghi để ghi doanh thu.'}
      </p>
      {c.months.map(month => (
        <div key={month.ym}>
          <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            Tháng {month.ym.slice(5)}/{month.ym.slice(0, 4)}
            {month.missing > 0 && <span className="font-normal text-amber-700">· {month.missing} ngày chưa ghi</span>}
            {month.closed && <span className="inline-flex items-center gap-0.5 font-normal text-slate-500"><Lock size={11} /> Đã chốt</span>}
          </p>
          <div className="s1a-cal" role="grid" aria-label={`Tháng ${month.ym.slice(5)}/${month.ym.slice(0, 4)}`}>
            {WEEK.map(w => <span key={w} className="s1a-cal-head" aria-hidden="true">{w}</span>)}
            {Array.from({ length: month.leadingBlanks }, (_, i) => <span key={`b${i}`} aria-hidden="true" />)}
            {month.days.map(d => {
              const label = `${d.day}/${month.ym.slice(5)}: ${STATUS_TEXT[d.status]}`
              return d.status === 'missing' || d.status === 'today'
                ? <Link key={d.iso} to={`/s1a?date=${d.iso}`} className={`s1a-cal-day s1a-cal-${d.status}`} aria-label={`${label}. Ghi doanh thu`} title={label}>{d.day}</Link>
                : <span key={d.iso} className={`s1a-cal-day s1a-cal-${d.status}`} aria-label={label} title={label}>{d.day}</span>
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
