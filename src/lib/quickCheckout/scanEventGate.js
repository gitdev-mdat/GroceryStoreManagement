import { isValidGtin, normalizeBarcode } from './catalog.js'

// Continuous scanning without a "Quét tiếp" tap.
//
// The decoder reports every frame: a code, or nothing. A code is accepted once
// and then ignored while it stays in view. It becomes scannable again only
// after it has been out of view for `releaseMs` (the operator lifted the pack
// and showed it again = another unit). A different code is accepted at once.
// So a pack lying still in front of the camera adds exactly one unit, and two
// different products scanned back to back both count.
export class ScanGate {
  constructor(orderKey, { releaseMs = 700 } = {}) {
    this.orderKey = orderKey
    this.releaseMs = releaseMs
    this.current = null
    this.lastSeenAt = 0
    this.sequence = 0
    this.paused = false
  }

  // Call for every decoded frame. `code` is null when nothing was decoded.
  // Returns an event { code, eventId, orderKey } when the code should be
  // handled, otherwise null.
  frame(code, now = Date.now()) {
    if (!code) {
      if (this.current && now - this.lastSeenAt >= this.releaseMs) this.current = null
      return null
    }
    if (this.paused) {
      this.lastSeenAt = now
      return null
    }
    if (code === this.current && now - this.lastSeenAt < this.releaseMs) {
      this.lastSeenAt = now
      return null
    }
    this.current = code
    this.lastSeenAt = now
    this.sequence += 1
    return { code, eventId: this.orderKey + ':' + this.sequence, orderKey: this.orderKey }
  }

  // While a sheet asks the operator something, frames are ignored.
  pause() { this.paused = true }
  resume() { this.paused = false }

  reset(orderKey = this.orderKey) {
    if (orderKey !== this.orderKey) this.sequence = 0
    this.orderKey = orderKey
    this.current = null
    this.lastSeenAt = 0
    this.paused = false
  }
}

// What a scanned payload is. Retail barcodes are GTINs; a QR is accepted only
// when it carries a GTIN (plain digits or a GS1 Digital Link /01/<gtin>).
// Payment QR codes (VietQR/EMVCo, starting "000201") and any other text are
// never treated as product identifiers.
export function classifyScanPayload(raw, format = '') {
  const text = String(raw ?? '').trim()
  if (!text) return { kind: 'EMPTY' }
  const isQr = /qr/i.test(String(format))
  if (/^000201/.test(text)) return { kind: 'PAYMENT_QR' }
  let digits = normalizeBarcode(text)
  if (/upc_?e/i.test(String(format)) && /^[01]\d{7}$/.test(digits)) digits = expandUpcE(digits)
  if (/^\d+$/.test(digits)) {
    if (isValidGtin(digits)) return { kind: 'GTIN', gtin: canonicalGtin(digits) }
    return { kind: 'INVALID_GTIN' }
  }
  const link = /^https?:\/\/[^\s]+?\/01\/(\d{8,14})(?:[/?#]|$)/i.exec(text)
  if (link && isValidGtin(link[1])) return { kind: 'GTIN', gtin: canonicalGtin(link[1]) }
  return { kind: isQr || /^https?:/i.test(text) ? 'OTHER_QR' : 'UNKNOWN' }
}

// UPC-E is a zero-suppressed UPC-A; its check digit belongs to the expanded
// 12-digit code, so expand before validating.
export function expandUpcE(code) {
  const d = String(code)
  const system = d[0]
  const body = d.slice(1, 7)
  const check = d[7]
  const last = body[5]
  let manufacturer
  let item
  if ('012'.includes(last)) { manufacturer = body.slice(0, 2) + last + '00'; item = '00' + body.slice(2, 5) }
  else if (last === '3') { manufacturer = body.slice(0, 3) + '00'; item = '000' + body.slice(3, 5) }
  else if (last === '4') { manufacturer = body.slice(0, 4) + '0'; item = '0000' + body[4] }
  else { manufacturer = body.slice(0, 5); item = '0000' + last }
  return system + manufacturer + item + check
}

// One key per physical code: UPC-A (12) is EAN-13 with a leading 0, and a
// GTIN-14 with a leading 0 is the same EAN-13. EAN-8 stays as it is.
export function canonicalGtin(value) {
  const digits = normalizeBarcode(value)
  if (digits.length === 12) return '0' + digits
  if (digits.length === 14 && digits.startsWith('0')) return digits.slice(1)
  return digits
}

export function stopMediaTracks(video, controls) {
  try {
    controls?.stop?.()
  } catch {
    // Track shutdown below is still attempted.
  }
  const stream = video?.srcObject
  for (const track of stream?.getTracks?.() || []) {
    try {
      track.stop()
    } catch {
      // A track may already have been stopped by the scanner library.
    }
  }
  if (video) video.srcObject = null
}
