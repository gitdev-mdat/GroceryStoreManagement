import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/build/pdf.mjs'
import { sha256Hex } from '../lib/revenueImport/domain.js'

GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.mjs', import.meta.url).href

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Không tạo được ảnh trang PDF.')), type, quality)
  })
}

function gray(pixel, offset) {
  return Math.round(pixel[offset] * 0.299 + pixel[offset + 1] * 0.587 + pixel[offset + 2] * 0.114)
}

function differenceHash(context) {
  const sampleWidth = 9
  const sampleHeight = 8
  const sample = document.createElement('canvas')
  sample.width = sampleWidth
  sample.height = sampleHeight
  const sampleContext = sample.getContext('2d', { willReadFrequently: true })
  sampleContext.drawImage(context.canvas, 0, 0, sampleWidth, sampleHeight)
  const pixels = sampleContext.getImageData(0, 0, sampleWidth, sampleHeight).data
  let bits = ''
  for (let y = 0; y < sampleHeight; y++) {
    for (let x = 0; x < sampleWidth - 1; x++) {
      const left = (y * sampleWidth + x) * 4
      const right = left + 4
      bits += gray(pixels, left) > gray(pixels, right) ? '1' : '0'
    }
  }
  sample.width = 0
  sample.height = 0
  return BigInt(`0b${bits}`).toString(16).padStart(16, '0')
}

/**
 * Open a PDF once and render only requested pages. The caller controls page
 * concurrency and should release this object when a batch is paused or done.
 */
export async function createPdfPageRenderer(file, { signal, scale = 3.33, maxPixels = 10_000_000 } = {}) {
  const buffer = await file.arrayBuffer()
  if (signal?.aborted) throw new DOMException('PDF rendering cancelled', 'AbortError')
  const loadingTask = getDocument({ data: new Uint8Array(buffer) })
  const documentProxy = await loadingTask.promise
  let destroyed = false

  return {
    pageCount: documentProxy.numPages,
    async renderPage(pageNumber, { quality = 0.86, signal: pageSignal = signal } = {}) {
      if (destroyed) throw new Error('PDF renderer has been closed.')
      if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > documentProxy.numPages) {
        throw new RangeError('PDF page number is outside the document.')
      }
      if (pageSignal?.aborted) throw new DOMException('PDF rendering cancelled', 'AbortError')

      const page = await documentProxy.getPage(pageNumber)
      const viewportAtScale = page.getViewport({ scale })
      const pixelRatio = Math.min(1, Math.sqrt(maxPixels / (viewportAtScale.width * viewportAtScale.height)))
      const viewport = page.getViewport({ scale: scale * pixelRatio })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
      if (!context) throw new Error('Trình duyệt không hỗ trợ dựng trang PDF.')

      let renderTask
      try {
        renderTask = page.render({ canvasContext: context, viewport })
        const abort = () => renderTask.cancel()
        pageSignal?.addEventListener('abort', abort, { once: true })
        await renderTask.promise
        pageSignal?.removeEventListener('abort', abort)
        if (pageSignal?.aborted) throw new DOMException('PDF rendering cancelled', 'AbortError')

        const imageData = context.getImageData(0, 0, canvas.width, canvas.height)
        const contentSha256 = await sha256Hex(imageData.data)
        const perceptualHash = differenceHash(context)
        const blob = await canvasBlob(canvas, 'image/jpeg', quality)
        return {
          pageNumber,
          blob,
          mimeType: 'image/jpeg',
          width: canvas.width,
          height: canvas.height,
          contentSha256,
          perceptualHash,
          bytes: blob.size,
          renderedScale: scale * pixelRatio,
        }
      } finally {
        page.cleanup()
        canvas.width = 0
        canvas.height = 0
      }
    },
    async close() {
      if (destroyed) return
      destroyed = true
      await loadingTask.destroy()
    },
  }
}
