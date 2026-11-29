export function getProductDisplayName(product) {
  const displayName = String(product?.display_name ?? '').trim()
  return displayName || String(product?.product_name ?? '').trim()
}

export function normalizeProductDisplayName(value) {
  return String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ')
}

// Keep the presentation editor's write payload limited to this one column.
export function buildDisplayNameUpdate(value) {
  return { display_name: normalizeProductDisplayName(value) || null }
}
