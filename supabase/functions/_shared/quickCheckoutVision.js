// Server-side product-photo recognition for the visual price lookup in
// Tra cứu giá. (File and function names keep their original "quick checkout"
// names so the deployed endpoint does not move.)
//
// The model only describes what is printed on the packages. It never returns
// a catalog id, a price or a confidence number: matching against the price
// book happens in the app (src/lib/visualLookup/matcher.js).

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

// The families the price-lookup matcher knows (src/lib/visualLookup/matcher.js
// PRODUCT_FAMILIES). "unknown" is a valid answer and is preferred to a guess.
export const PRODUCT_FAMILY_VALUES = Object.freeze([
  'chili_sauce', 'chili_salt', 'ketchup', 'soy_sauce', 'fish_sauce', 'oyster_sauce', 'seasoning',
  'cooking_oil', 'instant_noodles', 'bakery', 'snack', 'candy', 'soft_drink', 'energy_drink',
  'tea_drink', 'juice', 'water', 'beer', 'dairy', 'coffee', 'detergent', 'dishwash',
  'personal_care', 'rice', 'sugar', 'salt', 'canned_food', 'other', 'unknown',
])

export const QUICK_CHECKOUT_VISION_PROMPT = [
  'You are reading grocery packages photographed in a small shop in Vietnam so the shop can look up the price.',
  'List every distinct retail package that is clearly visible, the one closest to the camera first, at most 4.',
  'Two packages of the same brand with different type, flavor, size, packaging or gift bundle are different entries.',
  'For each package return only what is printed and readable on it. Never guess; an empty string is better than a guess.',
  'product_type: the product type words as printed, preferably the Vietnamese words on the label (for example "Tương ớt", "Nước tương", "Bánh cracker", "Mì ăn liền").',
  'product_family: the one family that the printed product type clearly shows. Chili sauce (tương ớt) is not soy sauce (nước tương) and not ketchup (tương cà). Use unknown when the type is not readable.',
  'size: the net weight or volume of this package exactly as printed (for example "500g", "1kg", "12 packs x 21,5g", "330ml"). Never the size of a gift item. If it is not legible, return an empty string.',
  'promotion: gift or bonus text printed on the package (for example "Tặng 250g", "+30%"), or empty string. Do not infer a promotion that is not printed.',
  'flavor: the flavor words as printed, in the printed language (for example "Vị Lúa Mì", "Vegetable Flavor", "Tỏi ớt").',
  'packaging: one of can, bottle, box, bag, carton, multipack, cup, jar, other.',
  'Do not return product ids, catalog names, prices, costs or confidence values.',
  'product_count is the number of distinct retail packages you listed.',
].join(' ')

const PACKAGE_PROPERTIES = {
  brand: { type: 'STRING', description: 'Brand exactly as printed, or empty string.' },
  product_type: { type: 'STRING', description: 'Product type words as printed, e.g. "Tương ớt", "Nước tương", "Bánh cracker"; empty when unreadable.' },
  product_family: { type: 'STRING', enum: PRODUCT_FAMILY_VALUES, description: 'Family clearly shown by the printed product type, or unknown.' },
  flavor: { type: 'STRING', description: 'Flavor or scent as printed, or empty string.' },
  variant: { type: 'STRING', description: 'Other printed variant words (e.g. "ít đường", "light"), or empty string.' },
  size: { type: 'STRING', description: 'Net weight or volume of this package as printed, or empty string when unreadable.' },
  promotion: { type: 'STRING', description: 'Printed gift or bonus text, or empty string.' },
  packaging: { type: 'STRING', description: 'can, bottle, box, bag, carton, multipack, cup, jar or other.' },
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
  product_family: 40,
  flavor: 100,
  variant: 100,
  size: 60,
  promotion: 100,
  packaging: 40,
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
  if (!PRODUCT_FAMILY_VALUES.includes(result.product_family)) result.product_family = ''
  if (result.product_family === 'unknown' || result.product_family === 'other') result.product_family = ''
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
