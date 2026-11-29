import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, Camera, CameraOff, Check, CircleCheck,
  ImagePlus, Minus, Plus, Search, ShoppingCart, Trash2, X,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { formatVnd } from '../lib/money.js'
import {
  addProductToCart, confirmCartPrice, createCheckoutDraft, getCartSummary,
  removeCartLine, restoreCheckoutDraft, setCartPrice, setCartQuantity,
} from '../lib/quickCheckout/cart.js'
import {
  buildCatalogIndex, isValidGtin, normalizeBarcode, rankCatalogCandidates,
  resolveVerifiedBarcode, searchCatalog,
} from '../lib/quickCheckout/catalog.js'
import { captureVideoFrame, startBarcodeScanner } from '../lib/quickCheckout/cameraScanner.js'
import { ScanEventGate, stopMediaTracks } from '../lib/quickCheckout/scanEventGate.js'
import { recognizeCheckoutImage } from '../lib/quickCheckout/recognition.js'
import { createQuickCheckoutRepository, isDefinitiveCheckoutRejection } from '../lib/quickCheckout/repository.js'
import { getCheckoutDraftStorageKey } from '../lib/quickCheckout/draftStorage.js'
import { lineTotal, parseVnd, toSafePurchasePrice } from '../lib/quickCheckout/money.js'

const PREVIEW_PRODUCTS = [
  { id: 'preview-coca-330', product_ids: ['preview-coca-330'], product_name: 'Coca-Cola lon 330ml', display_name: 'Coca-Cola 330ml', product_code: 'CC330', unit: 'Lon', status: 'ACTIVE', purchase_price: 9000, minimum_selling_price: 10000 },
  { id: 'preview-haha-75', product_ids: ['preview-haha-75'], product_name: 'Mì Hảo Hảo tôm chua cay 75g', display_name: 'Mì Hảo Hảo tôm chua cay 75g', product_code: 'HH75', unit: 'Gói', status: 'ACTIVE', purchase_price: 3500, minimum_selling_price: 4000 },
  { id: 'preview-milk-180', product_ids: ['preview-milk-180'], product_name: 'Sữa tươi TH true MILK 180ml', display_name: 'Sữa tươi TH true MILK 180ml', product_code: 'TH180', unit: 'Hộp', status: 'ACTIVE', purchase_price: 7000, minimum_selling_price: 8000 },
  { id: 'preview-no-code', product_ids: ['preview-no-code'], product_name: 'Hàng mẫu chưa có giá', display_name: 'Hàng mẫu chưa có giá', product_code: '', unit: 'Cái', status: 'ACTIVE', purchase_price: null, minimum_selling_price: null },
]

function formatMoney(value) {
  return value == null ? '—' : formatVnd(value) + ' ₫'
}

function errorText(error) {
  const value = String(error?.message || error || '')
  if (/Failed to fetch|NetworkError|fetch failed|FunctionsFetchError/i.test(value)) {
    return 'Mất kết nối khi lưu. Đơn được giữ nguyên để thử lại an toàn.'
  }
  if (/PGRST202|Could not find the function|schema cache/i.test(value)) {
    return 'Cơ sở dữ liệu chưa có Quick Checkout. Đơn vẫn được giữ trên thiết bị.'
  }
  if (/PRODUCT_UNAVAILABLE|CHECKOUT_PRODUCT_UNAVAILABLE/i.test(value)) {
    return 'Có sản phẩm vừa ngừng bán. Tải lại danh mục rồi kiểm tra đơn.'
  }
  if (/CHECKOUT_PRICE_BOOK_CHANGED/i.test(value)) {
    return 'Giá nhập mới nhất vừa thay đổi. Đơn chưa lưu; tải lại danh mục rồi thử lại.'
  }
  return 'Chưa lưu được đơn. Đơn vẫn được giữ nguyên; thử lại sau khi kiểm tra kết nối.'
}

function getInitialDraft(storageKey) {
  if (!storageKey) return createCheckoutDraft()
  try {
    return restoreCheckoutDraft(localStorage.getItem(storageKey))
  } catch {
    return createCheckoutDraft()
  }
}

function persistDraftSnapshot(storageKey, value) {
  if (!storageKey) return
  try {
    localStorage.setItem(storageKey, JSON.stringify(value))
  } catch {
    // The active React state remains usable if browser storage is unavailable.
  }
}

function previewRepository() {
  return {
    async loadCatalog() { return PREVIEW_PRODUCTS },
    async loadBarcodeMappings() { return [] },
    async confirmBarcodeMapping(barcode, productId) {
      return { status: 'created', barcode, product_id: productId }
    },
    async completeOrder(draft) {
      const total = draft.items.reduce((sum, item) => sum + lineTotal(item.quantity, item.unit_price_vnd), 0)
      return { orderId: 'XEM-THU-' + draft.idempotencyKey.slice(0, 8), total, status: 'completed' }
    },
  }
}

export default function QuickCheckout({ preview = false, userId = null, userRole = 'STAFF', repository: repositoryProp, client = supabase }) {
  const repository = useMemo(
    () => repositoryProp || (preview ? previewRepository() : createQuickCheckoutRepository(client)),
    [client, preview, repositoryProp],
  )
  const draftStorageKey = getCheckoutDraftStorageKey(userId, { preview })
  const [draft, setDraft] = useState(() => getInitialDraft(draftStorageKey))
  const [products, setProducts] = useState(preview ? PREVIEW_PRODUCTS : [])
  const [catalogLoading, setCatalogLoading] = useState(!preview)
  const [catalogError, setCatalogError] = useState('')
  const [barcodeMappings, setBarcodeMappings] = useState([])
  const [barcodeAvailable, setBarcodeAvailable] = useState(preview)
  const [searchText, setSearchText] = useState('')
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [scanMessage, setScanMessage] = useState('')
  const [pendingBarcode, setPendingBarcode] = useState('')
  const [mappingReason, setMappingReason] = useState('')
  const [mappingMessage, setMappingMessage] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiError, setAiError] = useState('')
  const [aiResult, setAiResult] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [priceBookChanged, setPriceBookChanged] = useState(false)
  const [receipt, setReceipt] = useState(null)
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  const videoRef = useRef(null)
  const scannerRef = useRef(null)
  const fileInputRef = useRef(null)
  const imageRequestRef = useRef(null)
  const completionPendingRef = useRef(draft.completion_pending === true)
  const orderRequestRef = useRef(false)
  const completedOrderKeysRef = useRef(new Set())
  const mountedRef = useRef(true)
  const gateRef = useRef(null)
  if (!gateRef.current) gateRef.current = new ScanEventGate(draft.idempotencyKey)
  const productMap = useMemo(() => new Map(products.flatMap(product =>
    (Array.isArray(product.product_ids) && product.product_ids.length ? product.product_ids : [product.id])
      .map(productId => [productId, product]),
  )), [products])
  const index = useMemo(() => buildCatalogIndex(products), [products])
  const barcodeMap = useMemo(() => new Map(barcodeMappings.map(mapping => [mapping.barcode, mapping])), [barcodeMappings])
  const searchResults = useMemo(() => searchCatalog(index, searchText, 25), [index, searchText])
  const summary = useMemo(() => getCartSummary(draft.items), [draft.items])
  const completionPending = draft.completion_pending === true || completionPendingRef.current

  useEffect(() => {
    gateRef.current?.rearm(draft.idempotencyKey)
  }, [draft.idempotencyKey])

  useEffect(() => {
    let cancelled = false
    if (preview) {
      setProducts(PREVIEW_PRODUCTS)
      setCatalogLoading(false)
      return () => { cancelled = true }
    }
    setCatalogLoading(true)
    Promise.all([
      repository.loadCatalog(),
      repository.loadBarcodeMappings()
        .then(mappings => ({ mappings, available: true }))
        .catch(() => ({ mappings: [], available: false })),
    ]).then(([catalog, mappingResult]) => {
      if (cancelled) return
      setProducts(catalog || [])
      setBarcodeMappings(mappingResult.mappings || [])
      setBarcodeAvailable(mappingResult.available)
      if (!mappingResult.available) {
        setMappingMessage('Mã vạch chưa sẵn sàng; vẫn có thể tìm và thêm hàng bằng tên.')
      }
      setCatalogError('')
    }).catch(error => {
      if (!cancelled) setCatalogError(errorText(error))
    }).finally(() => {
      if (!cancelled) setCatalogLoading(false)
    })
    return () => { cancelled = true }
  }, [preview, repository])

  useEffect(() => {
    if (!draftStorageKey) return
    try {
      localStorage.setItem(draftStorageKey, JSON.stringify(draft))
    } catch {
      // The active React state remains usable if browser storage is unavailable.
    }
  }, [draft, draftStorageKey])

  useEffect(() => {
    if (!cameraOpen) return undefined
    let cancelled = false
    setCameraError('')
    startBarcodeScanner(videoRef.current, rawValue => scanHandlerRef.current?.(rawValue))
      .then(scanner => {
        if (cancelled) scanner.stop()
        else scannerRef.current = scanner
      })
      .catch(error => {
        if (cancelled) return
        setCameraError(cameraErrorText(error))
        setCameraOpen(false)
      })
    return () => {
      cancelled = true
      stopMediaTracks(videoRef.current, scannerRef.current)
      scannerRef.current = null
    }
  }, [cameraOpen])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      imageRequestRef.current?.abort()
    }
  }, [])

  function cameraErrorText(error) {
    if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError') {
      return 'Chưa được cấp quyền camera. Bạn vẫn có thể tìm hàng bằng tên hoặc chọn ảnh.'
    }
    if (error?.name === 'NotFoundError' || error?.message === 'CAMERA_UNAVAILABLE') {
      return 'Thiết bị này không có camera dùng được. Hãy tìm hàng bằng tên.'
    }
    return 'Không mở được camera. Thử lại hoặc tìm hàng bằng tên.'
  }

  function addProduct(product, barcode = null) {
    if (completionPendingRef.current) return
    try {
      setDraft(current => ({
        ...current,
        items: completionPendingRef.current ? current.items : addProductToCart(current.items, product, { barcode }),
      }))
      setReceipt(null)
      setSaveError('')
      setPriceBookChanged(false)
    } catch (error) {
      setSaveError(errorText(error))
    }
  }

  const scanHandlerRef = useRef(null)
  scanHandlerRef.current = rawValue => {
    if (completionPendingRef.current) return
    const raw = normalizeBarcode(rawValue)
    gateRef.current?.accept(raw, event => {
      if (!isValidGtin(event.code)) {
        setScanMessage('Mã không hợp lệ. Đưa mã rõ hơn vào khung rồi quét lại.')
        return
      }
      const resolved = resolveVerifiedBarcode(event.code, barcodeMap, productMap)
      if (resolved.outcome === 'MATCHED') {
        setPendingBarcode('')
        setScanMessage('Đã nhận ' + (resolved.product.display_name || resolved.product.product_name) + '.')
        setDraft(current => current.idempotencyKey === event.orderKey
          ? { ...current, items: addProductToCart(current.items, resolved.product, { barcode: event.code }) }
          : current)
        return
      }
      setPendingBarcode(event.code)
      setSearchText('')
      setScanMessage(resolved.reason === 'UNKNOWN_BARCODE'
        ? 'Mã chưa gắn với hàng nào. Tìm tên sản phẩm để xác nhận.'
        : 'Mã cần được kiểm tra lại trước khi tự thêm.')
    })
  }

  function rearmScanner() {
    gateRef.current?.rearm(draft.idempotencyKey)
    setScanMessage('Đưa mã tiếp theo vào khung quét.')
  }

  function updateQuantity(lineId, quantity) {
    if (completionPendingRef.current) return
    try {
      setDraft(current => completionPendingRef.current
        ? current
        : { ...current, items: setCartQuantity(current.items, lineId, quantity) })
    } catch {
      setSaveError('Số lượng phải từ 1 đến 999.')
    }
  }

  function updatePrice(lineId, value) {
    if (completionPendingRef.current) return
    const parsed = value === '' ? null : parseVnd(value)
    try {
      setDraft(current => completionPendingRef.current
        ? current
        : { ...current, items: setCartPrice(current.items, lineId, parsed) })
    } catch {
      setSaveError('Giá bán phải là số đồng nguyên dương.')
    }
  }

  function confirmPrice(lineId) {
    if (completionPendingRef.current) return
    try {
      setDraft(current => completionPendingRef.current
        ? current
        : { ...current, items: confirmCartPrice(current.items, lineId) })
      setSaveError('')
    } catch {
      setSaveError('Nhập giá bán thực tế trước khi xác nhận.')
    }
  }

  function completeOrder() {
    if (!summary.canComplete || saving || completionPendingRef.current || orderRequestRef.current) return
    submitOrder({ ...draft, completion_pending: true })
  }

  async function submitOrder(snapshot) {
    if (orderRequestRef.current || completedOrderKeysRef.current.has(snapshot.idempotencyKey)) return
    orderRequestRef.current = true
    completionPendingRef.current = true
    const pendingSnapshot = { ...snapshot, completion_pending: true }
    persistDraftSnapshot(draftStorageKey, pendingSnapshot)
    setSaving(true)
    setSaveError('')
    setDraft(current => current.idempotencyKey === snapshot.idempotencyKey
      ? { ...current, completion_pending: true }
      : current)
    try {
      const result = await repository.completeOrder(pendingSnapshot)
      completedOrderKeysRef.current.add(snapshot.idempotencyKey)
      completionPendingRef.current = false
      if (mountedRef.current) {
        const nextDraft = createCheckoutDraft()
        if (draft.idempotencyKey === snapshot.idempotencyKey) persistDraftSnapshot(draftStorageKey, nextDraft)
        setReceipt(result)
        setDraft(current => current.idempotencyKey === snapshot.idempotencyKey
          ? nextDraft
          : current)
        setSaveError('')
        setPriceBookChanged(false)
      }
    } catch (error) {
      if (mountedRef.current) {
        setSaveError(errorText(error))
        setPriceBookChanged(/CHECKOUT_PRICE_BOOK_CHANGED/i.test(String(error?.message || error)))
      }
      // Keep the exact key and items locked. A timeout may occur after the
      // server committed; retrying this same payload is safe and idempotent.
      if (isDefinitiveCheckoutRejection(error)) {
        completionPendingRef.current = false
        if (mountedRef.current) {
          if (draft.idempotencyKey === snapshot.idempotencyKey) {
            persistDraftSnapshot(draftStorageKey, { ...pendingSnapshot, completion_pending: false })
          }
          setDraft(current => current.idempotencyKey === snapshot.idempotencyKey
            ? { ...current, completion_pending: false }
            : current)
        }
      }
    } finally {
      orderRequestRef.current = false
      if (mountedRef.current) setSaving(false)
    }
  }

  function clearOrder() {
    if (completionPendingRef.current) return
    setDraft(current => ({ ...current, items: [] }))
    setShowClearConfirm(false)
    setSaveError('')
    setPriceBookChanged(false)
  }

  async function refreshPriceBook() {
    if (completionPendingRef.current) return
    setCatalogLoading(true)
    try {
      const [catalog, mappings] = await Promise.all([
        repository.loadCatalog(),
        repository.loadBarcodeMappings()
          .then(value => ({ mappings: value, available: true }))
          .catch(() => ({ mappings: [], available: false })),
      ])
      const nextProducts = catalog || []
      const productById = new Map(nextProducts.flatMap(product =>
        (Array.isArray(product.product_ids) && product.product_ids.length ? product.product_ids : [product.id])
          .map(productId => [productId, product]),
      ))
      setProducts(nextProducts)
      setBarcodeMappings(mappings.mappings || [])
      setBarcodeAvailable(mappings.available)
      if (!mappings.available) {
        setMappingMessage('Mã vạch chưa sẵn sàng; vẫn có thể tìm và thêm hàng bằng tên.')
      }
      setDraft(current => completionPendingRef.current ? current : ({
        ...current,
        items: current.items.map(item => {
          const product = productById.get(item.product_id)
          if (!product) return item
          const purchasePrice = toSafePurchasePrice(product.purchase_price)
          const minimumPrice = parseVnd(product.minimum_selling_price)
          const changed = purchasePrice !== item.purchase_price_snapshot_vnd
            || minimumPrice !== item.minimum_price_snapshot_vnd
          return {
            ...item,
            product_ids_snapshot: product.product_ids || [product.id],
            product_name_snapshot: product.product_name,
            display_name_snapshot: product.display_name || product.product_name,
            product_code_snapshot: product.product_code || null,
            unit_snapshot: product.unit,
            purchase_price_snapshot_vnd: purchasePrice,
            minimum_price_snapshot_vnd: minimumPrice,
            purchase_source_product_id: product.latest_purchase_source?.productId || null,
            purchase_source_history_id: product.latest_purchase_source?.historyId || null,
            price_confirmed: changed ? false : item.price_confirmed,
          }
        }),
      }))
      setPriceBookChanged(false)
      setSaveError('Đã cập nhật giá nhập mới nhất cho mặt hàng còn trong danh mục. Kiểm tra cảnh báo và xác nhận lại giá bán thực tế.')
    } catch (error) {
      setSaveError(errorText(error))
    } finally {
      setCatalogLoading(false)
    }
  }

  async function confirmMapping(product) {
    if (!pendingBarcode || !barcodeAvailable || completionPendingRef.current) return
    const oldMapping = barcodeMap.get(pendingBarcode)
    const isCorrection = oldMapping && (
      oldMapping.product_id !== product.id || oldMapping.unit_snapshot !== product.unit
    )
    if (isCorrection && (userRole !== 'ADMIN' || mappingReason.trim().length < 8)) return
    try {
      const result = await repository.confirmBarcodeMapping(
        pendingBarcode,
        product.id,
        isCorrection ? mappingReason.trim() : null,
      )
      setMappingMessage(result?.status === 'corrected' ? 'Đã sửa ánh xạ mã sau khi ghi lý do.' : 'Đã lưu mã sau khi xác nhận sản phẩm.')
      setBarcodeMappings(current => {
        const next = current.filter(item => item.barcode !== pendingBarcode)
        return [...next, {
          barcode: pendingBarcode,
          product_id: product.id,
          product_name_snapshot: product.product_name,
          unit_snapshot: product.unit,
          verified_at: new Date().toISOString(),
        }]
      })
      setPendingBarcode('')
      setMappingReason('')
    } catch (error) {
      setMappingMessage(errorText(error))
    }
  }

  async function recognizeImage(blob) {
    if (imageRequestRef.current || completionPendingRef.current) return
    setAiBusy(true)
    setAiError('')
    setAiResult(null)
    const controller = new AbortController()
    imageRequestRef.current = controller
    try {
      const attributes = await recognizeCheckoutImage(client, blob, { signal: controller.signal })
      if (controller.signal.aborted || !mountedRef.current) return
      const ranked = rankCatalogCandidates(attributes, index, 3)
      setAiResult(ranked)
      if (attributes.barcode && isValidGtin(attributes.barcode)) {
        setPendingBarcode(attributes.barcode)
      }
      if (ranked.outcome === 'NOT_FOUND') setAiError('Chưa tìm thấy hàng khớp. Hãy tìm bằng tên hoặc kiểm tra ảnh.')
    } catch (error) {
      if (error?.name !== 'AbortError' && mountedRef.current) setAiError('Nhận diện ảnh chưa thành công. Bạn vẫn có thể tìm hàng bằng tên.')
    } finally {
      if (imageRequestRef.current === controller) {
        imageRequestRef.current = null
        if (mountedRef.current) setAiBusy(false)
      }
    }
  }

  async function onImageSelected(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const image = await compressImage(file)
      if (!mountedRef.current) return
      await recognizeImage(image)
    } catch {
      if (mountedRef.current) setAiError('Không đọc được ảnh này. Chụp ảnh khác hoặc tìm hàng bằng tên.')
    }
  }

  async function captureForRecognition() {
    if (!cameraOpen) {
      setCameraOpen(true)
      setAiError('Mở camera xong, chọn “Chụp ảnh” để nhận diện.')
      return
    }
    try {
      const blob = await captureVideoFrame(videoRef.current)
      await recognizeImage(blob)
    } catch {
      setAiError('Camera chưa sẵn sàng. Thử lại hoặc chọn ảnh từ thiết bị.')
    }
  }

  const completionButton = completionPending
    ? <button type="button" className="btn btn-primary min-h-12 w-full" onClick={() => submitOrder(draft)} disabled={saving}>
      {saving ? 'Đang kiểm tra đơn…' : 'Thử lưu lại an toàn'}
    </button>
    : <button type="button" className="btn btn-primary min-h-12 w-full" onClick={completeOrder} disabled={!summary.canComplete || saving}>
      {saving ? 'Đang lưu đơn…' : 'Hoàn tất đơn'}
    </button>

  return (
    <main className="mx-auto max-w-7xl px-3 pb-36 pt-3 sm:px-6 sm:pb-8 sm:pt-6" data-testid="quick-checkout">
      <header className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h1 className="m-0 flex items-center gap-2 text-xl font-bold text-slate-900 sm:text-2xl">
            <ShoppingCart size={22} /> Bán hàng nhanh
          </h1>
          <p className="mb-0 mt-1 text-sm text-slate-500">Quét mã hoặc tìm tên hàng</p>
        </div>
        {preview && <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">Xem thử · không lưu dữ liệu</span>}
      </header>

      {receipt && (
        <section className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3" role="status">
          <div className="flex items-start gap-2">
            <CircleCheck className="mt-0.5 shrink-0 text-emerald-700" size={20} />
            <div>
              <p className="m-0 font-semibold text-emerald-900">Đã lưu đơn {receipt.orderId}</p>
              <p className="mb-0 mt-1 text-sm text-emerald-800">Tổng {formatMoney(receipt.total)} · biên nhận nội bộ, không phải hóa đơn thuế.</p>
            </div>
          </div>
          <span className="text-xs font-medium text-emerald-800">Có thể bắt đầu đơn tiếp theo</span>
        </section>
      )}

      {completionPending && (
        <section className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" role="alert">
          Đơn trước đang chờ xác nhận từ máy chủ. Giữ nguyên mặt hàng và thử lưu lại để tránh tạo trùng.
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(350px,0.9fr)]">
        <section className="min-w-0 space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn btn-primary min-h-11"
                onClick={() => { setCameraOpen(value => !value); setCameraError('') }}
                disabled={completionPending}
              >
                {cameraOpen ? <CameraOff size={18} /> : <Camera size={18} />}
                {cameraOpen ? 'Tắt camera' : 'Mở camera quét mã'}
              </button>
              <button
                type="button"
                className="btn min-h-11"
                onClick={captureForRecognition}
                disabled={completionPending || aiBusy}
              >
                <ImagePlus size={18} /> Chụp ảnh nhận diện
              </button>
              <button type="button" className="btn min-h-11" onClick={() => fileInputRef.current?.click()} disabled={completionPending || aiBusy}>
                Chọn ảnh
              </button>
              <input ref={fileInputRef} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={onImageSelected} />
            </div>

            {cameraOpen && (
              <div className="mb-3 overflow-hidden rounded-lg bg-slate-950">
                <video ref={videoRef} className="max-h-[360px] min-h-[190px] w-full object-contain" muted autoPlay playsInline aria-label="Hình xem trước camera" />
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-3 py-2 text-sm text-white">
                  <span>{scanMessage || 'Đưa mã vạch vào giữa khung hình.'}</span>
                  <button type="button" className="rounded-md bg-white/15 px-3 py-2 font-semibold hover:bg-white/25" onClick={rearmScanner}>
                    Quét tiếp
                  </button>
                </div>
              </div>
            )}
            {cameraError && <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="status">{cameraError}</p>}
            {scanMessage && !cameraOpen && <p className="mb-3 rounded-lg bg-blue-50 p-3 text-sm text-blue-900" role="status">{scanMessage}</p>}
            {mappingMessage && <p className="mb-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700" role="status">{mappingMessage}</p>}
            {pendingBarcode && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
                <span><strong>Mã {pendingBarcode}</strong> · Chọn đúng sản phẩm rồi mới gắn mã.</span>
                <button type="button" className="btn min-h-9" onClick={() => { setPendingBarcode(''); rearmScanner() }}>Bỏ qua mã</button>
              </div>
            )}
            {mappingMessage && !barcodeAvailable && <p className="mb-0 text-xs text-slate-500">Bảng mã cần migration Quick Checkout; thao tác tìm hàng vẫn dùng được.</p>}

            <label htmlFor="quick-checkout-search" className="mb-1 block text-sm font-semibold text-slate-700">Tìm hàng trong danh mục</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
              <input
                id="quick-checkout-search"
                type="search"
                value={searchText}
                onChange={event => setSearchText(event.target.value)}
                className="min-h-12 w-full rounded-lg border border-slate-300 py-2 pl-10 pr-3 text-base outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                placeholder="Ví dụ: Coca 330, mì Hảo Hảo…"
                disabled={completionPending}
                autoComplete="off"
              />
            </div>
            {catalogLoading && <p className="mb-0 mt-3 text-sm text-slate-500" role="status">Đang tải danh mục và giá tham khảo…</p>}
            {catalogError && <p className="mb-0 mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="alert">{catalogError}</p>}
            {!catalogLoading && !catalogError && searchText.trim() && (
              <div className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200" role="listbox" aria-label="Kết quả tìm hàng">
                {searchResults.length === 0 && <p className="m-0 p-3 text-sm text-slate-500">Không thấy hàng. Kiểm tra từ khóa hoặc thêm bằng ảnh để xem gợi ý.</p>}
                {searchResults.map(product => {
                  return (
                    <div className="flex items-center justify-between gap-3 p-3" key={product.id} role="option" aria-selected="false">
                      <div className="min-w-0">
                        <p className="m-0 truncate font-semibold text-slate-900">{product.display_name || product.product_name}</p>
                        <p className="m-0 mt-1 text-xs text-slate-500">{product.unit}{product.product_code ? ' · ' + product.product_code : ''} · Giá bán tối thiểu {formatMoney(product.minimum_selling_price)}</p>
                      </div>
                      <div className="flex shrink-0 flex-col gap-1">
                        <button type="button" className="btn btn-primary min-h-10 px-3" onClick={() => addProduct(product)} disabled={completionPending}>
                          <Plus size={16} /> Thêm
                        </button>
                        {pendingBarcode && barcodeAvailable && (
                          <button
                            type="button"
                            className="min-h-9 rounded-md px-2 text-xs font-semibold text-blue-800 hover:bg-blue-50"
                            onClick={() => confirmMapping(product)}
                            disabled={completionPending}
                          >
                            {barcodeMap.has(pendingBarcode) && barcodeMap.get(pendingBarcode).product_id !== product.id ? 'Sửa mã' : 'Gắn mã đã quét'}
                          </button>
                        )}
                        {pendingBarcode && barcodeMap.has(pendingBarcode)
                          && (barcodeMap.get(pendingBarcode).product_id !== product.id || barcodeMap.get(pendingBarcode).unit_snapshot !== product.unit)
                          && userRole === 'ADMIN' && (
                          <input
                            className="w-36 rounded border border-slate-300 px-2 py-1 text-xs"
                            value={mappingReason}
                            onChange={event => setMappingReason(event.target.value)}
                            placeholder="Lý do sửa mã (8+ ký tự)"
                            aria-label="Lý do sửa ánh xạ mã vạch"
                          />
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4" aria-labelledby="recognition-heading">
            <div className="flex items-center justify-between gap-2">
              <h2 id="recognition-heading" className="m-0 text-base font-bold">Nhận diện từ ảnh</h2>
              {aiBusy && <span className="text-sm text-blue-700" role="status">Đang đọc bao bì…</span>}
            </div>
            {aiError && <p className="mb-0 mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="status">{aiError}</p>}
            {aiResult?.attributes && (
              <div className="mt-3 rounded-lg bg-slate-50 p-3">
                <p className="m-0 text-xs font-semibold uppercase tracking-wide text-slate-500">Thông tin đọc được</p>
                <p className="mb-0 mt-1 text-sm text-slate-800">
                  {[aiResult.attributes.brand, aiResult.attributes.product_type, aiResult.attributes.flavor, aiResult.attributes.size].filter(Boolean).join(' · ') || 'Ảnh chưa có thông tin đọc được'}
                </p>
                {aiResult.candidates.length > 0 && (
                  <div className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                    {aiResult.candidates.map(product => (
                      <div className="flex items-center justify-between gap-3 p-3" key={product.id}>
                        <div className="min-w-0">
                          <p className="m-0 truncate font-semibold">{product.display_name || product.product_name}</p>
                          <p className="m-0 mt-1 text-xs text-slate-500">{product.unit} · Giá tối thiểu {formatMoney(product.minimum_selling_price)}</p>
                        </div>
                        <button type="button" className="btn min-h-10" onClick={() => { addProduct(product); setAiResult(null) }} disabled={completionPending}>
                          Chọn hàng
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <p className="mb-0 mt-2 text-xs text-slate-500">Ảnh chỉ gửi lên máy chủ khi bạn chủ động chụp hoặc chọn ảnh. Gợi ý AI luôn cần người bán xác nhận.</p>
          </section>
        </section>

        <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4" aria-labelledby="current-order-heading">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="current-order-heading" className="m-0 flex items-center gap-2 text-base font-bold">
              <ShoppingCart size={18} /> Đơn hiện tại <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{summary.itemCount}</span>
            </h2>
            <button type="button" className="btn min-h-9 px-2 text-xs" onClick={() => setShowClearConfirm(true)} disabled={!draft.items.length || completionPending}>
              <Trash2 size={15} /> Xóa đơn
            </button>
          </div>
          {draft.items.length === 0 && <p className="rounded-lg bg-slate-50 p-4 text-center text-sm text-slate-500">Chưa có hàng. Quét mã hoặc tìm tên để thêm.</p>}
          <div className="space-y-3">
            {draft.items.map(item => {
              const lineAmount = lineTotal(item.quantity, item.unit_price_vnd)
              const belowMinimum = item.minimum_price_snapshot_vnd != null && item.unit_price_vnd != null && item.unit_price_vnd < item.minimum_price_snapshot_vnd
              return (
                <article key={item.line_id} className="rounded-lg border border-slate-200 p-3" data-testid="cart-line">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="m-0 break-words font-semibold text-slate-900">{item.display_name_snapshot}</p>
                      <p className="m-0 mt-0.5 text-xs text-slate-500">{item.unit_snapshot} · Giá vốn tham khảo {formatMoney(item.purchase_price_snapshot_vnd)}</p>
                    </div>
                    <button type="button" className="rounded-md p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-700" onClick={() => {
                      if (completionPendingRef.current) return
                      setDraft(current => completionPendingRef.current
                        ? current
                        : { ...current, items: removeCartLine(current.items, item.line_id) })
                    }} disabled={completionPending} aria-label={'Bỏ ' + item.display_name_snapshot}>
                      <X size={18} />
                    </button>
                  </div>
                  <div className="mt-3 grid grid-cols-[auto_minmax(68px,1fr)_auto_minmax(110px,1fr)] items-end gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-500">Số lượng</label>
                      <button type="button" className="btn min-h-11 min-w-11 px-2" onClick={() => updateQuantity(item.line_id, Math.max(1, item.quantity - 1))} disabled={completionPending} aria-label="Giảm số lượng"><Minus size={16} /></button>
                    </div>
                    <input
                      type="number"
                      min="1"
                      max="999"
                      step="1"
                      inputMode="numeric"
                      value={item.quantity}
                      onChange={event => updateQuantity(item.line_id, event.target.value)}
                      className="min-h-11 w-full rounded-lg border border-slate-300 px-2 text-center text-base"
                      aria-label="Số lượng sản phẩm"
                      disabled={completionPending}
                    />
                    <button type="button" className="btn mb-0 min-h-11 min-w-11 px-2" onClick={() => updateQuantity(item.line_id, item.quantity + 1)} disabled={completionPending || item.quantity >= 999} aria-label="Tăng số lượng"><Plus size={16} /></button>
                    <div className="min-w-0">
                      <label className="mb-1 block text-[11px] font-medium text-slate-500">Giá bán thực tế / đơn vị</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={item.unit_price_vnd ?? ''}
                        onChange={event => updatePrice(item.line_id, event.target.value)}
                        className="min-h-11 w-full rounded-lg border border-slate-300 px-2 text-right text-base"
                        placeholder="Nhập giá"
                        aria-label="Giá bán thực tế"
                        disabled={completionPending}
                      />
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className={item.price_confirmed ? 'font-semibold text-emerald-700' : 'font-medium text-amber-700'}>
                      {item.price_confirmed ? <Check size={14} className="mr-1 inline" /> : <AlertTriangle size={14} className="mr-1 inline" />}
                      {item.price_confirmed ? 'Đã xác nhận giá bán' : item.unit_price_vnd == null ? 'Chưa nhập giá bán thực tế' : 'Giá thực tế · cần xác nhận'}
                    </span>
                    <button type="button" className="min-h-9 rounded-md px-3 font-semibold text-blue-800 hover:bg-blue-50" onClick={() => confirmPrice(item.line_id)} disabled={completionPending || item.unit_price_vnd == null}>
                      Xác nhận giá
                    </button>
                  </div>
                  {belowMinimum && <p className="mb-0 mt-2 rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-900">Thấp hơn mức tham khảo {formatMoney(item.minimum_price_snapshot_vnd)}. Vẫn có thể hoàn tất đơn.</p>}
                  {item.minimum_price_snapshot_vnd == null && <p className="mb-0 mt-2 text-xs text-slate-500">Chưa có giá vốn để tính mức tham khảo.</p>}
                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2 text-sm">
                    <span className="text-slate-500">Thành tiền</span>
                    <strong className="text-slate-900">{formatMoney(lineAmount)}</strong>
                  </div>
                </article>
              )
            })}
          </div>

          <div className="mt-4 rounded-lg bg-slate-900 p-4 text-white">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm text-white/75">Tổng thanh toán</span>
              <strong className="text-2xl tabular-nums" data-testid="checkout-total">{formatMoney(summary.total)}</strong>
            </div>
            {summary.unconfirmedCount > 0 && <p className="mb-0 mt-2 text-xs text-amber-200">Còn {summary.unconfirmedCount} dòng cần xác nhận giá.</p>}
          </div>

          {saveError && <div className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800" role="alert">
            <p className="mb-0">{saveError}</p>
            {priceBookChanged && <button type="button" className="mt-2 min-h-10 rounded-md bg-white px-3 font-semibold text-rose-900" onClick={refreshPriceBook}>Tải lại giá và danh mục</button>}
          </div>}
          <div className="mt-3 hidden lg:block">{completionButton}</div>
          <p className="mb-0 mt-3 text-center text-xs text-slate-500">Lưu biên nhận bán hàng nội bộ. Không ghi doanh thu S1A và không phát hành hóa đơn thuế.</p>
        </section>
      </div>

      <div className="fixed inset-x-0 bottom-14 z-20 border-t border-slate-200 bg-white/95 p-3 shadow-[0_-5px_20px_rgba(15,23,42,0.08)] backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-7xl items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="m-0 text-xs text-slate-500">Tổng đơn</p>
            <p className="m-0 truncate text-xl font-bold tabular-nums text-slate-900">{formatMoney(summary.total)}</p>
          </div>
          <div className="w-[52%]">{completionButton}</div>
        </div>
      </div>

      {showClearConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setShowClearConfirm(false) }}>
          <section role="dialog" aria-modal="true" aria-labelledby="clear-order-title" className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl">
            <h2 id="clear-order-title" className="m-0 text-lg font-bold">Xóa đơn hiện tại?</h2>
            <p className="mb-0 mt-2 text-sm text-slate-600">Các dòng chưa lưu sẽ bị xóa khỏi đơn này.</p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn min-h-10" onClick={() => setShowClearConfirm(false)}>Quay lại</button>
              <button type="button" className="btn btn-danger min-h-10" onClick={clearOrder}>Xóa đơn</button>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}

async function compressImage(file) {
  if (!file.type.startsWith('image/')) throw new Error('INVALID_IMAGE')
  let bitmap
  let imageSource
  if (typeof createImageBitmap === 'function') {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch {
      bitmap = await createImageBitmap(file)
    }
    imageSource = bitmap
  } else {
    const url = URL.createObjectURL(file)
    imageSource = await new Promise((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error('IMAGE_READ_FAILED'))
      image.src = url
    }).finally(() => URL.revokeObjectURL(url))
  }
  try {
    const scale = Math.min(1, 1000 / Math.max(imageSource.width, imageSource.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(imageSource.width * scale))
    canvas.height = Math.max(1, Math.round(imageSource.height * scale))
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('IMAGE_PROCESSING_UNAVAILABLE')
    context.drawImage(imageSource, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((resolve, reject) => canvas.toBlob(
      value => value ? resolve(value) : reject(new Error('IMAGE_PROCESSING_FAILED')),
      'image/jpeg',
      0.76,
    ))
    if (blob.size > 4 * 1024 * 1024) throw new Error('IMAGE_TOO_LARGE')
    return blob
  } finally {
    bitmap?.close?.()
  }
}
