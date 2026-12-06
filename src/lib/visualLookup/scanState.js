// What a finished recognition means for the scanner frame and feedback.
//   processing          request running: the scan sweep is shown
//   success             every package in the photo has exactly one match
//   needs_confirmation  several compatible products: a choice, never a success
//   not_found           nothing compatible (or no package read)
//   failed              the request failed
export function scanOutcome(phase, groups = []) {
  if (phase === 'error') return 'failed'
  if (phase !== 'result') return phase
  if (!groups.length || groups.every(group => group.outcome === 'NOT_FOUND')) return 'not_found'
  if (groups.every(group => group.outcome === 'MATCH')) return 'success'
  return 'needs_confirmation'
}
