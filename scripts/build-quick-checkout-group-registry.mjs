// Prints the SQL VALUES list for public.quick_checkout_product_groups from
// src/data/verifiedProductGroups.js. tests/quickCheckoutMigration.test.js
// checks that the migration carries exactly this list.
//   node scripts/build-quick-checkout-group-registry.mjs
import { VERIFIED_PRODUCT_GROUPS } from '../src/data/verifiedProductGroups.js'

export function groupRegistryRows(groups = VERIFIED_PRODUCT_GROUPS) {
  const rows = []
  const seen = new Set()
  for (const group of groups) {
    const ids = group.productIds || []
    for (const id of ids) {
      if (seen.has(id)) throw new Error('Product in two verified groups: ' + id)
      seen.add(id)
      rows.push([id, ids[0]])
    }
  }
  return rows
}

export function groupRegistryValuesSql(groups = VERIFIED_PRODUCT_GROUPS) {
  return groupRegistryRows(groups)
    .map(([id, key]) => "  ('" + id + "'::uuid, '" + key + "'::uuid)")
    .join(',\n')
}

if (import.meta.url === 'file://' + process.argv[1]) {
  console.log(groupRegistryValuesSql())
}
