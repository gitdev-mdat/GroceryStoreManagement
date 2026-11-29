export const QUICK_CHECKOUT_VISION_MODEL = 'gemini-3.8-flash'

export const QUICK_CHECKOUT_VISION_PROMPT = [
  'Read the visible packaging of the single grocery product in this image.',
  'Return only attributes that are visibly supported by the image.',
  'Do not guess a product ID, catalog identity, price, purchase cost, or selling price.',
  'If a value is unclear, return an empty string for that field.',
  'Preserve barcode digits exactly as printed, including leading zeros.',
  'If multiple products appear, describe the clearest foreground product and note uncertainty in visible_text.',
  'Use concise Vietnamese or the exact brand spelling visible on the package.',
].join(' ')

export const QUICK_CHECKOUT_VISION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    brand: { type: 'STRING', description: 'Brand name visible on the package, or empty string.' },
    product_type: { type: 'STRING', description: 'Visible grocery product type, or empty string.' },
    flavor: { type: 'STRING', description: 'Flavor or scent printed on the package, or empty string.' },
    variant: { type: 'STRING', description: 'Meaningful product variant printed on the package, or empty string.' },
    size: { type: 'STRING', description: 'Net weight or volume as printed, or empty string.' },
    packaging: { type: 'STRING', description: 'Visible package form such as can, bottle, box, bag, or multipack.' },
    barcode: { type: 'STRING', description: 'A clearly readable retail barcode, digits only, or empty string.' },
    visible_text: { type: 'STRING', description: 'A short exact excerpt of other useful front-label text.' },
  },
  required: ['brand', 'product_type', 'flavor', 'variant', 'size', 'packaging', 'barcode', 'visible_text'],
  propertyOrdering: ['brand', 'product_type', 'flavor', 'variant', 'size', 'packaging', 'barcode', 'visible_text'],
}

const FIELD_LIMITS = Object.freeze({
  brand: 100,
  product_type: 120,
  flavor: 100,
  variant: 100,
  size: 60,
  packaging: 100,
  barcode: 14,
  visible_text: 500,
})

export function sanitizeQuickCheckoutAttributes(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('INVALID_RECOGNITION_RESPONSE')
  }
  const result = {}
  for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
    const raw = value[field]
    if (raw == null) result[field] = ''
    else if (typeof raw === 'string') result[field] = raw.trim().replace(/[\u0000-\u001f]/g, ' ').slice(0, limit)
    else throw new Error('INVALID_RECOGNITION_RESPONSE')
  }
  if (result.barcode && !/^\d{8,14}$/.test(result.barcode)) result.barcode = ''
  return result
}

export function parseQuickCheckoutVisionResponse(text) {
  const content = String(text || '').slice(0, 20_000)
  const start = content.indexOf('{')
  const end = content.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('INVALID_RECOGNITION_RESPONSE')
  return sanitizeQuickCheckoutAttributes(JSON.parse(content.slice(start, end + 1)))
}
