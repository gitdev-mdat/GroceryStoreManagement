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

export function validateRecognitionAttributes(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_RECOGNITION_RESPONSE')
  const result = {}
  for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
    const raw = value[field]
    if (raw == null) {
      result[field] = ''
      continue
    }
    if (typeof raw !== 'string') throw new Error('INVALID_RECOGNITION_RESPONSE')
    result[field] = raw.trim().slice(0, limit)
  }
  if (result.barcode && !/^\d{8,14}$/.test(result.barcode)) result.barcode = ''
  return result
}

function readImageAsBase64(blob, signal) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const cleanup = () => signal?.removeEventListener('abort', abort)
    const abort = () => reader.abort()
    reader.onerror = () => {
      cleanup()
      reject(new Error('IMAGE_READ_FAILED'))
    }
    reader.onabort = () => {
      cleanup()
      reject(new DOMException('Aborted', 'AbortError'))
    }
    reader.onload = () => {
      cleanup()
      const dataUrl = String(reader.result || '')
      const comma = dataUrl.indexOf(',')
      if (comma < 0) reject(new Error('IMAGE_READ_FAILED'))
      else resolve(dataUrl.slice(comma + 1))
    }
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      reader.readAsDataURL(blob)
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
}

export async function recognizeCheckoutImage(client, blob, { signal } = {}) {
  if (!(blob instanceof Blob) || blob.size <= 0 || blob.size > 4 * 1024 * 1024) {
    throw new Error('INVALID_IMAGE_SIZE')
  }
  const mimeType = blob.type ? blob.type.toLowerCase() : 'image/jpeg'
  if (!/^image\/(jpeg|png|webp)$/.test(mimeType)) throw new Error('INVALID_IMAGE_TYPE')
  const image = await readImageAsBase64(blob, signal)
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const { data, error } = await client.functions.invoke('recognize-checkout-product', {
    body: { image, mimeType },
    signal,
    timeout: 20_000,
  })
  if (error) throw error
  return validateRecognitionAttributes(data?.attributes)
}
