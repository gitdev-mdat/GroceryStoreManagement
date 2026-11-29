import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { formatCompact } from '../../lib/reportModel'

// Single-series bar chart in plain SVG (no chart library: ~3 kB instead of
// ~100 kB). One metric at a time, so colour only names the metric and the
// card above it. Day states use shape, not only colour:
//   recorded → bar · 0 đ → flat bar · not recorded → short dashed stub ·
//   store closed → small grey dot · future → nothing.

const TONE = {
  revenue: { bar: '#10b981', active: '#047857', zero: '#059669' },
  vat: { bar: '#60a5fa', active: '#1d4ed8', zero: '#2563eb' },
}

function niceMax(v) {
  if (!(v > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(v))
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p
  return 10 * p
}

function useWidth(ref) {
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const update = () => setW(Math.round(el.getBoundingClientRect().width))
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return w
}

export function valueOf(item, metric) {
  return metric === 'vat' ? item.vat : item.revenue
}

function xLabel(item, mode, i, n, slot) {
  if (mode === 'year') return slot >= 26 ? `T${item.month}` : String(item.month)
  if (mode === 'day') return i === n - 1 || (n - 1 - i) % (slot >= 30 ? 1 : 2) === 0 ? `${item.day}` : ''
  const d = item.day
  if (slot >= 24) return String(d)
  if (slot >= 14) return d % 2 === 1 ? String(d) : ''
  // Weekly ticks (1, 8, 15, 22, 29) plus the last day when it does not crowd the 29.
  return d % 7 === 1 || (d === n && n - 29 >= 2) ? String(d) : ''
}

function TrendChart({ series, mode, metric, selectedKey, onSelect, height = 150, average = null, label }) {
  const box = useRef(null)
  const width = useWidth(box)
  const tone = TONE[metric]
  const geo = useMemo(() => {
    if (!width) return null
    const left = 30; const right = 4; const top = 10; const bottom = 18
    const innerW = width - left - right
    const innerH = height - top - bottom
    const n = series.length
    const slot = innerW / n
    const barW = Math.max(2, Math.min(slot * (mode === 'year' ? 0.56 : 0.64), mode === 'year' ? 36 : 22))
    const top0 = Math.max(0, ...series.map(s => valueOf(s, metric) || 0))
    const max = niceMax(top0)
    const y = v => top + innerH - (v / max) * innerH
    return { left, top, innerW, innerH, n, slot, barW, max, y, base: top + innerH, hasData: top0 > 0 }
  }, [width, height, series, metric, mode])

  const index = series.findIndex(s => s.key === selectedKey)
  const move = (delta) => {
    const from = index < 0 ? (delta > 0 ? -1 : series.length) : index
    let i = from + delta
    while (i >= 0 && i < series.length && series[i].future) i += delta
    if (i >= 0 && i < series.length) onSelect(series[i].key)
  }

  return (
    <div
      ref={box}
      className="relative w-full select-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
      style={{ height }}
      tabIndex={0}
      role="group"
      aria-label={`${label}. Dùng phím mũi tên để xem từng ${mode === 'year' ? 'tháng' : 'ngày'}.`}
      onKeyDown={e => {
        if (e.key === 'ArrowRight') { e.preventDefault(); move(1) }
        if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1) }
        if (e.key === 'Escape') onSelect(null)
      }}
    >
      {geo && (
        <svg width={width} height={height} className="block" aria-hidden="true">
          {[0, 0.5, 1].map(f => (
            <g key={f}>
              <line x1={geo.left} x2={width - 4} y1={geo.y(geo.max * f)} y2={geo.y(geo.max * f)} stroke={f === 0 ? '#cbd5e1' : '#eef2f7'} strokeWidth="1" />
              {f > 0 && geo.hasData && <text x={geo.left - 5} y={geo.y(geo.max * f) + 3.5} textAnchor="end" fontSize="10" fill="#94a3b8">{formatCompact(geo.max * f, { unit: false })}</text>}
            </g>
          ))}
          {series.map((s, i) => {
            const cx = geo.left + geo.slot * i + geo.slot / 2
            const x = cx - geo.barW / 2
            const v = valueOf(s, metric)
            const selected = s.key === selectedKey
            const missingRevenue = metric === 'revenue' && (mode === 'year' ? !s.future && s.revenue === null && s.missing > 0 : s.status === 'missing')
            const closed = metric === 'revenue' && mode !== 'year' && s.status === 'nonOperating'
            const zero = v === 0 && (metric === 'vat' ? false : (mode === 'year' ? s.recorded > 0 : s.status === 'zero'))
            const lbl = xLabel(s, mode, i, geo.n, geo.slot)
            return (
              <g key={s.key}>
                {selected && <rect x={geo.left + geo.slot * i} y={geo.top - 6} width={geo.slot} height={geo.innerH + 6} fill="#f1f5f9" rx="3" />}
                {v > 0 && <rect x={x} y={geo.y(v)} width={geo.barW} height={Math.max(1.5, geo.base - geo.y(v))} rx={Math.min(3, geo.barW / 2)} fill={selected ? tone.active : tone.bar} />}
                {zero && <rect x={x} y={geo.base - 2.5} width={geo.barW} height="2.5" rx="1" fill={tone.zero} />}
                {missingRevenue && <rect x={x + 0.75} y={geo.base - 12} width={Math.max(1.5, geo.barW - 1.5)} height="11" rx="1.5" fill="#fffbeb" stroke="#d97706" strokeWidth="1.2" strokeDasharray="2.5 2" />}
                {closed && <circle cx={cx} cy={geo.base - 5} r="2.5" fill="#94a3b8" />}
                {mode === 'year' && metric === 'revenue' && s.revenue !== null && s.missing > 0 && <circle cx={cx} cy={geo.y(s.revenue) - 6} r="2.5" fill="#d97706" />}
                {lbl && <text x={cx} y={height - 4} textAnchor="middle" fontSize="10" fontWeight={selected ? 700 : 400} fill={selected ? '#0f172a' : '#94a3b8'}>{lbl}</text>}
              </g>
            )
          })}
          {average > 0 && average <= geo.max && <line x1={geo.left} x2={width - 4} y1={geo.y(average)} y2={geo.y(average)} stroke="#64748b" strokeWidth="1" strokeDasharray="4 3" />}
          {/* Hit targets: whole column, wider than the bar. */}
          {series.map((s, i) => (
            <rect
              key={`hit-${s.key}`}
              x={geo.left + geo.slot * i}
              y={0}
              width={geo.slot}
              height={height}
              fill="transparent"
              style={{ cursor: s.future ? 'default' : 'pointer' }}
              onPointerEnter={e => { if (e.pointerType === 'mouse' && !s.future) onSelect(s.key) }}
              onClick={() => { if (!s.future) onSelect(s.key) }}
            />
          ))}
        </svg>
      )}
    </div>
  )
}

export default memo(TrendChart)
