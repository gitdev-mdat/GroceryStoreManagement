import { isSellableCatalogProduct } from '../nonProductCatalogEntries.js'
import { normalizeUnitKey } from '../productResolver.js'

export function normalizeCatalogText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('vi-VN')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function normalizeBarcode(value) {
  return String(value ?? '').replace(/[\s-]+/g, '')
}

export function isValidGtin(value) {
  const barcode = String(value ?? '')
  if (!/^\d+$/.test(barcode) || ![8, 12, 13, 14].includes(barcode.length)) return false
  let sum = 0
  for (let position = 1; position < barcode.length; position += 1) {
    const digit = Number(barcode[barcode.length - 1 - position])
    sum += digit * (position % 2 === 1 ? 3 : 1)
  }
  return (10 - (sum % 10)) % 10 === Number(barcode.at(-1))
}

export function buildCatalogIndex(products = []) {
  return products
    .filter(isSellableCatalogProduct)
    .map(product => {
      const name = String(product.display_name || product.product_name || '')
      const members = Array.isArray(product.members) && product.members.length ? product.members : [product]
      const memberText = members.flatMap(member => [member.display_name, member.product_name, member.product_code, member.unit])
      const search = normalizeCatalogText([name, product.product_name, product.product_code, product.unit, ...memberText].join(' '))
      return {
        ...product,
        display_name: name,
        _search: search,
        _tokens: new Set(normalizeCatalogText([name, product.product_name, product.product_code, ...memberText].join(' ')).split(/\s+/).filter(Boolean)),
      }
    })
}

export function searchCatalog(index, query, limit = 20) {
  const terms = normalizeCatalogText(query).split(/\s+/).filter(Boolean)
  if (!terms.length) return []
  return index
    .filter(product => terms.every(term => product._search.includes(term)))
    .slice(0, Math.max(0, limit))
}

function normalizedSize(value) {
  const text = normalizeCatalogText(value).replace(',', '.')
  const match = text.match(/(?:^|\s)(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|l|lit|litre|liter)(?:\s|$)/)
  if (!match) return null
  const amount = Number(match[1])
  const unit = match[2]
  if (!Number.isFinite(amount) || amount <= 0) return null
  if (unit === 'kg') return 'mass:' + String(amount * 1000) + 'g'
  if (unit === 'g') return 'mass:' + String(amount) + 'g'
  if (unit === 'cl') return 'volume:' + String(amount * 10) + 'ml'
  if (unit === 'l' || unit === 'lit' || unit === 'litre' || unit === 'liter') return 'volume:' + String(amount * 1000) + 'ml'
  return 'volume:' + String(amount) + 'ml'
}

function words(value) {
  return new Set(normalizeCatalogText(value).split(/\s+/).filter(token => token.length > 1))
}

function overlapRatio(attribute, candidateTokens) {
  const tokens = words(attribute)
  if (!tokens.size) return null
  let overlap = 0
  for (const token of tokens) if (candidateTokens.has(token)) overlap += 1
  return overlap / tokens.size
}

function candidateScore(attributes, product) {
  const candidateSize = normalizedSize([
    product.display_name,
    product.product_name,
    ...(product.members || []).flatMap(member => [member.display_name, member.product_name]),
  ].filter(Boolean).join(' '))
  const observedSize = normalizedSize(attributes.size || attributes.visible_text || '')
  if (candidateSize && observedSize && candidateSize !== observedSize) return null

  const signals = [
    [attributes.brand, 0.28],
    [attributes.product_type, 0.22],
    [attributes.flavor, 0.20],
    [attributes.variant, 0.12],
    [attributes.packaging, 0.08],
    [attributes.visible_text, 0.10],
  ]
  let totalWeight = 0
  let matchedWeight = 0
  for (const [attribute, weight] of signals) {
    const ratio = overlapRatio(attribute, product._tokens)
    if (ratio == null) continue
    totalWeight += weight
    matchedWeight += weight * ratio
  }
  if (observedSize) {
    totalWeight += 0.25
    if (candidateSize === observedSize) matchedWeight += 0.25
  }
  return totalWeight ? matchedWeight / totalWeight : 0
}

export function rankCatalogCandidates(attributes, index, limit = 3) {
  const normalizedAttributes = {
    brand: String(attributes?.brand || '').slice(0, 100),
    product_type: String(attributes?.product_type || '').slice(0, 120),
    flavor: String(attributes?.flavor || '').slice(0, 100),
    variant: String(attributes?.variant || '').slice(0, 100),
    size: String(attributes?.size || '').slice(0, 60),
    packaging: String(attributes?.packaging || '').slice(0, 100),
    visible_text: String(attributes?.visible_text || '').slice(0, 500),
  }
  const candidates = index
    .map(product => ({ product, score: candidateScore(normalizedAttributes, product) }))
    .filter(item => item.score != null && item.score >= 0.14)
    .sort((a, b) => b.score - a.score || a.product.id.localeCompare(b.product.id))
    .slice(0, Math.max(0, limit))
    .map(item => ({ ...item.product, score: item.score }))
  return {
    outcome: candidates.length ? 'NEEDS_CONFIRMATION' : 'NOT_FOUND',
    candidates,
    attributes: normalizedAttributes,
  }
}

export function resolveVerifiedBarcode(barcodeValue, mappings, productsById) {
  const barcode = normalizeBarcode(barcodeValue)
  if (!isValidGtin(barcode)) return { outcome: 'UNREADABLE', reason: 'INVALID_BARCODE' }
  const mapping = mappings instanceof Map ? mappings.get(barcode) : mappings?.[barcode]
  if (!mapping) return { outcome: 'NEEDS_CONFIRMATION', reason: 'UNKNOWN_BARCODE', barcode }
  const product = productsById instanceof Map ? productsById.get(mapping.product_id) : productsById?.[mapping.product_id]
  if (!isSellableCatalogProduct(product)) {
    return { outcome: 'NEEDS_CONFIRMATION', reason: 'PRODUCT_UNAVAILABLE', barcode, mapping }
  }
  const mappedMember = product.members?.find(member => member.id === mapping.product_id)
  const mappedUnit = mappedMember?.unit || product.unit
  if (normalizeUnitKey(mapping.unit_snapshot || '') !== normalizeUnitKey(mappedUnit || '')) {
    return { outcome: 'NEEDS_CONFIRMATION', reason: 'UNIT_CHANGED', barcode, mapping, product }
  }
  return { outcome: 'MATCHED', reason: 'VERIFIED_BARCODE', barcode, mapping, product }
}
