import { formatVnd } from './FormatNumber'
import { thresholdMilestone, thresholdState } from '../lib/taxPolicy'

/**
 * Compact progress of recorded annual revenue against the legal threshold of
 * the selected tax year. The 80/90 % colours are product cues, not legal limits.
 */
export default function RevenueThresholdBar({ total, policy, compact = false }) {
  if (!policy) return null
  const limit = policy.annualRevenueThreshold
  const state = thresholdState(total, policy)
  const milestone = thresholdMilestone(total, policy)
  const pct = Math.max(0, (Number(total) || 0) / limit * 100)
  const width = Math.min(100, pct)
  const bar = state === 'exceeded' ? 'bg-rose-600' : milestone >= 90 ? 'bg-amber-500' : milestone >= 80 ? 'bg-amber-400' : 'bg-emerald-500'
  const remaining = limit - (Number(total) || 0)
  const pctText = pct < 10 ? pct.toLocaleString('vi-VN', { maximumFractionDigits: 1 }) : Math.floor(pct).toLocaleString('vi-VN')

  return (
    <div>
      <div className={`flex items-baseline justify-between gap-2 ${compact ? 'text-xs' : 'text-sm'}`}>
        <span className="text-slate-600">Ngưỡng {formatVnd(limit)} đ</span>
        <span className={`font-semibold tabular-nums ${state === 'exceeded' ? 'text-rose-700' : milestone >= 80 ? 'text-amber-700' : 'text-slate-700'}`}>{pctText}%</span>
      </div>
      <div
        className={`mt-1 overflow-hidden rounded-full bg-slate-100 ${compact ? 'h-1.5' : 'h-2.5'}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(width)}
        aria-label="Doanh thu năm so với ngưỡng"
      >
        <div className={`h-full rounded-full ${bar}`} style={{ width: `${width}%` }} />
      </div>
      {!compact && (
        <p className="mt-1.5 text-sm text-slate-600">
          {state === 'exceeded'
            ? <>Đã vượt ngưỡng <strong className="tabular-nums text-rose-700">{formatVnd(-remaining)} đ</strong></>
            : state === 'reached'
              ? <>Đúng bằng ngưỡng: <strong>chưa vượt</strong> (luật tính “từ ngưỡng trở xuống”).</>
              : <>Còn <strong className="tabular-nums text-slate-800">{formatVnd(remaining)} đ</strong> trước khi vượt ngưỡng</>}
        </p>
      )}
    </div>
  )
}
