// One rear-camera stream for the whole scanner screen. Barcode mode runs a
// local decode loop on it; product-image mode only grabs a still frame when
// the operator presses the shutter. Nothing is sent anywhere continuously.

const RETAIL_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code']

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

// Continuous local decoding on an already-open <video>. `onFrame(code, format)`
// is called for every attempt, with code = null when nothing was read, so the
// scan gate can tell when a pack has left the frame.
export async function startDecoder(video, onFrame, { intervalMs = 120 } = {}) {
  let stopped = false
  if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
    try {
      const supported = await window.BarcodeDetector.getSupportedFormats()
      const formats = RETAIL_FORMATS.filter(format => supported.includes(format))
      if (formats.length) {
        const detector = new window.BarcodeDetector({ formats })
        let timer = null
        const tick = async () => {
          if (stopped) return
          let code = null
          let format = ''
          if (video.readyState >= 2) {
            try {
              const found = await detector.detect(video)
              if (found[0]) {
                code = found[0].rawValue
                format = found[0].format
              }
            } catch {
              code = null
            }
          }
          if (!stopped) onFrame(code, format)
          if (!stopped) timer = setTimeout(tick, intervalMs)
        }
        tick()
        return { engine: 'native', stop() { stopped = true; clearTimeout(timer) } }
      }
    } catch {
      // Fall through to the bundled decoder.
    }
  }

  const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
    import('@zxing/browser'),
    import('@zxing/library'),
  ])
  const hints = new Map()
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.QR_CODE,
  ])
  const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: intervalMs })
  const controls = await reader.decodeFromVideoElement(video, result => {
    if (stopped) return
    if (result) onFrame(result.getText(), String(BarcodeFormat[result.getBarcodeFormat()] || '').toLowerCase())
    else onFrame(null, '')
  })
  return {
    engine: 'zxing',
    stop() {
      stopped = true
      try {
        controls.stop()
      } catch {
        // The stream itself is stopped by openCamera().stop().
      }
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

// One short beep + vibration per accepted scan. The AudioContext is created
// on the first user gesture (opening the scanner) so autoplay rules allow it.
let audioContext = null
export function primeFeedback() {
  try {
    const Context = window.AudioContext || window.webkitAudioContext
    if (Context && !audioContext) audioContext = new Context()
    audioContext?.resume?.()
  } catch {
    audioContext = null
  }
}

export function successFeedback() {
  try {
    navigator.vibrate?.(40)
  } catch {
    // Not supported (iOS Safari): the visual flash is enough.
  }
  try {
    if (!audioContext) return
    const oscillator = audioContext.createOscillator()
    const gain = audioContext.createGain()
    oscillator.type = 'sine'
    oscillator.frequency.value = 1320
    gain.gain.setValueAtTime(0.0001, audioContext.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.25, audioContext.currentTime + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + 0.09)
    oscillator.connect(gain).connect(audioContext.destination)
    oscillator.start()
    oscillator.stop(audioContext.currentTime + 0.1)
  } catch {
    // Audio is optional feedback.
  }
}
