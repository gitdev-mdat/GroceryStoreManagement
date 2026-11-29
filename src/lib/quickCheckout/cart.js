import { orderTotal, toSafePurchasePrice, toSafeVnd } from './money.js'
import { isSellableCatalogProduct } from '../nonProductCatalogEntries.js'

function createUuid() {
  const cryptoApi = globalThis.crypto
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID()
  if (!cryptoApi?.getRandomValues) throw new Error('SECURE_RANDOM_UNAVAILABLE')
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('')
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20)
}

export function createCheckoutDraft(idFactory = createUuid) {
  return { idempotencyKey: idFactory(), items: [], startedAt: new Date().toISOString(), completion_pending: false }
}

// Adds one unit. A product already in the order gets +1 on its latest line;
// otherwise a new line starts at the operator's saved selling price for the
// product (or empty: the operator types it once). The minimum price is only
// a reference and is never used as the selling price.
export function addProductToCart(items, product, { idFactory = createUuid, barcode = null } = {}) {
  if (!isSellableCatalogProduct(product)) {
    throw new Error('PRODUCT_NOT_SELLABLE')
  }
  const unit = String(product.unit || '').trim()
  const existing = [...items].reverse().find(item =>
    item.product_id === product.id && item.unit_snapshot === unit,
  )
  if (existing) {
    if (existing.quantity >= 999) throw new Error('QUANTITY_LIMIT')
    return items.map(item => item.line_id === existing.line_id ? {
      ...item,
      quantity: item.quantity + 1,
      barcode: item.barcode ?? barcode,
    } : item)
  }
  if (items.length >= 200) throw new Error('CART_LINE_LIMIT')

  const productName = String(product.display_name || product.product_name || '').trim()
  const canonicalName = String(product.product_name || productName).trim()
  if (!productName || !canonicalName || !unit) throw new Error('PRODUCT_IDENTITY_INCOMPLETE')
  const savedPrice = toSafeVnd(product.saved_selling_price)
  return [...items, {
    line_id: idFactory(),
    product_id: product.id,
    product_ids_snapshot: [...new Set((Array.isArray(product.product_ids) ? product.product_ids : [product.id]).filter(Boolean))],
    product_name_snapshot: canonicalName,
    display_name_snapshot: productName,
    product_code_snapshot: product.product_code || null,
    unit_snapshot: unit,
    quantity: 1,
    purchase_price_snapshot_vnd: toSafePurchasePrice(product.purchase_price),
    minimum_price_snapshot_vnd: toSafeVnd(product.minimum_selling_price),
    purchase_source_product_id: product.latest_purchase_source?.productId || null,
    purchase_source_history_id: product.latest_purchase_source?.historyId || null,
    unit_price_vnd: savedPrice,
    price_source: savedPrice == null ? null : 'saved',
    barcode,
  }]
}

export function setCartQuantity(items, lineId, rawQuantity) {
  const quantity = Number(rawQuantity)
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 999) {
    throw new Error('INVALID_QUANTITY')
  }
  if (!items.some(item => item.line_id === lineId)) return items
  return items.map(item => item.line_id === lineId ? { ...item, quantity } : item)
}

// The price the operator typed is the agreed price for this order: no
// separate confirmation step.
export function setCartPrice(items, lineId, rawPrice) {
  const price = rawPrice == null || rawPrice === '' ? null : toSafeVnd(rawPrice)
  if (rawPrice != null && rawPrice !== '' && price == null) throw new Error('INVALID_SELLING_PRICE')
  return items.map(item => item.line_id === lineId ? {
    ...item,
    unit_price_vnd: price,
    price_source: price == null ? null : 'entered',
  } : item)
}

// After a default price is saved, lines of that product that still have no
// price take it. Lines with a price the operator already agreed are kept.
export function fillMissingPrices(items, productIds, rawPrice) {
  const price = toSafeVnd(rawPrice)
  if (price == null) return items
  const ids = new Set(productIds)
  return items.map(item => item.unit_price_vnd == null && ids.has(item.product_id)
    ? { ...item, unit_price_vnd: price, price_source: 'saved' }
    : item)
}

export function removeCartLine(items, lineId) {
  return items.filter(item => item.line_id !== lineId)
}

export function isBelowMinimum(item) {
  return item.unit_price_vnd != null && item.minimum_price_snapshot_vnd != null
    && item.unit_price_vnd < item.minimum_price_snapshot_vnd
}

export function getCartSummary(items = []) {
  const total = orderTotal(items)
  const missingPriceCount = items.filter(item => toSafeVnd(item.unit_price_vnd) == null).length
  const invalidQuantityCount = items.filter(item =>
    !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 999
  ).length
  return {
    total,
    itemCount: items.reduce((sum, item) => sum + (Number.isSafeInteger(item.quantity) ? item.quantity : 0), 0),
    lineCount: items.length,
    missingPriceCount,
    belowMinimumCount: items.filter(isBelowMinimum).length,
    invalidQuantityCount,
    canComplete: items.length > 0 && total != null && total > 0 && missingPriceCount === 0 && invalidQuantityCount === 0,
  }
}

export function restoreCheckoutDraft(raw, idFactory = createUuid) {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!parsed || !Array.isArray(parsed.items)
      || typeof parsed.idempotencyKey !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(parsed.idempotencyKey)) {
      return createCheckoutDraft(idFactory)
    }
    const items = parsed.items.filter(item =>
      item && typeof item.line_id === 'string'
      && typeof item.product_id === 'string'
      && typeof item.product_name_snapshot === 'string'
      && typeof item.unit_snapshot === 'string'
      && Number.isSafeInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 999
      && (item.unit_price_vnd == null || toSafeVnd(item.unit_price_vnd) != null)
    ).slice(0, 200).map(item => ({
      ...item,
      product_ids_snapshot: [...new Set([item.product_id, ...(Array.isArray(item.product_ids_snapshot) ? item.product_ids_snapshot : [])]
        .filter(id => typeof id === 'string' && id))].slice(0, 100),
      purchase_price_snapshot_vnd: toSafePurchasePrice(item.purchase_price_snapshot_vnd),
      minimum_price_snapshot_vnd: toSafeVnd(item.minimum_price_snapshot_vnd),
      purchase_source_product_id: typeof item.purchase_source_product_id === 'string' ? item.purchase_source_product_id : null,
      purchase_source_history_id: typeof item.purchase_source_history_id === 'string' ? item.purchase_source_history_id : null,
      display_name_snapshot: String(item.display_name_snapshot || item.product_name_snapshot).slice(0, 300),
      price_source: item.unit_price_vnd == null ? null : (item.price_source === 'saved' ? 'saved' : 'entered'),
    }))
    return {
      idempotencyKey: parsed.idempotencyKey,
      items,
      startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : new Date().toISOString(),
      completion_pending: parsed.completion_pending === true,
    }
  } catch {
    return createCheckoutDraft(idFactory)
  }
}
