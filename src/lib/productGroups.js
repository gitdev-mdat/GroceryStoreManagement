import { VERIFIED_PRODUCT_GROUPS } from '../data/verifiedProductGroups.js'
import { normalizeUnitKey } from './productResolver.js'

// Logical product groups: presentation only. Product rows, invoices and
// price_history keep their own product_id; nothing is merged in the database.
//
// resolveProductGroups(products) -> Map(productId -> { groupId, memberIds })
// A group is applied only to the members that are loaded in the same list
// (same status tab) AND share the selling unit of the group's first loaded
// member. A member whose unit was later edited to something else falls out of
// the group and shows as its own card, so incompatible units are never
// compared. Groups with fewer than two loaded members are ignored.
export function resolveProductGroups(products = [], groups = VERIFIED_PRODUCT_GROUPS) {
  const byId = new Map(products.filter(product => product?.id).map(product => [product.id, product]))
  const assignment = new Map()
  for (const group of groups) {
    const present = (group.productIds || []).filter(id => byId.has(id) && !assignment.has(id))
    if (present.length < 2) continue
    const unitKey = normalizeUnitKey(byId.get(present[0]).unit)
    const memberIds = present.filter(id => normalizeUnitKey(byId.get(id).unit) === unitKey)
    if (memberIds.length < 2) continue
    const entry = { groupId: memberIds[0], memberIds }
    for (const id of memberIds) assignment.set(id, entry)
  }
  return assignment
}

// Group id for one product (itself when it is not in a verified group).
// Stable: always a real product UUID, so Quick Checkout can key on it.
export function priceGroupIdOf(productId, assignment) {
  return assignment.get(productId)?.groupId || productId
}
