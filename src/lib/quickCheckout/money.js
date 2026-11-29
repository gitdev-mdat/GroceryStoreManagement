const MAX_SAFE_VND = Number.MAX_SAFE_INTEGER

export function toSafeVnd(value, { allowZero = false } = {}) {
  if (value == null || value === '') return null
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isSafeInteger(number) || number < (allowZero ? 0 : 1) || number > MAX_SAFE_VND) return null
  return number
}

// Minimum is ceil(cost * 1.015 / 1,000) * 1,000. BigInt keeps the
// reserve and upward rounding exact for every safe integer VND amount.
export function minimumSellingPrice(purchasePrice) {
  const cost = toSafeVnd(purchasePrice)
  if (cost == null) return null
  const costVnd = BigInt(cost)
  const roundedThousands = ((costVnd * 1015n + 999999n) / 1000000n) * 1000n
  const result = Number(roundedThousands)
  return Number.isSafeInteger(result) ? result : null
}

export function lineTotal(quantity, unitPrice) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) return null
  const price = toSafeVnd(unitPrice)
  if (price == null) return null
  const total = quantity * price
  return Number.isSafeInteger(total) ? total : null
}

export function orderTotal(lines = []) {
  let total = 0
  for (const line of lines) {
    const amount = lineTotal(line.quantity, line.unit_price_vnd)
    if (amount == null || !Number.isSafeInteger(total + amount)) return null
    total += amount
  }
  return total
}

export function parseVnd(value) {
  const text = String(value ?? '').trim()
  if (!text) return null
  const digits = text.replace(/[.\s,₫đ]/gi, '')
  if (!/^\d+$/.test(digits)) return null
  return toSafeVnd(Number(digits))
}
