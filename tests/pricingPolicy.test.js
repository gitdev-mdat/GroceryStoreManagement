import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PRICING_POLICY,
  calculateMinimumSellingPrice,
  calculateNetProceedsAfterReserve,
  calculateTaxReserve,
  getProductPricing,
  parseVndAmount,
  COST_STATUS,
} from '../src/lib/pricingPolicy.js'
import { policyForYear, thresholdState } from '../src/lib/taxPolicy.js'

test('policy is fixed: 1.5% reserve, 1,000 VND upward rounding, frozen', () => {
  assert.deepEqual({ ...PRICING_POLICY }, { taxReserveBasisPoints: 150, roundingIncrementVnd: 1000 })
  assert.equal(Object.isFrozen(PRICING_POLICY), true)
  assert.throws(() => { 'use strict'; PRICING_POLICY.taxReserveBasisPoints = 0 })
})

test('owner examples: purchase cost -> minimum selling price', () => {
  const examples = [
    [4_500, 5_000],
    [8_600, 9_000],
    [10_000, 11_000],
    [14_000, 15_000],
    [18_000, 19_000],
    [20_600, 21_000],
    [50_000, 51_000],
    [100_000, 102_000],
    [15_200, 16_000],
  ]
  for (const [cost, expected] of examples) assert.equal(calculateMinimumSellingPrice(cost), expected, `cost ${cost}`)
})

test('14,000 VND worked example: reserve 225, net 14,775, 775 above cost', () => {
  const pricing = getProductPricing({ latestPurchasePrice: 14_000 })
  assert.equal(pricing.minimumSellingPrice, 15_000)
  assert.equal(pricing.taxReserve, 225)
  assert.equal(pricing.netProceedsAfterReserve, 14_775)
  assert.equal(pricing.netProceedsAfterReserve - pricing.latestPurchasePrice, 775)
  assert.equal(calculateTaxReserve(15_000), 225)
  assert.equal(calculateNetProceedsAfterReserve(15_000), 14_775)
})

test('C * 1.015 is not the break-even and is not what the policy uses', () => {
  // 14,000 * 1.015 = 14,210 -> after a 1.5% reserve only 13,996.85 is left.
  assert.ok(14_210 * 0.985 < 14_000)
  // Boundary where the two formulas round differently: 9,851 * 1.015 = 9,998.8
  // (rounds to 10,000) but 10,000 * 0.985 = 9,850 < 9,851.
  assert.equal(calculateMinimumSellingPrice(9_851), 11_000)
})

// Exact integer check of "P * 98.5% >= C" (P * 197 >= C * 200).
const covers = (price, cost) => BigInt(price) * 197n >= BigInt(cost) * 200n

test('every integer cost from 1 to 2,000,000 VND: sufficient and minimal', () => {
  for (let cost = 1; cost <= 2_000_000; cost += 1) {
    const price = calculateMinimumSellingPrice(cost)
    if (price % 1000 !== 0 || !covers(price, cost) || covers(price - 1000, cost)) {
      assert.fail(`cost ${cost} -> ${price}`)
    }
  }
})

test('rounding boundaries: exactly at, just below and just above a break-even step', () => {
  // 15,000 VND covers costs up to 15,000 * 0.985 = 14,775 exactly.
  assert.equal(calculateMinimumSellingPrice(14_775), 15_000)
  assert.equal(calculateMinimumSellingPrice(14_774), 15_000)
  assert.equal(calculateMinimumSellingPrice(14_776), 16_000)
  assert.equal(calculateMinimumSellingPrice('14775.000001'), 16_000)
  assert.equal(calculateMinimumSellingPrice(985), 1_000)
  assert.equal(calculateMinimumSellingPrice(986), 2_000)
  assert.equal(calculateMinimumSellingPrice(1), 1_000)
  // 197,000 VND is the first step where 98.5% is a whole 1,000: 197,000 * 200 / 197 = 200,000.
  assert.equal(calculateMinimumSellingPrice(197_000), 200_000)
  assert.equal(calculateMinimumSellingPrice(197_001), 201_000)
})

test('decimal costs stored as PostgreSQL numeric strings are exact', () => {
  assert.equal(calculateMinimumSellingPrice('14000'), 15_000)
  assert.equal(calculateMinimumSellingPrice('14000.00'), 15_000)
  assert.equal(calculateMinimumSellingPrice('14774.99'), 15_000)
  assert.equal(calculateMinimumSellingPrice('14775.01'), 16_000)
  assert.equal(calculateMinimumSellingPrice(' 4500 '), 5_000)
})

test('missing, zero, negative, invalid and unsafe costs never get a price', () => {
  const cases = [
    [null, COST_STATUS.MISSING],
    [undefined, COST_STATUS.MISSING],
    ['', COST_STATUS.MISSING],
    [0, COST_STATUS.ZERO],
    ['0.00', COST_STATUS.ZERO],
    [-5_000, COST_STATUS.NEGATIVE],
    ['-1', COST_STATUS.NEGATIVE],
    [Number.NaN, COST_STATUS.INVALID],
    [Number.POSITIVE_INFINITY, COST_STATUS.INVALID],
    ['abc', COST_STATUS.INVALID],
    ['1,000', COST_STATUS.INVALID],
    [{}, COST_STATUS.INVALID],
    [true, COST_STATUS.INVALID],
    // Real corrupted import found in production (one can of beer).
    ['18791670833333336', COST_STATUS.UNSAFE],
    [1e21, COST_STATUS.UNSAFE],
  ]
  for (const [value, status] of cases) {
    assert.equal(parseVndAmount(value).status, status, String(value))
    assert.equal(calculateMinimumSellingPrice(value), null, String(value))
    const pricing = getProductPricing({ latestPurchasePrice: value })
    assert.equal(pricing.minimumSellingPrice, null)
    assert.equal(pricing.latestPurchasePrice, null)
    assert.equal(pricing.taxReserve, null)
  }
})

test('pricing record keeps purchase, minimum and actual selling price apart', () => {
  const withoutShelfPrice = getProductPricing({ latestPurchasePrice: 20_600 })
  assert.equal(withoutShelfPrice.actualSellingPrice, null) // never filled from the floor
  const withShelfPrice = getProductPricing({ latestPurchasePrice: 20_600, actualSellingPrice: 25_000 })
  assert.deepEqual(
    [withShelfPrice.latestPurchasePrice, withShelfPrice.minimumSellingPrice, withShelfPrice.actualSellingPrice],
    [20_600, 21_000, 25_000],
  )
})

test('tax-exempt and taxable households get the same pricing reserve', () => {
  const policy = policyForYear(2026)
  const threshold = policy.annualRevenueThreshold
  assert.equal(thresholdState(threshold - 1_000_000, policy), 'below')    // exempt
  assert.equal(thresholdState(threshold + 1_000_000, policy), 'exceeded') // taxable
  // The pricing module takes no revenue or tax status: only the cost.
  assert.equal(calculateMinimumSellingPrice.length, 1)
  assert.equal(getProductPricing.length <= 1, true)
  for (const cost of [14_000, 20_600, 100_000]) {
    const below = getProductPricing({ latestPurchasePrice: cost, annualRevenue: threshold - 1, taxStatus: 'below' })
    const above = getProductPricing({ latestPurchasePrice: cost, annualRevenue: threshold * 2, taxStatus: 'exceeded' })
    assert.deepEqual(below, above)
  }
  assert.equal(PRICING_POLICY.taxReserveBasisPoints, 150)
  assert.equal(PRICING_POLICY.roundingIncrementVnd, 1000)
})
