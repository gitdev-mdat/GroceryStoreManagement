import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatVndExact } from '../FormatNumber'
import { formatDateDisplay } from '../FormatDate'
import { formatStoredVnd } from '../../lib/priceBook'
import { getProductDisplayName } from '../../lib/productPresentation'
import { captureVideoFrame, compressImageFile, openCamera } from '../../lib/visualLookup/camera'
import { FAMILY_LABELS, formatSize, matchRecognition, REASON_LABELS } from '../../lib/visualLookup/matcher'
import { scanOutcome } from '../../lib/visualLookup/scanState'
import './productPhotoScanner.css'

// Full-screen product-photo price lookup, opened from Tra cứu giá.
// One mode only: photograph (or pick) a package, see the matching price-book
// rows with their prices. Read-only: nothing is created, saved or sold here.

const vnd = value => formatStoredVnd(value, formatVndExact)

const Icon = ({ d, size = 22, stroke = 2 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
)
const IconClose = props => <Icon {...props} d={<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>} />
const IconImage = props => <Icon {...props} d={<><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" /></>} />
const IconTorch = props => <Icon {...props} d={<><path d="M18 6c0 2-2 2-2 4v10a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V10c0-2-2-2-2-4V2h12z" /><line x1="6" y1="6" x2="18" y2="6" /><line x1="12" y1="12" x2="12" y2="12" /></>} />
const IconSearch = props => <Icon {...props} d={<><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>} />
const IconChevron = props => <Icon {...props} d={<polyline points="6 9 12 15 18 9" />} />
const IconCheck = props => <Icon {...props} d={<polyline points="20 6 9 17 4 12" />} />

// One short pulse where the Vibration API exists (Android Chrome). iOS Safari
// has no navigator.vibrate, so nothing happens there; no permission is asked.
function successHaptic() {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(30)
  } catch { /* unsupported or blocked: feedback is optional */ }
}

function ScanFrame({ state }) {
  return (
    <div className="pscan-frame" data-state={state} data-testid="scan-frame">
      {state === 'processing' && (
        <>
          <span className="pscan-glow" aria-hidden="true" />
          <span className="pscan-clip" aria-hidden="true"><span className="pscan-sweep" data-testid="scan-sweep" /></span>
        </>
      )}
      <span className="pscan-border" aria-hidden="true" />
      <span className="pscan-corner pscan-corner--tl" aria-hidden="true" />
      <span className="pscan-corner pscan-corner--tr" aria-hidden="true" />
      <span className="pscan-corner pscan-corner--bl" aria-hidden="true" />
      <span className="pscan-corner pscan-corner--br" aria-hidden="true" />
    </div>
  )
}

function describePackage(group) {
  const { brand, productType, family, size } = group.observed
  const parts = [brand, FAMILY_LABELS[family] || productType].map(part => String(part || '').trim()).filter(Boolean)
  if (size) parts.push(formatSize(size))
  return parts.join(' · ') || 'Sản phẩm trong ảnh'
}

function errorMessage(error) {
  const status = error?.context?.status ?? error?.status
  if (status === 429) return 'Đang có ảnh khác được nhận diện. Thử lại sau giây lát.'
  if (status === 401 || status === 403) return 'Tài khoản chưa được dùng tính năng này.'
  if (status === 413) return 'Ảnh quá lớn. Hãy chụp lại.'
  if (status === 415 || error?.message === 'INVALID_IMAGE_TYPE' || error?.message === 'INVALID_IMAGE') return 'Định dạng ảnh chưa được hỗ trợ.'
  if (status === 504) return 'Mạng chậm. Hãy thử lại.'
  return 'Chưa đọc được ảnh. Hãy chụp lại hoặc tìm theo tên.'
}

function PriceRow({ item, emphasized = false, open, onToggle, renderActions, label = null }) {
  const { product } = item
  const min = product.minimum_selling_price
  const tags = []
  if (item.promo) tags.push(['Khuyến mãi', 'bg-amber-50 text-amber-700 border-amber-200'])
  for (const reason of item.reasons) tags.push([REASON_LABELS[reason] || reason, 'bg-slate-100 text-slate-600 border-slate-200'])
  const actions = open ? renderActions?.(product) : null
  return (
    <li className={`border-b border-slate-100 last:border-b-0 ${emphasized ? 'bg-blue-50/40' : ''}`}>
      {label && <p className="px-4 pt-2 text-xs font-semibold text-slate-500">{label}</p>}
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-start gap-3 px-4 py-3 text-left active:bg-slate-50">
        <div className="min-w-0 flex-1">
          <div className={`line-clamp-2 break-words font-semibold leading-snug text-slate-800 ${emphasized ? 'text-[15px]' : 'text-sm'}`}>{getProductDisplayName(product)}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-slate-500">
            <span>{product.unit}</span>
            {tags.map(([label, cls]) => <span key={label} className={`rounded border px-1.5 py-px text-[11px] font-semibold ${cls}`}>{label}</span>)}
          </div>
        </div>
        <div className="shrink-0 text-right">
          {min != null ? (
            <>
              <div className="text-[10px] font-medium uppercase tracking-wide text-[#1e3a5f]/70">Tối thiểu</div>
              <div className={`font-extrabold leading-tight tabular-nums text-[#1e3a5f] ${emphasized ? 'text-xl' : 'text-base'}`}>{vnd(min)}</div>
            </>
          ) : <div className="pt-1 text-sm font-semibold text-slate-400">Chưa có giá</div>}
          {product.purchase_price != null && (
            <div className="mt-0.5 whitespace-nowrap text-[11px] tabular-nums text-slate-500">
              Nhập {vnd(product.purchase_price)}{product.latest_purchase_date ? ` · ${formatDateDisplay(product.latest_purchase_date)}` : ''}
            </div>
          )}
        </div>
      </button>
      {actions && <div className="px-4 pb-2">{actions}</div>}
    </li>
  )
}

function ResultGroup({ group, index, multiple, openId, setOpenId, renderActions }) {
  const [showDifferent, setShowDifferent] = useState(false)
  const toggle = id => setOpenId(current => (current === id ? null : id))
  const rowKey = item => `${index}:${item.product.id}`
  const list = group.candidates
  return (
    <section className="py-1">
      {multiple && <h3 className="px-4 pb-1 pt-2 text-xs font-semibold text-slate-500">Sản phẩm {index + 1}: {describePackage(group)}</h3>}
      {group.outcome === 'NOT_FOUND' ? (
        <p className="px-4 py-3 text-sm font-semibold text-slate-700">Chưa tìm thấy sản phẩm phù hợp</p>
      ) : (
        <>
          {group.needsSize && <p className="px-4 pb-1 pt-2 text-xs font-semibold text-amber-700">Chọn đúng quy cách</p>}
          <ul>
            {list.map((item, position) => (
              <PriceRow key={item.product.id} item={item} emphasized={group.outcome === 'MATCH' && position === 0}
                open={openId === rowKey(item)} onToggle={() => toggle(rowKey(item))} renderActions={renderActions}
                label={group.outcome === 'MATCH' && position === 1 ? 'Quy cách khác' : null} />
            ))}
          </ul>
          {group.more > 0 && <p className="px-4 py-2 text-xs text-slate-500">Còn {group.more} sản phẩm khác, hãy tìm theo tên.</p>}
        </>
      )}
      {group.related.length > 0 && (
        <>
          <p className="px-4 pb-1 pt-2 text-xs font-semibold text-slate-500">Sản phẩm liên quan</p>
          <ul>{group.related.map(item => <PriceRow key={item.product.id} item={item} open={openId === rowKey(item)} onToggle={() => toggle(rowKey(item))} renderActions={renderActions} />)}</ul>
        </>
      )}
      {group.different.length > 0 && (
        <div className="px-4 pt-1">
          <button type="button" onClick={() => setShowDifferent(value => !value)} aria-expanded={showDifferent} className="flex min-h-[36px] items-center gap-1 text-xs font-semibold text-slate-500">
            Khác quy cách ({group.different.length})
            <span className={`transition ${showDifferent ? 'rotate-180' : ''}`}><IconChevron size={14} /></span>
          </button>
        </div>
      )}
      {showDifferent && (
        <ul className="opacity-90">{group.different.map(item => <PriceRow key={item.product.id} item={item} open={openId === rowKey(item)} onToggle={() => toggle(rowKey(item))} renderActions={renderActions} />)}</ul>
      )}
    </section>
  )
}

export default function ProductPhotoScanner({ index, recognize, onClose, onSearchByName, renderActions }) {
  const videoRef = useRef(null)
  const cameraRef = useRef(null)
  const fileRef = useRef(null)
  const requestRef = useRef(0)
  const abortRef = useRef(null)
  const lastBlobRef = useRef(null)
  const [cameraState, setCameraState] = useState('starting')
  const [torchSupported, setTorchSupported] = useState(false)
  const [torchOn, setTorchOn] = useState(false)
  const [phase, setPhase] = useState('idle') // idle | processing | result | error
  const [still, setStill] = useState(null)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [openId, setOpenId] = useState(null)
  const [flashKey, setFlashKey] = useState(0)

  // One camera for the whole visit: it keeps running between photos and is
  // released on close, on unmount and when the tab is hidden.
  useEffect(() => {
    let cancelled = false
    let handle = null
    const start = async () => {
      setCameraState('starting')
      try {
        handle = await openCamera(videoRef.current)
        if (cancelled) { handle.stop(); return }
        cameraRef.current = handle
        setTorchSupported(handle.torchSupported)
        setCameraState('live')
      } catch (cameraError) {
        if (cancelled) return
        setCameraState(cameraError?.name === 'NotAllowedError' ? 'denied' : 'unavailable')
      }
    }
    const stop = () => {
      handle?.stop()
      if (cameraRef.current === handle) cameraRef.current = null
      handle = null
      setTorchOn(false)
    }
    const onVisibility = () => {
      if (document.hidden) stop()
      else if (!handle && !cancelled) start()
    }
    start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      stop()
    }
  }, [])

  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener('keydown', onKey)
      requestRef.current += 1
      abortRef.current?.abort()
    }
  }, [onClose])

  useEffect(() => () => { if (still) URL.revokeObjectURL(still) }, [still])

  const run = useCallback(async getBlob => {
    const requestId = ++requestRef.current
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    lastBlobRef.current = null
    setPhase('processing')
    setError('')
    setOpenId(null)
    const timings = { startedAt: performance.now() }
    try {
      const blob = await getBlob()
      timings.imageMs = Math.round(performance.now() - timings.startedAt)
      timings.bytes = blob.size
      if (requestId !== requestRef.current) return
      lastBlobRef.current = blob
      setStill(URL.createObjectURL(blob))
      const { recognition, latencyMs } = await recognize(blob, { signal: controller.signal })
      timings.recognitionMs = latencyMs
      if (requestId !== requestRef.current) return
      const matchStart = performance.now()
      const matched = matchRecognition(recognition, index)
      timings.matchMs = Math.round((performance.now() - matchStart) * 10) / 10
      timings.totalMs = Math.round(performance.now() - timings.startedAt)
      if (typeof window !== 'undefined') window.__priceScanTimings = timings
      setResult(matched)
      setPhase('result')
      // Called here, once per finished request, never from a render effect.
      if (scanOutcome('result', matched?.groups) === 'success') successHaptic()
    } catch (runError) {
      if (requestId !== requestRef.current || runError?.name === 'AbortError') return
      setError(errorMessage(runError))
      setPhase('error')
    }
  }, [index, recognize])

  const capture = () => {
    if (phase === 'processing') return
    const video = videoRef.current
    setFlashKey(key => key + 1)
    run(() => captureVideoFrame(video))
  }

  // Same photo again after a failed request (network, busy server).
  const retry = () => {
    const blob = lastBlobRef.current
    if (!blob || phase === 'processing') return
    run(() => blob)
  }

  const pickFile = event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) run(() => compressImageFile(file))
  }

  const retake = () => {
    requestRef.current += 1
    abortRef.current?.abort()
    setPhase('idle')
    setResult(null)
    setStill(null)
    setError('')
    lastBlobRef.current = null
  }

  const toggleTorch = async () => {
    const next = !torchOn
    if (await cameraRef.current?.setTorch(next)) setTorchOn(next)
  }

  const searchByName = () => {
    const first = result?.groups?.[0]?.observed
    onSearchByName([first?.brand, FAMILY_LABELS[first?.family]].filter(Boolean).join(' '))
  }

  const groups = result?.groups || []
  const sheetOpen = phase === 'result' || phase === 'error'
  const multiple = groups.length > 1
  const noPackages = phase === 'result' && groups.length === 0
  const cameraBlocked = cameraState === 'denied' || cameraState === 'unavailable'
  const outcome = scanOutcome(phase, groups)
  const processing = phase === 'processing'

  const resultBody = useMemo(() => {
    if (phase === 'error') return <p className="px-4 py-4 text-sm font-semibold text-rose-700">{error}</p>
    if (noPackages) return <p className="px-4 py-4 text-sm font-semibold text-slate-700">Chưa tìm thấy sản phẩm phù hợp</p>
    return groups.map((group, position) => (
      <ResultGroup key={position} group={group} index={position} multiple={multiple} openId={openId} setOpenId={setOpenId} renderActions={renderActions} />
    ))
  }, [phase, error, noPackages, groups, multiple, openId, renderActions])

  return (
    <div className="fixed inset-0 z-[45] flex flex-col bg-black text-white" role="dialog" aria-modal="true" aria-label="Quét sản phẩm">
      <video ref={videoRef} className="absolute inset-0 h-full w-full object-cover" playsInline muted autoPlay aria-hidden="true" />
      {still && phase !== 'idle' && <img src={still} alt="" className="absolute inset-0 h-full w-full object-cover" />}
      {flashKey > 0 && <span key={flashKey} className="pscan-flash" aria-hidden="true" />}

      <header className="relative z-20 flex items-center justify-between bg-gradient-to-b from-black/70 to-transparent px-2 pb-6 pt-[max(0.5rem,env(safe-area-inset-top))] [text-shadow:0_1px_2px_rgba(0,0,0,0.55)] [&_svg]:drop-shadow-[0_1px_1px_rgba(0,0,0,0.6)]">
        <button type="button" onClick={onClose} aria-label="Đóng" className="flex h-11 w-11 items-center justify-center rounded-full text-white active:bg-white/10"><IconClose /></button>
        <h2 className="text-base font-semibold text-white">Quét sản phẩm</h2>
        {torchSupported ? (
          <button type="button" onClick={toggleTorch} aria-label={torchOn ? 'Tắt đèn' : 'Bật đèn'} aria-pressed={torchOn} className={`flex h-11 w-11 items-center justify-center rounded-full ${torchOn ? 'bg-white text-black' : 'active:bg-white/10'}`}><IconTorch size={20} /></button>
        ) : <span className="h-11 w-11" />}
      </header>

      <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-8">
        {cameraBlocked ? (
          <div className="max-w-xs text-center">
            <p className="text-base font-semibold">{cameraState === 'denied' ? 'Chưa được dùng camera' : 'Không mở được camera'}</p>
            <p className="mt-1 text-sm text-white/70">{cameraState === 'denied' ? 'Cho phép camera trong cài đặt trình duyệt, hoặc chọn ảnh có sẵn.' : 'Hãy chọn ảnh có sẵn.'}</p>
          </div>
        ) : phase !== 'error' && (phase !== 'result' || outcome === 'success') && (
          <>
            <ScanFrame state={outcome === 'success' ? 'success' : processing ? 'processing' : 'ready'} />
            {/* Kept in the layout on success so the green frame does not jump. */}
            <div className={`mt-4 flex items-center gap-1 rounded-full bg-black/55 py-1 pl-3 pr-1 text-sm font-medium ${phase === 'result' ? 'invisible' : ''}`} aria-live="polite" aria-busy={processing}>
              <span className={processing ? '' : 'py-0.5 pr-2'}>{processing ? 'Đang nhận diện…' : cameraState === 'starting' ? 'Đang mở camera…' : 'Đưa sản phẩm vào khung hình'}</span>
              {processing && <button type="button" onClick={retake} className="ml-1 min-h-[32px] rounded-full bg-white/15 px-3 text-sm font-semibold active:bg-white/25">Hủy</button>}
            </div>
          </>
        )}
      </div>

      <footer className={`relative z-10 grid grid-cols-3 items-center bg-gradient-to-t from-black/70 to-transparent px-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-6 ${sheetOpen ? 'invisible' : ''}`}>
        <button type="button" onClick={() => fileRef.current?.click()} disabled={processing} aria-label="Chọn ảnh" className="flex h-12 w-12 items-center justify-center justify-self-start rounded-full bg-black/35 ring-1 ring-white/25 active:bg-black/50 disabled:opacity-40"><IconImage /></button>
        <button type="button" onClick={capture} disabled={processing || cameraState !== 'live'} aria-label="Chụp" className="group flex h-[72px] w-[72px] items-center justify-center justify-self-center rounded-full border-4 border-white/90 disabled:opacity-40">
          <span className="h-[56px] w-[56px] rounded-full bg-white transition-transform duration-100 group-enabled:group-active:scale-90" />
        </button>
        <button type="button" onClick={() => onSearchByName('')} aria-label="Tìm theo tên" className="flex h-12 w-12 items-center justify-center justify-self-end rounded-full bg-black/35 ring-1 ring-white/25 active:bg-black/50"><IconSearch /></button>
      </footer>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={pickFile} />

      {sheetOpen && (
        <section className="pscan-sheet absolute inset-x-0 bottom-0 z-20 flex max-h-[78dvh] flex-col rounded-t-2xl bg-white text-slate-800 shadow-2xl sm:left-1/2 sm:max-w-lg sm:-translate-x-1/2" aria-label="Kết quả">
          <header className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
            {still && (
              <span className="relative h-10 w-10 flex-shrink-0">
                <img src={still} alt="" className="h-10 w-10 rounded-lg object-cover" />
                {outcome === 'success' && <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-white ring-2 ring-white" aria-hidden="true"><IconCheck size={12} stroke={3} /></span>}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{phase === 'error' ? 'Chưa nhận diện được' : multiple ? `${groups.length} sản phẩm trong ảnh` : groups[0] ? describePackage(groups[0]) : 'Kết quả'}</p>
              {outcome === 'needs_confirmation' && !groups.some(group => group.needsSize) && <p className="text-xs font-semibold text-amber-700">Có nhiều sản phẩm gần giống, hãy chọn đúng</p>}
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{resultBody}</div>
          <footer className="grid grid-cols-2 gap-2 border-t border-slate-100 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
            {phase === 'error' ? (
              <>
                <button type="button" onClick={retake} className="h-11 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 active:bg-slate-50">Chụp lại</button>
                <button type="button" onClick={retry} disabled={!lastBlobRef.current} className="h-11 rounded-xl bg-[#1e3a5f] text-sm font-semibold text-white active:bg-[#16304f] disabled:opacity-50">Thử lại</button>
              </>
            ) : (
              <>
                <button type="button" onClick={searchByName} className="h-11 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 active:bg-slate-50">Tìm theo tên</button>
                <button type="button" onClick={retake} className="h-11 rounded-xl bg-[#1e3a5f] text-sm font-semibold text-white active:bg-[#16304f]">Chụp sản phẩm khác</button>
              </>
            )}
          </footer>
        </section>
      )}
    </div>
  )
}
