import { queryPriceBook } from '../priceBook.js'
import { isSellableCatalogProduct } from '../nonProductCatalogEntries.js'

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
