import { useState, useMemo, useEffect, useCallback, useRef, lazy, Suspense } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { formatVndExact } from '../components/FormatNumber'
import { formatDateDisplay } from '../components/FormatDate'
import { useToast } from '../components/Toast'
import { queryPriceBook, filterPriceBook, formatStoredVnd, matchesOnlyHiddenName } from '../lib/priceBook'
import { needsNameReview } from '../lib/productNameQuality'
import { isNonProductCatalogEntry } from '../lib/nonProductCatalogEntries'
import { buildPriceHistory, queryPriceHistory } from '../lib/priceHistory'
import { fetchQuery, getQueryState, removeQueries } from '../lib/queryCache'
import { canonicalNameKey, normalizeCanonicalName, normalizeProductCode, normalizeUnitDisplay, normalizeUnitKey } from '../lib/productResolver'
import { filterByExactProductIdentity } from '../lib/productIdentityGuard'
import { buildDisplayNameEdit, compareProductsByDisplayName, isMissingDisplayNameColumnError, findAmbiguousDisplayIds, getProductDisplayName, hasCustomDisplayName, isDisplayNameEditUnchanged } from '../lib/productPresentation'
import { createSupabaseProductVisibilityRepository, PRODUCT_STATUS, setProductVisibility } from '../lib/productVisibility'
import { invoiceDetailHref } from '../lib/vatSources'
import { buildVisualIndex } from '../lib/visualLookup/matcher'
import { recognizeProductImage } from '../lib/visualLookup/recognition'

const ProductPhotoScanner = lazy(() => import('../components/priceLookup/ProductPhotoScanner'))

const PAGE_SIZE = 10

// ── Inline SVG Icons (Lucide-style) ──────────────────────────────────────────
const IconPencil = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
    <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
  </svg>
)

const IconTrash = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6" />
    <path d="M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2" />
  </svg>
)

const IconRefresh = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="23 4 23 10 17 10" />
    <path d="M20.49 15a9 9 0 11-2.12-9.36L23 10" />
  </svg>
)

const IconSearch = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
)

const IconX = ({ size = 13 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
  </svg>
)

const IconChevronLeft = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="15 18 9 12 15 6" />
  </svg>
)

const IconChevronRight = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="9 18 15 12 9 6" />
  </svg>
)

const IconClose = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
  </svg>
)

const IconReceipt = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 2v20l2-2 2 2 2-2 2 2 2-2 2 2 2-2 2 2V2l-2 2-2-2-2 2-2-2-2 2-2-2-2 2-2-2Z" />
    <path d="M16 8h-6M16 12h-6M13 16h-3" />
  </svg>
)

// One quiet line under the name: SKU and selling unit, plus the original
// supplier name only when it is needed (two cards would otherwise look the
// same, or the search matched the original name rather than the visible one).
function ProductMeta({ product, showUnit = true, showOriginal = false }) {
  const parts = [product.product_code, showUnit ? product.unit : null].filter(Boolean)
  return (
    <>
      {(parts.length > 0 || product.is_non_product) && (
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-medium text-slate-500">
          {parts.length > 0 && <span className={product.product_code ? 'font-mono' : ''}>{parts.join(' · ')}</span>}
          {product.is_non_product && <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-px text-[11px] font-semibold text-amber-700">Chiết khấu, không bán</span>}
        </div>
      )}
      {showOriginal && hasCustomDisplayName(product) && (
        <div className="mt-0.5 line-clamp-2 break-words text-[11px] leading-snug text-slate-400" title={product.product_name}>Tên gốc: {product.product_name}</div>
      )}
    </>
  )
}

const IconCamera = ({ size = 19 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" /><circle cx="12" cy="13" r="3" />
  </svg>
)

const IconInfo = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" />
  </svg>
)

const IconHistory = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><path d="M12 7v5l4 2" />
  </svg>
)

const vnd = value => formatStoredVnd(value, formatVndExact)
const signedVnd = amount => `${amount > 0 ? '+' : amount < 0 ? '−' : ''}${formatVndExact(Math.abs(amount))} ₫`
const percentText = percent => `${percent > 0 ? '+' : percent < 0 ? '−' : ''}${Math.abs(percent).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`

// Change of the latest purchase versus the one before it. Hidden when there is
// nothing to compare or the price did not move.
function PriceChange({ current, previous, className = '' }) {
  if (current == null || previous == null || !previous) return null
  const amount = current - previous
  if (!amount) return null
  const up = amount > 0
  return (
    <span title={`So với lần nhập trước (${vnd(previous)})`} className={`inline-flex items-center whitespace-nowrap rounded px-1.5 py-px text-[11px] font-semibold tabular-nums ${up ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'} ${className}`}>
      {up ? '▲' : '▼'} {percentText((amount / previous) * 100)}
    </span>
  )
}

// The two numbers the owner reads at a glance.
function PriceFigures({ product, compact = false }) {
  const min = product.minimum_selling_price
  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="min-w-0 rounded-lg border border-slate-200 px-3 py-2">
        <div className="text-[11px] font-medium text-slate-500">Giá nhập mới nhất</div>
        <div className={`${compact ? 'text-sm' : 'text-base'} font-bold tabular-nums text-slate-800`}>{vnd(product.purchase_price)}</div>
        {product.latest_purchase_date && (
          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
            <span className="tabular-nums">{formatDateDisplay(product.latest_purchase_date)}</span>
            <PriceChange current={product.purchase_price} previous={product.previous_purchase_price} />
          </div>
        )}
      </div>
      <div className="min-w-0 rounded-lg border border-blue-100 bg-blue-50/70 px-3 py-2">
        <div className="text-[11px] font-medium text-[#1e3a5f]/80">Giá bán tối thiểu</div>
        <div className={`${compact ? 'text-base' : 'text-lg'} font-extrabold leading-tight tabular-nums text-[#1e3a5f]`}>
          {min != null ? vnd(min) : <span className="text-sm font-semibold text-slate-400">{product.is_non_product ? 'Không áp dụng' : 'Chưa có'}</span>}
        </div>
      </div>
    </div>
  )
}

// "Lịch sử giá" and the invoice behind the latest price. Both open on demand.
function CardActions({ product, onOpenInvoice, onOpenHistory, className = '' }) {
  const source = product.latest_purchase_source
  const records = Number(product.purchase_record_count || 0)
  const sourceLabel = source?.invoiceType && source.invoiceType !== 'VAT' ? 'Hóa đơn nguồn' : 'VAT nguồn'
  if (!records) return null
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-0 ${className}`}>
      <button type="button" onClick={() => onOpenHistory(product)} aria-label={`Lịch sử giá ${getProductDisplayName(product)}`} className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-[#1e3a5f] hover:underline">
        <IconHistory /> Lịch sử giá{records > 1 ? ` (${records})` : ''}
      </button>
      {source && (source.available ? (
        <button type="button" onClick={() => onOpenInvoice(source, source.productId)} className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#1e3a5f] hover:underline">
          <IconReceipt /> {sourceLabel}
        </button>
      ) : <span className="text-xs text-amber-700">Hóa đơn nguồn không còn</span>)}
    </div>
  )
}

// Step chart of real purchases: each price holds until the next purchase.
// Only drawn when it says something (3+ paid purchases, price moved).
function PriceStepChart({ entries }) {
  const points = entries.filter(entry => entry.paid && entry.date).slice().reverse()
  const prices = points.map(point => point.purchasePrice)
  if (points.length < 3 || new Set(prices).size < 2) return null
  const width = 320
  const height = 72
  const pad = { l: 4, r: 4, t: 8, b: 8 }
  const times = points.map(point => Date.parse(point.date))
  const t0 = times[0]
  const t1 = times[times.length - 1]
  const lo = Math.min(...prices)
  const hi = Math.max(...prices)
  const x = t => pad.l + (t1 === t0 ? 0 : ((t - t0) / (t1 - t0)) * (width - pad.l - pad.r))
  const y = v => pad.t + (hi === lo ? 0.5 : (hi - v) / (hi - lo)) * (height - pad.t - pad.b)
  let path = ''
  points.forEach((point, index) => {
    const px = x(times[index])
    const py = y(point.purchasePrice)
    path += index === 0 ? `M${px},${py}` : `H${px}V${py}`
  })
  return (
    <figure className="rounded-xl border border-slate-200 px-3 pb-2 pt-2.5">
      <div className="flex items-baseline justify-between text-[11px] text-slate-500">
        <span>Cao nhất <strong className="tabular-nums text-slate-700">{vnd(hi)}</strong></span>
        <span>Thấp nhất <strong className="tabular-nums text-slate-700">{vnd(lo)}</strong></span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="mt-1 h-[72px] w-full" role="img" aria-label={`Giá nhập qua ${points.length} lần mua`} preserveAspectRatio="none">
        <path d={path} fill="none" stroke="#1e3a5f" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {points.map((point, index) => <circle key={point.historyId} cx={x(times[index])} cy={y(point.purchasePrice)} r="3" fill={index === points.length - 1 ? '#1e3a5f' : '#fff'} stroke="#1e3a5f" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />)}
      </svg>
      <figcaption className="flex justify-between text-[11px] tabular-nums text-slate-400">
        <span>{formatDateDisplay(points[0].date)}</span>
        <span>{formatDateDisplay(points[points.length - 1].date)}</span>
      </figcaption>
    </figure>
  )
}

function PriceHistorySheet({ product, entries, loading, error, onClose, onRetry, onOpenInvoice }) {
  const closeRef = useRef(null)
  useEffect(() => {
    if (!product) return undefined
    closeRef.current?.focus()
    const onKey = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [product, onClose])
  if (!product) return null
  const members = product.members || []
  const grouped = members.length > 1
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 sm:items-center sm:p-4" onClick={onClose}>
      <section role="dialog" aria-modal="true" aria-labelledby="price-history-title" className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl" onClick={event => event.stopPropagation()}>
        <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <div className="min-w-0">
            <h2 id="price-history-title" className="text-base font-bold text-slate-900">Lịch sử giá</h2>
            <p className="mt-0.5 line-clamp-2 break-words text-xs text-slate-500">{getProductDisplayName(product)}{product.unit ? ` · ${product.unit}` : ''}</p>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Đóng lịch sử giá" className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"><IconClose /></button>
        </header>
        <div className="space-y-3 overflow-y-auto overscroll-contain px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <PriceFigures product={product} compact />
          {loading ? (
            <div aria-label="Đang tải lịch sử giá" className="space-y-2">{[1, 2, 3].map(index => <div key={index} className="h-16 animate-pulse rounded-xl bg-slate-100" />)}</div>
          ) : error ? (
            <div className="rounded-xl border border-rose-100 bg-rose-50 p-4 text-center">
              <p className="text-sm text-rose-700">Không thể tải lịch sử giá.</p>
              <button type="button" onClick={onRetry} className="mt-3 min-h-[40px] rounded-lg bg-white px-4 text-sm font-semibold text-rose-700 shadow-sm">Thử lại</button>
            </div>
          ) : entries.length ? (
            <>
              <PriceStepChart entries={entries} />
              <ol className="divide-y divide-slate-100 rounded-xl border border-slate-200" aria-label="Các lần nhập, mới nhất trước">
                {entries.map(entry => (
                  <li key={entry.historyId} className={`px-3.5 py-2.5 ${entry.isLatest ? 'bg-blue-50/50' : ''}`}>
                    <div className="flex items-baseline justify-between gap-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold tabular-nums text-slate-800">{entry.date ? formatDateDisplay(entry.date) : 'Không rõ ngày'}</span>
                        {entry.isLatest && <span className="rounded bg-blue-100 px-1.5 py-px text-[10px] font-bold text-blue-700">Giá đang dùng</span>}
                        {entry.change && entry.change.amount !== 0 && (
                          <span className={`text-[11px] font-semibold tabular-nums ${entry.change.amount > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{signedVnd(entry.change.amount)}{entry.change.percent != null ? ` (${percentText(entry.change.percent)})` : ''}</span>
                        )}
                      </div>
                      <span className={`shrink-0 text-sm font-bold tabular-nums ${entry.paid ? 'text-slate-900' : 'text-slate-400'}`}>
                        {entry.paid ? vnd(entry.purchasePrice) : entry.promo ? 'Hàng tặng' : 'Giá lỗi'}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-end justify-between gap-3">
                      <div className="min-w-0 text-[11px] leading-snug text-slate-500">
                        <div className="truncate">{[entry.supplierName, entry.invoiceNumber ? `HĐ ${entry.invoiceNumber}` : ''].filter(Boolean).join(' · ') || 'Không có thông tin hóa đơn'}</div>
                        {grouped && entry.productName && <div className="truncate text-slate-400" title={entry.productName}>{entry.productName}</div>}
                        {entry.minimumSellingPrice != null && !entry.isLatest && entry.minimumSellingPrice !== product.minimum_selling_price && <div className="text-slate-400">Tối thiểu theo giá này: <span className="tabular-nums">{vnd(entry.minimumSellingPrice)}</span></div>}
                      </div>
                      {entry.available ? (
                        <button type="button" onClick={() => onOpenInvoice(entry, entry.productId)} className="-mb-1 inline-flex min-h-[36px] shrink-0 items-center gap-1 text-xs font-semibold text-[#1e3a5f] hover:underline">
                          <IconReceipt size={13} /> Xem HĐ
                        </button>
                      ) : <span className="shrink-0 text-[11px] text-amber-700">HĐ không còn</span>}
                    </div>
                  </li>
                ))}
              </ol>
              {entries.some(entry => entry.minimumSellingPrice != null && !entry.isLatest && entry.minimumSellingPrice !== product.minimum_selling_price) && <p className="text-[11px] leading-relaxed text-slate-400">"Tối thiểu theo giá này" là giá tính lại từ giá nhập cũ theo cách tính hiện tại, không phải giá đã bán.</p>}
            </>
          ) : <div className="py-8 text-center text-sm text-slate-400">Chưa có lần nhập nào.</div>}
          <details className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs text-slate-600">
            <summary className="flex min-h-[32px] cursor-pointer items-center font-semibold text-slate-600">Tên trên hóa đơn{grouped ? ` (${members.length} bản ghi)` : ''}</summary>
            <ul className="mb-1 mt-1 space-y-1">
              {(members.length ? members : [product]).map(member => (
                <li key={member.id} className="break-words leading-snug">{member.product_name}{member.product_code ? <span className="font-mono text-slate-400"> · {member.product_code}</span> : null}</li>
              ))}
            </ul>
          </details>
        </div>
      </section>
    </div>
  )
}

// One explanation for the whole screen instead of a line on every card.
function PricingInfoSheet({ open, onClose }) {
  useEffect(() => {
    if (!open) return undefined
    const onKey = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 sm:items-center sm:p-4" onClick={onClose}>
      <section role="dialog" aria-modal="true" aria-labelledby="pricing-info-title" className="w-full max-w-md rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl" onClick={event => event.stopPropagation()}>
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <h2 id="pricing-info-title" className="text-base font-bold text-slate-900">Giá bán tối thiểu</h2>
          <button type="button" autoFocus onClick={onClose} aria-label="Đóng" className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"><IconClose /></button>
        </header>
        <div className="space-y-2.5 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-sm leading-relaxed text-slate-700">
          <p><strong>Giá nhập mới nhất ÷ 98,5%</strong>, làm tròn lên bội số 1.000 ₫.</p>
          <p>Luôn để dành 1,5% tiền bán cho thuế, kể cả khi hộ đang được miễn thuế, để sau này không phải đổi giá.</p>
          <p className="rounded-lg bg-slate-50 px-3 py-2 tabular-nums">Nhập 14.000 ₫ → bán tối thiểu <strong>15.000 ₫</strong>. Để dành 225 ₫, còn 14.775 ₫.</p>
          <p className="text-xs text-slate-500">Đây là mức sàn để không lỗ vốn hàng, không phải giá bán đề xuất và không phải số thuế phải nộp. Chưa tính điện, mặt bằng, hao hụt.</p>
        </div>
      </section>
    </div>
  )
}

// ── Skeletons ─────────────────────────────────────────────────────────────────
function SkeletonTableRow() {
  return (
    <tr>
      {[160, 48, 80, 80, 40].map((w, i) => (
        <td key={i} className="px-4 py-4">
          <div className={`h-4 rounded-md bg-slate-100 animate-pulse mx-auto`} style={{ width: w }} />
        </td>
      ))}
    </tr>
  )
}

function SkeletonCard() {
  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/60">
        <div className="h-4 w-3/4 rounded bg-slate-100 animate-pulse" />
      </div>
      <div className="px-4 py-3 space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <div className="h-3 w-16 rounded bg-slate-100 animate-pulse" />
            <div className="h-4 w-24 rounded bg-slate-100 animate-pulse" />
          </div>
          <div className="space-y-1.5">
            <div className="h-3 w-16 rounded bg-slate-100 animate-pulse" />
            <div className="h-4 w-24 rounded bg-slate-100 animate-pulse" />
          </div>
        </div>
      </div>
      <div className="flex gap-2 px-4 py-3 border-t border-slate-100 bg-slate-50/40">
        <div className="h-8 flex-1 rounded-lg bg-slate-100 animate-pulse" />
        <div className="h-8 w-16 rounded-lg bg-slate-100 animate-pulse" />
      </div>
    </div>
  )
}

// ── Main Component ────────────────────────────────────────────────────────────
const loadLivePriceBook = status => queryPriceBook(supabase, { status })
const recognizeLive = (blob, options) => recognizeProductImage(supabase, blob, options)

const loadLivePriceHistory = productIds => queryPriceHistory(supabase, productIds)

export default function TraCuuGia({ loadPriceBook = loadLivePriceBook, loadPriceHistory = loadLivePriceHistory, recognizeImage = recognizeLive, forceMobile = false }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const [products, setProducts] = useState([])
  const [loadError, setLoadError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState(() => searchParams.get('q') || '')
  const [page, setPage] = useState(() => Math.max(1, Number(searchParams.get('page')) || 1))
  const [isEditModalOpen, setIsEditModalOpen] = useState(false)
  const [editingProduct, setEditingProduct] = useState(null)
  const [hideTarget, setHideTarget] = useState(null)
  const [visibilityFilter, setVisibilityFilter] = useState(() => searchParams.get('status') === PRODUCT_STATUS.INACTIVE ? PRODUCT_STATUS.INACTIVE : PRODUCT_STATUS.ACTIVE)
  const [saving, setSaving] = useState(false)
  const [historyProduct, setHistoryProduct] = useState(null)
  const [historyEntries, setHistoryEntries] = useState([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState(null)
  const [pricingInfoOpen, setPricingInfoOpen] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [scanBook, setScanBook] = useState(null)
  const searchInputRef = useRef(null)
  const historyRequestRef = useRef(0)
  const loadRequestRef = useRef(0)
  const filterStateRef = useRef({ query, visibilityFilter, nameReviewOnly: false })

  const { showToast, ToastContainer } = useToast()

  // The catalogue (~650 products, ~500 KB) is kept for the session: reopening
  // this screen shows it at once and re-reads it in the background when stale.
  const priceBookKey = loadPriceBook === loadLivePriceBook ? `price-book:${visibilityFilter}` : null
  const fetchPriceBookFromSupabase = useCallback(async (force = false) => {
    if (loadPriceBook === loadLivePriceBook && !isSupabaseConfigured()) { setLoading(false); return }
    const requestId = ++loadRequestRef.current
    const cached = priceBookKey ? getQueryState(priceBookKey).data : null
    if (cached && force !== true) { setProducts(cached); setLoading(false) } else setLoading(true)
    setLoadError(null)
    try {
      const nextProducts = priceBookKey
        ? await fetchQuery(priceBookKey, () => loadPriceBook(visibilityFilter), { staleMs: 60_000, force: force === true })
        : await loadPriceBook(visibilityFilter)
      if (requestId === loadRequestRef.current) setProducts(nextProducts)
    } catch (err) {
      if (requestId !== loadRequestRef.current) return
      console.error('Lỗi fetch price book:', err)
      if (cached && force !== true) return // keep the list on screen; the cache retries later
      setLoadError(err)
      showToast('Không thể tải danh mục giá. Vui lòng thử lại.', 'error')
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false)
    }
  }, [loadPriceBook, visibilityFilter, priceBookKey])

  useEffect(() => { fetchPriceBookFromSupabase() }, [fetchPriceBookFromSupabase])

  useEffect(() => {
    const next = new URLSearchParams(searchParams)
    next.delete('q')
    next.delete('status')
    next.delete('page')
    if (query) next.set('q', query)
    if (visibilityFilter === PRODUCT_STATUS.INACTIVE) next.set('status', visibilityFilter)
    if (page > 1) next.set('page', String(page))
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true })
  }, [page, query, searchParams, setSearchParams, visibilityFilter])

  useEffect(() => {
    if (loading) return
    const saved = sessionStorage.getItem('tra-cuu-gia-scroll')
    if (saved != null) {
      sessionStorage.removeItem('tra-cuu-gia-scroll')
      requestAnimationFrame(() => window.scrollTo({ top: Number(saved) || 0 }))
    }
  }, [loading])

  useEffect(() => {
    if (!import.meta.env.DEV || !new URLSearchParams(window.location.search).has('catalogAudit')) return
    let cancelled = false
    import('../lib/catalogAudit.js').then(async ({ runLiveCatalogAudit }) => {
      const audit = await runLiveCatalogAudit(supabase)
      if (cancelled) return
      const report = {
        total: audit.total,
        counts: audit.counts,
        statusCounts: audit.records.reduce((result, row) => {
          const status = row.product.status || 'MISSING'
          result[status] = (result[status] || 0) + 1
          return result
        }, {}),
        safeRows: audit.records.filter(row => row.classification === 'SAFE_AUTOFIX').map(row => ({
          id: row.product.id,
          product_code: row.product.product_code,
          product_name: row.product.product_name,
          unit: row.product.unit,
          proposedChanges: row.proposedChanges,
        })),
        reviewRows: audit.records.filter(row => row.classification === 'REVIEW_REQUIRED').map(row => ({
          id: row.product.id,
          product_code: row.product.product_code,
          product_name: row.product.product_name,
          unit: row.product.unit,
          status: row.product.status,
          reasons: row.reasons,
          invoice_ids: [...new Set(row.historyUsage.map(history => history.invoice_id).filter(Boolean))],
        })),
        duplicateSkus: audit.duplicateSkus.map(group => ({
          sku: group.key,
          products: group.products.map(product => ({ id: product.id, product_name: product.product_name, unit: product.unit, status: product.status })),
        })),
      }
      console.info('__HAIKIEU_CATALOG_AUDIT__' + JSON.stringify(report))
    }).catch(error => console.error('__HAIKIEU_CATALOG_AUDIT_ERROR__', error))
    return () => { cancelled = true }
  }, [])

  // "Tên cần kiểm tra": cards whose visible name still reads like a supplier
  // code (deterministic detector; accounting rows excluded). Computed once per
  // loaded list, not per keystroke.
  const [nameReviewOnly, setNameReviewOnly] = useState(false)
  const nameReviewIds = useMemo(() => new Set(products
    .filter(item => !isNonProductCatalogEntry(item) && needsNameReview(getProductDisplayName(item)))
    .map(item => item.id)), [products])
  const filtered = useMemo(() => {
    const matches = filterPriceBook(products, query)
    return nameReviewOnly ? matches.filter(item => nameReviewIds.has(item.id)) : matches
  }, [products, query, nameReviewOnly, nameReviewIds])
  const ambiguousIds = useMemo(() => findAmbiguousDisplayIds(products), [products])
  const showOriginalFor = item => ambiguousIds.has(item.id) || matchesOnlyHiddenName(item, query)

  useEffect(() => {
    const previous = filterStateRef.current
    if (previous.query !== query || previous.visibilityFilter !== visibilityFilter || previous.nameReviewOnly !== nameReviewOnly) setPage(1)
    filterStateRef.current = { query, visibilityFilter, nameReviewOnly }
  }, [query, visibilityFilter, nameReviewOnly])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const start = (safePage - 1) * PAGE_SIZE
  const pageItems = filtered.slice(start, start + PAGE_SIZE)
  const startItem = filtered.length === 0 ? 0 : start + 1
  const endItem = Math.min(start + PAGE_SIZE, filtered.length)

  const handleEdit = (item) => {
    setEditingProduct({
      id: item.id,
      mode: 'display',
      product_name: item.product_name,
      product_code: item.product_code,
      unit: item.unit,
      original_product_name: item.identity?.product_name ?? item.product_name,
      original_product_code: item.identity ? item.identity.product_code : (item.product_code || null),
      original_unit: item.identity ? item.identity.unit : item.unit,
      display_name: hasCustomDisplayName(item) ? item.display_name.trim() : '',
      original_display_name: item.display_name ?? null,
      display_name_supported: item.display_name_supported !== false,
      original_status: item.identity ? item.identity.status : (item.status ?? null),
      original_group_key: item.identity ? item.identity.group_key : (item.group_key ?? null),
    })
    setIsEditModalOpen(true)
  }

  const openInvoice = (source, productId) => {
    const href = invoiceDetailHref(source, productId)
    if (!href) return
    sessionStorage.setItem('tra-cuu-gia-scroll', String(window.scrollY))
    navigate(href, { state: { returnTo: `${location.pathname}${location.search}` } })
  }

  // Detailed history loads only when asked for: one request for every record
  // on the card, cached per card for the session.
  const openPriceHistory = async product => {
    const requestId = ++historyRequestRef.current
    setHistoryProduct(product)
    setHistoryError(null)
    const ids = product.product_ids?.length ? product.product_ids : [product.id]
    const key = `price-history:${[...ids].sort().join(',')}`
    const cached = getQueryState(key).data
    if (cached) { setHistoryEntries(cached); setHistoryLoading(false) } else { setHistoryEntries([]); setHistoryLoading(true) }
    try {
      const names = new Map((product.members || []).map(member => [member.id, member]))
      const entries = await fetchQuery(key, async () => buildPriceHistory(await loadPriceHistory(ids), { products: names }), { staleMs: 60_000 })
      if (requestId === historyRequestRef.current) setHistoryEntries(entries)
    } catch (error) {
      if (requestId !== historyRequestRef.current) return
      console.error('Lỗi tải lịch sử giá:', error)
      if (!cached) setHistoryError(error)
    } finally {
      if (requestId === historyRequestRef.current) setHistoryLoading(false)
    }
  }
  const closePriceHistory = useCallback(() => { historyRequestRef.current += 1; setHistoryProduct(null) }, [])
  const closePricingInfo = useCallback(() => setPricingInfoOpen(false), [])

  // Photo lookup always searches the products in use, whichever tab is open,
  // from the same cached price book (no second catalogue).
  const activeKey = loadPriceBook === loadLivePriceBook ? `price-book:${PRODUCT_STATUS.ACTIVE}` : null
  const openScanner = () => {
    setScannerOpen(true)
    if (visibilityFilter === PRODUCT_STATUS.ACTIVE && products.length) { setScanBook(products); return }
    const load = () => loadPriceBook(PRODUCT_STATUS.ACTIVE)
    ;(activeKey ? fetchQuery(activeKey, load, { staleMs: 60_000 }) : load())
      .then(setScanBook)
      .catch(() => showToast('Không thể tải danh mục giá. Vui lòng thử lại.', 'error'))
  }
  useEffect(() => {
    if (scannerOpen && visibilityFilter === PRODUCT_STATUS.ACTIVE && products.length) setScanBook(products)
  }, [scannerOpen, visibilityFilter, products])
  const visualIndex = useMemo(() => (scannerOpen && scanBook ? buildVisualIndex(scanBook) : []), [scannerOpen, scanBook])
  const closeScanner = useCallback(() => setScannerOpen(false), [])
  const searchFromScanner = useCallback(text => {
    setScannerOpen(false)
    setVisibilityFilter(PRODUCT_STATUS.ACTIVE)
    if (text) setQuery(text)
    requestAnimationFrame(() => searchInputRef.current?.focus())
  }, [])

  const handleSaveIdentityEdit = async () => {
    if (!editingProduct) return
    const cleanName = normalizeCanonicalName(editingProduct.product_name)
    const cleanUnit = normalizeUnitDisplay(editingProduct.unit)
    const cleanCode = normalizeProductCode(editingProduct.product_code)
    if (!cleanName || !cleanUnit) {
      showToast('Tên sản phẩm và đơn vị tính không được để trống.', 'error')
      return
    }

    setSaving(true)
    try {
      const { data: allProducts, error: identityError } = await supabase
        .from('products')
        .select('id, product_code, product_name, unit, status')
        .neq('id', editingProduct.id)
      if (identityError) throw identityError

      const collision = (allProducts || []).find(product => (
        (cleanCode && normalizeProductCode(product.product_code) === cleanCode && normalizeUnitKey(product.unit) === normalizeUnitKey(cleanUnit)) ||
        (canonicalNameKey(product.product_name) === canonicalNameKey(cleanName) && normalizeUnitKey(product.unit) === normalizeUnitKey(cleanUnit))
      ))
      if (collision) {
        showToast(`Danh tính này đang trùng với sản phẩm ${collision.product_code || collision.product_name}.`, 'error')
        return
      }
      const sameSkuDifferentUnit = cleanCode && (allProducts || []).find(product =>
        normalizeProductCode(product.product_code) === cleanCode && normalizeUnitKey(product.unit) !== normalizeUnitKey(cleanUnit)
      )
      if (sameSkuDifferentUnit && !window.confirm(`SKU ${cleanCode} cũng đang được dùng cho đơn vị ${sameSkuDifferentUnit.unit}. Bạn có chắc muốn tiếp tục?`)) return

      let update = filterByExactProductIdentity(
        supabase.from('products').update({ product_code: cleanCode || null, product_name: cleanName, unit: cleanUnit }),
        {
          id: editingProduct.id,
          product_code: editingProduct.original_product_code,
          product_name: editingProduct.original_product_name,
          unit: editingProduct.original_unit,
          status: editingProduct.original_status,
          group_key: editingProduct.original_group_key,
        },
      )
      const { data, error } = await update.select('id').maybeSingle()
      if (error) throw error
      if (!data) {
        showToast('Danh tính sản phẩm đã thay đổi ở phiên khác. Hãy tải lại danh mục rồi thử lại.', 'error')
        return
      }
      showToast('Đã cập nhật danh tính sản phẩm.', 'success')
      setIsEditModalOpen(false)
      setEditingProduct(null)
      removeQueries(key => key.startsWith('price-book:') || key.startsWith('invoices:'))
      fetchPriceBookFromSupabase(true)
    } catch (error) {
      console.error('Lỗi cập nhật danh tính:', error)
      showToast('Không thể cập nhật danh tính sản phẩm.', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveEditProduct = async () => {
    if (!editingProduct) return
    if (editingProduct.mode === 'identity') return handleSaveIdentityEdit()
    if (!editingProduct.display_name_supported) return
    const original = { product_name: editingProduct.original_product_name, display_name: editingProduct.original_display_name }
    if (isDisplayNameEditUnchanged(editingProduct.display_name, original)) {
      setIsEditModalOpen(false)
      setEditingProduct(null)
      return
    }
    // A name typed (or reset to the original) here is the operator's decision:
    // marked MANUAL so invoice imports never overwrite it. Before the
    // 20261206 migration the column does not exist; the edit then saves the
    // name alone, as before.
    const basePayload = buildDisplayNameEdit(editingProduct.display_name, original)
    setSaving(true)
    try {
      const runUpdate = payload => {
        let update = filterByExactProductIdentity(
          supabase.from('products').update(payload),
          {
            id: editingProduct.id,
            product_code: editingProduct.original_product_code,
            product_name: editingProduct.original_product_name,
            unit: editingProduct.original_unit,
            status: editingProduct.original_status,
            group_key: editingProduct.original_group_key,
          },
        )
        update = editingProduct.original_display_name == null
          ? update.is('display_name', null)
          : update.eq('display_name', editingProduct.original_display_name)
        return update.select('id, display_name').maybeSingle()
      }
      let { data, error: productError } = await runUpdate({ ...basePayload, display_name_source: 'MANUAL' })
      if (productError && isMissingDisplayNameColumnError(productError)) {
        ;({ data, error: productError } = await runUpdate(basePayload))
      }
      if (productError) throw productError
      if (!data) {
        showToast('Tên hiển thị đã thay đổi ở phiên khác. Hãy tải lại danh mục rồi thử lại.', 'error')
        return
      }

      showToast('Đã lưu tên.', 'success')
      // Only this product's name changed: update it in place (no reload of the
      // whole catalogue) and let other screens re-read it when they open.
      setProducts(prev => prev.map(item => item.id === data.id ? { ...item, display_name: data.display_name } : item).sort(compareProductsByDisplayName))
      removeQueries(key => key.startsWith('price-book:') || key.startsWith('invoices:'))
      setIsEditModalOpen(false)
      setEditingProduct(null)
    } catch (err) {
      console.error('Lỗi cập nhật:', err)
      showToast('Không thể cập nhật sản phẩm.', 'error')
    } finally {
      setSaving(false)
    }
  }

  const changeVisibility = async (product, status) => {
    if (!product) return
    setSaving(true)
    try {
      const repository = createSupabaseProductVisibilityRepository(supabase)
      // A grouped card hides (or restores) every record on it, one by one.
      for (const id of product.product_ids?.length ? product.product_ids : [product.id]) {
        await setProductVisibility(repository, id, status)
      }
      setProducts(prev => prev.filter(item => item.id !== product.id))
      removeQueries('price-book:') // both the visible and hidden lists changed
      showToast(status === PRODUCT_STATUS.ACTIVE ? 'Đã khôi phục sản phẩm.' : 'Đã ẩn sản phẩm khỏi danh mục.', 'success')
    } catch (err) {
      console.error('Lỗi cập nhật trạng thái:', err)
      showToast('Không thể cập nhật trạng thái sản phẩm.', 'error')
    } finally {
      setSaving(false)
      setHideTarget(null)
    }
  }

  // ── RENDER ────────────────────────────────────────────────────────────────
  return (
    <div>
      {/* Page Header */}
      {/* Phone header already shows the page name. */}
      <h1 className="mb-4 hidden text-2xl font-bold text-slate-900 md:block">Tra cứu giá</h1>

      <div className="card">

        <div className="mb-3 flex items-center justify-between gap-2">
        {/* Labels never wrap: the tabs keep their width and the count gives way. */}
        <div className="inline-flex shrink-0 rounded-xl border border-slate-200 bg-slate-50 p-1" role="tablist" aria-label="Trạng thái sản phẩm">
          {[
            [PRODUCT_STATUS.ACTIVE, 'Đang sử dụng'],
            [PRODUCT_STATUS.INACTIVE, 'Đã ẩn'],
          ].map(([status, label]) => (
            <button
              key={status}
              type="button"
              role="tab"
              aria-selected={visibilityFilter === status}
              onClick={() => setVisibilityFilter(status)}
              className={`whitespace-nowrap rounded-lg px-2.5 py-2 text-sm font-semibold transition sm:px-3 ${visibilityFilter === status ? 'bg-white text-[#1e3a5f] shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              {label}
            </button>
          ))}
        </div>
          <div className="flex min-w-0 items-center">
            <span className="truncate text-xs font-medium text-slate-400 tabular-nums">
              {loading ? 'Đang tải...' : `${filtered.length} sản phẩm`}
            </span>
            {/* One explanation of the minimum price for the whole screen. */}
            <button
              type="button"
              onClick={() => setPricingInfoOpen(true)}
              aria-label="Cách tính giá bán tối thiểu"
              title="Cách tính giá bán tối thiểu"
              className="-mr-2 inline-flex h-10 w-9 flex-shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-50 hover:text-[#1e3a5f]"
            >
              <IconInfo size={17} />
            </button>
          </div>
        </div>

        {/* ── TOOLBAR ── */}
        <div className="mb-3 flex items-center gap-2 sm:mb-4">

          {/* Search — grows to fill available space */}
          <div className="relative flex-1">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">
              <IconSearch />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm tên hoặc mã sản phẩm"
              className="h-11 w-full pl-9 pr-8 rounded-lg border border-slate-200 bg-white text-sm text-slate-800 placeholder-slate-400 outline-none focus:ring-2 focus:ring-[#1e3a5f]/20 focus:border-[#1e3a5f] hover:border-slate-300 transition"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition"
              >
                <IconX />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={openScanner}
            aria-label="Quét sản phẩm bằng camera"
            title="Quét sản phẩm"
            className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg bg-[#1e3a5f] text-white shadow-sm transition hover:bg-[#16304f] active:scale-95"
          >
            <IconCamera />
          </button>

          <button
            type="button"
            onClick={() => fetchPriceBookFromSupabase(true)}
            disabled={loading}
            aria-label="Làm mới"
            title="Làm mới"
            className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-all hover:bg-slate-50 hover:text-[#1e3a5f] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className={loading ? 'animate-spin' : ''}><IconRefresh /></span>
          </button>
        </div>

        {visibilityFilter === PRODUCT_STATUS.ACTIVE && (nameReviewIds.size > 0 || nameReviewOnly) && (
          <div className="-mt-1 mb-3 flex sm:mb-4">
            <button
              type="button"
              aria-pressed={nameReviewOnly}
              onClick={() => setNameReviewOnly(value => !value)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition ${nameReviewOnly ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-slate-200 bg-white text-slate-500 hover:text-slate-700'}`}
            >
              Tên cần kiểm tra
              <span className="tabular-nums">{nameReviewIds.size}</span>
              {nameReviewOnly && <IconX />}
            </button>
          </div>
        )}

        {/* ══ DESKTOP TABLE ══ */}
        <div className={`${forceMobile ? 'hidden' : 'hidden md:block'} rounded-xl border border-slate-200 overflow-hidden`}>
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[700px] text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="text-left px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide">Tên sản phẩm</th>
                  <th className="text-center px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide">ĐVT</th>
                  <th className="text-right px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide whitespace-nowrap">Giá nhập mới nhất</th>
                  <th className="text-right px-4 py-3 text-xs font-bold text-[#1e3a5f] uppercase tracking-wide whitespace-nowrap">Giá bán tối thiểu</th>
                  <th className="text-center px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide w-24">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => <SkeletonTableRow key={i} />)
                ) : pageItems.length > 0 ? (
                  pageItems.map((item, idx) => {
                    return (
                      <tr
                        key={item.id}
                        className={`transition-colors hover:bg-blue-50/30 ${idx % 2 === 1 ? 'bg-slate-50/30' : 'bg-white'}`}
                      >
                        {/* Tên */}
                        <td className="px-4 py-3.5 text-slate-900 max-w-[340px]">
                          <span className="line-clamp-2 font-semibold leading-snug">{getProductDisplayName(item) || '—'}</span>
                          <ProductMeta product={item} showUnit={false} showOriginal={showOriginalFor(item)} />
                        </td>

                        {/* ĐVT */}
                        <td className="px-4 py-3.5 text-center text-slate-500 text-xs">
                          <span className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 font-medium text-slate-600">
                            {item.unit || '—'}
                          </span>
                        </td>

                        {/* Giá nhập mới nhất: price, then date and on-demand actions on one line */}
                        <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-slate-800">{vnd(item.purchase_price)}</div>
                          <div className="flex items-center justify-end gap-x-3 text-xs text-slate-500">
                            {item.latest_purchase_date && (
                              <span className="inline-flex items-center gap-1.5">
                                <PriceChange current={item.purchase_price} previous={item.previous_purchase_price} />
                                {formatDateDisplay(item.latest_purchase_date)}
                              </span>
                            )}
                            <CardActions product={item} onOpenInvoice={openInvoice} onOpenHistory={openPriceHistory} className="flex-nowrap" />
                          </div>
                        </td>

                        {/* Giá bán tối thiểu */}
                        <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                          {item.minimum_selling_price != null
                            ? <span className="text-base font-extrabold text-[#1e3a5f]">{vnd(item.minimum_selling_price)}</span>
                            : <span className="text-sm text-slate-400">{item.is_non_product ? 'Không áp dụng' : 'Chưa có'}</span>}
                        </td>

                        {/* Thao tác */}
                        <td className="px-4 py-3.5">
                          <div className="flex items-center justify-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => handleEdit(item)}
                              title="Sửa tên"
                              aria-label={`Sửa tên ${getProductDisplayName(item) || 'sản phẩm'}`}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-[#1e3a5f] hover:bg-blue-50 transition-all"
                            >
                              <IconPencil />
                            </button>
                            {item.status === PRODUCT_STATUS.ACTIVE ? (
                              <button
                                type="button"
                                onClick={() => setHideTarget(item)}
                                title="Ẩn sản phẩm"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-all"
                              >
                                <IconTrash />
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => changeVisibility(item, PRODUCT_STATUS.ACTIVE)}
                                title="Khôi phục sản phẩm"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 transition-all"
                              >
                                <IconRefresh />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })
                ) : (
                  <tr>
                    <td colSpan={5} className="px-4 py-14 text-center text-slate-400 text-sm">
                      {loadError
                        ? 'Không thể tải dữ liệu. Vui lòng thử lại.'
                        : query.trim()
                          ? 'Không tìm thấy sản phẩm phù hợp.'
                          : isSupabaseConfigured()
                            ? 'Danh mục hiện chưa có sản phẩm.'
                            : 'Chưa kết nối Supabase. Vui lòng cấu hình .env.local'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* ══ MOBILE CARDS ══ */}
        <div className={`${forceMobile ? 'block' : 'block md:hidden'} space-y-3`}>
          {loading ? (
            Array.from({ length: 3 }).map((_, i) => <SkeletonCard key={i} />)
          ) : pageItems.length > 0 ? (
            pageItems.map((item) => {
              return (
                <div key={item.id} className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">

                  <div className="flex items-start gap-2 px-4 pt-3">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 text-sm leading-snug break-words">{getProductDisplayName(item) || '—'}</div>
                      <ProductMeta product={item} showOriginal={showOriginalFor(item)} />
                    </div>
                    {/* Secondary actions stay small so the prices remain the focus. */}
                    <div className="-mr-2 -mt-1 flex shrink-0 items-center">
                      <button
                        type="button"
                        onClick={() => handleEdit(item)}
                        aria-label={`Sửa tên ${getProductDisplayName(item) || 'sản phẩm'}`}
                        title="Sửa tên"
                        className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white hover:text-[#1e3a5f]"
                      >
                        <IconPencil size={16} />
                      </button>
                      {item.status === PRODUCT_STATUS.ACTIVE ? (
                        <button
                          type="button"
                          onClick={() => setHideTarget(item)}
                          aria-label={`Ẩn ${getProductDisplayName(item) || 'sản phẩm'}`}
                          title="Ẩn khỏi danh mục"
                          className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                        >
                          <IconTrash size={16} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => changeVisibility(item, PRODUCT_STATUS.ACTIVE)}
                          className="inline-flex h-10 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-50"
                        >
                          <IconRefresh size={14} />
                          Khôi phục
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Card Body: the two prices, then on-demand details */}
                  <div className="px-4 pb-1.5 pt-2">
                    <PriceFigures product={item} />
                    <CardActions product={item} onOpenInvoice={openInvoice} onOpenHistory={openPriceHistory} className="mt-1" />
                  </div>

                </div>
              )
            })
          ) : (
            <div className="py-12 text-center text-slate-400 text-sm">
              Chưa có dữ liệu giá sản phẩm.
            </div>
          )}
        </div>

        {/* ── Pagination ── */}
        {!loading && filtered.length > PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 mt-4 pt-4 border-t border-slate-100">
            <span className="text-xs text-slate-400 tabular-nums">
              {startItem}–{endItem} / {filtered.length} sản phẩm
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage(1)}
                className="p-2 rounded-lg border border-slate-200 text-slate-500 text-xs font-medium hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                ⏮
              </button>
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                <IconChevronLeft />
              </button>

              {Array.from({ length: totalPages }, (_, i) => i + 1)
                .filter(p => p === 1 || p === totalPages || Math.abs(p - safePage) <= 1)
                .map((p, idx, arr) => {
                  const prev = arr[idx - 1]
                  const showDots = prev && p - prev > 1
                  return (
                    <span key={p} className="contents">
                      {showDots && <span className="px-1.5 text-slate-300 text-xs">…</span>}
                      <button
                        type="button"
                        onClick={() => setPage(p)}
                        className={`min-w-[34px] h-[34px] rounded-lg text-xs font-semibold transition-all ${p === safePage
                            ? 'bg-[#1e3a5f] text-white shadow-sm'
                            : 'border border-slate-200 text-slate-500 hover:bg-slate-50'
                          }`}
                      >
                        {p}
                      </button>
                    </span>
                  )
                })}

              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                <IconChevronRight />
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage(totalPages)}
                className="p-2 rounded-lg border border-slate-200 text-slate-500 text-xs font-medium hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                ⏭
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Edit Modal ── */}
      {isEditModalOpen && editingProduct && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={() => setIsEditModalOpen(false)}>
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-product-title"
            className="w-full max-w-md overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
            onClick={e => e.stopPropagation()}
            onSubmit={e => { e.preventDefault(); if (!saving) handleSaveEditProduct() }}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100">
              <h3 id="edit-product-title" className="text-base font-bold text-slate-900">{editingProduct.mode === 'identity' ? 'Sửa thông tin nhận diện' : 'Sửa tên sản phẩm'}</h3>
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                aria-label="Đóng"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
              >
                <IconClose />
              </button>
            </div>

            <div className="px-5 py-4 space-y-3">
              {editingProduct.mode === 'display' ? (
                <>
                  <div>
                    <label htmlFor="edit-display-name" className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-1.5">Tên hiển thị</label>
                    <input
                      id="edit-display-name"
                      type="text"
                      autoFocus={editingProduct.display_name_supported}
                      disabled={!editingProduct.display_name_supported}
                      value={editingProduct.display_name_supported ? editingProduct.display_name : ''}
                      placeholder={editingProduct.original_product_name || 'Tên sản phẩm'}
                      onChange={(e) => setEditingProduct({ ...editingProduct, display_name: e.target.value })}
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-800 outline-none focus:ring-2 focus:ring-[#1e3a5f]/20 focus:border-[#1e3a5f] transition disabled:bg-slate-50 disabled:text-slate-400"
                    />
                    {!editingProduct.display_name_supported && (
                      <p className="mt-1.5 text-xs text-amber-700">Cơ sở dữ liệu chưa có cột tên hiển thị, hiện đang dùng tên gốc.</p>
                    )}
                  </div>
                  <div className="text-xs leading-relaxed text-slate-500">
                    <span className="font-semibold text-slate-600">Tên gốc trên hóa đơn:</span>{' '}
                    <span className="break-words">{editingProduct.original_product_name || '—'}</span>
                    {editingProduct.display_name_supported && editingProduct.display_name.trim() && (
                      <button type="button" onClick={() => { setEditingProduct({ ...editingProduct, display_name: '' }); document.getElementById('edit-display-name')?.focus() }} className="ml-1 font-semibold text-[#1e3a5f] hover:underline">Dùng tên gốc</button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                    Dùng để đối chiếu hóa đơn. Chỉ sửa khi nhập sai tên gốc, mã hoặc đơn vị.
                  </p>
                  <div>
                    <label htmlFor="edit-product-name" className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-1.5">Tên gốc trên hóa đơn</label>
                    <input id="edit-product-name" type="text" value={editingProduct.product_name} onChange={(e) => setEditingProduct({ ...editingProduct, product_name: e.target.value })} className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-800 outline-none focus:ring-2 focus:ring-[#1e3a5f]/20 focus:border-[#1e3a5f] transition" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="edit-product-code" className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-1.5">Mã SKU</label>
                      <input id="edit-product-code" type="text" value={editingProduct.product_code || ''} onChange={(e) => setEditingProduct({ ...editingProduct, product_code: e.target.value })} className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-800 outline-none focus:ring-2 focus:ring-[#1e3a5f]/20 focus:border-[#1e3a5f] transition font-mono" />
                    </div>
                    <div>
                      <label htmlFor="edit-product-unit" className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-1.5">Đơn vị tính</label>
                      <input id="edit-product-unit" type="text" value={editingProduct.unit} onChange={(e) => setEditingProduct({ ...editingProduct, unit: e.target.value })} className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-800 outline-none focus:ring-2 focus:ring-[#1e3a5f]/20 focus:border-[#1e3a5f] transition" />
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-100 bg-slate-50/50">
              <button
                type="button"
                onClick={() => setEditingProduct({ ...editingProduct, mode: editingProduct.mode === 'display' ? 'identity' : 'display' })}
                className="min-h-[40px] text-left text-xs font-semibold text-slate-500 hover:text-[#1e3a5f] hover:underline"
              >
                {editingProduct.mode === 'display' ? 'Sửa mã, ĐVT, tên gốc' : '← Sửa tên hiển thị'}
              </button>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 transition"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving || (editingProduct.mode === 'display' && !editingProduct.display_name_supported)}
                  className="px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-[#1e3a5f] hover:bg-[#16304f] transition shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {saving ? 'Đang lưu...' : 'Lưu'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* ── Hide Confirm Dialog ── */}
      {hideTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl overflow-hidden">
            <div className="px-6 py-5">
              <h3 className="text-base font-bold text-slate-900 mb-2">Ẩn sản phẩm khỏi danh mục?</h3>
              <p className="text-sm leading-relaxed text-slate-500">
                <span className="font-semibold text-slate-800">{getProductDisplayName(hideTarget)}</span><br />
                Sản phẩm sẽ được ẩn khỏi danh sách tra cứu. Dữ liệu hóa đơn và lịch sử giá vẫn được giữ nguyên.
              </p>
            </div>
            <div className="flex justify-end gap-3 px-6 py-4 border-t border-slate-100 bg-slate-50/50">
              <button
                type="button"
                onClick={() => setHideTarget(null)}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 transition"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => changeVisibility(hideTarget, PRODUCT_STATUS.INACTIVE)}
                disabled={saving}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-red-600 hover:bg-red-700 transition shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {saving ? 'Đang ẩn...' : 'Xác nhận ẩn'}
              </button>
            </div>
          </div>
        </div>
      )}

      <PriceHistorySheet
        product={historyProduct}
        entries={historyEntries}
        loading={historyLoading}
        error={historyError}
        onClose={closePriceHistory}
        onRetry={() => openPriceHistory(historyProduct)}
        onOpenInvoice={openInvoice}
      />

      <PricingInfoSheet open={pricingInfoOpen} onClose={closePricingInfo} />

      {scannerOpen && (
        <Suspense fallback={<div className="fixed inset-0 z-[45] bg-black" />}>
          <ProductPhotoScanner
            index={visualIndex}
            recognize={recognizeImage}
            onClose={closeScanner}
            onSearchByName={searchFromScanner}
            renderActions={product => <CardActions product={product} onOpenInvoice={openInvoice} onOpenHistory={openPriceHistory} />}
          />
        </Suspense>
      )}

      <ToastContainer />
    </div>
  )
}
