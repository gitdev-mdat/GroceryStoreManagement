import { isSellableCatalogProduct } from '../nonProductCatalogEntries.js'
import { normalizeUnitKey } from '../productResolver.js'

// Catalog lookup for Quick Checkout: text search, GTIN validation, verified
// barcode resolution and deterministic matching of AI-observed package
// attributes against the real catalog. Nothing here adds anything to a cart:
// AI candidates are always returned for operator confirmation.

function fold(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('vi-VN')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
}

export function normalizeCatalogText(value) {
  return fold(value).replace(/[^a-z0-9]+/g, ' ').trim()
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

// ── Physical attributes ────────────────────────────────────────────────────

// Net sizes printed in a name or on a package, in grams or millilitres.
// Parsed from the raw text BEFORE punctuation is stripped, so "215.6GRX16",
// "215,6g", "1,5L", "258g (12 packs x 21,5g)" and "330 ml" all keep their
// decimal point. The first size is the selling unit's size; later ones are
// usually inner packs.
const SIZE_PATTERN = /(\d+(?:[.,]\d+)?)\s*(kg|gr|gram|grams|g|ml|cl|lit|litre|liter|l)(?=$|[^a-z]|x\d)/g

export function extractSizes(value) {
  const text = fold(value)
  const sizes = []
  for (const match of text.matchAll(SIZE_PATTERN)) {
    const amount = Number(match[1].replace(',', '.'))
    if (!Number.isFinite(amount) || amount <= 0) continue
    const unit = match[2]
    if (unit === 'kg') sizes.push({ kind: 'mass', value: amount * 1000 })
    else if (['g', 'gr', 'gram', 'grams'].includes(unit)) sizes.push({ kind: 'mass', value: amount })
    else if (unit === 'cl') sizes.push({ kind: 'volume', value: amount * 10 })
    else if (unit === 'ml') sizes.push({ kind: 'volume', value: amount })
    else sizes.push({ kind: 'volume', value: amount * 1000 })
  }
  return sizes
}

function sameSize(a, b) {
  return a.kind === b.kind && Math.abs(a.value - b.value) <= Math.max(0.5, a.value * 0.01)
}

// Flavours that make two packages of one brand different products. Matching is
// on whole folded tokens; English words are what imported packs print.
const FLAVOR_LEXICON = Object.freeze([
  ['wheat', ['lua mi', 'wheat']],
  ['vegetable', ['rau', 'vegetable', 'vegetables', 'veggie']],
  ['chocolate', ['socola', 'chocolate', 'choco', 'cacao']],
  ['strawberry', ['dau tay', 'strawberry']],
  ['orange', ['cam', 'orange']],
  ['lemon', ['chanh', 'lemon']],
  ['shrimp', ['tom', 'shrimp']],
  ['chicken', ['ga', 'chicken']],
  ['beef', ['thit bo', 'beef']],
  ['pork', ['thit heo', 'pork']],
  ['cheese', ['pho mai', 'phomai', 'cheese']],
  ['onion', ['hanh', 'onion']],
  ['seaweed', ['rong bien', 'seaweed']],
  ['durian', ['sau rieng', 'durian']],
  ['mango', ['xoai', 'mango']],
  ['coffee', ['ca phe', 'cafe', 'coffee']],
  ['matcha', ['tra xanh', 'matcha', 'green tea']],
])

export function extractFlavors(value) {
  const text = ' ' + normalizeCatalogText(value) + ' '
  const found = new Set()
  for (const [flavor, words] of FLAVOR_LEXICON) {
    if (words.some(word => text.includes(' ' + word + ' '))) found.add(flavor)
  }
  return found
}

const PACKAGING_CLASSES = Object.freeze([
  ['can', ['lon', 'can']],
  ['bottle', ['chai', 'bottle', 'binh']],
  ['box', ['hop', 'box']],
  ['bag', ['goi', 'tui', 'bich', 'bag', 'pack', 'pouch', 'sachet']],
  ['carton', ['thung', 'carton', 'ket', 'case']],
  ['multipack', ['loc', 'khay', 'multipack', 'tray']],
])

const SINGLE_PACKAGES = new Set(['can', 'bottle', 'box', 'bag'])

function packagingClass(value) {
  const text = ' ' + normalizeCatalogText(value) + ' '
  for (const [name, words] of PACKAGING_CLASSES) {
    if (words.some(word => text.includes(' ' + word + ' '))) return name
  }
  return null
}

function tokens(value, minLength = 2) {
  return new Set(normalizeCatalogText(value).split(' ').filter(token => token.length >= minLength))
}

// ── Index and text search ──────────────────────────────────────────────────

export function buildCatalogIndex(products = []) {
  return products
    .filter(isSellableCatalogProduct)
    .map(product => {
      const name = String(product.display_name || product.product_name || '')
      const members = Array.isArray(product.members) && product.members.length ? product.members : [product]
      const memberNames = members.flatMap(member => [member.display_name, member.product_name])
      const memberText = members.flatMap(member => [member.display_name, member.product_name, member.product_code, member.unit])
      const search = normalizeCatalogText([name, product.product_name, product.product_code, product.unit, ...memberText].join(' '))
      const nameText = [name, product.product_name, ...memberNames].filter(Boolean).join(' ')
      return {
        ...product,
        display_name: name,
        _search: search,
        _tokens: tokens([name, product.product_name, product.product_code, ...memberText].join(' '), 1),
        _sizes: extractSizes(name).length ? extractSizes(name) : extractSizes(nameText),
        _flavors: extractFlavors(nameText),
        _packaging: packagingClass(product.unit),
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

// ── AI attribute matching ──────────────────────────────────────────────────

const ATTRIBUTE_FIELDS = Object.freeze({
  brand: 100, product_type: 120, flavor: 100, variant: 100,
  size: 60, packaging: 100, visible_text: 500,
})

function normalizeAttributes(attributes) {
  const result = {}
  for (const [field, limit] of Object.entries(ATTRIBUTE_FIELDS)) {
    result[field] = String(attributes?.[field] || '').slice(0, limit)
  }
  return result
}

function overlapRatio(attribute, candidateTokens) {
  const wanted = tokens(attribute)
  if (!wanted.size) return null
  let overlap = 0
  for (const token of wanted) if (candidateTokens.has(token)) overlap += 1
  return overlap / wanted.size
}

// Returns { score, unverified } or { rejected: [reasons] }. Physical
// contradictions (another brand, net size, flavour or package form) reject a
// product however similar the rest of its text is. Every contradiction is
// reported so the operator sees why a near miss was not offered.
function scoreCandidate(observed, product) {
  if (observed.brandTokens.size) {
    let shared = 0
    for (const token of observed.brandTokens) if (product._tokens.has(token)) shared += 1
    if (!shared) return { rejected: ['BRAND'] }
  }
  const rejected = []
  if (observed.sizes.length && product._sizes.length) {
    const own = product._sizes[0]
    if (!observed.sizes.some(size => sameSize(size, own))) rejected.push('SIZE')
  }
  if (observed.flavors.size && product._flavors.size) {
    const shared = [...observed.flavors].some(flavor => product._flavors.has(flavor))
    if (!shared) rejected.push('FLAVOR')
  }
  // A bag is not a box and a can is not a bottle: two single-unit package
  // forms that differ are different stock items, however similar the name.
  if (SINGLE_PACKAGES.has(observed.packaging) && SINGLE_PACKAGES.has(product._packaging)
      && observed.packaging !== product._packaging) {
    rejected.push('PACKAGING')
  }
  if (rejected.length) return { rejected }

  // What the photo could not confirm is shown on the candidate.
  const unverified = []
  if (product._sizes.length && !observed.sizes.length) unverified.push('SIZE')
  if (product._flavors.size && !observed.flavors.size) unverified.push('FLAVOR')
  if (observed.packaging && product._packaging && observed.packaging !== product._packaging) unverified.push('PACKAGING')

  let total = 0
  let matched = 0
  const add = (weight, ratio) => {
    if (ratio == null) return
    total += weight
    matched += weight * ratio
  }
  add(0.30, observed.brandTokens.size ? 1 : null)
  add(0.20, overlapRatio(observed.attributes.product_type, product._tokens))
  if (observed.flavors.size) add(0.25, product._flavors.size ? 1 : 0)
  else if (product._flavors.size) add(0.25, 0)
  else add(0.25, overlapRatio(observed.attributes.flavor, product._tokens))
  add(0.10, overlapRatio(observed.attributes.variant, product._tokens))
  add(0.10, overlapRatio(observed.attributes.visible_text, product._tokens))
  if (observed.sizes.length) add(0.25, product._sizes.length ? 1 : 0)
  // Carton/multipack against a single pack is not a contradiction of identity
  // but it is a different selling unit, so it counts against the candidate.
  if (observed.packaging && product._packaging) add(0.15, observed.packaging === product._packaging ? 1 : 0)
  return { score: total ? matched / total : 0, unverified }
}

// One observed package -> up to `limit` catalog candidates, never auto-added.
export function rankCatalogCandidates(attributes, index, limit = 3) {
  const normalized = normalizeAttributes(attributes)
  const observed = {
    attributes: normalized,
    brandTokens: tokens(normalized.brand, 2),
    sizes: extractSizes([normalized.size, normalized.visible_text].join(' ')),
    flavors: extractFlavors([normalized.flavor, normalized.variant].join(' ')),
    packaging: packagingClass(normalized.packaging),
  }
  if (!observed.flavors.size) {
    for (const flavor of extractFlavors(normalized.visible_text)) observed.flavors.add(flavor)
  }
  const hasSignal = observed.brandTokens.size || tokens(normalized.product_type).size || observed.flavors.size
  const scored = []
  const rejected = []
  if (hasSignal) {
    for (const product of index) {
      const result = scoreCandidate(observed, product)
      if (result.rejected) {
        // Only near misses are worth reporting: same brand, other size/flavour.
        if (result.rejected[0] !== 'BRAND') rejected.push({ product, reasons: result.rejected })
        continue
      }
      if (result.score >= 0.45) scored.push({ product, score: result.score, unverified: result.unverified })
    }
  }
  scored.sort((a, b) => b.score - a.score || a.product.id.localeCompare(b.product.id))
  const candidates = scored.slice(0, Math.max(0, limit)).map(item => ({ ...item.product, score: item.score, unverified: item.unverified }))
  return {
    outcome: candidates.length ? 'NEEDS_CONFIRMATION' : 'NOT_FOUND',
    candidates,
    rejected: rejected.slice(0, 5).map(item => ({
      id: item.product.id,
      display_name: item.product.display_name,
      unit: item.product.unit,
      reasons: item.reasons,
    })),
    attributes: normalized,
  }
}

// Whole recognition response (one or more visible packages). With more than
// one package nothing is preselected: each package gets its own candidates
// and the operator picks.
export function rankRecognition(result, index, limit = 3) {
  const products = Array.isArray(result?.products) ? result.products.slice(0, 4) : []
  const groups = products.map(attributes => rankCatalogCandidates(attributes, index, limit))
  const count = Math.max(products.length, Number(result?.product_count) || 0)
  let outcome = 'NOT_FOUND'
  if (count > 1) outcome = 'MULTIPLE'
  else if (groups.some(group => group.candidates.length)) outcome = 'NEEDS_CONFIRMATION'
  return { outcome, productCount: count, groups }
}

// ── Verified barcodes ──────────────────────────────────────────────────────

export function resolveVerifiedBarcode(barcodeValue, mappings, productsById) {
  const barcode = normalizeBarcode(barcodeValue)
  if (!isValidGtin(barcode)) return { outcome: 'UNREADABLE', reason: 'INVALID_BARCODE' }
  // UPC-A 036000291452 and EAN-13 0036000291452 are the same printed code.
  const variants = [barcode]
  if (barcode.length === 12) variants.push('0' + barcode)
  if (barcode.length === 13 && barcode.startsWith('0')) variants.push(barcode.slice(1))
  const lookup = key => (mappings instanceof Map ? mappings.get(key) : mappings?.[key])
  const mapping = variants.map(lookup).find(Boolean)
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
