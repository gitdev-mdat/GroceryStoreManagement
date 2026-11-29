// Server-side product-photo recognition for Quick Checkout.
//
// The model only describes what is printed on the packages. It never returns
// a catalog id, a price or a confidence number: matching against the catalog
// happens in the app (src/lib/quickCheckout/catalog.js) and the operator
// always confirms the product.

// gemini-2.5-flash is the model the invoice OCR already runs on with the same
// key. QUICK_CHECKOUT_VISION_MODEL (Edge Function secret) can override it; the
// fallback is tried only when the configured model does not exist (404).
export const QUICK_CHECKOUT_VISION_DEFAULT_MODEL = 'gemini-2.5-flash'
export const QUICK_CHECKOUT_VISION_FALLBACK_MODEL = 'gemini-2.5-flash-lite'

export function quickCheckoutVisionModels(configured) {
  const first = typeof configured === 'string' && /^[a-z0-9][a-z0-9.\-]{2,60}$/.test(configured.trim())
    ? configured.trim()
    : QUICK_CHECKOUT_VISION_DEFAULT_MODEL
  return [...new Set([first, QUICK_CHECKOUT_VISION_DEFAULT_MODEL, QUICK_CHECKOUT_VISION_FALLBACK_MODEL])]
}

export const QUICK_CHECKOUT_VISION_PROMPT = [
  'You are reading grocery packages photographed at a shop counter in Vietnam.',
  'List every distinct retail package that is clearly visible, the one closest to the camera first, at most 4.',
  'Two packages of the same brand with different flavor, size or packaging are different entries.',
  'For each package return only what is printed and readable on it. Never guess.',
  'size: the net weight or volume exactly as printed (for example "258g", "12 packs x 21,5g", "330ml"). If it is not legible, return an empty string.',
  'flavor: the flavor or variant words as printed, in the printed language (for example "Vị Lúa Mì", "Vegetable Flavor").',
  'packaging: one of can, bottle, box, bag, carton, multipack, cup, jar, other.',
  'barcode: digits only and only when every digit is readable.',
  'Do not return product ids, catalog names, prices, costs or confidence values.',
  'product_count is the number of distinct retail packages you listed.',
].join(' ')

const PACKAGE_PROPERTIES = {
  brand: { type: 'STRING', description: 'Brand exactly as printed, or empty string.' },
  product_type: { type: 'STRING', description: 'Product type, e.g. biscuit, crackers, instant noodles, soft drink.' },
  flavor: { type: 'STRING', description: 'Flavor or scent as printed, or empty string.' },
  variant: { type: 'STRING', description: 'Other printed variant words (e.g. "ít đường", "light"), or empty string.' },
  size: { type: 'STRING', description: 'Net weight or volume as printed, or empty string when unreadable.' },
  packaging: { type: 'STRING', description: 'can, bottle, box, bag, carton, multipack, cup, jar or other.' },
  barcode: { type: 'STRING', description: 'Fully readable retail barcode digits, or empty string.' },
  visible_text: { type: 'STRING', description: 'Short exact excerpt of other front-label text.' },
}
const PACKAGE_FIELDS = Object.keys(PACKAGE_PROPERTIES)

export const QUICK_CHECKOUT_VISION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    product_count: { type: 'INTEGER', description: 'Number of distinct retail packages listed.' },
    products: {
      type: 'ARRAY',
      maxItems: 4,
      items: { type: 'OBJECT', properties: PACKAGE_PROPERTIES, required: PACKAGE_FIELDS, propertyOrdering: PACKAGE_FIELDS },
    },
  },
  required: ['product_count', 'products'],
  propertyOrdering: ['product_count', 'products'],
}

export const MAX_QUICK_CHECKOUT_IMAGE_BYTES = 4 * 1024 * 1024
export const MAX_QUICK_CHECKOUT_IMAGE_BASE64_LENGTH = Math.ceil(MAX_QUICK_CHECKOUT_IMAGE_BYTES / 3) * 4
export const MAX_QUICK_CHECKOUT_REQUEST_BYTES = MAX_QUICK_CHECKOUT_IMAGE_BASE64_LENGTH + 16 * 1024

export async function readQuickCheckoutJsonBody(request, maxBytes = MAX_QUICK_CHECKOUT_REQUEST_BYTES) {
  const declaredLength = request.headers.get('content-length')
  if (declaredLength != null && /^\d+$/.test(declaredLength) && Number(declaredLength) > maxBytes) {
    throw new Error('REQUEST_TOO_LARGE')
  }
  if (!request.body) throw new Error('INVALID_JSON_BODY')

  const reader = request.body.getReader()
  const chunks = []
  let byteLength = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      byteLength += value.byteLength
      if (byteLength > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new Error('REQUEST_TOO_LARGE')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(byteLength)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new Error('INVALID_JSON_BODY')
  }
}

export function validateQuickCheckoutImagePayload(image, mimeType) {
  if (typeof image !== 'string' || !image) return { ok: false, status: 400, code: 'IMAGE_REQUIRED' }
  if (image.length > MAX_QUICK_CHECKOUT_IMAGE_BASE64_LENGTH) {
    return { ok: false, status: 413, code: 'IMAGE_TOO_LARGE' }
  }
  const base64Pattern = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
  if (!base64Pattern.test(image)) return { ok: false, status: 400, code: 'INVALID_IMAGE_ENCODING' }
  const imageBytes = image.length / 4 * 3 - (image.endsWith('==') ? 2 : image.endsWith('=') ? 1 : 0)
  if (imageBytes > MAX_QUICK_CHECKOUT_IMAGE_BYTES) {
    return { ok: false, status: 413, code: 'IMAGE_TOO_LARGE' }
  }
  const normalizedMimeType = typeof mimeType === 'string' ? mimeType.toLowerCase() : ''
  if (!/^image\/(jpeg|png|webp)$/.test(normalizedMimeType)) {
    return { ok: false, status: 415, code: 'UNSUPPORTED_IMAGE_TYPE' }
  }
  return { ok: true, image, mimeType: normalizedMimeType }
}

const FIELD_LIMITS = Object.freeze({
  brand: 100,
  product_type: 120,
  flavor: 100,
  variant: 100,
  size: 60,
  packaging: 40,
  barcode: 14,
  visible_text: 300,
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

export function sanitizeQuickCheckoutRecognition(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_RECOGNITION_RESPONSE')
  // Older single-object shape is still accepted.
  const list = Array.isArray(value.products) ? value.products : ('brand' in value ? [value] : null)
  if (!list) throw new Error('INVALID_RECOGNITION_RESPONSE')
  const products = list.slice(0, 4).map(sanitizeQuickCheckoutAttributes)
    .filter(item => Object.values(item).some(Boolean))
  const declared = Number.isInteger(value.product_count) ? value.product_count : products.length
  return { product_count: Math.max(0, Math.min(20, Math.max(declared, products.length))), products }
}

export function parseQuickCheckoutVisionResponse(text) {
  const content = String(text || '').slice(0, 20_000)
  const start = content.indexOf('{')
  const end = content.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('INVALID_RECOGNITION_RESPONSE')
  return sanitizeQuickCheckoutRecognition(JSON.parse(content.slice(start, end + 1)))
}
