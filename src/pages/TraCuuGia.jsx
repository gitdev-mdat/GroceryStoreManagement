import { useState, useMemo, useEffect, useCallback, useRef } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { formatVndExact } from '../components/FormatNumber'
import { formatDateDisplay } from '../components/FormatDate'
import { useToast } from '../components/Toast'
import { queryPriceBook, filterPriceBook, formatStoredVnd, matchesOnlyHiddenName } from '../lib/priceBook'
import { fetchQuery, getQueryState, removeQueries } from '../lib/queryCache'
import { canonicalNameKey, normalizeCanonicalName, normalizeProductCode, normalizeUnitDisplay, normalizeUnitKey } from '../lib/productResolver'
import { filterByExactProductIdentity } from '../lib/productIdentityGuard'
import { buildDisplayNameEdit, compareProductsByDisplayName, findAmbiguousDisplayIds, getProductDisplayName, hasCustomDisplayName, isDisplayNameEditUnchanged } from '../lib/productPresentation'
import { createSupabaseProductVisibilityRepository, PRODUCT_STATUS, setProductVisibility } from '../lib/productVisibility'
import { invoiceDetailHref, queryProductVatSources } from '../lib/vatSources'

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

function VatSourceActions({ product, onOpenInvoice, onOpenHistory }) {
  const count = Number(product.vat_source_count || 0)
  const current = product.current_price_source
  if (!count) return null
  if (count === 1 && current && !current.available) {
    return <div className="mt-2 text-xs text-amber-700">Hóa đơn nguồn không còn khả dụng</div>
  }
  if (count === 1 && current) {
    return (
      <button type="button" onClick={() => onOpenInvoice(current, product.id)} className="mt-2 inline-flex min-h-[36px] items-center gap-1.5 text-left text-xs font-semibold text-[#1e3a5f] hover:underline">
        <IconReceipt /> Xem VAT nguồn{current.invoiceDate ? ` · ${formatDateDisplay(current.invoiceDate)}` : ''}
      </button>
    )
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
      {current && !current.available && <span className="text-xs text-amber-700">Nguồn giá hiện tại không còn khả dụng</span>}
      {current?.available && (
        <button type="button" onClick={() => onOpenInvoice(current, product.id)} className="inline-flex min-h-[36px] items-center gap-1.5 text-left text-xs font-semibold text-[#1e3a5f] hover:underline">
          <IconReceipt /> VAT nguồn{current.invoiceDate ? ` · ${formatDateDisplay(current.invoiceDate)}` : ''}
        </button>
      )}
      <button type="button" onClick={() => onOpenHistory(product)} className="inline-flex min-h-[36px] items-center text-left text-xs font-semibold text-slate-600 hover:text-[#1e3a5f] hover:underline">
        Xem {count} hóa đơn VAT →
      </button>
    </div>
  )
}

function VatHistorySheet({ product, sources, loading, error, onClose, onRetry, onOpenInvoice }) {
  if (!product) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 sm:items-center sm:p-4" onClick={onClose}>
      <section role="dialog" aria-modal="true" aria-labelledby="vat-history-title" className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl" onClick={event => event.stopPropagation()}>
        <header className="sticky top-0 flex items-start justify-between gap-3 border-b border-slate-100 bg-white px-5 py-4">
          <div className="min-w-0">
            <h2 id="vat-history-title" className="text-base font-bold text-slate-900">VAT liên quan</h2>
            <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">{getProductDisplayName(product)}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng lịch sử VAT" className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"><IconClose /></button>
        </header>
        <div className="overflow-y-auto px-5 py-4">
          {loading ? (
            <div aria-label="Đang tải lịch sử VAT" className="space-y-3">{[1, 2, 3].map(index => <div key={index} className="h-32 animate-pulse rounded-xl bg-slate-100" />)}</div>
          ) : error ? (
            <div className="rounded-xl border border-rose-100 bg-rose-50 p-4 text-center">
              <p className="text-sm text-rose-700">Không thể tải lịch sử VAT.</p>
              <button type="button" onClick={onRetry} className="mt-3 min-h-[40px] rounded-lg bg-white px-4 text-sm font-semibold text-rose-700 shadow-sm">Thử lại</button>
            </div>
          ) : sources.length ? (
            <div className="space-y-3">
              {sources.map(source => (
                <article key={source.historyId || source.invoiceId} className={`rounded-xl border p-4 ${source.isCurrentPriceSource ? 'border-blue-200 bg-blue-50/40' : 'border-slate-200'}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-800">{source.invoiceDate ? formatDateDisplay(source.invoiceDate) : 'Không rõ ngày'}</div>
                      <div className="mt-1 line-clamp-2 break-words text-sm leading-snug text-slate-700">{source.supplierName || 'Không có thông tin nhà cung cấp'}</div>
                    </div>
                    {source.isCurrentPriceSource && <span className="shrink-0 rounded-full bg-blue-100 px-2 py-1 text-[11px] font-semibold text-blue-700">Nguồn giá hiện tại</span>}
                  </div>
                  <div className="mt-3 space-y-1 text-xs text-slate-500">
                    <div className="break-all">Số HĐ: <strong className="text-slate-700">{source.invoiceNumber || '—'}</strong></div>
                    <div>Giá nhập: <strong className="text-slate-800">{formatStoredVnd(source.purchasePrice, formatVndExact)}</strong></div>
                    {source.quantity != null && <div>Số lượng: <strong className="text-slate-700">{Number(source.quantity).toLocaleString('vi-VN')}</strong></div>}
                  </div>
                  {source.available ? (
                    <button type="button" onClick={() => onOpenInvoice(source, product.id)} className="mt-3 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-[#1e3a5f] hover:bg-blue-50">Xem hóa đơn</button>
                  ) : (
                    <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">Hóa đơn nguồn không còn khả dụng</div>
                  )}
                </article>
              ))}
            </div>
          ) : <div className="py-10 text-center text-sm text-slate-400">Chưa có VAT nguồn.</div>}
        </div>
      </section>
    </div>
  )
}

// ── Trend Indicator ───────────────────────────────────────────────────────────
function TrendIndicator({ trend }) {
  const status = trend?.status
  const percent = Number(trend?.percent || 0)

  if (status === 'up') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 border border-rose-200 px-2 py-0.5 text-xs font-semibold text-rose-600 whitespace-nowrap">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <line x1="7" y1="17" x2="17" y2="7" /><polyline points="7 7 17 7 17 17" />
        </svg>
        {percent.toFixed(1)}%
      </span>
    )
  }
  if (status === 'down') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 border border-sky-200 px-2 py-0.5 text-xs font-semibold text-sky-600 whitespace-nowrap">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <line x1="7" y1="7" x2="17" y2="17" /><polyline points="17 7 17 17 7 17" />
        </svg>
        {percent.toFixed(1)}%
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-xs font-medium text-slate-500 whitespace-nowrap">
      <svg width="12" height="2" viewBox="0 0 12 2" fill="none">
        <line x1="0" y1="1" x2="12" y2="1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      Ổn định
    </span>
  )
}

// ── Trend Badge (for mobile cards, slightly more prominent) ───────────────────
function TrendBadge({ trend }) {
  const status = trend?.status
  const percent = Number(trend?.percent || 0)

  if (status === 'up') return (
    <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 border border-rose-200 px-2.5 py-1 text-xs font-bold text-rose-600">
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <line x1="7" y1="17" x2="17" y2="7" /><polyline points="7 7 17 7 17 17" />
      </svg>
      Tăng {percent.toFixed(1)}%
    </span>
  )
  if (status === 'down') return (
    <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 border border-sky-200 px-2.5 py-1 text-xs font-bold text-sky-600">
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <line x1="7" y1="7" x2="17" y2="17" /><polyline points="17 7 17 17 7 17" />
      </svg>
      Giảm {percent.toFixed(1)}%
    </span>
  )
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-500">
      <svg width="12" height="2" viewBox="0 0 12 2" fill="none">
        <line x1="0" y1="1" x2="12" y2="1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      Ổn định
    </span>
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

export default function TraCuuGia({ loadPriceBook = loadLivePriceBook, loadVatSources = productId => queryProductVatSources(supabase, productId), forceMobile = false }) {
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
  const [vatHistoryProduct, setVatHistoryProduct] = useState(null)
  const [vatSources, setVatSources] = useState([])
  const [vatSourcesLoading, setVatSourcesLoading] = useState(false)
  const [vatSourcesError, setVatSourcesError] = useState(null)
  const loadRequestRef = useRef(0)
  const filterStateRef = useRef({ query, visibilityFilter })

  const { showToast, ToastContainer } = useToast()

  // The catalogue (~650 products, ~500 KB) is kept for the session: reopening
  // this screen shows it at once and re-reads it in the background when stale.
  const priceBookKey = loadPriceBook === loadLivePriceBook ? `price-book:${visibilityFilter}` : null
  const fetchPriceBookFromSupabase = useCallback(async (force = false) => {
    if (!isSupabaseConfigured()) { setLoading(false); return }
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

  const filtered = useMemo(() => filterPriceBook(products, query), [products, query])
  const ambiguousIds = useMemo(() => findAmbiguousDisplayIds(products), [products])
  const showOriginalFor = item => ambiguousIds.has(item.id) || matchesOnlyHiddenName(item, query)

  useEffect(() => {
    const previous = filterStateRef.current
    if (previous.query !== query || previous.visibilityFilter !== visibilityFilter) setPage(1)
    filterStateRef.current = { query, visibilityFilter }
  }, [query, visibilityFilter])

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

  const fetchVatHistory = async product => {
    setVatHistoryProduct(product)
    setVatSourcesLoading(true)
    setVatSourcesError(null)
    try {
      setVatSources(await loadVatSources(product.id))
    } catch (error) {
      console.error('Lỗi tải lịch sử VAT:', error)
      setVatSources([])
      setVatSourcesError(error)
    } finally {
      setVatSourcesLoading(false)
    }
  }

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
    const payload = buildDisplayNameEdit(editingProduct.display_name, original)
    setSaving(true)
    try {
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
      const { data, error: productError } = await update.select('id, display_name').maybeSingle()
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
      await setProductVisibility(repository, product.id, status)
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

        <div className="mb-3 flex items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1" role="tablist" aria-label="Trạng thái sản phẩm">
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
              className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${visibilityFilter === status ? 'bg-white text-[#1e3a5f] shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              {label}
            </button>
          ))}
        </div>
          <span className="text-xs font-medium text-slate-400 tabular-nums whitespace-nowrap">
            {loading ? 'Đang tải...' : `${filtered.length} sản phẩm`}
          </span>
        </div>

        {/* ── TOOLBAR ── */}
        <div className="mb-3 flex items-center gap-2 sm:mb-4">

          {/* Search — grows to fill available space */}
          <div className="relative flex-1">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">
              <IconSearch />
            </span>
            <input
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
            onClick={() => fetchPriceBookFromSupabase(true)}
            disabled={loading}
            aria-label="Làm mới"
            title="Làm mới"
            className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-all hover:bg-slate-50 hover:text-[#1e3a5f] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className={loading ? 'animate-spin' : ''}><IconRefresh /></span>
          </button>
        </div>

        {/* ══ DESKTOP TABLE ══ */}
        <div className={`${forceMobile ? 'hidden' : 'hidden md:block'} rounded-xl border border-slate-200 overflow-hidden`}>
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[700px] text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="text-left px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide">Tên sản phẩm</th>
                  <th className="text-center px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide">ĐVT</th>
                  <th className="text-right px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide whitespace-nowrap">Giá nhập</th>
                  <th className="text-right px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide whitespace-nowrap">Giá bán lẻ gợi ý</th>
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

                        {/* Giá nhập */}
                        <td className="px-4 py-3.5 text-right font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                          <div>{formatStoredVnd(item.purchase_price, formatVndExact)}</div>
                          <div className="flex justify-end font-normal"><VatSourceActions product={item} onOpenInvoice={openInvoice} onOpenHistory={fetchVatHistory} /></div>
                        </td>

                        {/* Giá bán */}
                        <td className="px-4 py-3.5 text-right font-bold text-[#1e3a5f] tabular-nums whitespace-nowrap">
                          {formatStoredVnd(item.suggested_retail_price, formatVndExact)}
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

                  {/* Card Body: Price Grid */}
                  <div className="px-4 pb-2 pt-1">
                    {/* Prices */}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="text-xs text-slate-400 font-medium mb-0.5">Giá nhập</div>
                        <div className="font-semibold text-slate-800 text-sm tabular-nums">
                          {formatStoredVnd(item.purchase_price, formatVndExact)}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-[#1e3a5f]/70 font-medium mb-0.5">Giá bán gợi ý</div>
                        <div className="font-bold text-[#1e3a5f] text-base tabular-nums">
                          {formatStoredVnd(item.suggested_retail_price, formatVndExact)}
                        </div>
                      </div>
                    </div>
                    <VatSourceActions product={item} onOpenInvoice={openInvoice} onOpenHistory={fetchVatHistory} />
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

      <VatHistorySheet
        product={vatHistoryProduct}
        sources={vatSources}
        loading={vatSourcesLoading}
        error={vatSourcesError}
        onClose={() => setVatHistoryProduct(null)}
        onRetry={() => fetchVatHistory(vatHistoryProduct)}
        onOpenInvoice={openInvoice}
      />

      <ToastContainer />
    </div>
  )
}
