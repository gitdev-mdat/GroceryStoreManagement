import { queryPriceBook } from '../priceBook.js'
import { isSellableCatalogProduct } from '../nonProductCatalogEntries.js'
import { VERIFIED_PRODUCT_GROUPS } from '../../data/verifiedProductGroups.js'

// Same key the server uses (quick_checkout_product_groups.group_key): the
// first product id of a verified group, otherwise the product id itself.
const GROUP_KEY = new Map()
for (const group of VERIFIED_PRODUCT_GROUPS) {
  for (const id of group.productIds || []) GROUP_KEY.set(id, group.productIds[0])
}
export function sellingPriceKeyOf(productId) {
  return GROUP_KEY.get(productId) || productId
}

// Saved operator prices -> Map(productId -> price) for every member id.
export function attachSavedPrices(products, priceRows) {
  const byKey = new Map(priceRows.map(row => [row.price_key, Number(row.price_vnd)]))
  return products.map(product => {
    const ids = Array.isArray(product.product_ids) && product.product_ids.length ? product.product_ids : [product.id]
    let price = null
    for (const id of [product.id, ...ids]) {
      const value = byKey.get(sellingPriceKeyOf(id))
      if (Number.isSafeInteger(value) && value > 0) { price = value; break }
    }
    return price == null ? product : { ...product, saved_selling_price: price }
  })
}

const DEFINITIVE_CHECKOUT_REJECTION_CODES = new Set([
  '22P02', '22003', '22023', '23503', '23514', '42501', 'PGRST202', 'PGRST301',
])

export function isDefinitiveCheckoutRejection(error) {
  return DEFINITIVE_CHECKOUT_REJECTION_CODES.has(String(error?.code || '').toUpperCase())
}

export function createQuickCheckoutRepository(client) {
  return {
    async loadCatalog() {
      const products = await queryPriceBook(client, { status: 'ACTIVE' })
      return products.filter(isSellableCatalogProduct)
    },
    async loadSellingPrices() {
      const { data, error } = await client
        .from('quick_checkout_selling_prices')
        .select('price_key, product_id, price_vnd, updated_at')
      if (error) throw error
      return data || []
    },
    async saveSellingPrice(productId, price) {
      const { data, error } = await client.rpc('set_quick_checkout_selling_price', {
        p_product_id: productId,
        p_price_vnd: price,
      })
      if (error) throw error
      return data
    },
    async loadRecentOrders(limit = 20) {
      const { data, error } = await client
        .from('quick_checkout_orders')
        .select('id, completed_at, total_amount_vnd, quick_checkout_order_items(display_name_snapshot, unit_snapshot, quantity, unit_price_vnd, line_total_vnd)')
        .order('completed_at', { ascending: false })
        .limit(limit)
      if (error) throw error
      return data || []
    },
    async loadBarcodeMappings() {
      const { data, error } = await client
        .from('quick_checkout_barcode_mappings')
        .select('barcode, product_id, product_name_snapshot, unit_snapshot, verified_at')
      if (error) throw error
      return data || []
    },
    async completeOrder(draft) {
      const p_items = draft.items.map(item => ({
        product_id: item.product_id,
        product_ids_snapshot: item.product_ids_snapshot,
        display_name_snapshot: item.display_name_snapshot,
        quantity: item.quantity,
        unit_price_vnd: item.unit_price_vnd,
        purchase_source_product_id: item.purchase_source_product_id,
        purchase_source_history_id: item.purchase_source_history_id,
        barcode: item.barcode,
      }))
      const { data, error } = await client.rpc('complete_quick_checkout_order', {
        p_idempotency_key: draft.idempotencyKey,
        p_items,
      })
      if (error) throw error
      if (!data?.order_id || !Number.isSafeInteger(Number(data.total_amount_vnd))) {
        throw new Error('INVALID_ORDER_RESPONSE')
      }
      return {
        orderId: data.order_id,
        total: Number(data.total_amount_vnd),
        status: data.status,
        completedAt: data.completed_at,
        costChangedProductIds: Array.isArray(data.cost_changed_product_ids) ? data.cost_changed_product_ids : [],
      }
    },
    async confirmBarcodeMapping(barcode, productId, correctionReason = null) {
      const { data, error } = await client.rpc('confirm_quick_checkout_barcode', {
        p_barcode: barcode,
        p_product_id: productId,
        p_correction_reason: correctionReason,
      })
      if (error) throw error
      return data
    },
  }
}
