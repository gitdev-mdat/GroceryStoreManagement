// Product name quality: a small deterministic detector used to decide which
// names a person should look at. It never renames anything and a score is not
// proof of identity: it only says "this name still reads like a supplier code".
//
// Used by:
//   - the price book filter "Tên cần kiểm tra" (visible name of each card),
//   - invoice import, to decide whether an OCR display-name candidate is safe
//     to save automatically (validateDisplayNameCandidate),
//   - scripts/audit-product-name-quality.mjs (read-only catalog audit).
//
// Brand / variant tokens such as AFC, G7, TH, 7Days, 2IN1 are meaningful and
// are never treated as noise (KNOWN_TOKENS).

export const NAME_QUALITY = Object.freeze({
  CLEAN: 'CLEAN',
  MINOR: 'MINOR',
  NEEDS_REVIEW: 'NEEDS_REVIEW',
})

export const NEEDS_REVIEW_SCORE = 3

// Brands, product lines and loan words seen in verified catalog names
// (manufacturer / retailer research), plus sizes and package words. Lowercase,
// accent-free. A token in this list is never reported as an unknown code.
const KNOWN_TOKEN_LIST = `
x xl xxl xs l m s ml kg g gr l mg cm mm size
afc g7 th 7days 2in1 3in1 4in1 kd nuvi
snack cozy vinamilk socola chupa chups swing o’star ostar huggies skin al jelly probi care mentos
growplus cook vani choco-pie chocopie choco pie orion varna c’est cest bon goute omachi chin-su chinsu miz
solite orchid alpenliebe masita maxi tubes slide yogurt diana cool star wake-up wakeup diabetes marine x-men
xmen danisa kotex yett handy kos nutimilk jboy complete oliv sour belt toonies purite hibiscus for boss
intense matcha tacos sanest fanta saigon milk sensi fresh maxcool french spa perfect topmix cola vissan
shiitake fire aqua cracker kids vifon acecook cream cchip jungle cosy cholimex i-ot sprite chill export
premium vinacafe gold original miz-black soft formula keratin cacao oreo custas
heineken tiger larue pepsi coca coke sting redbull warrior pocari ensure fami kun sudd topkids
nestle nescafe milo ovaltine lavie aquafina dasani revive teppy twister boncha joco nutriboost
comfort downy omo surf aba sunlight vim lix net ariel tide colgate ps closeup sensodyne
clear sunsilk dove lifebuoy pantene rejoice head shoulders romano xmen enchanteur
kinh do kido lu ritz cosy richy hura bibica oishi poca lays pringles tayto toon
nam ngu maggi knorr aji-ngon ajinomoto miwon vedan barona cholimex meizan neptune simply tuong an
marie roma d-maxx mini crawlers panda bear dynamite bigbang golia syro essential clean war horse
tt nb nb1 nb2 canxi mayonnaise mayo lager jumbo vape xuxifarm sate cookies wood peppie nano iconic sticker gum
hao hao omachi kokomi gau do 3 mien mien lau thai cung dinh vifon reeva handy
chinsu kabin dielac yomost probi fristi lothamilk dalat dutch lady cozy
`

const KNOWN_TOKENS = new Set(KNOWN_TOKEN_LIST.split(/\s+/).filter(Boolean))

// Vietnamese words that are almost always written with diacritics. Seeing
// them bare ("banh quy dua") means the name was never cleaned.
const UNACCENTED_WORDS = new Set([
  'banh', 'keo', 'sua', 'nuoc', 'tra', 'dau', 'dua', 'mut', 'hop', 'goi', 'thung', 'tui', 'bich',
  'thit', 'tom', 'ngot', 'xoai', 'huong', 'tuong', 'mam', 'muoi', 'duong', 'chien', 'nuong', 'tuoi',
  'thap', 'hat', 'dieu', 'luc', 'thuong', 'tang', 'ca phe', 'phe',
])

// English flavour words that grocery staff should not have to translate.
const UNTRANSLATED_FLAVORS = new Set([
  'melon', 'strawberry', 'orange', 'apple', 'cheese', 'butter', 'vanilla', 'grape', 'peach', 'lemon',
  'mango', 'coconut', 'banana', 'blueberry', 'cherry', 'lychee', 'pineapple', 'watermelon', 'durian',
  'honey', 'chicken', 'beef', 'pork', 'shrimp', 'seaweed', 'spicy', 'bbq', 'tomato', 'onion', 'garlic',
])

const PRODUCT_TYPE_WORDS = [
  'banh', 'keo', 'sua', 'mi', 'mien', 'bun', 'pho', 'chao', 'nuoc', 'bia', 'tra', 'ca phe', 'cafe', 'dau', 'tuong',
  'hat nem', 'bot', 'xuc xich', 'cha', 'thach', 'snack', 'kem', 'bang ve sinh', 'ta', 'giay', 'khan', 'xa phong',
  'dau goi', 'sua tam', 'kem danh rang', 'ban chai', 'nhang', 'thuoc', 'gia vi', 'muoi', 'duong', 'giam', 'xot',
  'ruou', 'sa te', 'ot', 'hu tieu', 'lan khu mui', 'mieng lot', 'nhang muoi', 'bim', 'bot giat', 'nuoc giat', 'nuoc ngot', 'nuoc mam', 'nuoc yen', 'yen', 'socola', 'chocolate', 'ngu coc', 'yogurt', 'sua chua', 'pate', 'ca hop', 'do hop',
]

// Rough shape of a Vietnamese syllable without tone marks: onset, vowel
// cluster, final. Bare abbreviations (csts, tns, pm, wc, kdhitc) do not fit.
const VIETNAMESE_SYLLABLE = /^(ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdghklmnprstvx])?(uy[aeê]?|[aeiouy]{1,3})(ng|nh|ch|[cmnpt])?$/

export function foldName(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLocaleLowerCase('vi-VN')
}

function tokensOf(value) {
  return String(value ?? '').normalize('NFKC').split(/[\s/()+,;:*]+/).map(token => token.replace(/^[-.]+|[-.]+$/g, '')).filter(Boolean)
}

function isKnownToken(folded) {
  if (KNOWN_TOKENS.has(folded)) return true
  // "c’est" / "o'star" / "choco-pie": try the pieces too.
  const pieces = folded.split(/[’'-]/).filter(Boolean)
  return pieces.length > 1 && pieces.every(piece => KNOWN_TOKENS.has(piece) || VIETNAMESE_SYLLABLE.test(piece))
}

function signal(code, weight, detail) {
  return { code, weight, detail }
}

/**
 * Deterministic quality signals for one visible product name.
 * Returns { status, score, signals: [{code, weight, detail}] }.
 */
export function assessProductName(name) {
  const text = String(name ?? '').normalize('NFKC').trim()
  const signals = []
  if (!text) return { status: NAME_QUALITY.NEEDS_REVIEW, score: 10, signals: [signal('EMPTY', 10, '')] }

  if (/_/.test(text)) signals.push(signal('UNDERSCORE', 3, text.match(/\S*_\S*/)?.[0]))
  const dateCode = text.match(/(?:^|[\s_(-])(\d{1,2}\s?y\s?\d{2})(?=$|[\s_)-])/i)
  if (dateCode) signals.push(signal('SUPPLIER_DATE_CODE', 3, dateCode[1]))

  const folded = foldName(text)
  const packChain = folded.match(/\d+(?:[.,]\d+)?\s*[a-z]*\s*\/\s*\d+(?:[.,]\d+)?\s*[a-z]*(?:\s*\/\s*\d+[a-z]*)*/)
  if (packChain) signals.push(signal('PACK_NOTATION', 2, packChain[0]))
  const glued = folded.match(/\d+(?:[.,]\d+)?(?:gr|g|ml|kg)x\s*\d+\w*/)
  if (glued) signals.push(signal('PACK_NOTATION', 3, glued[0]))
  const pieces = folded.match(/(?:^|\s)(\d+)\s?p(?=$|[\s)_])/)
  if (pieces) signals.push(signal('PIECE_CODE', 2, `${pieces[1]}p`))
  const startsWithNumber = /^\d/.test(text)
  if (startsWithNumber) signals.push(signal('STARTS_WITH_NUMBER', 2, text.split(/\s+/)[0]))

  let unknown = 0
  let shouting = 0
  let unaccented = 0
  let flavor = 0
  for (const token of tokensOf(text)) {
    const plain = token.replace(/[^\p{L}\p{N}’'-]/gu, '')
    if (!plain) continue
    const foldedToken = foldName(plain)
    const hasDigit = /\d/.test(plain)
    const hasLetter = /\p{L}/u.test(plain)
    if (hasDigit && hasLetter) {
      // Sizes (500g, 1,5L, 24x, 2in1) are fine; mixed codes (S001K30, 5Y26) are not.
      if (/^(?:x\d+|\d+(?:[.,]\d+)?(?:g|gr|kg|ml|l|lit|cm|m|mm|x|p|c|v|in1|days)?)$/i.test(plain) || isKnownToken(foldedToken)) continue
      if (/^\d+(?:[.,]\d+)?[a-z]+\d*$/i.test(plain) && /x\d/i.test(plain)) continue // 10x6g style handled above
      unknown += 1
      if (unknown <= 2) signals.push(signal('ALNUM_CODE', 2, plain))
      continue
    }
    if (!hasLetter) continue
    if (UNTRANSLATED_FLAVORS.has(foldedToken)) {
      flavor += 1
      if (flavor === 1) signals.push(signal('UNTRANSLATED_VARIANT', 2, plain))
      continue
    }
    if (UNACCENTED_WORDS.has(plain.toLocaleLowerCase('vi-VN'))) {
      unaccented += 1
      continue
    }
    if (isKnownToken(foldedToken)) continue
    if (/^[\p{L}]+$/u.test(plain) && VIETNAMESE_SYLLABLE.test(foldedToken)) {
      // Real syllable; flag only shouted supplier casing like "THANH" or "GOLD".
      if (plain.length >= 3 && plain === plain.toLocaleUpperCase('vi-VN') && /\p{Lu}{3}/u.test(plain)) shouting += 1
      continue
    }
    unknown += 1
    if (unknown <= 2) signals.push(signal('UNKNOWN_ABBREVIATION', 2, plain))
  }
  if (unaccented >= 1) signals.push(signal('MISSING_DIACRITICS', 2, `${unaccented} từ không dấu`))
  if (shouting >= 2) signals.push(signal('SUPPLIER_CASING', 1, `${shouting} từ viết hoa`))

  const foldedPadded = ` ${folded.replace(/[^a-z0-9]+/g, ' ')} `
  const hasType = PRODUCT_TYPE_WORDS.some(word => foldedPadded.includes(` ${word} `))
  if (!hasType && !startsWithNumber) signals.push(signal('MISSING_PRODUCT_TYPE', 1, ''))

  const score = signals.reduce((sum, item) => sum + item.weight, 0)
  const status = score >= NEEDS_REVIEW_SCORE ? NAME_QUALITY.NEEDS_REVIEW : score > 0 ? NAME_QUALITY.MINOR : NAME_QUALITY.CLEAN
  return { status, score, signals }
}

export function needsNameReview(name) {
  return assessProductName(name).status === NAME_QUALITY.NEEDS_REVIEW
}

// ── OCR display-name candidates ──────────────────────────────────────────────

export const NAME_CANDIDATE_STATUS = Object.freeze({
  SUPPORTED: 'SUPPORTED',
  UNCERTAIN: 'UNCERTAIN',
})

export const DISPLAY_NAME_MAX_LENGTH = 120

function numbersOf(value) {
  const out = []
  for (const match of String(value ?? '').matchAll(/\d+(?:[.,]\d+)?/g)) {
    const number = Number(match[0].replace(',', '.'))
    if (Number.isFinite(number)) out.push(number)
  }
  return out
}

/**
 * Decide whether an AI display-name candidate may be saved without a person
 * looking at it. Conservative on purpose: anything doubtful is not saved and
 * the product keeps showing its original name (and is flagged for review).
 *
 * Rules: the model said SUPPORTED; the candidate is a normal-length name; it
 * no longer looks like a supplier code; and every number in it (sizes, pack
 * counts) also appears in the original description, so no size or quantity
 * is invented. 23,5g ↔ 23.5g and 12 ↔ 12P/012 count as the same number.
 */
export function validateDisplayNameCandidate(sourceDescription, candidate, status = NAME_CANDIDATE_STATUS.SUPPORTED) {
  const reasons = []
  const name = String(candidate ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ')
  if (!name) return { accepted: false, name: null, reasons: ['EMPTY'] }
  if (String(status || '').toUpperCase() !== NAME_CANDIDATE_STATUS.SUPPORTED) reasons.push('NOT_SUPPORTED')
  if (name.length < 4 || name.length > DISPLAY_NAME_MAX_LENGTH) reasons.push('LENGTH')
  if (foldName(name) === foldName(sourceDescription)) reasons.push('SAME_AS_SOURCE')
  const quality = assessProductName(name)
  if (quality.status === NAME_QUALITY.NEEDS_REVIEW) reasons.push('STILL_UNCLEAR')
  const sourceNumbers = numbersOf(sourceDescription)
  const invented = numbersOf(name).filter(number => !sourceNumbers.some(source => Math.abs(source - number) < 1e-9))
  if (invented.length) reasons.push(`INVENTED_NUMBER:${invented.join(',')}`)
  return { accepted: reasons.length === 0, name, reasons, quality }
}
