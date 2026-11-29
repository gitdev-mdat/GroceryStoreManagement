import { sanitizeQuickCheckoutRecognition } from '../../../supabase/functions/_shared/quickCheckoutVision.js'

export function validateRecognition(value) {
  return sanitizeQuickCheckoutRecognition(value)
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('IMAGE_READ_FAILED'))
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
    reader.readAsDataURL(blob)
  })
}

// Returns { recognition: {product_count, products[]}, model, latencyMs }.
export async function recognizeCheckoutImage(client, blob, { signal } = {}) {
  if (!(blob instanceof Blob) || blob.size <= 0 || blob.size > 4 * 1024 * 1024) {
    throw new Error('INVALID_IMAGE_SIZE')
  }
  const image = await blobToBase64(blob)
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const startedAt = performance.now()
  const { data, error } = await client.functions.invoke('recognize-checkout-product', {
    body: { image, mimeType: blob.type || 'image/jpeg' },
    signal,
    timeout: 20_000,
  })
  if (error) throw error
  return {
    recognition: validateRecognition(data?.recognition ?? data?.attributes),
    model: typeof data?.model === 'string' ? data.model : '',
    latencyMs: Math.round(performance.now() - startedAt),
  }
}
