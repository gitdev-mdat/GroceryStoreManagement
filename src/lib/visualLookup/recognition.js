import { sanitizeQuickCheckoutRecognition } from '../../../supabase/functions/_shared/quickCheckoutVision.js'

// Sends one captured or picked photo to the server-side recognition function
// (the AI key never reaches the browser) and returns what the packages show.

export function validateRecognition(value) {
  return sanitizeQuickCheckoutRecognition(value)
}

// Abortable: closing the scanner or taking a newer photo cancels the read
// and the request.
function readImageAsBase64(blob, signal) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const cleanup = () => signal?.removeEventListener('abort', abort)
    const abort = () => reader.abort()
    reader.onerror = () => { cleanup(); reject(new Error('IMAGE_READ_FAILED')) }
    reader.onabort = () => { cleanup(); reject(new DOMException('Aborted', 'AbortError')) }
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

// Returns { recognition: {product_count, products[]}, model, latencyMs }.
export async function recognizeProductImage(client, blob, { signal } = {}) {
  if (!(blob instanceof Blob) || blob.size <= 0 || blob.size > 4 * 1024 * 1024) {
    throw new Error('INVALID_IMAGE_SIZE')
  }
  const mimeType = blob.type ? blob.type.toLowerCase() : 'image/jpeg'
  if (!/^image\/(jpeg|png|webp)$/.test(mimeType)) throw new Error('INVALID_IMAGE_TYPE')
  const image = await readImageAsBase64(blob, signal)
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const startedAt = performance.now()
  const { data, error } = await client.functions.invoke('recognize-checkout-product', {
    body: { image, mimeType },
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
