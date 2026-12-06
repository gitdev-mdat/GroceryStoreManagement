// Display names during invoice import (CASE A–D of the naming policy).
//
// Identity is resolved first (productResolver); only then is a display name
// considered, and it never influences which product a line belongs to.
//
//   A  existing product that already shows a name      -> keep it, send nothing
//   B  existing product without a display name         -> send the validated
//      candidate; the database fills it only if still empty and not MANUAL
//   C  new product with a validated candidate           -> create it with that name
//   D  no validated candidate                           -> create/keep the source
//      name; the product shows in "Tên cần kiểm tra"; the invoice still saves
//
// A name typed by the operator in the invoice review wins over the OCR
// candidate and is stored as MANUAL (never overwritten automatically later).

import { PRODUCT_RESOLUTION } from './productResolver.js'
import { normalizeProductDisplayName } from './productPresentation.js'
import { NAME_CANDIDATE_STATUS, needsNameReview, validateDisplayNameCandidate } from './productNameQuality.js'

export const DISPLAY_NAME_SOURCE = Object.freeze({ AUTO: 'AUTO', CATALOG: 'CATALOG', MANUAL: 'MANUAL' })

export const NAME_PLAN = Object.freeze({
  KEEP_EXISTING: 'KEEP_EXISTING', // A (or C/B already protected by a person)
  FILL_MISSING: 'FILL_MISSING',   // B
  NEW_WITH_NAME: 'NEW_WITH_NAME', // C
  SOURCE_NAME: 'SOURCE_NAME',     // D
})

function sourceDescriptionOf(item = {}) {
  return String(item.source_description || item.item_name || item.ten_hang || '').trim()
}

// The operator's own entry in the invoice review: undefined = untouched.
function operatorName(item = {}) {
  if (item._display_name_edited !== true) return undefined
  return normalizeProductDisplayName(item._display_name)
}

/** The candidate that would be saved for this line, before identity is known. */
export function proposedDisplayName(item = {}) {
  const typed = operatorName(item)
  if (typed !== undefined) return typed ? { name: typed, source: DISPLAY_NAME_SOURCE.MANUAL } : null
  const verdict = validateDisplayNameCandidate(
    sourceDescriptionOf(item),
    item.display_name_candidate,
    item.name_status ?? NAME_CANDIDATE_STATUS.UNCERTAIN,
  )
  return verdict.accepted ? { name: verdict.name, source: DISPLAY_NAME_SOURCE.AUTO, reasons: [] } : null
}

function productHasName(product) {
  return Boolean(normalizeProductDisplayName(product?.display_name))
}

/**
 * Plan for one resolved invoice line. `product` is the full catalog row for a
 * MATCHED line (display_name and display_name_source when available).
 */
export function planDisplayName(item, resolution, product = null) {
  const proposal = proposedDisplayName(item)
  if (resolution?.status === PRODUCT_RESOLUTION.MATCHED) {
    if (productHasName(product) || product?.display_name_source === DISPLAY_NAME_SOURCE.MANUAL) {
      return { plan: NAME_PLAN.KEEP_EXISTING, name: null }
    }
    if (proposal) return { plan: NAME_PLAN.FILL_MISSING, name: proposal.name, source: proposal.source }
    return { plan: NAME_PLAN.SOURCE_NAME, name: null, needsReview: needsNameReview(product?.product_name || sourceDescriptionOf(item)) }
  }
  if (resolution?.status === PRODUCT_RESOLUTION.NEW_PRODUCT) {
    if (proposal) return { plan: NAME_PLAN.NEW_WITH_NAME, name: proposal.name, source: proposal.source }
    return { plan: NAME_PLAN.SOURCE_NAME, name: null, needsReview: needsNameReview(resolution.proposedProduct?.product_name || sourceDescriptionOf(item)) }
  }
  return { plan: NAME_PLAN.SOURCE_NAME, name: null, needsReview: needsNameReview(sourceDescriptionOf(item)) }
}
