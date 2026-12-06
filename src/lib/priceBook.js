import { fetchAllRows } from './invoiceSave.js'
import { compareProductsByDisplayName, hasCustomDisplayName, isMissingDisplayNameColumnError } from './productPresentation.js'
import { isNonProductCatalogEntry } from './nonProductCatalogEntries.js'
import { comparePurchasesNewestFirst, isPaidPurchaseRow, purchaseDateOf, toPurchaseSource } from './priceHistory.js'
import { getProductPricing } from './pricingPolicy.js'
import { resolveProductGroups } from './productGroups.js'
import { VERIFIED_PRODUCT_GROUPS } from '../data/verifiedProductGroups.js'

// Trusted boundary for the price lookup screen. Keep source fields explicit and
// avoid deriving product metadata or prices in the UI.
export const PRICE_BOOK_PRODUCT_FIELDS = 'id, product_code, product_name, display_name, unit, status, group_key'
export const PRICE_BOOK_PRODUCT_FIELDS_WITHOUT_DISPLAY_NAME = 'id, product_code, product_name, unit, status, group_key'
// Lean columns for every purchase row: enough to pick the latest paid price
// and count invoices. Supplier, quantity and the full list load on demand
// (priceHistory.queryPriceHistory) when "Lịch sử giá" is opened.
// is_active_price is deliberately not used: in production it is stale for
// some products (a same-day 0 ₫ promotional row or no active row at all).
export const PRICE_BOOK_HISTORY_FIELDS = 'id, product_id, invoice_id, import_date, unit_price_after_vat, row_type, created_at, invoices(id, invoice_type)'

export function normalizeSearch(value) {
  return String(value ?? '')
    .trim()
    .toLocaleLowerCase('vi-VN')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
}

function identityOf(product) {
  // Raw identity exactly as stored (NULL stays NULL). Edits use it as an
  // optimistic-concurrency guard; display fields turn NULL into '' and would
  // never match a NULL column in PostgREST.
  return {
    id: product.id,
    product_code: product.product_code ?? null,
    product_name: product.product_name ?? null,
    unit: product.unit ?? null,
    status: product.status ?? null,
    group_key: product.group_key ?? null,
  }
}

// One card per verified product identity.
//
// Single pass over the purchase rows (O(n) time, O(k) memory for k cards):
// each row is mapped to its card (its product, or the verified group the
// product belongs to); the card keeps the newest and second-newest paid
// purchase by business date (comparePurchasesNewestFirst) and the set of
// invoices it appears on. The order in which rows arrive does not matter, so
// an old invoice typed in today never replaces a newer purchase.
export function mapPriceBook(products = [], histories = [], { status = 'ACTIVE', displayNameSupported = true, groups = VERIFIED_PRODUCT_GROUPS } = {}) {
  const seen = new Set()
  const listed = []
  for (const product of products) {
    if (!product?.id || product.status !== status || seen.has(product.id)) continue
    seen.add(product.id)
    listed.push(product)
  }
  const productById = new Map(listed.map(product => [product.id, product]))
  const assignment = resolveProductGroups(listed, groups)
  const cards = new Map()
  const cardFor = productId => {
    const groupId = assignment.get(productId)?.groupId || productId
    let card = cards.get(groupId)
    if (!card) {
      card = { latest: null, previous: null, invoices: new Set(), vatInvoices: new Set(), records: 0 }
      cards.set(groupId, card)
    }
    return card
  }

  for (const row of histories) {
    const product = row?.product_id ? productById.get(row.product_id) : null
    if (!product) continue
    const card = cardFor(product.id)
    card.records += 1
    if (row.invoice_id) {
      card.invoices.add(row.invoice_id)
      if (!row.invoices?.invoice_type || row.invoices.invoice_type === 'VAT') card.vatInvoices.add(row.invoice_id)
    }
    if (!isPaidPurchaseRow(row)) continue
    if (!card.latest || comparePurchasesNewestFirst(row, card.latest) < 0) {
      card.previous = card.latest
      card.latest = row
    } else if (!card.previous || comparePurchasesNewestFirst(row, card.previous) < 0) {
      card.previous = row
    }
  }

  const items = []
  for (const product of listed) {
    const group = assignment.get(product.id)
    if (group && group.groupId !== product.id) continue // shown on its group's card
    const memberIds = group ? group.memberIds : [product.id]
    const members = memberIds.map(id => productById.get(id))
    const card = cards.get(product.id) || { latest: null, previous: null, invoices: new Set(), vatInvoices: new Set(), records: 0 }
    const nonProduct = isNonProductCatalogEntry(product)
    const latestPrice = card.latest ? Number(card.latest.unit_price_after_vat) : null
    const pricing = getProductPricing({ latestPurchasePrice: nonProduct ? null : latestPrice })
    const source = toPurchaseSource(card.latest)
    items.push({
      id: product.id,
      product_ids: memberIds,
      // Every original record on this card (names, codes) for search and the
      // history sheet; the card itself shows only the display name.
      members: members.map(member => ({
        id: member.id,
        product_code: member.product_code ?? '',
        product_name: member.product_name ?? '',
        display_name: member.display_name ?? null,
        unit: member.unit ?? '',
      })),
      product_code: product.product_code ?? '',
      product_name: product.product_name ?? '',
      // The card is named after its group's first record (the one the name
      // editor writes to), so the edit guard always matches the stored value.
      display_name: product.display_name ?? null,
      fallback_display_name: String(product.display_name ?? '').trim()
        ? null
        : members.map(member => String(member.display_name ?? '').trim()).find(Boolean) || null,
      unit: product.unit ?? '',
      status: product.status,
      group_key: product.group_key ?? null,
      // Accounting lines keep their recorded amount but get no selling price.
      purchase_price: nonProduct ? latestPrice : pricing.latestPurchasePrice,
      latest_purchase_date: card.latest ? purchaseDateOf(card.latest) : null,
      latest_purchase_source: source,
      previous_purchase_price: card.previous ? Number(card.previous.unit_price_after_vat) : null,
      minimum_selling_price: pricing.minimumSellingPrice,
      pricing,
      purchase_record_count: card.records,
      invoice_count: card.invoices.size,
      vat_source_count: card.vatInvoices.size,
      current_price_source: source,
      // false while the display_name column is not migrated yet: the screen
      // then shows product_name and keeps the name editor read-only.
      display_name_supported: displayNameSupported,
      is_non_product: nonProduct,
      identity: identityOf(product),
    })
  }
  // Sorted by the name people actually see, not by the supplier text.
  return items.sort(compareProductsByDisplayName)
}

// Every word must appear in the name or code, in any order:
// "dau an 1l" finds "Dầu ăn Tường An 1L".
// The accent-free text of each product is computed once per loaded item, not
// on every keystroke (O(n) per search instead of O(n) normalisations per key).
const searchKeys = new WeakMap()
function searchKeyOf(item) {
  let key = searchKeys.get(item)
  if (key === undefined) {
    const records = item.members?.length ? item.members : [item]
    key = [item.display_name, ...records.flatMap(record => [record.display_name, record.product_name, record.product_code])]
      .map(normalizeSearch).filter(Boolean).join(' ')
    searchKeys.set(item, key)
  }
  return key
}

// True when the query only matches the original (supplier) name or SKU, so the
// card can show which original text the result came from.
export function matchesOnlyHiddenName(item, query) {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean)
  if (!words.length || !hasCustomDisplayName(item)) return false
  const visible = normalizeSearch(item.display_name)
  return !words.every(word => visible.includes(word))
}

export function filterPriceBook(items, query) {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean)
  if (!words.length) return items
  return items.filter(item => {
    const haystack = searchKeyOf(item)
    return words.every(word => haystack.includes(word))
  })
}

export function formatStoredVnd(value, formatter) {
  return value == null || value === '' ? 'Chưa có' : `${formatter(Number(value))} ₫`
}

export async function queryPriceBook(client, { status = 'ACTIVE' } = {}) {
  // PostgREST caps each response at 1000 rows; the catalog is already ~650
  // products and ~1,000 purchase rows, so read every page instead of silently
  // dropping the tail. Two requests run in parallel (three before the
  // display_name migration): no per-product requests.
  const readAll = (makeQuery, options) => fetchAllRows(makeQuery, undefined, options).then(data => ({ data, error: null }), error => ({ data: null, error }))
  const [initialProductsResult, historyResult] = await Promise.all([
    readAll(() => client.from('products').select(PRICE_BOOK_PRODUCT_FIELDS).eq('status', status).order('product_name', { ascending: true }).order('id', { ascending: true })),
    readAll(() => client.from('price_history').select(PRICE_BOOK_HISTORY_FIELDS).order('import_date', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false }), { parallelPages: 2 }),
  ])
  const productsResult = initialProductsResult.error && isMissingDisplayNameColumnError(initialProductsResult.error)
    ? await readAll(() => client.from('products').select(PRICE_BOOK_PRODUCT_FIELDS_WITHOUT_DISPLAY_NAME).eq('status', status).order('product_name', { ascending: true }).order('id', { ascending: true }))
    : initialProductsResult
  if (productsResult.error) throw productsResult.error
  if (historyResult.error) throw historyResult.error

  return mapPriceBook(productsResult.data || [], historyResult.data || [], {
    status,
    displayNameSupported: productsResult === initialProductsResult,
  })
}
