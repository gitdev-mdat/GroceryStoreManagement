const DRAFT_KEY = 'haikieu.quick-checkout.draft.v1'
const PREVIEW_DRAFT_KEY = 'haikieu.quick-checkout.preview-draft.v1'

export function getCheckoutDraftStorageKey(userId, { preview = false } = {}) {
  if (preview) return PREVIEW_DRAFT_KEY
  if (typeof userId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    return null
  }
  return `${DRAFT_KEY}:${userId.toLowerCase()}`
}
