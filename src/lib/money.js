// Plain-JS money helpers (importable from tests). FormatNumber.jsx re-exports them.

// Làm tròn xuống tới hàng nghìn. CHỈ dùng cho ước lượng tồn kho; doanh thu được
// lưu đúng từng đồng (xem docs/S1A_LEGAL_REQUIREMENTS.md, mục "Số tiền chính xác").
export function roundToThousands(num) {
  if (num == null || Number.isNaN(num)) return 0
  const n = Math.floor(Number(num))
  return n < 0 ? 0 : Math.floor(n / 1000) * 1000
}

// Hiển thị số tiền VND đúng từng đồng, dấu chấm ngăn cách (23.570.043).
// Chỉ định dạng, không làm tròn: số hiển thị luôn khớp số đã lưu.
export function formatVnd(num) {
  const n = Math.trunc(Number(num))
  if (!Number.isFinite(n)) return '0'
  const sign = n < 0 ? '-' : ''
  return sign + Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

// Chỉ thêm dấu chấm, không làm tròn — dùng khi đang gõ trong ô nhập
export function formatVndInputDisplay(num) {
  if (num == null || Number.isNaN(num)) return ''
  const n = Math.floor(Number(num))
  if (n <= 0) return ''
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

// Hiển thị số tiền đúng như số (có dấu chấm, không làm tròn) — dùng cho VAT, v.v.
export function formatVndExact(num) {
  if (num == null || Number.isNaN(num)) return '0'
  const n = Number(num)
  if (n < 0) return '0'
  return n.toLocaleString('vi-VN')
}

// Parse chuỗi nhập (có dấu chấm hoặc không) → số
export function parseVndInput(str) {
  if (str == null || typeof str !== 'string') return 0
  const n = Number(str.replace(/\D/g, ''))
  return Number.isNaN(n) ? 0 : n
}
