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

export async function recognizeCheckoutImage(client, blob, { signal } = {}) {
  if (!(blob instanceof Blob) || blob.size <= 0 || blob.size > 4 * 1024 * 1024) {
    throw new Error('INVALID_IMAGE_SIZE')
  }
  const image = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('IMAGE_READ_FAILED'))
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
    reader.readAsDataURL(blob)
  })
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const { data, error } = await client.functions.invoke('recognize-checkout-product', {
    body: { image, mimeType: blob.type || 'image/jpeg' },
    signal,
    timeout: 20_000,
  })
  if (error) throw error
  return validateRecognitionAttributes(data?.attributes)
}
