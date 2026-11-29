import { Fragment, useState, useMemo, useEffect, useCallback, useRef } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { formatDateDisplay } from '../components/FormatDate'
import { formatVndExact } from '../components/FormatNumber'
import ConfirmDialog from '../components/ConfirmDialog'
import { useToast } from '../components/Toast'
import ZoomableImageViewer from '../components/ZoomableImageViewer'
import EditInvoiceDialog from '../components/EditInvoiceDialog'
import { deleteInvoiceAtomic, fetchAllRows, friendlyInvoiceError } from '../lib/invoiceSave'
import { normalizeSearch } from '../lib/priceBook'
import { fetchQuery, getQueryState } from '../lib/queryCache'
import { getProductDisplayName, isMissingDisplayNameColumnError } from '../lib/productPresentation'

const PAGE_SIZE = 10

// ── Inline SVG Icons (Lucide-style) ──────────────────────────────────────────
const IconTrash = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
    <path d="M10 11v6M14 11v6M9 6V4h6v2" />
  </svg>
)

const IconPencil = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />
  </svg>
)

const IconImage = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <polyline points="21 15 16 10 5 21" />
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

const IconChevronLeft = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="15 18 9 12 15 6" />
  </svg>
)

const IconChevronRight = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="9 18 15 12 9 6" />
  </svg>
)

const IconChevronDown = ({ size = 13 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="6 9 12 15 18 9" />
  </svg>
)

// ── Type Badge ────────────────────────────────────────────────────────────────
function TypeBadge({ type }) {
  if (type === 'RETAIL') {
    return (
      <span className="inline-flex items-center rounded-md bg-sky-50 border border-sky-200 px-2 py-0.5 text-xs font-semibold text-sky-700 whitespace-nowrap">
        Bán lẻ
      </span>
    )
  }
  return (
    <span className="inline-flex items-center rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-xs font-semibold text-indigo-700 whitespace-nowrap">
      VAT
    </span>
  )
}

// ── Skeletons ─────────────────────────────────────────────────────────────────
function SkeletonRow({ cols = 8 }) {
  return (
    <tr>
      {Array.from({ length: cols }).map((_, i) => (
        <td key={i} className="px-4 py-3.5">
          <div className="h-4 rounded-md bg-slate-100 animate-pulse" />
        </td>
      ))}
    </tr>
  )
}

function MobileCardSkeleton() {
  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
      <div className="flex justify-between px-4 py-3 border-b border-slate-100 bg-slate-50/60">
        <div className="h-3.5 w-24 rounded bg-slate-100 animate-pulse" />
        <div className="h-4 w-20 rounded bg-slate-100 animate-pulse" />
      </div>
      <div className="px-4 py-3 space-y-2.5">
        <div className="h-4 w-3/4 rounded bg-slate-100 animate-pulse" />
        <div className="flex gap-2">
          <div className="h-3 w-20 rounded bg-slate-100 animate-pulse" />
          <div className="h-4 w-14 rounded bg-slate-100 animate-pulse" />
        </div>
      </div>
      <div className="flex justify-between items-center px-4 py-2 border-t border-slate-100 bg-slate-50/40">
        <div className="h-3 w-16 rounded bg-slate-100 animate-pulse" />
        <div className="flex gap-1">
          <div className="h-7 w-7 rounded-lg bg-slate-100 animate-pulse" />
          <div className="h-7 w-7 rounded-lg bg-slate-100 animate-pulse" />
        </div>
      </div>
    </div>
  )
}

function InvoiceProductDetails({ products, loading, highlightedProductId }) {
  if (loading) {
    return <div className="space-y-2 p-4">{[1, 2].map(index => <div key={index} className="h-14 animate-pulse rounded-lg bg-slate-100" />)}</div>
  }
  if (!products.length) return <div className="p-4 text-center text-sm text-slate-400">Không có sản phẩm trong hóa đơn này.</div>
  return (
    <div className="space-y-2 bg-slate-50 px-4 py-3">
      <div className="mb-1 flex items-center justify-between">
        <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">Chi tiết sản phẩm</h4>
        <span className="text-xs text-slate-400">{products.length} mặt hàng</span>
      </div>
      {products.map((item, index) => {
        const retailPrice = calculateSmartRetailPrice(item.unit_price_after_vat)
        const isGift = item.row_type === 'KM'
        const highlighted = highlightedProductId && item.product_id === highlightedProductId
        return (
          <div key={item.id} data-product-id={item.product_id} className={`rounded-lg border bg-white p-3 transition ${highlighted ? 'border-blue-300 ring-2 ring-blue-200' : isGift ? 'border-amber-200' : 'border-slate-100'}`}>
            {highlighted && <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-blue-700">Sản phẩm đang đối chiếu</div>}
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="text-xs text-slate-400">{index + 1}.</span>
                <span className="break-words text-sm font-medium text-slate-800">{getProductDisplayName(item.products) || '—'}</span>
                {item.products?.display_name?.trim() && item.products.display_name.trim() !== item.products.product_name && (
                  <span className="basis-full break-words pl-5 text-xs text-slate-500">Tên gốc trong danh mục: {item.products.product_name}</span>
                )}
                {isGift && <span className="rounded-md border border-amber-200 bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-700">Quà tặng</span>}
              </div>
              <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-slate-500">SL: <strong>{(item.quantity || 0).toLocaleString('vi-VN')}</strong> {item.products?.unit || ''}</span>
            </div>
            {!isGift && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs">
                <span className="text-slate-500">Giá nhập: <strong className="tabular-nums text-slate-700">{Number(item.unit_price_after_vat || 0).toLocaleString('vi-VN')}đ</strong></span>
                <span className="font-semibold tabular-nums text-[#1e3a5f]">Bán lẻ: {retailPrice.toLocaleString('vi-VN')}đ</span>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function FocusedSourceView({
  invoice,
  products,
  invoiceLoading,
  productsLoading,
  unavailable,
  error,
  highlightedProductId,
  onBack,
  onRetry,
  onViewImage,
}) {
  const sourceLine = products.find(item => item.product_id === highlightedProductId)
  const supplier = invoice?.suppliers || {}
  const invoiceNumber = invoice?.invoice_number || invoice?.serial_number || '—'

  return (
    <div className="mx-auto w-full max-w-4xl">
      <button type="button" onClick={onBack} className="mb-3 inline-flex min-h-[40px] items-center gap-1 text-sm font-semibold text-[#1e3a5f] hover:underline">
        <IconChevronLeft size={15} /> Quay lại tra cứu giá
      </button>

      <div className="mb-4">
        <h1 className="m-0 text-xl font-bold text-brand-700 lg:text-2xl">VAT nguồn của sản phẩm</h1>
        <p className="mt-1 text-sm text-slate-500">Đối chiếu giá nhập với hóa đơn gốc.</p>
      </div>

      {invoiceLoading ? (
        <div className="card space-y-4">
          <div className="h-28 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-40 animate-pulse rounded-xl bg-slate-100" />
        </div>
      ) : unavailable ? (
        <div className="card border-amber-200 bg-amber-50 py-10 text-center">
          <div className="text-base font-bold text-amber-800">Hóa đơn nguồn không còn khả dụng</div>
          <p className="mt-2 text-sm text-amber-700">Liên kết nguồn được giữ nguyên và không được thay thế bằng hóa đơn khác.</p>
        </div>
      ) : error || !invoice ? (
        <div className="card border-rose-200 bg-rose-50 py-10 text-center">
          <div className="text-base font-bold text-rose-800">Không thể tải hóa đơn nguồn</div>
          <button type="button" onClick={onRetry} className="mt-4 min-h-[40px] rounded-lg bg-white px-4 text-sm font-semibold text-rose-700 shadow-sm">Thử lại</button>
        </div>
      ) : (
        <div className="space-y-4">
          <section className="overflow-hidden rounded-2xl border border-blue-200 bg-white shadow-sm">
            <div className="bg-blue-50/70 px-4 py-4 sm:px-5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-blue-700">Sản phẩm đang đối chiếu</div>
              {productsLoading ? (
                <div className="mt-3 h-14 animate-pulse rounded-lg bg-blue-100/70" />
              ) : sourceLine ? (
                <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <div className="min-w-0">
                    <div className="break-words text-base font-bold leading-snug text-slate-900">{getProductDisplayName(sourceLine.products) || '—'}</div>
                    {sourceLine.products?.display_name?.trim() && sourceLine.products.display_name.trim() !== sourceLine.products.product_name && (
                      <div className="mt-1 break-words text-xs text-slate-500">Tên gốc trong danh mục: {sourceLine.products.product_name}</div>
                    )}
                    {sourceLine.products?.unit && <div className="mt-1 text-xs text-slate-500">ĐVT: {sourceLine.products.unit}</div>}
                  </div>
                  <div className="shrink-0 sm:text-right">
                    <div className="text-xs font-medium text-slate-500">Giá nhập từ hóa đơn này</div>
                    <div className="mt-0.5 text-xl font-bold tabular-nums text-[#1e3a5f]">{formatVndExact(Number(sourceLine.unit_price_after_vat) || 0)} ₫</div>
                  </div>
                </div>
              ) : (
                <div className="mt-2 text-sm text-amber-700">Không tìm thấy dòng sản phẩm đã liên kết trong hóa đơn này.</div>
              )}
            </div>

            <div className="px-4 py-4 sm:px-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-slate-400">Hóa đơn nguồn</span>
                    <TypeBadge type={invoice.invoice_type} />
                  </div>
                  <div className="mt-2 break-words text-base font-bold text-slate-900">{supplier.company_name || 'Không có thông tin nhà cung cấp'}</div>
                  {supplier.tax_code && <div className="mt-1 text-xs text-slate-500">MST: <span className="tabular-nums">{supplier.tax_code}</span></div>}
                </div>
                <div className="grid shrink-0 grid-cols-2 gap-x-5 gap-y-2 text-sm sm:text-right">
                  <div>
                    <div className="text-xs text-slate-400">Ngày hóa đơn</div>
                    <div className="mt-0.5 font-semibold tabular-nums text-slate-700">{invoice.issue_date ? formatDateDisplay(invoice.issue_date) : '—'}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-400">Số hóa đơn</div>
                    <div className="mt-0.5 break-all font-semibold tabular-nums text-slate-700">{invoiceNumber}</div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-xs text-slate-400">Tổng thanh toán</div>
                    <div className="mt-0.5 font-bold tabular-nums text-emerald-700">{formatVndExact(Number(invoice.total_amount) || 0)} ₫</div>
                  </div>
                </div>
              </div>

              {invoice.image_url ? (
                <button type="button" onClick={() => onViewImage(invoice.image_url)} className="mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 text-sm font-semibold text-[#1e3a5f] transition hover:bg-blue-100 sm:w-auto">
                  <IconImage size={16} /> Xem ảnh hóa đơn gốc
                </button>
              ) : (
                <div className="mt-4 text-xs text-slate-400">Hóa đơn này chưa có ảnh gốc.</div>
              )}
            </div>
          </section>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <InvoiceProductDetails products={products} loading={productsLoading} highlightedProductId={highlightedProductId} />
          </section>
        </div>
      )}
    </div>
  )
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function calculateSmartRetailPrice(price) {
  if (!price || price <= 0) return 0
  if (price >= 2000) return Math.ceil(price * 1.15 / 1000) * 1000
  return Math.ceil(price * 1.15 / 100) * 100
}

// Months from now back to the oldest invoice (previously only the last 12
// months were selectable, so older invoices could not be found).
function generateMonthOptions(oldestIsoDate) {
  const options = [{ value: 'ALL', label: 'Tất cả thời gian' }]
  const now = new Date()
  let count = 12
  if (oldestIsoDate) {
    const [y, m] = oldestIsoDate.split('-').map(Number)
    count = Math.max(12, (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - m) + 1)
  }
  for (let i = 0; i < count; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const month = d.getMonth() + 1
    const year = d.getFullYear()
    options.push({
      value: `${year}-${String(month).padStart(2, '0')}`,
      label: `Tháng ${String(month).padStart(2, '0')}/${year}`,
    })
  }
  return options
}


async function loadLiveInvoices({ linkedInvoiceId, filterMonth, filterType }) {
  return fetchAllRows(() => buildInvoiceQuery({ linkedInvoiceId, filterMonth, filterType }))
}

function buildInvoiceQuery({ linkedInvoiceId, filterMonth, filterType }) {
  let query = supabase
    .from('invoices')
    .select('id, serial_number, invoice_number, issue_date, invoice_type, total_amount, notes, image_url, supplier_id, suppliers(company_name, tax_code)')
    .order('issue_date', { ascending: false })
    .order('id', { ascending: false })
  if (linkedInvoiceId) {
    query = query.eq('id', linkedInvoiceId)
  } else if (filterMonth && filterMonth !== 'ALL') {
    const [year, month] = filterMonth.split('-')
    const startDate = `${year}-${month}-01`
    const endDate = month === '12' ? `${parseInt(year) + 1}-01-01` : `${year}-${String(parseInt(month) + 1).padStart(2, '0')}-01`
    query = query.gte('issue_date', startDate).lt('issue_date', endDate)
  }
  if (!linkedInvoiceId && filterType === 'VAT') query = query.eq('invoice_type', 'VAT')
  else if (!linkedInvoiceId && filterType === 'RETAIL') query = query.eq('invoice_type', 'RETAIL')
  return query
}

async function loadOldestInvoiceDate() {
  const { data } = await supabase.from('invoices').select('issue_date').order('issue_date', { ascending: true }).limit(1)
  return data?.[0]?.issue_date || null
}

async function loadLiveInvoiceProducts(invoiceId) {
  let { data, error } = await supabase
    .from('price_history')
    .select('*, products(product_name, display_name, unit)')
    .eq('invoice_id', invoiceId)
    .order('created_at', { ascending: true })
  if (isMissingDisplayNameColumnError(error)) {
    ({ data, error } = await supabase
      .from('price_history')
      .select('*, products(product_name, unit)')
      .eq('invoice_id', invoiceId)
      .order('created_at', { ascending: true }))
  }
  if (error) throw error
  return data || []
}

// ── Main Component ────────────────────────────────────────────────────────────
export default function NhatKyHoaDon({ loadInvoices = loadLiveInvoices, loadInvoiceProducts = loadLiveInvoiceProducts }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const linkedInvoiceId = searchParams.get('invoiceId') || ''
  const highlightedProductId = searchParams.get('productId') || ''
  const isSourceView = Boolean(linkedInvoiceId) && searchParams.get('source') === 'price-book'
  const [invoices, setInvoices] = useState([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [filterMonth, setFilterMonth] = useState(() => {
    // Report drill-down links open a specific month (?month=YYYY-MM).
    const requested = searchParams.get('month')
    if (requested === 'ALL' || /^\d{4}-(0[1-9]|1[0-2])$/.test(requested || '')) return requested
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  })
  const [filterType, setFilterType] = useState(() => (['VAT', 'RETAIL'].includes(searchParams.get('type')) ? searchParams.get('type') : 'ALL'))
  const [expandedInvoiceId, setExpandedInvoiceId] = useState(null)
  const [invoiceProducts, setInvoiceProducts] = useState([])
  const [isLoadingProducts, setIsLoadingProducts] = useState(false)
  const [deleteId, setDeleteId] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [viewerImage, setViewerImage] = useState(null)
  const [linkedInvoiceUnavailable, setLinkedInvoiceUnavailable] = useState(false)
  const [invoiceLoadError, setInvoiceLoadError] = useState(null)
  const [monthOptions, setMonthOptions] = useState(() => generateMonthOptions(null))
  const [editingInvoice, setEditingInvoice] = useState(null)

  useEffect(() => {
    if (!isSupabaseConfigured()) return
    fetchQuery('invoices:oldest', loadOldestInvoiceDate, { staleMs: 5 * 60_000 }).then(oldest => setMonthOptions(generateMonthOptions(oldest))).catch(() => {})
  }, [])

  const { showToast, ToastContainer } = useToast()

  const fetchRequest = useRef(0)
  const fetchInvoices = useCallback(async () => {
    if (!isSupabaseConfigured()) { setLoading(false); return }
    const requestId = ++fetchRequest.current // latest filter wins
    // A month already opened in this session shows at once and is re-read in
    // the background when stale; any invoice write clears these entries.
    const key = loadInvoices === loadLiveInvoices ? `invoices:${linkedInvoiceId}|${filterMonth}|${filterType}` : null
    const cached = key ? getQueryState(key).data : null
    const show = (data) => {
      setInvoices(data)
      setLinkedInvoiceUnavailable(Boolean(linkedInvoiceId && !data.some(invoice => invoice.id === linkedInvoiceId)))
    }
    setPage(0)
    setExpandedInvoiceId(null)
    setInvoiceProducts([])
    if (cached) { show(cached); setLoading(false) } else setLoading(true)
    setInvoiceLoadError(null)
    try {
      const data = key
        ? await fetchQuery(key, () => loadInvoices({ linkedInvoiceId, filterMonth, filterType }), { staleMs: 30_000 })
        : await loadInvoices({ linkedInvoiceId, filterMonth, filterType })
      if (requestId !== fetchRequest.current) return
      // A background refresh only swaps the rows; it keeps the page and any open invoice.
      if (data !== cached) show(data)
    } catch (err) {
      if (requestId !== fetchRequest.current || cached) return // keep the cached list; it is retried on the next visit
      console.error('Lỗi fetch hóa đơn:', err)
      setInvoiceLoadError(err)
      showToast('Không thể tải danh sách hóa đơn.', 'error')
    } finally {
      if (requestId === fetchRequest.current) setLoading(false)
    }
  }, [filterMonth, filterType, linkedInvoiceId, loadInvoices])

  useEffect(() => { fetchInvoices() }, [fetchInvoices])

  // Accent-insensitive, every word must match ("anh duong 512" finds "Ánh Dương … 0000512").
  const filtered = useMemo(() => {
    const words = normalizeSearch(query).split(/\s+/).filter(Boolean)
    if (!words.length) return invoices
    return invoices.filter((row) => {
      const s = row.suppliers || {}
      const haystack = normalizeSearch([
        row.serial_number, row.invoice_number, row.invoice_type === 'RETAIL' ? 'ban le' : 'vat',
        s.company_name, s.tax_code, row.notes, formatDateDisplay(row.issue_date || ''),
      ].filter(Boolean).join(' '))
      return words.every(word => haystack.includes(word))
    })
  }, [invoices, query])
  const filteredTotal = useMemo(() => filtered.reduce((sum, row) => sum + (Number(row.total_amount) || 0), 0), [filtered])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const pageItems = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)

  const handleToggleExpand = async (invoiceId) => {
    if (expandedInvoiceId === invoiceId) {
      setExpandedInvoiceId(null); setInvoiceProducts([]); return
    }
    setExpandedInvoiceId(invoiceId)
    setIsLoadingProducts(true)
    setInvoiceProducts([])
    try {
      setInvoiceProducts(await loadInvoiceProducts(invoiceId))
    } catch {
      showToast('Không thể tải chi tiết sản phẩm.', 'error')
    } finally {
      setIsLoadingProducts(false)
    }
  }

  useEffect(() => {
    if (!linkedInvoiceId || loading || linkedInvoiceUnavailable || expandedInvoiceId === linkedInvoiceId) return
    handleToggleExpand(linkedInvoiceId)
  }, [expandedInvoiceId, linkedInvoiceId, linkedInvoiceUnavailable, loading])

  const handleDelete = async () => {
    if (!deleteId) return
    setDeleting(true)
    try {
      const invoice = invoices.find(i => i.id === deleteId)
      const display = invoice?.invoice_number || invoice?.serial_number || `HĐ ${deleteId.slice(0, 8)}`
      // One transaction: price rows + invoice, then each product's current price
      // is restored from its remaining purchases.
      await deleteInvoiceAtomic(supabase, deleteId)
      setInvoices(prev => prev.filter(i => i.id !== deleteId))
      if (expandedInvoiceId === deleteId) { setExpandedInvoiceId(null); setInvoiceProducts([]) }
      showToast(`Đã xóa hóa đơn ${display}. Giá nhập hiện hành đã được tính lại.`, 'success')
    } catch (err) {
      showToast(`Không xóa được hóa đơn: ${friendlyInvoiceError(err)}`, 'error')
    } finally {
      setDeleting(false); setDeleteId(null)
    }
  }

  const deleteDialogInvoice = deleteId ? invoices.find(i => i.id === deleteId) : null
  const deleteDialogDisplay = deleteDialogInvoice?.invoice_number || deleteDialogInvoice?.serial_number || ''

  const cleanStr = (v) => v && v !== 'null' && v !== '' ? v : null
  const focusedInvoice = linkedInvoiceId ? invoices.find(invoice => invoice.id === linkedInvoiceId) : null

  if (isSourceView) {
    return (
      <div>
        <FocusedSourceView
          invoice={focusedInvoice}
          products={invoiceProducts}
          invoiceLoading={loading}
          productsLoading={isLoadingProducts}
          unavailable={linkedInvoiceUnavailable}
          error={invoiceLoadError}
          highlightedProductId={highlightedProductId}
          onBack={() => navigate(-1)}
          onRetry={fetchInvoices}
          onViewImage={setViewerImage}
        />
        <ToastContainer />
        <ZoomableImageViewer imageUrl={viewerImage} onClose={() => setViewerImage(null)} />
      </div>
    )
  }

  // ── RENDER ────────────────────────────────────────────────────────────────
  return (
    <div>

      {/* Page Header */}
      <div className="mb-4">
        {location.state?.returnTo && (
          <button type="button" onClick={() => navigate(-1)} className="mb-2 inline-flex min-h-[40px] items-center gap-1 text-sm font-semibold text-[#1e3a5f] hover:underline">
            <IconChevronLeft size={15} /> Quay lại tra cứu giá
          </button>
        )}
        <h1 className="m-0 hidden text-2xl font-bold text-slate-900 md:block">Hóa đơn đã nhập</h1>
      </div>

      <div className="card">

        {linkedInvoiceId && (
          <div className={`mb-4 rounded-xl border px-4 py-3 text-sm ${linkedInvoiceUnavailable ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-blue-100 bg-blue-50 text-blue-800'}`}>
            {linkedInvoiceUnavailable ? 'Hóa đơn nguồn không còn khả dụng.' : 'Đang mở hóa đơn nguồn chính xác từ tra cứu giá.'}
          </div>
        )}

        {/* ── COHESIVE TOOLBAR ── */}
        <div className="flex flex-col gap-3 mb-4 lg:flex-row lg:items-center">

          {/* Search — expands on desktop */}
          <div className="flex items-center gap-2 lg:flex-1">
          <div className="relative flex-1">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">
              <IconSearch />
            </span>
            <input
              type="text"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(0) }}
              placeholder="Tìm công ty, MST, số hóa đơn"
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
            {/* Refresh */}
            <button
              type="button"
              onClick={fetchInvoices}
              disabled={loading}
              aria-label="Tải lại"
              title="Tải lại"
              className="hk-icon-btn h-11 w-11 shrink-0"
            >
              <IconRefresh />
            </button>
          </div>

          {/* Right-side controls */}
          <div className="flex flex-wrap items-center gap-2 min-[400px]:flex-nowrap">

            {/* Month dropdown */}
            <div className="relative min-w-0 basis-full min-[400px]:basis-auto min-[400px]:flex-1 sm:flex-none">
              <select
                value={filterMonth}
                onChange={(e) => setFilterMonth(e.target.value)}
                className="w-full sm:w-auto appearance-none pl-3 pr-8 py-2.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-700 font-medium outline-none focus:ring-2 focus:ring-[#1e3a5f]/20 focus:border-[#1e3a5f] hover:border-slate-300 transition cursor-pointer"
              >
                {monthOptions.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
              <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">
                <IconChevronDown />
              </span>
            </div>

            {/* Type filter pills */}
            <div className="flex rounded-lg border border-slate-200 overflow-hidden bg-slate-50">
              {[
                { key: 'ALL', label: 'Tất cả' },
                { key: 'VAT', label: 'VAT' },
                { key: 'RETAIL', label: 'Bán lẻ' },
              ].map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterType(key)}
                  className={`px-3 py-2 text-xs font-semibold transition-all duration-150 ${
                    filterType === key
                      ? 'bg-[#1e3a5f] text-white shadow-inner'
                      : 'bg-transparent text-slate-500 hover:text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

          </div>
        </div>

        {/* Results summary */}
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <span className="text-slate-500">{loading ? 'Đang tải…' : `${filtered.length} hóa đơn`}</span>
          {!loading && !invoiceLoadError && filtered.length > 0 && (
            <span className="text-slate-600">Tổng tiền: <strong className="tabular-nums text-slate-900">{formatVndExact(filteredTotal)} ₫</strong></span>
          )}
        </div>
        {invoiceLoadError && !loading && (
          <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
            <span>Không tải được danh sách hóa đơn. Kiểm tra mạng rồi thử lại.</span>
            <button type="button" onClick={fetchInvoices} className="hk-btn-secondary h-9">Thử lại</button>
          </div>
        )}

        {/* ══ DESKTOP TABLE ══ */}
        <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="text-center px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide whitespace-nowrap">Ngày xuất</th>
                <th className="text-center px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide">Loại</th>
                <th className="text-left px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide">Tên nhà cung cấp</th>
                <th className="text-center px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide">MST</th>
                <th className="text-center px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide">Ký hiệu</th>
                <th className="text-center px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide whitespace-nowrap">Số hóa đơn</th>
                <th className="text-right px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide whitespace-nowrap">Số tiền</th>
                <th className="text-center px-4 py-3 text-xs font-bold text-slate-600 uppercase tracking-wide w-20">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => <SkeletonRow key={i} cols={8} />)
              ) : pageItems.length > 0 ? (
                pageItems.map((row, idx) => {
                  const s = row.suppliers || {}
                  const displayName = s.company_name || null
                  const displayMst = cleanStr(s.tax_code)
                  const displaySymbol = cleanStr(row.serial_number)
                  const displayInvoiceNumber = cleanStr(row.invoice_number)

                  return (
                    <Fragment key={row.id}>
                    <tr
                      className={`transition-colors hover:bg-blue-50/30 ${idx % 2 === 1 ? 'bg-slate-50/30' : 'bg-white'}`}
                    >
                      <td className="px-4 py-3.5 text-slate-500 tabular-nums text-xs text-center whitespace-nowrap">
                        {row.issue_date ? formatDateDisplay(row.issue_date) : '—'}
                      </td>
                      <td className="px-4 py-3.5 text-center">
                        <TypeBadge type={row.invoice_type} />
                      </td>
                      <td className="px-4 py-3.5 text-slate-800 font-medium max-w-[220px]">
                        {displayName
                          ? <span className="line-clamp-1 text-sm">{displayName}</span>
                          : cleanStr(row.notes)
                            ? <span className="line-clamp-1 text-sm">{row.notes}</span>
                            : <span className="text-slate-400 italic text-xs font-normal">Mua lẻ (không ghi nơi mua)</span>
                        }
                      </td>
                      <td className="px-4 py-3.5 text-center text-slate-500 text-xs tabular-nums whitespace-nowrap">
                        {displayMst || <span className="text-slate-300">—</span>}
                      </td>
                      <td className="px-4 py-3.5 text-center text-slate-500 text-xs tabular-nums whitespace-nowrap">
                        {displaySymbol || <span className="text-slate-300">—</span>}
                      </td>
                      <td className="px-4 py-3.5 text-center text-slate-600 text-xs tabular-nums whitespace-nowrap">
                        {displayInvoiceNumber || <span className="text-slate-300">—</span>}
                      </td>
                      <td className="px-4 py-3.5 text-right font-bold text-slate-800 tabular-nums whitespace-nowrap">
                        {formatVndExact(Number(row.total_amount) || 0)}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center justify-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => handleToggleExpand(row.id)}
                            title="Xem chi tiết"
                            aria-label="Xem chi tiết hóa đơn"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-[#1e3a5f] hover:bg-blue-50 transition-all"
                          >
                            <IconChevronDown />
                          </button>
                          {row.image_url && (
                            <button
                              type="button"
                              onClick={() => setViewerImage(row.image_url)}
                              title="Xem ảnh hóa đơn"
                              aria-label="Xem ảnh hóa đơn"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-[#1e3a5f] hover:bg-blue-50 transition-all"
                            >
                              <IconImage />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setEditingInvoice(row)}
                            title="Sửa thông tin hóa đơn"
                            aria-label="Sửa thông tin hóa đơn"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-[#1e3a5f] hover:bg-blue-50 transition-all"
                          >
                            <IconPencil />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteId(row.id)}
                            title="Xóa hóa đơn"
                            aria-label="Xóa hóa đơn"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-all"
                          >
                            <IconTrash />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {expandedInvoiceId === row.id && (
                      <tr className="bg-slate-50"><td colSpan={8} className="p-0"><InvoiceProductDetails products={invoiceProducts} loading={isLoadingProducts} highlightedProductId={highlightedProductId} /></td></tr>
                    )}
                    </Fragment>
                  )
                })
              ) : (
                <tr>
                  <td colSpan={8} className="px-4 py-14 text-center text-slate-400 text-sm">
                    {invoiceLoadError ? '—' : query ? 'Không có hóa đơn khớp từ khóa.' : 'Không có hóa đơn nào trong kỳ này.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* ══ MOBILE CARDS ══ */}
        <div className="block md:hidden space-y-3">
          {loading ? (
            Array.from({ length: 3 }).map((_, i) => <MobileCardSkeleton key={i} />)
          ) : pageItems.length > 0 ? (
            pageItems.map((row) => {
              const s = row.suppliers || {}
              const isExpanded = expandedInvoiceId === row.id
              const displayName = s.company_name || null
              const displayInvoiceNumber = cleanStr(row.invoice_number) || cleanStr(row.serial_number)

              return (
                <div key={row.id} className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">

                  {/* Who, how much, when: enough to tell invoices apart at a glance. */}
                  <div className="px-4 pt-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 font-semibold text-slate-900 text-sm leading-snug">
                        {displayName || cleanStr(row.notes) || <span className="text-slate-400 italic font-normal text-xs">Mua lẻ (không ghi nơi mua)</span>}
                      </div>
                      <span className="shrink-0 text-sm font-bold text-emerald-600 tabular-nums">
                        {formatVndExact(Number(row.total_amount) || 0)}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span className="tabular-nums">{row.issue_date ? formatDateDisplay(row.issue_date) : '—'}</span>
                      {displayInvoiceNumber && (
                        <span>Số HĐ <span className="font-semibold text-slate-700 tabular-nums">{displayInvoiceNumber}</span></span>
                      )}
                      <TypeBadge type={row.invoice_type} />
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-between px-2 pb-1">
                    <button
                      type="button"
                      onClick={() => handleToggleExpand(row.id)}
                      aria-expanded={isExpanded}
                      className="min-h-[40px] px-2 text-xs font-semibold text-[#1e3a5f] hover:text-[#16304f] transition-colors"
                    >
                      {isExpanded ? 'Thu gọn' : 'Xem chi tiết'}
                    </button>
                    <div className="flex items-center gap-0.5">
                      {row.image_url && (
                        <button
                          type="button"
                          onClick={() => setViewerImage(row.image_url)}
                          title="Xem ảnh"
                          aria-label="Xem ảnh hóa đơn"
                          className="p-2 rounded-lg text-slate-400 hover:text-[#1e3a5f] hover:bg-blue-50 transition-all min-h-[40px] min-w-[40px] flex items-center justify-center"
                        >
                          <IconImage />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setEditingInvoice(row)}
                        title="Sửa thông tin"
                        aria-label="Sửa thông tin hóa đơn"
                        className="p-2 rounded-lg text-slate-400 hover:text-[#1e3a5f] hover:bg-blue-50 transition-all min-h-[40px] min-w-[40px] flex items-center justify-center"
                      >
                        <IconPencil />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteId(row.id)}
                        title="Xóa"
                        aria-label="Xóa hóa đơn"
                        className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-all min-h-[40px] min-w-[40px] flex items-center justify-center"
                      >
                        <IconTrash />
                      </button>
                    </div>
                  </div>

                  {/* Expanded detail */}
                  {isExpanded && (
                    <div className="border-t border-slate-100">
                      <InvoiceProductDetails products={invoiceProducts} loading={isLoadingProducts} highlightedProductId={highlightedProductId} />
                    </div>
                  )}
                </div>
              )
            })
          ) : (
            <div className="py-12 text-center text-slate-400 text-sm">{invoiceLoadError ? '' : query ? 'Không có hóa đơn khớp từ khóa.' : 'Không có hóa đơn nào trong kỳ này.'}</div>
          )}
        </div>

        {/* ── Pagination ── */}
        {!loading && filtered.length > PAGE_SIZE && (
          <div className="flex items-center justify-between mt-4 pt-4 border-t border-slate-100">
            <span className="text-xs text-slate-400 tabular-nums">
              Trang {page + 1} / {totalPages} &middot; {filtered.length} hóa đơn
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage(p => Math.max(0, p - 1))}
                className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                <IconChevronLeft />
              </button>
              <button
                type="button"
                disabled={page + 1 >= totalPages}
                onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}
                className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                <IconChevronRight />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Confirm Delete */}
      <ConfirmDialog
        open={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="Xóa hóa đơn"
        variant="danger"
        loading={deleting}
      >
        <p className="mb-2">Bạn có chắc chắn muốn xóa hóa đơn{deleteDialogDisplay ? ` số ${deleteDialogDisplay}` : ''}?</p>
        <p className="text-sm text-amber-600">Các dòng giá nhập của hóa đơn này cũng bị xóa; giá hiện hành của sản phẩm sẽ quay về lần nhập gần nhất còn lại. Không thể hoàn tác.</p>
      </ConfirmDialog>

      <EditInvoiceDialog
        invoice={editingInvoice}
        onClose={() => setEditingInvoice(null)}
        onSaved={(saved) => {
          setEditingInvoice(null)
          const movedMonth = saved?.issue_date?.slice(0, 7)
          if (movedMonth && filterMonth !== 'ALL' && movedMonth !== filterMonth) {
            showToast(`Đã cập nhật hóa đơn và chuyển sang tháng ${movedMonth.slice(5)}/${movedMonth.slice(0, 4)}.`, 'success')
          } else {
            showToast('Đã cập nhật hóa đơn.', 'success')
          }
          fetchInvoices()
        }}
      />

      <ToastContainer />

      {/* Image Viewer */}
      <ZoomableImageViewer imageUrl={viewerImage} onClose={() => setViewerImage(null)} />
    </div>
  )
}
