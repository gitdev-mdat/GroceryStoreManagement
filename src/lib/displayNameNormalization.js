import { normalizeProductDisplayName } from './productPresentation.js'
import { hasExactProductIdentity, PRODUCT_IDENTITY_FIELDS } from './productIdentityGuard.js'

export const DISPLAY_NAME_WRITE_ALLOWLIST = Object.freeze(['display_name'])
export const DISPLAY_NAME_BATCH_SIZE = 25
export const DISPLAY_NAME_IDENTITY_FIELDS = PRODUCT_IDENTITY_FIELDS

export function manifestIdentity(row = {}) {
  return {
    id: row.product_id ?? null,
    product_code: row.sku ?? null,
    product_name: row.original_product_name ?? null,
    unit: row.unit ?? null,
    status: row.product_status ?? null,
    group_key: row.group_key ?? null,
  }
}

export const hasSameDisplayNameIdentity = hasExactProductIdentity

function displayNameKey(value) {
  return normalizeProductDisplayName(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLocaleLowerCase('vi-VN')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function presentationKey(value) {
  return normalizeProductDisplayName(value)
    .toLocaleLowerCase('vi-VN')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

export function categorizeProduct(product = {}) {
  const name = displayNameKey(product.proposed_display_name || product.product_name || '')
  if (/\b(thuoc la|cigarette|marlboro|war horse|555|esse|jet|yett)\b/u.test(name) || /\b\d+\s*dieu\s*bao\b/u.test(name)) return 'Cigarettes'
  if (/\b(bang ve sinh|bvs|kotex|diana|hug|huggies|ta em be|ta quan|dau goi|goi xa|sua tam|kem danh rang|ban chai danh rang|my pham|nuoc hoa|son moi|lan khu mui|xmen|purite|maxcool|oliv)\b/u.test(name)) return 'Personal care'
  if (/\b(bot giat|nuoc giat|nuoc rua chen|nuoc tay|lau nha|giay ve sinh|giay rut|giay vuong|giay uot|khan uot|aba|comfort|downy|sunlight|net|vape|diet con trung|nhang muoi)\b/u.test(name)) return 'Household cleaning'
  if (/\b(kd bmt|kinh do banh|bmt|bbl|croissant|bong lan)\b/u.test(name)) return 'Snacks and confectionery'
  if (/\b(mi|mien|bun|pho|chao)\b/u.test(name) && !/\bbanh mi\b/u.test(name)) return 'Instant noodles'
  if (/\b(banh|keo|snack|hat dua|hat dieu|thach|oreo|afc|cosy|slide|o star|danisa|solite|goute|roma|dynamite|swing|kojiky|cris|candy|croissant|biscuit|cracker|banh quy|bong lan|chocolate|socola|jelly|rau cau)\b/u.test(name)) return 'Snacks and confectionery'
  if (/\b(nuoc mam|nuoc cham|nuoc tuong|tuong ot|tuong ca|tuong den|dau hao|dau an|dau thuc vat|dau dau nanh|dau gao lut|dau cook|dau huong duong|dau|gia vi|hat nem|bot ngot|xot|mayonnaise|sate|sa te|giam|muoi cham|muoi iot|muoi tinh|muoi ot)\b/u.test(name)) return 'Condiments'
  if (/\b(tra|bia|heineken|tiger|larue|cafe|ca phe|coffee|g7|coke|pepsi|coca cola|sprite|fanta|sanna|sanest|warrior|pocari|tang luc|nuoc yen|nuoc uong|nuoc ngot|nuoc suoi|nuoc cot dua|nuoc nha dam|nuoc rau cau|sanvinest|boncha|joco|nutriboost)\b/u.test(name)) return 'Beverages'
  if (/\b(sua|sua chua|yogurt|yaourt|milk|kem dac|creamer|phomai|pho mai|probi|ensure|varna|fami|nutimilk|nuvi|kun|growplus|sudd|sca|scu|sttt|topkids)\b/u.test(name)) return 'Milk and dairy'
  return 'Other grocery products'
}

function reviewRow(product, recommendation, status, reason) {
  return {
    product_id: product?.id ?? recommendation?.product_id ?? '',
    sku: product?.product_code ?? null,
    original_product_name: product?.product_name ?? recommendation?.expected_product_name ?? '',
    group_key: product?.group_key ?? null,
    existing_display_name: product?.display_name ?? null,
    unit: product?.unit ?? null,
    product_status: product?.status ?? null,
    proposed_display_name: normalizeProductDisplayName(recommendation?.proposed_display_name) || null,
    research_source: recommendation?.research_source ?? null,
    category: recommendation?.category || categorizeProduct(product || recommendation || {}),
    recommendation_method: recommendation?.method ?? (recommendation ? 'web_research' : null),
    confidence: recommendation?.confidence ?? 'LOW',
    reason: reason || recommendation?.reason || 'Chưa có đề xuất đã xác minh.',
    status,
    potential_conflict_product_ids: [],
    potential_duplicate_product_ids: [],
    potential_duplicate_identity: false,
  }
}

export function buildDisplayNameManifest(products = [], recommendations = []) {
  const productsById = new Map(products.filter(product => product?.id).map(product => [product.id, product]))
  const recommendationsById = new Map()
  const duplicateRecommendationIds = new Set()
  for (const recommendation of recommendations) {
    if (!recommendation?.product_id) continue
    if (recommendationsById.has(recommendation.product_id)) duplicateRecommendationIds.add(recommendation.product_id)
    recommendationsById.set(recommendation.product_id, recommendation)
  }

  const rows = products.map(product => {
    const recommendation = recommendationsById.get(product.id)
    const existing = String(product.display_name ?? '').trim()
    if (!recommendation) {
      return reviewRow(product, null, existing ? 'PRESERVE_EXISTING' : 'MANUAL_REVIEW', existing
        ? 'Giữ nguyên tên hiển thị đã có.'
        : 'Chưa có đề xuất đã xác minh; tiếp tục dùng product_name làm tên dự phòng.')
    }
    if (duplicateRecommendationIds.has(product.id)) {
      return reviewRow(product, recommendation, 'MANUAL_REVIEW', 'Có nhiều đề xuất cho cùng một product_id.')
    }
    if (recommendation.expected_product_name !== product.product_name) {
      return reviewRow(product, recommendation, 'SOURCE_NAME_MISMATCH', 'product_name đã khác với giá trị được dùng khi lập đề xuất.')
    }
    if (recommendation.decision === 'NON_PRODUCT') {
      return reviewRow(product, recommendation, 'NON_PRODUCT', recommendation.reason || 'Dòng kế toán, không phải hàng bán lẻ.')
    }
    if (recommendation.decision === 'KEEP') {
      return reviewRow(product, recommendation, existing ? 'PRESERVE_EXISTING' : 'CLEAN_EXISTING',
        existing ? 'Tên hiển thị đang có được giữ nguyên.' : (recommendation.reason || 'Tên hiện tại đã rõ; không cần ghi display_name.'))
    }

    const proposed = normalizeProductDisplayName(recommendation.proposed_display_name)
    const confidence = String(recommendation.confidence ?? '').toUpperCase()
    if (!proposed) return reviewRow(product, recommendation, 'MANUAL_REVIEW', recommendation.reason || 'Tên đề xuất đang trống.')
    if (proposed === String(product.product_name ?? '').trim()) {
      return reviewRow(product, recommendation, existing ? 'PRESERVE_EXISTING' : 'CLEAN_EXISTING',
        'Tên gốc đã đủ rõ; không cần ghi thêm tên hiển thị.')
    }
    if (existing && existing !== proposed) {
      return reviewRow(product, recommendation, 'PRESERVE_EXISTING', 'Tên hiển thị hiện có được giữ nguyên; cần duyệt trước khi thay thế.')
    }
    if (confidence !== 'HIGH') {
      return reviewRow(product, recommendation, 'MANUAL_REVIEW', 'Độ tin cậy chưa đủ để tự động áp dụng.')
    }
    if (existing === proposed) return reviewRow(product, recommendation, 'NO_CHANGE', 'Tên hiển thị hiện tại đã khớp đề xuất.')
    return reviewRow(product, recommendation, 'READY', recommendation.reason)
  })

  const identityIdsByKey = new Map()
  for (const product of products) {
    const nameKey = displayNameKey(product.product_name)
    const unitKey = displayNameKey(product.unit)
    if (!nameKey || !unitKey) continue
    const key = `${nameKey}|${unitKey}`
    if (!identityIdsByKey.has(key)) identityIdsByKey.set(key, [])
    identityIdsByKey.get(key).push(product.id)
  }
  const rowById = new Map(rows.map(row => [row.product_id, row]))
  for (const ids of identityIdsByKey.values()) {
    if (ids.length < 2) continue
    for (const id of ids) {
      const row = rowById.get(id)
      if (!row) continue
      row.potential_duplicate_product_ids = ids.filter(candidate => candidate !== id)
      row.potential_duplicate_identity = true
    }
  }

  // Repeated presentation labels are reported for inspection but never turn a
  // valid recommendation into a blocked write: display_name is not a key.
  const productsByName = new Map()
  for (const product of products) {
    for (const value of [product.product_name, product.display_name]) {
      const key = presentationKey(value)
      if (!key) continue
      if (!productsByName.has(key)) productsByName.set(key, new Set())
      productsByName.get(key).add(product.id)
    }
  }
  const proposalsByName = new Map()
  for (const row of rows) {
    const key = presentationKey(row.proposed_display_name)
    if (!key) continue
    if (!proposalsByName.has(key)) proposalsByName.set(key, [])
    proposalsByName.get(key).push(row)
  }
  for (const [key, proposals] of proposalsByName) {
    const repeatedIds = new Set(proposals.map(row => row.product_id))
    for (const ownerId of (productsByName.get(key) || [])) repeatedIds.add(ownerId)
    if (repeatedIds.size < 2) continue
    for (const row of proposals) {
      row.potential_conflict_product_ids = [...repeatedIds].filter(id => id !== row.product_id)
    }
  }

  for (const recommendation of recommendations) {
    if (recommendation?.product_id && !productsById.has(recommendation.product_id)) {
      rows.push(reviewRow(null, recommendation, 'PRODUCT_NOT_FOUND', 'Không tìm thấy product_id trong catalog hiện tại.'))
    }
  }
  return rows
}

export async function fetchAllCatalogProducts(client, pageSize = 1000) {
  const products = []
  let includeDisplayName = true
  let displayNameAvailable = true
  for (let from = 0; ; from += pageSize) {
    const fields = includeDisplayName
      ? 'id, product_code, product_name, display_name, unit, status, group_key'
      : 'id, product_code, product_name, unit, status, group_key'
    let { data, error } = await client
      .from('products')
      .select(fields)
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1)
    if (error && includeDisplayName && /display_name/i.test(error.message || '') && ['42703', 'PGRST204'].includes(error.code)) {
      includeDisplayName = false
      displayNameAvailable = false
      ;({ data, error } = await client
        .from('products')
        .select('id, product_code, product_name, unit, status, group_key')
        .order('id', { ascending: true })
        .range(from, from + pageSize - 1))
    }
    if (error) throw error
    const page = (data || []).map(product => displayNameAvailable ? product : { ...product, display_name: null })
    products.push(...page)
    if (page.length < pageSize) {
      Object.defineProperty(products, 'displayNameAvailable', { value: displayNameAvailable })
      return products
    }
  }
}
