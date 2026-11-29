// One reliable path for saving, correcting and deleting purchase invoices.
// The browser only *resolves* product identities (no writes); every database
// write happens inside one Postgres function call (see migration
// 20261128092000_invoice_atomic_save.sql), so an invoice is saved completely
// or not at all.

import { PRODUCT_RESOLUTION, canonicalNameKey, normalizeProductCode, normalizeUnitKey, preflightProductItems } from './productResolver.js'
import { removeQueries } from './queryCache.js'

export const PAGE_SIZE = 1000

/** PostgREST returns at most 1000 rows per request; read every page. */
// Reads every page of a PostgREST query (responses are capped at 1,000 rows).
// `parallelPages` > 1 requests that many pages at once (for tables known to
// span several pages, so the extra pages do not each add a round trip); an
// empty extra page costs nothing but a small parallel request.
export async function fetchAllRows(makeQuery, pageSize = PAGE_SIZE, { parallelPages = 1 } = {}) {
  const rows = []
  const batch = Math.max(1, Math.floor(parallelPages))
  for (let from = 0; ; from += pageSize * batch) {
    const pages = await Promise.all(Array.from({ length: batch }, (_, index) => {
      const start = from + index * pageSize
      return makeQuery().range(start, start + pageSize - 1)
    }))
    for (const { data, error } of pages) {
      if (error) throw toError(error)
      const page = data || []
      rows.push(...page)
      if (page.length < pageSize) return rows
    }
  }
}

export function toError(error) {
  if (error instanceof Error) return error
  return Object.assign(new Error(error?.message || 'Lỗi không xác định'), error || {})
}

/** Accepts DD/MM/YYYY, D/M/YYYY, DD-MM-YYYY or YYYY-MM-DD; returns YYYY-MM-DD or null. */
export function normalizeInvoiceDateToIso(value) {
  const text = String(value ?? '').trim()
  let y, m, d
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text)
  if (match) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  } else {
    match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text)
    if (!match) return null
    ;[d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])]
  }
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1) return null
  if (d > new Date(y, m, 0).getDate()) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function newProductKey(proposed) {
  return [
    normalizeProductCode(proposed.product_code),
    canonicalNameKey(proposed.product_name),
    normalizeUnitKey(proposed.unit),
  ].join('|')
}

/**
 * Resolve every invoice line against the catalog. Returns the ambiguous rows
 * (the user must choose) or the line payloads for save_invoice.
 */
export function buildInvoiceLines(items = [], products = [], { groupKey, suggestedPriceFor } = {}) {
  const rows = preflightProductItems(items, products)
  const ambiguous = rows.filter(row => row.resolution.status === PRODUCT_RESOLUTION.AMBIGUOUS)
  if (ambiguous.length) return { ambiguous, lines: [] }

  const lines = rows.map(({ item, resolution }) => {
    const price = Number(item.unit_price_after_vat ?? item.don_gia_sau_vat) || 0
    const rawType = String(item.row_type || item.rowType || '').trim().toUpperCase()
    const rowType = rawType === 'KM' || rawType === 'MUA' ? rawType : price === 0 ? 'KM' : 'MUA'
    const base = {
      quantity: Number(item.quantity ?? item.so_luong) || 0,
      unit_price_after_vat: price,
      row_type: rowType,
      suggested_retail_price: suggestedPriceFor ? suggestedPriceFor(item) : null,
    }
    if (resolution.status === PRODUCT_RESOLUTION.MATCHED) {
      return { ...base, product_id: resolution.product.id }
    }
    const proposed = resolution.proposedProduct
    return {
      ...base,
      new_product_key: newProductKey(proposed),
      new_product: { ...proposed, group_key: groupKey || 'Hàng hóa tổng hợp' },
    }
  })
  return { ambiguous: [], lines }
}

export async function listActiveProducts(client) {
  return fetchAllRows(() => client
    .from('products')
    .select('id, product_code, product_name, unit, status, group_key')
    .eq('status', 'ACTIVE')
    .order('id'))
}

export async function findDuplicateInvoice(client, invoiceNumber, totalAmount) {
  const number = String(invoiceNumber || '').trim()
  if (!number) return null
  const { data, error } = await client
    .from('invoices')
    .select('id, invoice_number, total_amount, issue_date')
    .eq('invoice_number', number)
    .eq('total_amount', Number(totalAmount) || 0)
    .limit(1)
  if (error) throw toError(error)
  return data?.[0] || null
}

// Invoices feed the price list, the report and the invoice history: after a
// confirmed write those cached screens are re-read (only the ones affected).
function afterInvoiceWrite() {
  removeQueries(key => key.startsWith('price-book:') || key.startsWith('report:') || key.startsWith('invoices:'))
}

export async function saveInvoiceAtomic(client, invoice, lines, { allowDuplicate = false } = {}) {
  const { data, error } = await client.rpc('save_invoice', {
    p_invoice: invoice,
    p_lines: lines,
    p_allow_duplicate: allowDuplicate,
  })
  if (error) throw toError(error)
  if (!data || !['SAVED', 'DUPLICATE'].includes(data.status)) throw new Error('Máy chủ không xác nhận đã lưu hóa đơn.')
  afterInvoiceWrite()
  return data
}

export async function deleteInvoiceAtomic(client, invoiceId) {
  const { data, error } = await client.rpc('delete_invoice', { p_invoice_id: invoiceId })
  if (error) throw toError(error)
  if (data?.status !== 'DELETED') throw new Error('Máy chủ không xác nhận đã xóa hóa đơn.')
  afterInvoiceWrite()
  return data
}

export async function updateInvoiceHeader(client, invoiceId, header) {
  const { data, error } = await client.rpc('update_invoice_header', { p_invoice_id: invoiceId, p_invoice: header })
  if (error) throw toError(error)
  if (data?.status !== 'UPDATED') throw new Error('Máy chủ không xác nhận đã cập nhật hóa đơn.')
  afterInvoiceWrite()
  return data
}

export function friendlyInvoiceError(error) {
  const message = String(error?.message || error || '')
  if (/INVALID_ISSUE_DATE/.test(message)) return 'Ngày hóa đơn không hợp lệ. Vui lòng chọn lại ngày.'
  if (/INVALID_NEW_PRODUCT/.test(message)) return 'Có sản phẩm mới thiếu tên hoặc đơn vị tính.'
  if (/INVOICE_NOT_FOUND/.test(message)) return 'Hóa đơn không còn tồn tại (có thể đã bị xóa).'
  if (/Could not find the function|PGRST202/.test(message)) {
    return 'Máy chủ chưa được cập nhật chức năng lưu hóa đơn mới. Vui lòng báo người quản trị chạy migration.'
  }
  if (/Failed to fetch|NetworkError|network/i.test(message)) return 'Mất kết nối mạng. Hãy bấm lưu lại; nếu hóa đơn đã kịp lưu, ứng dụng sẽ báo trùng thay vì lưu hai lần.'
  return message || 'Không lưu được hóa đơn.'
}
