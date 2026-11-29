import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

const PHONE = '(max-width: 639px)'

/**
 * Small panel for secondary settings and details: anchored under its button on
 * larger screens, a bottom sheet on phones. Esc, the close button or a tap
 * outside closes it; focus returns to the button that opened it.
 */
export default function BookPopover({ open, onClose, anchorRef, title, children, width = 340 }) {
  const panelRef = useRef(null)
  const [pos, setPos] = useState(null)
  const phone = typeof window !== 'undefined' && window.matchMedia?.(PHONE).matches

  useLayoutEffect(() => {
    if (!open || phone) return undefined
    const place = () => {
      const a = anchorRef.current?.getBoundingClientRect()
      if (!a) return
      const vw = document.documentElement.clientWidth
      const w = Math.min(width, vw - 16)
      const left = Math.max(8, Math.min(a.left, vw - w - 8))
      const maxH = window.innerHeight - a.bottom - 16
      setPos({ top: a.bottom + 6, left, width: w, maxHeight: Math.max(220, maxH) })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open, phone, anchorRef, width])

  useEffect(() => {
    if (!open) return undefined
    const anchor = anchorRef.current
    const onKey = e => { if (e.key === 'Escape') onClose() }
    const onDown = e => {
      if (panelRef.current?.contains(e.target) || anchor?.contains(e.target)) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    panelRef.current?.focus({ preventScroll: true })
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
      anchor?.focus?.({ preventScroll: true })
    }
  }, [open, onClose, anchorRef])

  if (!open) return null
  return createPortal(
    <>
      {phone && <div className="s1a-pop-backdrop hk-no-print" aria-hidden="true" />}
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-label={title}
        className={`s1a-pop hk-no-print ${phone ? 's1a-pop--sheet' : ''}`}
        style={phone ? undefined : pos ? { top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight } : { visibility: 'hidden' }}
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          <button type="button" onClick={onClose} className="-mr-2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Đóng"><X size={16} /></button>
        </div>
        <div className="overflow-y-auto px-4 py-3">{children}</div>
      </div>
    </>,
    document.body,
  )
}
