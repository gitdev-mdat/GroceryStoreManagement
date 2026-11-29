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
