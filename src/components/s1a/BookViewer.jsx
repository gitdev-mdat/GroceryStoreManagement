import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2, Minus, Plus, X } from 'lucide-react'

// A4 width in CSS pixels (210 mm at 96 dpi): the sheets are laid out at this
// size and scaled with CSS zoom, so text stays real, selectable text.
const PAGE_PX = (210 * 96) / 25.4
const STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3]
const MIN_ZOOM = 0.3
const MAX_ZOOM = 3
const clamp = z => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))

/**
 * Document viewer around the A4 sheets: neutral background, fit-to-width by
 * default, zoom (buttons, pinch on phones, Ctrl + wheel on computers), panning
 * inside the viewer only (the page itself never scrolls sideways) and a
 * full-screen mode. Nothing here is printed.
 */
export default function BookViewer({ children, pageCount = 1, full, onToggleFull, toolbarStart, fullTitle, fullActions }) {
  const rootRef = useRef(null)
  const scrollRef = useRef(null)
  const stageRef = useRef(null)
  const [fit, setFit] = useState(1)
  const [manual, setManual] = useState(null) // null = fit to width
  const [current, setCurrent] = useState(1)
  const zoom = manual ?? fit
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom

  // Fit-to-width follows the viewer's width (rotation, sidebar, full screen).
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return undefined
    const measure = () => {
      const style = getComputedStyle(el)
      const inner = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      if (inner > 0) setFit(Math.min(1, Math.floor((inner / PAGE_PX) * 100) / 100))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [full])

  // Zoom around a screen point, keeping the text under it in place.
  const zoomAt = useCallback((next, point, from = zoomRef.current) => {
    const stage = stageRef.current
    const el = scrollRef.current
    if (!stage || !el) return
    const before = stage.getBoundingClientRect()
    const px = (point.x - before.left) / from
    const py = (point.y - before.top) / from
    stage.style.zoom = String(next)
    zoomRef.current = next
    const after = stage.getBoundingClientRect()
    el.scrollLeft += after.left + px * next - point.x
    const dy = after.top + py * next - point.y
    if (full) el.scrollTop += dy
    else window.scrollBy(0, dy)
  }, [full])

  // Pinch (two fingers) and Ctrl + wheel / trackpad pinch.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return undefined
    let gesture = null
    const distance = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
    const mid = t => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 })
    const onStart = e => {
      if (e.touches.length === 2) gesture = { d0: distance(e.touches), z0: zoomRef.current }
    }
    const onMove = e => {
      if (!gesture || e.touches.length !== 2) return
      e.preventDefault()
      const next = clamp(gesture.z0 * (distance(e.touches) / gesture.d0))
      zoomAt(next, mid(e.touches))
    }
    const onEnd = e => {
      if (gesture && e.touches.length < 2) {
        setManual(zoomRef.current)
        gesture = null
      }
    }
    const onWheel = e => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const next = clamp(zoomRef.current * Math.exp(-e.deltaY / 300))
      zoomAt(next, { x: e.clientX, y: e.clientY })
      setManual(next)
    }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
      el.removeEventListener('wheel', onWheel)
    }
  }, [zoomAt])

  // Current page (the sheet crossing the middle of the visible area).
  useEffect(() => {
    if (pageCount < 2) { setCurrent(1); return undefined }
    let frame = 0
    const update = () => {
      frame = 0
      const el = scrollRef.current
      if (!el) return
      const area = full ? el.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
      const middle = (Math.max(area.top, el.getBoundingClientRect().top) + area.bottom) / 2
      let page = 1
      for (const sheet of el.querySelectorAll('.s1a-page')) {
        if (sheet.getBoundingClientRect().top <= middle) page = Number(sheet.dataset.page)
      }
      setCurrent(page)
    }
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update) }
    const target = full ? scrollRef.current : window
    target.addEventListener('scroll', onScroll, { passive: true })
    update()
    return () => { target.removeEventListener('scroll', onScroll); if (frame) cancelAnimationFrame(frame) }
  }, [full, pageCount, zoom])

  // Full screen: Esc closes, the page behind does not scroll.
  useEffect(() => {
    if (!full) return undefined
    const onKey = e => { if (e.key === 'Escape') onToggleFull(false) }
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    rootRef.current?.querySelector('[data-autofocus]')?.focus({ preventScroll: true })
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey) }
  }, [full, onToggleFull])

  const stepZoom = dir => {
    const z = zoomRef.current
    const next = dir > 0 ? STEPS.find(s => s > z + 0.001) ?? MAX_ZOOM : [...STEPS].reverse().find(s => s < z - 0.001) ?? MIN_ZOOM
    setManual(clamp(next))
  }
  const percent = Math.round(zoom * 100)

  return (
    <section
      ref={rootRef}
      className={`s1a-viewer ${full ? 's1a-viewer--full' : ''}`}
      aria-label="Xem trước sổ"
      role={full ? 'dialog' : undefined}
      aria-modal={full ? 'true' : undefined}
    >
      <div className="s1a-viewer-bar hk-no-print">
        {full ? (
          <>
            <button type="button" className="s1a-tool" onClick={() => onToggleFull(false)} aria-label="Đóng toàn màn hình" data-autofocus><X size={18} /></button>
            <span className="min-w-0 truncate text-sm font-semibold text-slate-800 max-[459px]:hidden">{fullTitle}</span>
          </>
        ) : toolbarStart}
        <div className="ml-auto flex items-center gap-1">
          {pageCount > 1 && (
            <span className="s1a-viewer-pages max-sm:hidden" aria-live="polite">Trang {current}/{pageCount}</span>
          )}
          <div className="flex items-center rounded-lg border border-slate-200 bg-white">
            <button type="button" className="s1a-tool !border-0" onClick={() => stepZoom(-1)} disabled={zoom <= MIN_ZOOM} aria-label="Thu nhỏ"><Minus size={16} /></button>
            <button
              type="button"
              className="h-8 min-w-[3.25rem] px-1 text-xs font-semibold tabular-nums text-slate-700 hover:bg-slate-50"
              onClick={() => setManual(manual === null ? 1 : null)}
              aria-label={manual === null ? `Đang vừa khung (${percent}%). Bấm để xem cỡ thật` : `Cỡ ${percent}%. Bấm để vừa khung`}
              title={manual === null ? 'Vừa khung · bấm để xem 100%' : 'Bấm để vừa khung'}
            >
              {percent}%
            </button>
            <button type="button" className="s1a-tool !border-0" onClick={() => stepZoom(1)} disabled={zoom >= MAX_ZOOM} aria-label="Phóng to"><Plus size={16} /></button>
          </div>
          {!full && (
            <button type="button" className="s1a-tool" onClick={() => onToggleFull(true)} aria-label="Xem toàn màn hình" title="Toàn màn hình">
              <Maximize2 size={16} />
            </button>
          )}
          {full && fullActions}
          {full && (
            <button type="button" className="s1a-tool max-sm:hidden" onClick={() => onToggleFull(false)} aria-label="Thu nhỏ khung xem" title="Thoát toàn màn hình">
              <Minimize2 size={16} />
            </button>
          )}
        </div>
      </div>
      <div ref={scrollRef} className="s1a-viewer-scroll">
        <div ref={stageRef} className="s1a-viewer-stage" style={{ zoom }}>
          {children}
        </div>
      </div>
    </section>
  )
}
