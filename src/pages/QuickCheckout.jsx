import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, Check, ChevronLeft, Clock, Flashlight, ImagePlus, Minus, Plus,
  ScanLine, Search, Trash2, X,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { formatVnd } from '../lib/money.js'
import {
  addProductToCart, createCheckoutDraft, fillMissingPrices, getCartSummary, isBelowMinimum,
  removeCartLine, restoreCheckoutDraft, setCartPrice, setCartQuantity,
} from '../lib/quickCheckout/cart.js'
import {
  buildCatalogIndex, rankRecognition, resolveVerifiedBarcode, searchCatalog,
} from '../lib/quickCheckout/catalog.js'
import {
  captureVideoFrame, compressImageFile, openCamera, primeFeedback, startDecoder, successFeedback,
} from '../lib/quickCheckout/cameraScanner.js'
import { ScanGate, classifyScanPayload } from '../lib/quickCheckout/scanEventGate.js'
import { recognizeCheckoutImage } from '../lib/quickCheckout/recognition.js'
import {
  attachSavedPrices, createQuickCheckoutRepository, isDefinitiveCheckoutRejection, sellingPriceKeyOf,
} from '../lib/quickCheckout/repository.js'
import { lineTotal, parseVnd } from '../lib/quickCheckout/money.js'
import { getCheckoutDraftStorageKey } from '../lib/quickCheckout/draftStorage.js'
import './quickCheckout.css'


const PREVIEW_PRODUCTS = [
  { id: 'preview-coca-330', product_ids: ['preview-coca-330'], product_name: 'Coca-Cola lon 330ml', display_name: 'Coca-Cola 330ml', product_code: 'CC330', unit: 'Lon', status: 'ACTIVE', purchase_price: 8600, minimum_selling_price: 9000, saved_selling_price: 10000 },
  { id: 'preview-haha-75', product_ids: ['preview-haha-75'], product_name: 'Mì Hảo Hảo tôm chua cay 75g', display_name: 'Mì Hảo Hảo tôm chua cay 75g', product_code: 'HH75', unit: 'Gói', status: 'ACTIVE', purchase_price: 3500, minimum_selling_price: 4000, saved_selling_price: 5000 },
  { id: 'preview-milk-180', product_ids: ['preview-milk-180'], product_name: 'Sữa tươi TH true MILK 180ml', display_name: 'Sữa tươi TH true MILK 180ml', product_code: 'TH180', unit: 'Hộp', status: 'ACTIVE', purchase_price: 7000, minimum_selling_price: 8000 },
  { id: 'preview-afc-wheat', product_ids: ['preview-afc-wheat'], product_name: 'AFC lúa mì 215.6GRX16', display_name: 'AFC lúa mì 215.6grx16', product_code: '', unit: 'Hộp', status: 'ACTIVE', purchase_price: 14000, minimum_selling_price: 15000 },
]
const PREVIEW_BARCODES = [
  { barcode: '8934588012112', product_id: 'preview-coca-330', unit_snapshot: 'Lon' },
  { barcode: '8936036020373', product_id: 'preview-haha-75', unit_snapshot: 'Gói' },
]

const money = value => (value == null ? '—' : formatVnd(value) + ' ₫')

const REASON_TEXT = {
  SIZE: 'khác trọng lượng',
  FLAVOR: 'khác vị',
  PACKAGING: 'khác bao bì',
}
const UNVERIFIED_TEXT = {
  SIZE: 'ảnh không thấy trọng lượng',
  FLAVOR: 'ảnh không thấy vị',
  PACKAGING: 'khác đơn vị bán',
}

function errorText(error) {
  const value = String(error?.code || '') + ' ' + String(error?.message || error || '')
  if (/Failed to fetch|NetworkError|fetch failed|FunctionsFetchError|timeout/i.test(value)) {
    return 'Mất kết nối. Đơn được giữ nguyên, bấm lại để thử.'
  }
  if (/PGRST202|Could not find the function|schema cache/i.test(value)) {
    return 'Máy chủ chưa sẵn sàng cho Bán hàng nhanh. Đơn được giữ trên máy.'
  }
  if (/PRODUCT_UNAVAILABLE/i.test(value)) return 'Có món vừa ngừng bán. Xóa món đó rồi hoàn tất lại.'
  if (/GROUP_NOT_VERIFIED/i.test(value)) return 'Có món không khớp danh mục. Xóa món đó và thêm lại.'
  if (/CONFLICT_REQUIRES_ADMIN/i.test(value)) return 'Mã này đã gắn với hàng khác. Cần quản trị sửa.'
  return 'Chưa lưu được. Đơn được giữ nguyên, thử lại.'
}

function cameraErrorText(error) {
  if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError' || error?.name === 'SecurityError') {
    return 'Chưa có quyền camera'
  }
  if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return 'Máy không có camera'
  return 'Không mở được camera'
}

// Drafts are kept per signed-in user so a shared counter phone never shows
// (or completes) another person's open order.
function readDraft(storageKey) {
  if (!storageKey) return createCheckoutDraft()
  try {
    return restoreCheckoutDraft(localStorage.getItem(storageKey))
  } catch {
    return createCheckoutDraft()
  }
}

function previewRepository() {
  let prices = PREVIEW_PRODUCTS.filter(p => p.saved_selling_price).map(p => ({ price_key: p.id, price_vnd: p.saved_selling_price }))
  const orders = []
  return {
    async loadCatalog() { return PREVIEW_PRODUCTS.map(({ saved_selling_price: _ignored, ...p }) => p) },
    async loadSellingPrices() { return prices },
    async saveSellingPrice(productId, price) {
      prices = [...prices.filter(row => row.price_key !== productId), { price_key: productId, price_vnd: price }]
      return { status: 'updated', price_key: productId }
    },
    async loadBarcodeMappings() { return PREVIEW_BARCODES },
    async confirmBarcodeMapping(barcode, productId) { return { status: 'created', barcode, product_id: productId } },
    async loadRecentOrders() { return orders },
    async completeOrder(draft) {
      const total = draft.items.reduce((sum, item) => sum + lineTotal(item.quantity, item.unit_price_vnd), 0)
      const order = {
        id: 'xem-thu-' + draft.idempotencyKey.slice(0, 8),
        completed_at: new Date().toISOString(),
        total_amount_vnd: total,
        quick_checkout_order_items: draft.items.map(item => ({ ...item, line_total_vnd: lineTotal(item.quantity, item.unit_price_vnd) })),
      }
      orders.unshift(order)
      return { orderId: order.id, total, status: 'completed', costChangedProductIds: [] }
    },
  }
}

function observedLabel(attributes) {
  return [attributes.brand, attributes.flavor, attributes.size].filter(Boolean).join(' · ') || 'Hàng trong ảnh'
}

// ── Main screen ───────────────────────────────────────────────────────────

export default function QuickCheckout({ preview = false, userId = null, userRole = 'STAFF', repository: repositoryProp, client = supabase }) {
  const draftKey = getCheckoutDraftStorageKey(userId, { preview })
  const repository = useMemo(
    () => repositoryProp || (preview ? previewRepository() : createQuickCheckoutRepository(client)),
    [client, preview, repositoryProp],
  )
  const [draft, setDraft] = useState(() => readDraft(draftKey))
  const [products, setProducts] = useState([])
  const [catalogState, setCatalogState] = useState('loading')
  const [mappings, setMappings] = useState([])
  const [search, setSearch] = useState('')
  const [scannerOpen, setScannerOpen] = useState(false)
  const [priceLineId, setPriceLineId] = useState(null)
  const [lineSheetId, setLineSheetId] = useState(null)
  const [recentOpen, setRecentOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState(null)
  const [flashLineId, setFlashLineId] = useState(null)
  const draftRef = useRef(draft)
  draftRef.current = draft

  const index = useMemo(() => buildCatalogIndex(products), [products])
  const productById = useMemo(() => new Map(products.flatMap(product =>
    (product.product_ids?.length ? product.product_ids : [product.id]).map(id => [id, product]))), [products])
  const mappingMap = useMemo(() => new Map(mappings.map(row => [row.barcode, row])), [mappings])
  const results = useMemo(() => searchCatalog(index, search, 30), [index, search])
  const summary = useMemo(() => getCartSummary(draft.items), [draft.items])
  const locked = draft.completion_pending === true

  const loadAll = useCallback(async () => {
    const [catalog, prices, barcodeRows] = await Promise.all([
      repository.loadCatalog(),
      repository.loadSellingPrices().catch(() => []),
      repository.loadBarcodeMappings().catch(() => []),
    ])
    setProducts(attachSavedPrices(catalog || [], prices || []))
    setMappings(barcodeRows || [])
  }, [repository])

  useEffect(() => {
    let cancelled = false
    setCatalogState('loading')
    loadAll()
      .then(() => { if (!cancelled) setCatalogState('ready') })
      .catch(() => { if (!cancelled) setCatalogState('error') })
    return () => { cancelled = true }
  }, [loadAll])

  useEffect(() => {
    if (!draftKey) return
    try {
      localStorage.setItem(draftKey, JSON.stringify(draft))
    } catch {
      // Storage can be unavailable (private mode); the order stays in memory.
    }
  }, [draft, draftKey])

  useEffect(() => {
    if (!flashLineId) return undefined
    const timer = setTimeout(() => setFlashLineId(null), 900)
    return () => clearTimeout(timer)
  }, [flashLineId])

  // Every mutation goes through here so a failed rule never throws inside
  // React's state updater.
  function mutate(change, orderKey = null) {
    const current = draftRef.current
    if (current.completion_pending) return false
    if (orderKey && orderKey !== current.idempotencyKey) return false
    try {
      const items = change(current.items)
      const next = { ...current, items }
      draftRef.current = next
      setDraft(next)
      return true
    } catch (error) {
      const code = String(error?.message || '')
      setNotice({ tone: 'bad', text: code === 'QUANTITY_LIMIT' ? 'Tối đa 999 cho một món' : code === 'CART_LINE_LIMIT' ? 'Đơn tối đa 200 dòng' : 'Không thêm được món này' })
      return false
    }
  }

  function addProduct(product, { barcode = null, orderKey = null } = {}) {
    const before = new Set(draftRef.current.items.map(item => item.line_id))
    const ok = mutate(items => addProductToCart(items, product, { barcode }), orderKey)
    if (!ok) return null
    const line = draftRef.current.items.find(item => item.product_id === product.id && !before.has(item.line_id))
      || [...draftRef.current.items].reverse().find(item => item.product_id === product.id)
    setFlashLineId(line?.line_id || null)
    setNotice(null)
    return line
  }

  function pickFromSearch(product) {
    const line = addProduct(product)
    setSearch('')
    if (line && line.unit_price_vnd == null) setPriceLineId(line.line_id)
  }

  async function savePrice(lineId, price, saveAsDefault) {
    const line = draftRef.current.items.find(item => item.line_id === lineId)
    if (!line) return
    mutate(items => setCartPrice(items, lineId, price))
    setPriceLineId(null)
    if (!saveAsDefault) return
    try {
      await repository.saveSellingPrice(line.product_id, price)
      const key = sellingPriceKeyOf(line.product_id)
      setProducts(current => current.map(product => {
        const ids = product.product_ids?.length ? product.product_ids : [product.id]
        return ids.some(id => sellingPriceKeyOf(id) === key) ? { ...product, saved_selling_price: price } : product
      }))
      mutate(items => fillMissingPrices(items, line.product_ids_snapshot, price))
    } catch (error) {
      setNotice({ tone: 'bad', text: 'Chưa lưu được giá mặc định. Giá trong đơn này vẫn giữ.' })
    }
  }

  async function completeOrder() {
    if (!summary.canComplete || saving) return
    const snapshot = { ...draftRef.current, completion_pending: true }
    draftRef.current = snapshot
    setDraft(snapshot)
    setSaving(true)
    setNotice(null)
    try {
      const result = await repository.completeOrder(snapshot)
      const next = createCheckoutDraft()
      draftRef.current = next
      setDraft(next)
      setNotice({ tone: 'ok', text: 'Đã lưu đơn · ' + money(result.total), done: true })
      if (result.costChangedProductIds?.length) loadAll().catch(() => {})
    } catch (error) {
      setNotice({ tone: 'bad', text: errorText(error) })
      // A timeout may hide a committed order: keep the same key and items
      // locked so a retry is idempotent. Unlock only on a definite rejection.
      if (isDefinitiveCheckoutRejection(error)) {
        const unlocked = { ...draftRef.current, completion_pending: false }
        draftRef.current = unlocked
        setDraft(unlocked)
      }
    } finally {
      setSaving(false)
    }
  }

  const priceLine = draft.items.find(item => item.line_id === priceLineId)
  const sheetLine = draft.items.find(item => item.line_id === lineSheetId)
  const priceProduct = priceLine ? productById.get(priceLine.product_id) : null

  let ctaText = 'Hoàn tất'
  if (saving) ctaText = 'Đang lưu…'
  else if (locked) ctaText = 'Thử lưu lại'
  else if (summary.missingPriceCount) ctaText = 'Còn ' + summary.missingPriceCount + ' món chưa giá'

  return (
    <div className="qc">
      <header className="qc-head">
        <h1>Bán hàng</h1>
        <button type="button" className="qc-link" onClick={() => setRecentOpen(true)}>
          <Clock size={16} /> Đơn gần đây
        </button>
      </header>

      <div className="qc-searchrow">
        <label className="qc-search">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder={catalogState === 'loading' ? 'Đang tải danh mục…' : 'Tìm tên hàng'}
            disabled={locked}
            aria-label="Tìm tên hàng"
            enterKeyHint="search"
          />
          {search && <button type="button" className="qc-clear" aria-label="Xóa tìm kiếm" onClick={() => setSearch('')}><X size={16} /></button>}
        </label>
        <button
          type="button"
          className="qc-scan-btn"
          onClick={() => { primeFeedback(); setScannerOpen(true) }}
          disabled={locked || catalogState !== 'ready'}
          aria-label="Quét"
        >
          <ScanLine size={24} />
        </button>
        <button type="button" className="qc-recent-icon" aria-label="Đơn gần đây" onClick={() => setRecentOpen(true)}>
          <Clock size={20} />
        </button>
      </div>

      {catalogState === 'error' && (
        <div className="qc-banner bad">
          <AlertTriangle size={16} /> Chưa tải được danh mục
          <button type="button" onClick={() => { setCatalogState('loading'); loadAll().then(() => setCatalogState('ready')).catch(() => setCatalogState('error')) }}>Thử lại</button>
        </div>
      )}

      {search ? (
        <ul className="qc-results" aria-label="Kết quả tìm">
          {results.length === 0 && <li className="qc-empty">Không tìm thấy hàng</li>}
          {results.map(product => (
            <li key={product.id}>
              <button type="button" onClick={() => pickFromSearch(product)}>
                <span className="name">{product.display_name}</span>
                <span className="meta">{product.unit}{product.saved_selling_price ? ' · ' + money(product.saved_selling_price) : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <section className="qc-cart" aria-label="Đơn hiện tại">
          {draft.items.length === 0 ? (
            <p className="qc-empty">Quét mã hoặc tìm tên hàng</p>
          ) : draft.items.map(item => {
            const total = lineTotal(item.quantity, item.unit_price_vnd)
            const low = isBelowMinimum(item)
            return (
              <div key={item.line_id} className={'qc-row' + (flashLineId === item.line_id ? ' flash' : '')}>
                <button type="button" className="qc-row-main" onClick={() => setLineSheetId(item.line_id)} disabled={locked}>
                  <span className="name">{item.display_name_snapshot}</span>
                  <span className="meta">
                    {item.unit_price_vnd == null ? (
                      <span className="qc-chip need" role="button" tabIndex={-1} onClick={event => { event.stopPropagation(); if (!locked) setPriceLineId(item.line_id) }}>Nhập giá</span>
                    ) : (
                      <span className={'price' + (low ? ' low' : '')} onClick={event => { event.stopPropagation(); if (!locked) setPriceLineId(item.line_id) }}>
                        {low && <AlertTriangle size={13} aria-label="Giá dưới mức tối thiểu" />}{money(item.unit_price_vnd)}
                      </span>
                    )}
                    <span className="unit">/{item.unit_snapshot}</span>
                    {total != null && <span className="total">{money(total)}</span>}
                  </span>
                </button>
                <div className="qc-step">
                  <button type="button" aria-label="Bớt một" disabled={locked} onClick={() => (item.quantity > 1
                    ? mutate(items => setCartQuantity(items, item.line_id, item.quantity - 1))
                    : mutate(items => removeCartLine(items, item.line_id)))}>
                    {item.quantity > 1 ? <Minus size={18} /> : <Trash2 size={17} />}
                  </button>
                  <span className="q">{item.quantity}</span>
                  <button type="button" aria-label="Thêm một" disabled={locked || item.quantity >= 999}
                    onClick={() => mutate(items => setCartQuantity(items, item.line_id, item.quantity + 1))}>
                    <Plus size={18} />
                  </button>
                </div>
              </div>
            )
          })}
        </section>
      )}

      <div className="qc-bar">
        {notice && (
          <div className={'qc-notice ' + notice.tone} role="status">
            {notice.tone === 'ok' ? <Check size={16} /> : <AlertTriangle size={16} />}
            <span>{notice.text}</span>
            <button type="button" aria-label="Đóng" onClick={() => setNotice(null)}><X size={14} /></button>
          </div>
        )}
        <div className="qc-bar-inner">
          <div className="sum">
            <small>{summary.itemCount} món{summary.belowMinimumCount ? ' · ' + summary.belowMinimumCount + ' dưới giá tối thiểu' : ''}</small>
            <strong>{money(summary.total ?? (draft.items.length ? null : 0))}</strong>
          </div>
          <button
            type="button"
            className={'qc-cta' + (summary.missingPriceCount && !locked ? ' wait' : '')}
            disabled={saving || draft.items.length === 0}
            onClick={() => {
              if (summary.missingPriceCount && !locked) {
                setPriceLineId(draft.items.find(item => item.unit_price_vnd == null)?.line_id || null)
              } else {
                completeOrder()
              }
            }}
          >
            {ctaText}
          </button>
        </div>
      </div>

      {scannerOpen && (
        <ScannerScreen
          client={client}
          preview={preview}
          index={index}
          productById={productById}
          mappingMap={mappingMap}
          orderKey={draft.idempotencyKey}
          summary={summary}
          userRole={userRole}
          repository={repository}
          onAdd={(product, options) => addProduct(product, options)}
          onMapped={row => setMappings(current => [...current.filter(item => item.barcode !== row.barcode), row])}
          onClose={() => setScannerOpen(false)}
        />
      )}

      {priceLine && (
        <PriceSheet
          line={priceLine}
          savedPrice={priceProduct?.saved_selling_price ?? null}
          onCancel={() => setPriceLineId(null)}
          onSave={(price, saveAsDefault) => savePrice(priceLine.line_id, price, saveAsDefault)}
        />
      )}

      {sheetLine && (
        <LineSheet
          line={sheetLine}
          onClose={() => setLineSheetId(null)}
          onPrice={() => { setLineSheetId(null); setPriceLineId(sheetLine.line_id) }}
          onQuantity={quantity => mutate(items => setCartQuantity(items, sheetLine.line_id, quantity))}
          onRemove={() => { mutate(items => removeCartLine(items, sheetLine.line_id)); setLineSheetId(null) }}
        />
      )}

      {recentOpen && <RecentOrders repository={repository} onClose={() => setRecentOpen(false)} />}
    </div>
  )
}

// ── Price sheet ───────────────────────────────────────────────────────────

function PriceSheet({ line, savedPrice, onCancel, onSave }) {
  const [text, setText] = useState(line.unit_price_vnd ? formatVnd(line.unit_price_vnd) : '')
  // First price for a product becomes its default; changing an existing
  // default is for this order only unless the operator ticks it.
  const [asDefault, setAsDefault] = useState(savedPrice == null)
  const price = parseVnd(text)
  const minimum = line.minimum_price_snapshot_vnd
  const low = price != null && minimum != null && price < minimum
  const submit = event => {
    event.preventDefault()
    if (price != null) onSave(price, asDefault && price !== savedPrice)
  }
  return (
    <Sheet onClose={onCancel} label="Giá bán">
      <form onSubmit={submit}>
        <h2>{line.display_name_snapshot}</h2>
        <p className="qc-sub">Giá bán / {line.unit_snapshot}</p>
        <label className="qc-money">
          <input
            autoFocus
            inputMode="numeric"
            value={text}
            onChange={event => {
              const digits = event.target.value.replace(/\D/g, '').slice(0, 12)
              setText(digits ? formatVnd(Number(digits)) : '')
            }}
            aria-label="Giá bán"
          />
          <span>₫</span>
        </label>
        <div className="qc-hint">
          {minimum != null ? <span>Tối thiểu <b>{money(minimum)}</b></span> : <span>Chưa có giá nhập</span>}
          {savedPrice != null && <span>Giá đang dùng <b>{money(savedPrice)}</b></span>}
        </div>
        {low && <p className="qc-warn"><AlertTriangle size={14} /> Giá dưới mức tối thiểu</p>}
        <div className="qc-quick">
          {savedPrice != null && <button type="button" onClick={() => setText(formatVnd(savedPrice))}>{money(savedPrice)}</button>}
          {minimum != null && minimum !== savedPrice && <button type="button" onClick={() => setText(formatVnd(minimum))}>{money(minimum)}</button>}
        </div>
        <label className="qc-check">
          <input type="checkbox" checked={asDefault} onChange={event => setAsDefault(event.target.checked)} />
          <span>{savedPrice == null ? 'Dùng giá này cho lần sau' : 'Đổi giá mặc định cho lần sau'}</span>
        </label>
        <div className="qc-actions">
          <button type="button" className="qc-btn" onClick={onCancel}>Hủy</button>
          <button type="submit" className="qc-btn primary" disabled={price == null}>Xong</button>
        </div>
      </form>
    </Sheet>
  )
}

function LineSheet({ line, onClose, onPrice, onQuantity, onRemove }) {
  const total = lineTotal(line.quantity, line.unit_price_vnd)
  return (
    <Sheet onClose={onClose} label="Sửa món">
      <h2>{line.display_name_snapshot}</h2>
      <p className="qc-sub">{line.unit_snapshot}{total != null ? ' · ' + money(total) : ''}</p>
      <div className="qc-line-grid">
        <span>Số lượng</span>
        <div className="qc-step big">
          <button type="button" aria-label="Bớt một" disabled={line.quantity <= 1} onClick={() => onQuantity(line.quantity - 1)}><Minus size={20} /></button>
          <input
            inputMode="numeric"
            value={line.quantity}
            aria-label="Số lượng"
            onChange={event => {
              const value = Number(event.target.value.replace(/\D/g, ''))
              if (value >= 1 && value <= 999) onQuantity(value)
            }}
          />
          <button type="button" aria-label="Thêm một" disabled={line.quantity >= 999} onClick={() => onQuantity(line.quantity + 1)}><Plus size={20} /></button>
        </div>
        <span>Giá bán</span>
        <button type="button" className="qc-btn" onClick={onPrice}>{line.unit_price_vnd == null ? 'Nhập giá' : money(line.unit_price_vnd)}</button>
      </div>
      <div className="qc-actions">
        <button type="button" className="qc-btn danger" onClick={onRemove}><Trash2 size={16} /> Xóa món</button>
        <button type="button" className="qc-btn primary" onClick={onClose}>Xong</button>
      </div>
    </Sheet>
  )
}

function RecentOrders({ repository, onClose }) {
  const [orders, setOrders] = useState(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    repository.loadRecentOrders(20)
      .then(rows => { if (!cancelled) setOrders(rows) })
      .catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true }
  }, [repository])
  return (
    <Sheet onClose={onClose} label="Đơn gần đây" tall>
      <h2>Đơn gần đây</h2>
      {failed && <p className="qc-empty">Chưa tải được đơn</p>}
      {!failed && orders == null && <p className="qc-empty">Đang tải…</p>}
      {orders?.length === 0 && <p className="qc-empty">Chưa có đơn nào</p>}
      <ul className="qc-orders">
        {orders?.map(order => (
          <li key={order.id}>
            <div className="top">
              <span>{new Date(order.completed_at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}</span>
              <b>{money(Number(order.total_amount_vnd))}</b>
            </div>
            <div className="items">
              {(order.quick_checkout_order_items || []).map((item, position) => (
                <span key={position}>{item.quantity} × {item.display_name_snapshot}</span>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </Sheet>
  )
}

function Sheet({ children, onClose, label, tall = false }) {
  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <>
      <div className="qc-scrim" onClick={onClose} />
      <div className={'qc-sheet' + (tall ? ' tall' : '')} role="dialog" aria-modal="true" aria-label={label}>
        <div className="qc-grab" />
        {children}
      </div>
    </>
  )
}

// ── Scanner screen ────────────────────────────────────────────────────────

function ScannerScreen({
  client, preview, index, productById, mappingMap, orderKey, summary, userRole, repository,
  onAdd, onMapped, onClose,
}) {
  const [mode, setMode] = useState('barcode')
  const [camera, setCamera] = useState({ state: 'starting', error: '' })
  const [torch, setTorch] = useState(false)
  const [message, setMessage] = useState({ tone: 'idle', text: 'Đưa mã vào khung' })
  const [unknownCode, setUnknownCode] = useState(null)
  const [recognition, setRecognition] = useState(null)
  const [busy, setBusy] = useState(false)
  const videoRef = useRef(null)
  const cameraRef = useRef(null)
  const decoderRef = useRef(null)
  const gateRef = useRef(new ScanGate(orderKey))
  const requestRef = useRef({ id: 0, controller: null })
  const fileRef = useRef(null)
  const handlerRef = useRef(null)

  useEffect(() => { gateRef.current.reset(orderKey) }, [orderKey])

  // Camera: one stream for both modes; stopped on close, unmount and when
  // the page is hidden (screen off, app switch), reopened when visible.
  useEffect(() => {
    let cancelled = false
    async function start() {
      setCamera({ state: 'starting', error: '' })
      try {
        const opened = await openCamera(videoRef.current)
        if (cancelled) { opened.stop(); return }
        cameraRef.current = opened
        setCamera({ state: 'on', error: '', torchSupported: opened.torchSupported })
      } catch (error) {
        if (!cancelled) setCamera({ state: 'error', error: cameraErrorText(error) })
      }
    }
    function stop() {
      decoderRef.current?.stop()
      decoderRef.current = null
      cameraRef.current?.stop()
      cameraRef.current = null
      setTorch(false)
    }
    function onVisibility() {
      if (document.visibilityState === 'hidden') {
        stop()
        setCamera({ state: 'paused', error: '' })
      } else if (!cameraRef.current) {
        start()
      }
    }
    start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      stop()
      requestRef.current.controller?.abort()
    }
  }, [])

  // Decoder runs only in barcode mode, on the open stream.
  useEffect(() => {
    if (camera.state !== 'on' || mode !== 'barcode') return undefined
    let cancelled = false
    startDecoder(videoRef.current, (code, format) => handlerRef.current?.(code, format))
      .then(decoder => {
        if (cancelled) decoder.stop()
        else decoderRef.current = decoder
      })
      .catch(() => { if (!cancelled) setMessage({ tone: 'bad', text: 'Máy không đọc được mã vạch' }) })
    return () => {
      cancelled = true
      decoderRef.current?.stop()
      decoderRef.current = null
    }
  }, [camera.state, mode])

  const sheetOpen = Boolean(unknownCode || recognition)
  useEffect(() => {
    if (sheetOpen) gateRef.current.pause()
    else gateRef.current.resume()
  }, [sheetOpen])

  handlerRef.current = (code, format) => {
    const event = gateRef.current.frame(code)
    if (!event) return
    const payload = classifyScanPayload(event.code, format)
    if (payload.kind === 'PAYMENT_QR') { setMessage({ tone: 'bad', text: 'Mã thanh toán, không phải mã hàng' }); return }
    if (payload.kind !== 'GTIN') { setMessage({ tone: 'bad', text: 'Chưa nhận diện được' }); return }
    const resolved = resolveVerifiedBarcode(payload.gtin, mappingMap, productById)
    if (resolved.outcome === 'MATCHED') {
      const line = onAdd(resolved.product, { barcode: payload.gtin, orderKey: event.orderKey })
      if (line) {
        successFeedback()
        setMessage({ tone: 'ok', text: '+1 ' + resolved.product.display_name })
      }
      return
    }
    setUnknownCode({ gtin: payload.gtin, existing: resolved.mapping || null, reason: resolved.reason })
    setMessage({ tone: 'warn', text: 'Không tìm thấy hàng' })
  }

  async function recognize(blob) {
    if (busy) return
    const id = requestRef.current.id + 1
    requestRef.current.controller?.abort()
    const controller = new AbortController()
    requestRef.current = { id, controller, orderKey }
    setBusy(true)
    setMessage({ tone: 'idle', text: 'Đang nhận diện…' })
    try {
      const response = preview
        ? { recognition: { product_count: 1, products: [{ brand: 'AFC', flavor: 'Vị Lúa Mì', size: '258 g', packaging: 'bag', product_type: 'cracker', variant: '', visible_text: '', barcode: '' }] } }
        : await recognizeCheckoutImage(client, blob, { signal: controller.signal })
      // A late answer for an earlier photo or an order already completed is dropped.
      if (requestRef.current.id !== id || requestRef.current.orderKey !== orderKey) return
      const ranked = rankRecognition(response.recognition, index)
      if (!ranked.productCount) {
        setMessage({ tone: 'bad', text: 'Chưa nhận diện được' })
        return
      }
      setRecognition(ranked)
      setMessage({ tone: 'idle', text: ranked.outcome === 'NOT_FOUND' ? 'Không tìm thấy hàng' : 'Chọn đúng sản phẩm' })
    } catch (error) {
      if (error?.name !== 'AbortError' && requestRef.current.id === id) {
        setMessage({ tone: 'bad', text: /429/.test(String(error?.context?.status || error?.message)) ? 'Đang bận, thử lại sau ít giây' : 'Chưa nhận diện được' })
      }
    } finally {
      if (requestRef.current.id === id) setBusy(false)
    }
  }

  async function shoot() {
    try {
      recognize(await captureVideoFrame(videoRef.current))
    } catch {
      setMessage({ tone: 'bad', text: 'Chưa chụp được, thử lại' })
    }
  }

  async function pickFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      recognize(await compressImageFile(file))
    } catch {
      setMessage({ tone: 'bad', text: 'Ảnh không dùng được' })
    }
  }

  function choose(product) {
    const line = onAdd(product, { orderKey })
    setRecognition(null)
    if (line) {
      successFeedback()
      setMessage({ tone: 'ok', text: '+1 ' + product.display_name })
    }
  }

  async function mapAndAdd(product, reason = null) {
    const code = unknownCode
    if (!code) return
    try {
      await repository.confirmBarcodeMapping(code.gtin, product.id, reason)
      onMapped({ barcode: code.gtin, product_id: product.id, unit_snapshot: product.unit, product_name_snapshot: product.product_name })
      setUnknownCode(null)
      const line = onAdd(product, { barcode: code.gtin, orderKey })
      if (line) {
        successFeedback()
        setMessage({ tone: 'ok', text: '+1 ' + product.display_name })
      }
    } catch (error) {
      setMessage({ tone: 'bad', text: errorText(error) })
    }
  }

  return (
    <div className="qc-scanner" role="dialog" aria-modal="true" aria-label="Quét">
      <video ref={videoRef} className="qc-video" playsInline muted />
      <div className="qc-scanner-top">
        <button type="button" className="qc-round" aria-label="Quay lại đơn" onClick={onClose}><ChevronLeft size={22} /></button>
        <div className="qc-modes" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'barcode'} className={mode === 'barcode' ? 'on' : ''}
            onClick={() => { setMode('barcode'); setMessage({ tone: 'idle', text: 'Đưa mã vào khung' }) }}>Mã vạch / QR</button>
          <button type="button" role="tab" aria-selected={mode === 'image'} className={mode === 'image' ? 'on' : ''}
            onClick={() => { setMode('image'); setMessage({ tone: 'idle', text: 'Đặt sản phẩm vào khung' }) }}>Ảnh sản phẩm</button>
        </div>
        {camera.torchSupported ? (
          <button type="button" className={'qc-round' + (torch ? ' lit' : '')} aria-label="Đèn" aria-pressed={torch}
            onClick={async () => { if (await cameraRef.current?.setTorch(!torch)) setTorch(!torch) }}>
            <Flashlight size={20} />
          </button>
        ) : <span className="qc-round ghost" />}
      </div>

      {camera.state === 'on' && (
        <div className={'qc-frame ' + mode + (message.tone === 'ok' ? ' hit' : '')} aria-hidden="true" />
      )}
      {(camera.state === 'error' || camera.state === 'paused' || camera.state === 'starting') && (
        <div className="qc-camera-msg">
          {camera.state === 'error' ? camera.error : camera.state === 'paused' ? 'Camera tạm dừng' : 'Đang mở camera…'}
          {camera.state === 'error' && mode === 'image' && <span>Vẫn có thể chọn ảnh</span>}
        </div>
      )}

      <div className="qc-scanner-bottom">
        <p className={'qc-pill ' + message.tone} role="status" aria-live="polite">{message.text}</p>
        {mode === 'image' && (
          <div className="qc-shoot">
            <button type="button" className="qc-round" aria-label="Chọn ảnh" onClick={() => fileRef.current?.click()} disabled={busy}><ImagePlus size={20} /></button>
            <button type="button" className="qc-shutter" aria-label="Chụp" onClick={shoot} disabled={busy || camera.state !== 'on'}><span /></button>
            <span className="qc-round ghost" />
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickFile} />
          </div>
        )}
        <div className="qc-order">
          <span>{summary.itemCount} món · {money(summary.total ?? null)}</span>
          <button type="button" className="qc-btn primary" onClick={onClose}>Xong</button>
        </div>
      </div>

      {recognition && (
        <CandidateSheet
          result={recognition}
          onChoose={choose}
          onClose={() => setRecognition(null)}
          index={index}
        />
      )}
      {unknownCode && (
        <UnknownBarcodeSheet
          code={unknownCode}
          index={index}
          productById={productById}
          userRole={userRole}
          onChoose={mapAndAdd}
          onClose={() => setUnknownCode(null)}
        />
      )}
    </div>
  )
}

function CandidateSheet({ result, onChoose, onClose, index }) {
  const [query, setQuery] = useState('')
  const found = useMemo(() => searchCatalog(index, query, 8), [index, query])
  return (
    <Sheet onClose={onClose} label="Chọn đúng sản phẩm" tall>
      <h2>{result.outcome === 'NOT_FOUND' ? 'Không tìm thấy hàng' : 'Chọn đúng sản phẩm'}</h2>
      {result.productCount > 1 && <p className="qc-sub">Ảnh có {result.productCount} sản phẩm. Chọn từng món.</p>}
      {result.groups.map((group, position) => (
        <div key={position} className="qc-cand-group">
          <p className="qc-observed">{observedLabel(group.attributes)}</p>
          {group.candidates.map(product => (
            <button key={product.id} type="button" className="qc-cand" onClick={() => onChoose(product)}>
              <span className="name">{product.display_name}</span>
              <span className="meta">
                {product.unit}{product.saved_selling_price ? ' · ' + money(product.saved_selling_price) : ''}
                {product.unverified?.map(flag => <em key={flag}>{UNVERIFIED_TEXT[flag]}</em>)}
              </span>
            </button>
          ))}
          {group.candidates.length === 0 && <p className="qc-none">Không có hàng khớp</p>}
          {group.rejected.length > 0 && (
            <details className="qc-near">
              <summary>Hàng gần giống nhưng khác ({group.rejected.length})</summary>
              {group.rejected.map(item => (
                <div key={item.id} className="qc-near-row">
                  <span className="name">{item.display_name} · {item.unit}</span>
                  <span className="why">{item.reasons.map(reason => REASON_TEXT[reason]).filter(Boolean).join(', ')}</span>
                </div>
              ))}
            </details>
          )}
        </div>
      ))}
      <label className="qc-search in-sheet">
        <Search size={16} aria-hidden="true" />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Tìm tên hàng" aria-label="Tìm tên hàng" />
      </label>
      {found.map(product => (
        <button key={product.id} type="button" className="qc-cand" onClick={() => onChoose(product)}>
          <span className="name">{product.display_name}</span>
          <span className="meta">{product.unit}</span>
        </button>
      ))}
    </Sheet>
  )
}

function UnknownBarcodeSheet({ code, index, productById, userRole, onChoose, onClose }) {
  const [query, setQuery] = useState('')
  const [reason, setReason] = useState('')
  const found = useMemo(() => searchCatalog(index, query, 8), [index, query])
  const existing = code.existing ? productById.get(code.existing.product_id) : null
  const needsAdmin = Boolean(code.existing)
  return (
    <Sheet onClose={onClose} label="Mã chưa gắn hàng" tall>
      <h2>{needsAdmin ? 'Mã cần kiểm tra lại' : 'Không tìm thấy hàng'}</h2>
      <p className="qc-sub">
        Mã {code.gtin}
        {existing ? ' đang gắn với ' + existing.display_name : needsAdmin ? ' đang gắn với hàng đã ngừng bán' : ''}. Chọn hàng đúng để gắn mã và thêm vào đơn.
      </p>
      {needsAdmin && userRole !== 'ADMIN' && <p className="qc-warn"><AlertTriangle size={14} /> Chỉ quản trị được sửa mã đã gắn</p>}
      {needsAdmin && userRole === 'ADMIN' && (
        <input className="qc-input" value={reason} onChange={event => setReason(event.target.value)} placeholder="Lý do sửa (ít nhất 8 ký tự)" aria-label="Lý do sửa mã" />
      )}
      <label className="qc-search in-sheet">
        <Search size={16} aria-hidden="true" />
        <input autoFocus type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Tìm tên hàng" aria-label="Tìm tên hàng" />
      </label>
      {found.map(product => (
        <button
          key={product.id}
          type="button"
          className="qc-cand"
          disabled={needsAdmin && (userRole !== 'ADMIN' || reason.trim().length < 8)}
          onClick={() => onChoose(product, needsAdmin ? reason.trim() : null)}
        >
          <span className="name">{product.display_name}</span>
          <span className="meta">{product.unit}</span>
        </button>
      ))}
    </Sheet>
  )
}
