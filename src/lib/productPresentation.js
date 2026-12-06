// A grouped price-book card may carry fallback_display_name: the friendly name
// of another record of the same verified group, used only while the card's own
// record has none (the editor still writes to the card's own record).
export function getProductDisplayName(product) {
  const displayName = String(product?.display_name ?? '').trim()
  return displayName || String(product?.fallback_display_name ?? '').trim() || String(product?.product_name ?? '').trim()
}

export function normalizeProductDisplayName(value) {
  return String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ')
}

export function isMissingDisplayNameColumnError(error) {
  const code = String(error?.code ?? '').toUpperCase()
  const message = [error?.message, error?.details, error?.hint].filter(Boolean).join(' ')
  return (code === '42703' || code === 'PGRST204') && /display_name/i.test(message)
}

// Keep the presentation editor's write payload limited to this one column.
export function buildDisplayNameUpdate(value) {
  return { display_name: normalizeProductDisplayName(value) || null }
}

function nameKey(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase('vi-VN')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
}

export function hasCustomDisplayName(product) {
  const displayName = normalizeProductDisplayName(product?.display_name)
  return Boolean(displayName) && displayName !== normalizeProductDisplayName(product?.product_name)
}

// Save payload for the routine name editor. Writes only display_name; a name
// equal to the original (or blank) is stored as NULL so the screen keeps
// following product_name instead of holding a stale copy of it.
export function buildDisplayNameEdit(value, product) {
  const next = normalizeProductDisplayName(value)
  if (!next || next === normalizeProductDisplayName(product?.product_name)) return { display_name: null }
  return { display_name: next }
}

export function isDisplayNameEditUnchanged(value, product) {
  const next = buildDisplayNameEdit(value, product).display_name
  const current = hasCustomDisplayName(product) ? normalizeProductDisplayName(product.display_name) : null
  return next === current
}

// Products that would look identical on a card: same visible name and same
// selling unit. Their cards show the original name so they stay distinguishable.
export function findAmbiguousDisplayIds(products = []) {
  const groups = new Map()
  for (const product of products) {
    if (!product?.id) continue
    const key = `${nameKey(getProductDisplayName(product))}|${nameKey(product.unit)}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(product.id)
  }
  const ids = new Set()
  for (const group of groups.values()) if (group.length > 1) group.forEach(id => ids.add(id))
  return ids
}

export function compareProductsByDisplayName(a, b) {
  return getProductDisplayName(a).localeCompare(getProductDisplayName(b), 'vi', { sensitivity: 'base', numeric: true })
    || String(a?.unit ?? '').localeCompare(String(b?.unit ?? ''), 'vi')
    || String(a?.id ?? '').localeCompare(String(b?.id ?? ''))
}
