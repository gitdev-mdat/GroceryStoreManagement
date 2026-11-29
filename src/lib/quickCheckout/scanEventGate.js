export class ScanEventGate {
  constructor(orderKey) {
    this.orderKey = orderKey
    this.armed = true
    this.sequence = 0
  }

  accept(code, callback) {
    if (!this.armed || !code) return false
    this.armed = false
    this.sequence += 1
    callback({ code, eventId: this.orderKey + ':' + this.sequence, orderKey: this.orderKey })
    return true
  }

  rearm(orderKey = this.orderKey) {
    if (orderKey !== this.orderKey) {
      this.orderKey = orderKey
      this.sequence = 0
    }
    this.armed = true
  }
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
