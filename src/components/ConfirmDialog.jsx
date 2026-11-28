import { useEffect } from 'react'

/**
 * Dialog xác nhận tái sử dụng.
 * @param {boolean} open - Hiển thị khi true
 * @param {() => void} onClose - Gọi khi đóng (Hủy / click overlay / Escape)
 * @param {() => void} onConfirm - Gọi khi bấm Xác nhận
 * @param {string} title - Tiêu đề dialog
 * @param {React.ReactNode} children - Nội dung (đoạn mô tả hoặc JSX)
 * @param {string} confirmLabel - Nhãn nút xác nhận (mặc định "Xác nhận")
 * @param {string} cancelLabel - Nhãn nút hủy (mặc định "Hủy")
 * @param {string} variant - 'default' | 'warning' | 'danger' (màu nhấn cho nút xác nhận)
 * @param {boolean} loading - Đang xử lý: khóa nút, không cho đóng
 * Nếu onConfirm trả về Promise, dialog giữ nguyên cho tới khi người gọi tự đóng
 * (để hiển thị trạng thái đang xử lý / lỗi thay vì đóng ngay).
 */
export default function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title = 'Xác nhận',
  children,
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Hủy',
  variant = 'default',
  loading = false,
  confirmDisabled = false,
}) {
  useEffect(() => {
    if (!open) return
    const handleKey = (e) => {
      if (e.key === 'Escape' && !loading) onClose()
    }
    window.addEventListener('keydown', handleKey)
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', handleKey)
      document.body.style.overflow = ''
    }
  }, [open, onClose, loading])

  if (!open) return null

  return (
    <div
      className="confirm-dialog-overlay"
      onClick={(e) => e.target === e.currentTarget && !loading && onClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="confirm-dialog">
        <h3 id="confirm-dialog-title" className="confirm-dialog-title">
          {title}
        </h3>
        <div className="confirm-dialog-body">{children}</div>
        <div className="confirm-dialog-actions">
          <button type="button" className="btn" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={'btn btn-primary confirm-dialog-confirm confirm-dialog-confirm--' + variant}
            disabled={loading || confirmDisabled}
            onClick={() => {
              const result = onConfirm()
              if (!result || typeof result.then !== 'function') onClose()
            }}
          >
            {loading ? 'Đang xử lý…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
