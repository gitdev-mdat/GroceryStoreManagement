export const NON_PRODUCT_CATALOG_ENTRIES = Object.freeze([
  {
    id: '497938de-54a0-4841-9971-1621648490ab',
    product_name: 'Sản phẩm NDFC (trừ HN o, bn25, MAYO simply, meizan): 5t/2%, 10t/3% chiết khấu',
    reason: 'Invoice discount, not a retail item.',
  },
  {
    id: 'b592bcd8-892e-4a9f-b0b7-113d30767262',
    product_name: 'Chiết khấu thương mại sữa đậu nành + VOUCHER',
    reason: 'Commercial discount and voucher, not a retail item.',
  },
  {
    id: '213b75fa-2d10-44dc-8070-a23b33915795',
    product_name: 'Tích lũy doanh số - KC (Kỳ trước)',
    reason: 'Sales accumulation record; unit is a period, not a retail item.',
  },
])

function canonicalNameKey(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .trim()
    .toLocaleLowerCase('vi-VN')
    .replace(/[.,;:]+$/g, '')
    .replace(/\s+/g, ' ')
}

const nonProductIds = new Set(NON_PRODUCT_CATALOG_ENTRIES.map(entry => entry.id))
const nonProductNames = new Set(NON_PRODUCT_CATALOG_ENTRIES.map(entry => canonicalNameKey(entry.product_name)))

export function isNonProductCatalogEntry(product) {
  return Boolean(product?.id && nonProductIds.has(product.id))
}

// Catalog/checkout view: accounting rows stay in the catalog (invoices still
// reference them) but are never offered as something to sell.
export function isSellableCatalogProduct(product) {
  return Boolean(product?.id && product.status !== 'INACTIVE' && !isNonProductCatalogEntry(product))
}

export function matchesNonProductCatalogName(value) {
  const key = canonicalNameKey(value)
  return Boolean(key && [...nonProductNames].some(name => key === name || key.includes(name)))
}
