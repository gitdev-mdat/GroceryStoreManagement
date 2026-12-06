import { isSellableCatalogProduct } from '../nonProductCatalogEntries.js'
import { getProductDisplayName } from '../productPresentation.js'

// Visual price lookup: match what the photo shows (brand, product family,
// size, flavour, package, promotion) against the price book the Tra cứu giá
// screen already holds. Deterministic and read-only: it never creates or
// changes a product and never produces a price. Prices come from the
// price-book rows it returns.
//
// Pipeline, per package seen in the photo:
//   observed attributes -> product family -> brand -> compatible candidates
//   -> size / flavour / package / promotion checks -> ordering -> outcome
//
// A clear contradiction (another family, brand, size, flavour or package
// form) removes a product from the normal list; it is reported separately
// as "khác quy cách". Missing information is never a contradiction.

function fold(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('vi-VN')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
}

export function normalizeText(value) {
  return fold(value).replace(/[^a-z0-9]+/g, ' ').trim()
}

// ── Sizes ──────────────────────────────────────────────────────────────────

// Net sizes in grams or millilitres, parsed before punctuation is stripped so
// "215.6GRX16", "215,6g", "1,5L" and "330 ml" keep their decimals. The first
// size in a catalog name is the selling unit's own size.
const SIZE_PATTERN = /(\d+(?:[.,]\d+)?)\s*(kg|gr|gram|grams|g|ml|cl|lit|litre|liter|l)(?=$|[^a-z]|x\d)/g

export function extractSizes(value) {
  const sizes = []
  for (const match of fold(value).matchAll(SIZE_PATTERN)) {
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

export function formatSize(size) {
  if (!size) return ''
  if (size.kind === 'mass') return size.value >= 1000 ? `${+(size.value / 1000).toFixed(2)}kg` : `${+size.value.toFixed(1)}g`
  return size.value >= 1000 ? `${+(size.value / 1000).toFixed(2)}L` : `${+size.value.toFixed(1)}ml`
}

// ── Product families ───────────────────────────────────────────────────────

// What kind of product it is. Catalog names start with the type in
// Vietnamese ("Tương ớt", "Nước tương"); the photo model may answer in either
// language. The family found EARLIEST in a name wins, so "Nước tương ... tỏi
// ớt" is soy sauce and "Tương ớt ... (tặng tương cà)" is chili sauce. Words
// are matched whole, never as a bag of tokens.
export const PRODUCT_FAMILIES = Object.freeze({
  chili_sauce: ['tuong ot', 'chili sauce', 'chilli sauce', 'hot sauce', 'sriracha', 'chili'],
  chili_salt: ['xot muoi ot', 'sot muoi ot', 'muoi ot', 'chili salt'],
  ketchup: ['tuong ca', 'ketchup', 'tomato sauce', 'tomato ketchup'],
  soy_sauce: ['nuoc tuong', 'xi dau', 'soy sauce', 'soya sauce'],
  fish_sauce: ['nuoc mam', 'nuoc cham', 'fish sauce'],
  oyster_sauce: ['dau hao', 'oyster sauce'],
  seasoning: ['hat nem', 'bot nem', 'seasoning', 'bot canh', 'bot ngot', 'mi chinh', 'msg', 'monosodium glutamate'],
  cooking_oil: ['dau an', 'cooking oil', 'vegetable oil', 'dau dau nanh', 'soybean oil'],
  instant_noodles: ['mi an lien', 'mi goi', 'mi ly', 'mi tom', 'mi', 'instant noodles', 'instant noodle', 'noodles', 'noodle', 'ramen', 'pho', 'hu tieu', 'mien', 'bun', 'chao an lien', 'instant porridge'],
  bakery: ['banh quy', 'banh xop', 'banh bong lan', 'banh gao', 'banh', 'cracker', 'crackers', 'biscuit', 'biscuits', 'cookie', 'cookies', 'wafer', 'cake', 'pie', 'bread'],
  snack: ['snack', 'bim bim', 'khoai tay chien', 'potato chips', 'chips'],
  candy: ['keo', 'candy', 'chewing gum', 'gum', 'lollipop'],
  soft_drink: ['nuoc ngot', 'nuoc co ga', 'soft drink', 'soda', 'cola', 'carbonated drink'],
  energy_drink: ['nuoc tang luc', 'energy drink'],
  tea_drink: ['tra xanh', 'tra sua', 'tra', 'iced tea', 'green tea', 'tea drink'],
  juice: ['nuoc ep', 'nuoc trai cay', 'juice', 'fruit drink'],
  water: ['nuoc suoi', 'nuoc tinh khiet', 'nuoc khoang', 'mineral water', 'drinking water', 'water'],
  beer: ['bia', 'beer', 'lager'],
  dairy: ['sua chua', 'sua tuoi', 'sua dac', 'sua bot', 'sua', 'yogurt', 'yoghurt', 'milk', 'condensed milk'],
  coffee: ['ca phe', 'cafe', 'coffee'],
  detergent: ['bot giat', 'nuoc giat', 'nuoc xa', 'xa vai', 'detergent', 'laundry', 'fabric softener'],
  dishwash: ['nuoc rua chen', 'nuoc rua bat', 'dishwashing', 'dish soap'],
  personal_care: ['dau goi', 'dau xa', 'sua tam', 'kem danh rang', 'ban chai', 'xa bong', 'xa phong', 'shampoo', 'conditioner', 'body wash', 'toothpaste', 'toothbrush', 'soap'],
  rice: ['gao', 'rice'],
  sugar: ['duong', 'sugar'],
  salt: ['muoi', 'salt'],
  canned_food: ['ca hop', 'thit hop', 'pate', 'canned', 'sardine', 'sardines'],
})

export const FAMILY_LABELS = Object.freeze({
  chili_sauce: 'Tương ớt', chili_salt: 'Xốt muối ớt', ketchup: 'Tương cà', soy_sauce: 'Nước tương',
  fish_sauce: 'Nước mắm', oyster_sauce: 'Dầu hào', seasoning: 'Gia vị', cooking_oil: 'Dầu ăn',
  instant_noodles: 'Mì, phở ăn liền', bakery: 'Bánh', snack: 'Snack', candy: 'Kẹo', soft_drink: 'Nước ngọt',
  energy_drink: 'Nước tăng lực', tea_drink: 'Trà', juice: 'Nước ép', water: 'Nước suối', beer: 'Bia',
  dairy: 'Sữa', coffee: 'Cà phê', detergent: 'Bột giặt, nước giặt', dishwash: 'Nước rửa chén',
  personal_care: 'Chăm sóc cá nhân', rice: 'Gạo', sugar: 'Đường', salt: 'Muối', canned_food: 'Đồ hộp',
})

// Families close enough that a mismatch is uncertainty, not a contradiction.
const RELATED_FAMILIES = [
  new Set(['soft_drink', 'energy_drink', 'tea_drink', 'juice']),
  new Set(['bakery', 'snack', 'candy']),
]

const FAMILY_TERMS = Object.entries(PRODUCT_FAMILIES)
  .flatMap(([family, terms]) => terms.map(term => ({ family, term: ' ' + term + ' ' })))

export function detectFamily(value) {
  // "lúa mì" (wheat) is a flavour, not noodles.
  const text = ' ' + normalizeText(value).replace(/\blua mi\b/g, 'luami') + ' '
  if (text.trim() === '') return null
  let best = null
  for (const { family, term } of FAMILY_TERMS) {
    const at = text.indexOf(term)
    if (at < 0) continue
    if (!best || at < best.at || (at === best.at && term.length > best.term.length)) best = { family, term, at }
  }
  return best?.family || null
}

function familiesCompatible(a, b) {
  if (!a || !b || a === b) return true
  return RELATED_FAMILIES.some(group => group.has(a) && group.has(b))
}

// ── Flavours, packaging, promotions ────────────────────────────────────────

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
  ['garlic_chili', ['toi ot', 'garlic chili']],
  ['shiitake', ['nam huong', 'shiitake', 'mushroom']],
])

export function extractFlavors(value) {
  // "có ga" is fizzy, not chicken.
  const text = (' ' + normalizeText(value) + ' ').replace(/ co ga /g, ' coga ')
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

export function packagingClass(value) {
  const text = ' ' + normalizeText(value) + ' '
  for (const [name, words] of PACKAGING_CLASSES) {
    if (words.some(word => text.includes(' ' + word + ' '))) return name
  }
  return null
}

// Gift bundles: "(tặng 250g)", "khuyến mãi 1 chai", "+30%", "free".
const PROMO_WORDS = / (tang|khuyen mai|km|qua tang|free|bonus|gift) /

export function hasPromotion(value) {
  return PROMO_WORDS.test(' ' + normalizeText(value) + ' ') || /\+\s*\d/.test(String(value ?? ''))
}

function tokenSet(value) {
  return new Set(normalizeText(value).split(' ').filter(token => token.length >= 2))
}

// ── Index ──────────────────────────────────────────────────────────────────

// Built once per price book (memoised by the screen). Each entry keeps the
// original price-book row so the result shows its real prices.
export function buildVisualIndex(priceBook = []) {
  const entries = []
  for (const product of priceBook) {
    if (!isSellableCatalogProduct(product)) continue
    if (product.status && product.status !== 'ACTIVE') continue
    const display = getProductDisplayName(product)
    const members = Array.isArray(product.members) && product.members.length ? product.members : [product]
    const names = [display, product.product_name, ...members.flatMap(member => [member.display_name, member.product_name])].filter(Boolean)
    const allText = names.join(' ')
    const sizes = extractSizes(display)
    entries.push({
      product,
      display,
      tokens: tokenSet(allText),
      compact: normalizeText(allText).replace(/ /g, ''),
      family: detectFamily(display) || detectFamily(product.product_name),
      size: (sizes.length ? sizes : extractSizes(product.product_name))[0] || null,
      flavors: extractFlavors(display),
      packaging: packagingClass(product.unit),
      promo: hasPromotion(display) || hasPromotion(product.product_name),
    })
  }
  return entries
}

// ── Observed attributes ────────────────────────────────────────────────────

const FIELD_LIMITS = Object.freeze({
  brand: 100, product_family: 40, product_type: 120, flavor: 100, variant: 100,
  size: 60, packaging: 40, promotion: 100, visible_text: 300,
})

export function readObserved(attributes = {}) {
  const raw = {}
  for (const [field, limit] of Object.entries(FIELD_LIMITS)) raw[field] = String(attributes?.[field] || '').slice(0, limit)
  const declaredFamily = Object.hasOwn(PRODUCT_FAMILIES, raw.product_family) ? raw.product_family : null
  const typeFamily = detectFamily(raw.product_type)
  // Two answers that disagree are uncertainty: keep neither.
  let family = typeFamily || declaredFamily
  if (typeFamily && declaredFamily && !familiesCompatible(typeFamily, declaredFamily)) family = null
  const flavors = extractFlavors([raw.flavor, raw.variant].join(' '))
  const brand = normalizeText(raw.brand)
  return {
    raw,
    family,
    brandTokens: new Set(brand.split(' ').filter(token => token.length >= 2)),
    brandCompact: brand.replace(/ /g, ''),
    // Only the printed net size counts; gift sizes in other text do not.
    sizes: extractSizes(raw.size),
    flavors,
    packaging: packagingClass(raw.packaging),
    promo: Boolean(raw.promotion.trim()) || hasPromotion(raw.variant) || hasPromotion(raw.visible_text),
    textTokens: tokenSet([raw.product_type, raw.flavor, raw.variant, raw.promotion, raw.visible_text].join(' ')),
  }
}

// ── Matching ───────────────────────────────────────────────────────────────

function brandMatches(observed, entry) {
  if (!observed.brandTokens.size) return null
  if (observed.brandCompact.length >= 3 && entry.compact.includes(observed.brandCompact)) return true
  for (const token of observed.brandTokens) if (token.length >= 3 && entry.tokens.has(token)) return true
  return false
}

function checkEntry(observed, entry) {
  const reasons = []
  if (observed.family && entry.family && !familiesCompatible(observed.family, entry.family)) reasons.push('TYPE')
  if (observed.sizes.length && entry.size && !observed.sizes.some(size => sameSize(size, entry.size))) reasons.push('SIZE')
  if (observed.flavors.size && entry.flavors.size && ![...observed.flavors].some(flavor => entry.flavors.has(flavor))) reasons.push('FLAVOR')
  if (SINGLE_PACKAGES.has(observed.packaging) && SINGLE_PACKAGES.has(entry.packaging) && observed.packaging !== entry.packaging) reasons.push('PACKAGING')
  return reasons
}

function evidence(observed, entry) {
  let points = 0
  const familyMatch = Boolean(observed.family && entry.family === observed.family)
  const sizeMatch = Boolean(observed.sizes.length && entry.size && observed.sizes.some(size => sameSize(size, entry.size)))
  const flavorMatch = Boolean(observed.flavors.size && [...observed.flavors].some(flavor => entry.flavors.has(flavor)))
  const packagingMatch = Boolean(observed.packaging && observed.packaging === entry.packaging)
  if (familyMatch) points += 4
  if (sizeMatch) points += 4
  if (flavorMatch) points += 2
  if (packagingMatch) points += 1
  // A plain pack is the default reading of a photo; a gift bundle needs the
  // gift to be seen.
  if (observed.promo === entry.promo) points += 1
  let shared = 0
  for (const token of observed.textTokens) if (entry.tokens.has(token)) shared += 1
  if (observed.textTokens.size) points += Math.min(1, shared / observed.textTokens.size)
  const flavorNeeded = entry.flavors.size > 0
  const strong = familyMatch && sizeMatch && (!flavorNeeded || flavorMatch) && observed.promo === entry.promo
  const textShare = observed.textTokens.size ? shared / observed.textTokens.size : 0
  return { points, strong, sizeMatch, familyMatch, packagingMatch, textShare }
}

const NAME_COLLATOR = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' })

function byEvidence(a, b) {
  return b.points - a.points
    || (a.entry.size && b.entry.size ? a.entry.size.value - b.entry.size.value : 0)
    || NAME_COLLATOR.compare(a.entry.display, b.entry.display)
}

export const MAX_VISUAL_CANDIDATES = 20

// One package from the photo. Outcomes:
//   MATCH      one product is strongly supported (family + size + flavour +
//              promotion agree, nothing contradicts) and no other is
//   CHOOSE     several compatible products; the operator picks the right one
//   NOT_FOUND  nothing compatible (related products may still be listed)
export function matchPackage(attributes, index, { limit = MAX_VISUAL_CANDIDATES } = {}) {
  const observed = readObserved(attributes)
  const compatible = []
  const different = []
  const related = []
  const hasBrand = observed.brandTokens.size > 0
  const brandSeen = hasBrand && index.some(entry => brandMatches(observed, entry))

  for (const entry of index) {
    const brand = brandMatches(observed, entry)
    if (brand === false && brandSeen) continue
    const reasons = checkEntry(observed, entry)
    const score = evidence(observed, entry)
    if (brand === true) {
      if (reasons.length) different.push({ entry, reasons, ...score })
      else compatible.push({ entry, ...score })
      continue
    }
    // No brand on the photo, or a brand the catalogue does not carry: only
    // the same family with corroborating size or label text is worth showing.
    if (reasons.length || !score.familyMatch) continue
    if (!score.sizeMatch && !(score.packagingMatch && score.textShare >= 1 / 3)) continue
    if (hasBrand) related.push({ entry, ...score })
    else compatible.push({ entry, ...score })
  }

  compatible.sort(byEvidence)
  different.sort(byEvidence)
  related.sort(byEvidence)

  const strong = compatible.filter(item => item.strong)
  let outcome = 'NOT_FOUND'
  if (strong.length === 1) outcome = 'MATCH'
  else if (compatible.length) outcome = 'CHOOSE'
  // The single strong match leads; the rest stay available as other sizes.
  const ordered = outcome === 'MATCH' ? [strong[0], ...compatible.filter(item => item !== strong[0])] : compatible
  const toResult = item => ({ product: item.entry.product, reasons: item.reasons || [], strong: Boolean(item.strong), promo: item.entry.promo, size: item.entry.size })
  return {
    outcome,
    observed: {
      brand: observed.raw.brand,
      productType: observed.raw.product_type,
      family: observed.family,
      size: observed.sizes[0] || null,
      promo: observed.promo,
    },
    // Several sizes or packs fit and the photo did not say which.
    needsSize: outcome !== 'MATCH' && !observed.sizes.length && new Set(compatible.map(item => item.entry.size && formatSize(item.entry.size))).size > 1,
    candidates: ordered.slice(0, limit).map(toResult),
    more: Math.max(0, ordered.length - limit),
    different: different.slice(0, 8).map(toResult),
    related: outcome === 'NOT_FOUND' ? related.slice(0, 6).map(toResult) : [],
  }
}

// A whole photo: one entry per distinct package, closest first.
export function matchRecognition(recognition, index, options) {
  const packages = Array.isArray(recognition?.products) ? recognition.products.slice(0, 4) : []
  const groups = packages.map(attributes => matchPackage(attributes, index, options))
  return { packageCount: Math.max(packages.length, Number(recognition?.product_count) || 0), groups }
}

export const REASON_LABELS = Object.freeze({
  TYPE: 'Khác loại',
  SIZE: 'Khác trọng lượng',
  FLAVOR: 'Khác vị',
  PACKAGING: 'Khác bao bì',
})
