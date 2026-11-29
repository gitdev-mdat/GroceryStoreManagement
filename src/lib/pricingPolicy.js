// Owner pricing policy for the price book (and later Quick Checkout).
//
// This is an INTERNAL, conservative pricing rule chosen by the owner. It is not
// a statutory tax calculation and it does not depend on whether the household
// is currently tax-exempt (S1A threshold, taxPolicy.js). It never changes with
// annual revenue, temporary VAT cuts or any daily setting.
//
//   minimumSellingPrice = ceil(C / (1 - r) / R) * R
//   r = 150 basis points (1.5% of gross selling revenue), R = 1,000 VND
//
// C / (1 - r) is the exact gross-revenue break-even: selling at P leaves
// P * (1 - r) after setting aside r of revenue, so P * (1 - r) >= C.
// (C * 1.015 is NOT the break-even: 14,000 * 1.015 = 14,210, and
// 14,210 * 0.985 = 13,996.85 < 14,000.)
//
// All arithmetic is exact (BigInt on scaled integers); no floating point.
export const PRICING_POLICY = Object.freeze({
  taxReserveBasisPoints: 150,
  roundingIncrementVnd: 1000,
})

const BASIS = 10_000n
const RESERVE_BP = BigInt(PRICING_POLICY.taxReserveBasisPoints)
const INCREMENT = BigInt(PRICING_POLICY.roundingIncrementVnd)
const KEEP_BP = BASIS - RESERVE_BP // 9,850 = 98.5% (= 197 / 200)
const MAX_DECIMALS = 6

export const COST_STATUS = Object.freeze({
  VALID: 'VALID',
  MISSING: 'MISSING',
  INVALID: 'INVALID',
  ZERO: 'ZERO',
  NEGATIVE: 'NEGATIVE',
  UNSAFE: 'UNSAFE',
})

// Parses a VND amount as stored (PostgreSQL numeric arrives as a string, tests
// pass numbers) into an exact fraction { units, scale }: value = units / 10^scale.
export function parseVndAmount(value) {
  if (value === null || value === undefined) return { status: COST_STATUS.MISSING }
  let text
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { status: COST_STATUS.INVALID }
    text = String(value)
    if (/e/i.test(text)) return { status: Math.abs(value) >= 1 ? COST_STATUS.UNSAFE : COST_STATUS.INVALID }
  } else if (typeof value === 'string' || typeof value === 'bigint') {
    text = String(value).trim()
  } else {
    return { status: COST_STATUS.INVALID }
  }
  if (text === '') return { status: COST_STATUS.MISSING }
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text)
  if (!match) return { status: COST_STATUS.INVALID }
  const [, sign, whole, rawFraction = ''] = match
  const fraction = rawFraction.replace(/0+$/, '')
  if (fraction.length > MAX_DECIMALS) return { status: COST_STATUS.INVALID }
  const units = BigInt(whole + fraction)
  const scale = fraction.length
  if (units === 0n) return { status: COST_STATUS.ZERO }
  if (sign === '-') return { status: COST_STATUS.NEGATIVE }
  // A unit cost above Number.MAX_SAFE_INTEGER VND is a corrupted import (seen
  // in production: 18,791,670,833,333,336 for one can of beer). Never price it.
  if (BigInt(whole) > BigInt(Number.MAX_SAFE_INTEGER)) return { status: COST_STATUS.UNSAFE }
  return { status: COST_STATUS.VALID, units, scale, value: Number(text) }
}

export function isValidAcquisitionCost(value) {
  return parseVndAmount(value).status === COST_STATUS.VALID
}

// Smallest multiple of 1,000 VND whose revenue after the 1.5% reserve still
// covers the acquisition cost. Returns null for missing, zero, negative,
// non-numeric or unsafe costs: a missing cost is never treated as free.
export function calculateMinimumSellingPrice(acquisitionCost) {
  const cost = parseVndAmount(acquisitionCost)
  if (cost.status !== COST_STATUS.VALID) return null
  // ceil( (units / 10^scale) * 10000 / (9850 * 1000) ) * 1000
  const numerator = cost.units * BASIS
  const denominator = KEEP_BP * INCREMENT * 10n ** BigInt(cost.scale)
  const steps = (numerator + denominator - 1n) / denominator
  const price = steps * INCREMENT
  if (price > BigInt(Number.MAX_SAFE_INTEGER)) return null
  return Number(price)
}

// The 1.5% set aside from a selling price. Exact for any price that is a
// multiple of 1,000 VND (always an integer number of đồng: 15 per 1,000).
export function calculateTaxReserve(sellingPrice) {
  const price = parseVndAmount(sellingPrice)
  if (price.status !== COST_STATUS.VALID) return null
  return Number(price.units * RESERVE_BP) / Number(BASIS * 10n ** BigInt(price.scale))
}

export function calculateNetProceedsAfterReserve(sellingPrice) {
  const reserve = calculateTaxReserve(sellingPrice)
  return reserve == null ? null : Number(sellingPrice) - reserve
}

// One pricing record for a product. Keeps the three prices apart:
//  latestPurchasePrice  what the store last paid (input VAT included)
//  minimumSellingPrice  reference floor under the owner's policy
//  actualSellingPrice   the real shelf price; never derived from the floor
export function getProductPricing({ latestPurchasePrice = null, actualSellingPrice = null } = {}) {
  const minimumSellingPrice = calculateMinimumSellingPrice(latestPurchasePrice)
  const validCost = minimumSellingPrice != null
  return Object.freeze({
    latestPurchasePrice: validCost ? Number(latestPurchasePrice) : null,
    minimumSellingPrice,
    actualSellingPrice: isValidAcquisitionCost(actualSellingPrice) ? Number(actualSellingPrice) : null,
    taxReserve: validCost ? calculateTaxReserve(minimumSellingPrice) : null,
    netProceedsAfterReserve: validCost ? calculateNetProceedsAfterReserve(minimumSellingPrice) : null,
  })
}
