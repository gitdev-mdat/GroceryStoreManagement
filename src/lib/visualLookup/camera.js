// Rear camera for the product-photo price lookup. The stream only shows a
// preview; a still frame is taken when the operator presses the shutter.
// Nothing is decoded or uploaded continuously.

export async function openCamera(video) {
  if (!video || !navigator.mediaDevices?.getUserMedia) {
    const error = new Error('CAMERA_UNAVAILABLE')
    error.name = 'NotFoundError'
    throw error
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
  })
  video.srcObject = stream
  video.setAttribute('playsinline', '')
  video.muted = true
  try {
    await video.play()
  } catch {
    // Autoplay can be refused before the first frame; the stream still runs.
  }
  const track = stream.getVideoTracks()[0] || null
  let torchSupported = false
  try {
    torchSupported = Boolean(track?.getCapabilities?.().torch)
  } catch {
    torchSupported = false
  }
  return {
    stream,
    torchSupported,
    async setTorch(on) {
      if (!torchSupported || !track) return false
      try {
        await track.applyConstraints({ advanced: [{ torch: Boolean(on) }] })
        return true
      } catch {
        return false
      }
    },
    // Stops only this stream: a newer stream may already own the <video>
    // (React re-runs effects; the page can reopen the camera quickly).
    stop() {
      for (const t of stream.getTracks()) {
        try { t.stop() } catch { /* already stopped */ }
      }
      if (video.srcObject === stream) video.srcObject = null
    },
  }
}

export function captureVideoFrame(video, { maxDimension = 1024, quality = 0.8 } = {}) {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    throw new Error('CAMERA_FRAME_NOT_READY')
  }
  const scale = Math.min(1, maxDimension / Math.max(video.videoWidth, video.videoHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(video.videoWidth * scale)
  canvas.height = Math.round(video.videoHeight * scale)
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('IMAGE_CAPTURE_UNAVAILABLE')
  context.drawImage(video, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('IMAGE_CAPTURE_FAILED'))), 'image/jpeg', quality)
  })
}

// Picked photos: honour EXIF rotation, shrink to <= 1024 px, re-encode JPEG.
export async function compressImageFile(file, { maxDimension = 1024, quality = 0.8 } = {}) {
  if (!file?.type?.startsWith('image/')) throw new Error('INVALID_IMAGE')
  let bitmap = null
  let source
  if (typeof createImageBitmap === 'function') {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch {
      bitmap = await createImageBitmap(file)
    }
    source = bitmap
  } else {
    const url = URL.createObjectURL(file)
    source = await new Promise((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error('IMAGE_READ_FAILED'))
      image.src = url
    }).finally(() => URL.revokeObjectURL(url))
  }
  try {
    const scale = Math.min(1, maxDimension / Math.max(source.width, source.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(source.width * scale))
    canvas.height = Math.max(1, Math.round(source.height * scale))
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('IMAGE_PROCESSING_UNAVAILABLE')
    context.drawImage(source, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((resolve, reject) => canvas.toBlob(
      value => (value ? resolve(value) : reject(new Error('IMAGE_PROCESSING_FAILED'))),
      'image/jpeg',
      quality,
    ))
    if (blob.size > 4 * 1024 * 1024) throw new Error('IMAGE_TOO_LARGE')
    return blob
  } finally {
    bitmap?.close?.()
  }
}
