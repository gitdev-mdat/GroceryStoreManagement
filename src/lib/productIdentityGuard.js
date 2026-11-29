export const PRODUCT_IDENTITY_FIELDS = Object.freeze([
  'id', 'product_code', 'product_name', 'unit', 'status', 'group_key',
])

export function hasExactProductIdentity(product, expected) {
  if (!product || !expected) return false
  return PRODUCT_IDENTITY_FIELDS.every(field => (
    Object.hasOwn(expected, field) && (product[field] ?? null) === (expected[field] ?? null)
  ))
}

export function filterByExactProductIdentity(query, expected) {
  let filtered = query
  for (const field of PRODUCT_IDENTITY_FIELDS) {
    if (!Object.hasOwn(expected ?? {}, field)) {
      throw new Error(`Missing expected product identity field: ${field}`)
    }
    const value = expected[field] ?? null
    filtered = value == null ? filtered.is(field, null) : filtered.eq(field, value)
  }
  return filtered
}
