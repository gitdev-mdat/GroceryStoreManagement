import { stopMediaTracks } from './scanEventGate.js'

export async function startBarcodeScanner(video, onBarcode) {
  if (!video || !navigator.mediaDevices?.getUserMedia) throw new Error('CAMERA_UNAVAILABLE')
  const [{ BrowserMultiFormatReader, BarcodeFormat }, { DecodeHintType }] = await Promise.all([
    import('@zxing/browser'),
    import('@zxing/library'),
  ])
  const hints = new Map()
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.EAN_8,
    BarcodeFormat.EAN_13,
    BarcodeFormat.UPC_A,
    BarcodeFormat.UPC_E,
  ])
  const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 180 })
  let controls = null
  let stopped = false
  try {
    controls = await reader.decodeFromConstraints(
      { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } } },
      video,
      result => {
        if (!stopped && result) onBarcode(result.getText())
      },
    )
  } catch (error) {
    stopMediaTracks(video)
    throw error
  }
  return {
    stop() {
      if (stopped) return
      stopped = true
      stopMediaTracks(video, controls)
    },
  }
}

export function captureVideoFrame(video, { maxDimension = 900, quality = 0.76 } = {}) {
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
    canvas.toBlob(blob => {
      if (!blob) return reject(new Error('IMAGE_CAPTURE_FAILED'))
      resolve(blob)
    }, 'image/jpeg', quality)
  })
}
