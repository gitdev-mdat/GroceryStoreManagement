import { calculateMinimumSellingPrice, isValidAcquisitionCost } from './pricingPolicy.js'

// ── Which purchase rows may set a product's price ────────────────────────────
//
// A row can become the "latest purchase price" only when it is a paid purchase:
//  - row_type is not KM (promotional / free goods), and
//  - unit_price_after_vat is a valid positive amount (pricingPolicy.parseVndAmount):
//    zero, negative, missing, non-numeric and corrupted (unsafe) values never win.
// Accounting entries (discount / sales-accumulation lines) are excluded by the
// caller, which knows the product.
export function isPaidPurchaseRow(row) {
  if (!row) return false
  if (String(row.row_type ?? '').trim().toUpperCase() === 'KM') return false
  return isValidAcquisitionCost(row.unit_price_after_vat)
}

// Business date of a purchase. import_date is written from the invoice issue
// date (save_invoice sets it, editing the invoice date rewrites it), so it is
// the purchase date, not the time the invoice was typed in. The invoice's own
// issue_date is the fallback for rows that lack it.
export function purchaseDateOf(row) {
  return String(row?.import_date || row?.invoices?.issue_date || '')
}

// Newest first: business date, then the later entry on the same date, then id
// so the order is total and deterministic. Same rule as the database function
// refresh_active_prices (import_date DESC, created_at DESC, id DESC).
export function comparePurchasesNewestFirst(a, b) {
  const dateA = purchaseDateOf(a)
  const dateB = purchaseDateOf(b)
  if (dateA !== dateB) return dateA < dateB ? 1 : -1
  const createdA = Date.parse(a?.created_at || '') || 0
  const createdB = Date.parse(b?.created_at || '') || 0
  if (createdA !== createdB) return createdB - createdA
  return String(b?.id ?? '').localeCompare(String(a?.id ?? ''))
}

const invoiceNumberOf = invoice => invoice?.invoice_number || invoice?.serial_number || ''

export function toPurchaseSource(row) {
  if (!row) return null
  const invoice = row.invoices || null
  return {
    historyId: row.id,
    productId: row.product_id,
    invoiceId: row.invoice_id || null,
    invoiceNumber: invoiceNumberOf(invoice),
    invoiceDate: invoice?.issue_date || row.import_date || '',
    invoiceType: invoice?.invoice_type || '',
    supplierName: invoice?.suppliers?.company_name || '',
    purchasePrice: row.unit_price_after_vat == null ? null : Number(row.unit_price_after_vat),
    quantity: row.quantity == null ? null : Number(row.quantity),
    isCurrentPriceSource: true,
    // The invoice row was deleted (join came back empty): never link to it.
    available: Boolean(row.invoice_id && invoice?.id),
  }
}

// Detailed history rows for the "Lịch sử giá" sheet, newest first.
// `products` maps product_id -> product, used to label rows of a grouped card.
export function buildPriceHistory(rows = [], { products = new Map() } = {}) {
  const sorted = rows.filter(row => row?.product_id).sort(comparePurchasesNewestFirst)
  const latestPaid = sorted.find(isPaidPurchaseRow) || null
  const entries = sorted.map(row => {
    const paid = isPaidPurchaseRow(row)
    const promo = !paid && (String(row.row_type ?? '').toUpperCase() === 'KM' || Number(row.unit_price_after_vat) === 0)
    const source = toPurchaseSource(row)
    return {
      ...source,
      date: purchaseDateOf(row),
      paid,
      promo,
      invalid: !paid && !promo,
      isLatest: row === latestPaid,
      productName: products.get(row.product_id)?.product_name || '',
      // Today's policy applied to that old cost: a comparison, not a price the
      // store actually charged.
      minimumSellingPrice: paid ? calculateMinimumSellingPrice(row.unit_price_after_vat) : null,
      change: null,
    }
  })
  // Change versus the next older paid purchase.
  let older = null
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (!entry.paid) continue
    if (older) {
      const amount = entry.purchasePrice - older.purchasePrice
      entry.change = { amount, percent: older.purchasePrice ? (amount / older.purchasePrice) * 100 : null }
    }
    older = entry
  }
  return entries
}

export const PRICE_HISTORY_FIELDS = [
  'id',
  'product_id',
  'invoice_id',
  'import_date',
  'unit_price_after_vat',
  'quantity',
  'row_type',
  'created_at',
  'invoices(id, invoice_number, serial_number, issue_date, invoice_type, suppliers(company_name))',
].join(', ')

// One request for every member of a card (no request per product).
export async function queryPriceHistory(client, productIds = []) {
  const ids = [...new Set(productIds.filter(Boolean))]
  if (!ids.length) return []
  const { data, error } = await client
    .from('price_history')
    .select(PRICE_HISTORY_FIELDS)
    .in('product_id', ids)
    .order('import_date', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
  if (error) throw error
  return data || []
}
