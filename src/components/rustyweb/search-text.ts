import type { SearchScope } from '@/lib/theorem/rustyweb'

export const scopeNames: Record<SearchScope, string> = {
  saved: 'Saved sources',
  web: 'Web',
  both: 'Both',
}

export function issueText(code: string, scope: SearchScope): string {
  switch (code) {
    case 'no_provider':
    case 'all_providers_failed':
      return 'Web search is unavailable. Try again or choose Saved sources.'
    case 'index_missing':
      return 'Saved sources are unavailable. Try Web or check your saved sources.'
    case 'index_pending':
      return 'Saved sources are still being indexed. Try again in a moment.'
    case 'index_build_failed':
      return 'Saved sources could not be searched. Try again.'
    case 'nothing_to_search':
    case 'scope_unavailable':
      if (scope === 'web')
        return 'Web search is unavailable. Try Saved sources.'
      if (scope === 'saved') return 'Saved sources are unavailable. Try Web.'
      return 'Both scopes are unavailable together. Choose one scope and check its sources.'
    case 'authority_changed':
    case 'session_changed':
    case 'search_credential_expired':
    case 'http_401':
    case 'http_403':
    case 'provider_not_allowed':
      return 'Search access changed. Check your sign-in and try again.'
    case 'source_expired':
      return 'Access to a source expired. Start a new search to see what is available now.'
    case 'refresh_plan_required':
      return 'This server needs a new search plan. Select Search to run this query again.'
    case 'plan_changed':
      return 'Search sources changed before the search started. Try again.'
    case 'search_run_not_found':
      return 'These results are no longer available. Start a new search.'
    case 'cancelled':
      return 'Search stopped.'
    case 'deadline':
      return 'Search timed out. Try a narrower query or try again.'
    case 'http_404':
    case 'http_405':
    case 'unsupported_schema':
    case 'operation_not_supported':
      return 'Search is unavailable on this server.'
    default:
      return 'Could not reach search. Check your connection and try again.'
  }
}

export function resultStatus(
  reason: string,
  scope: SearchScope,
  count: number,
) {
  if (reason === 'partial')
    return count
      ? 'Some sources could not be searched.'
      : 'No verified matches yet. Some sources could not be searched.'
  if (reason === 'matched' && count) return ''
  if (reason === 'complete_empty' && !count)
    return scope === 'saved'
      ? 'No matches in saved sources. Try another query.'
      : 'No matches from the sources searched. Try another query.'
  if (reason === 'no_provider') return issueText(reason, scope)
  return count ? '' : 'No verified matches yet.'
}

export function replayIssue(code: string) {
  switch (code) {
    case 'replay_unavailable':
    case 'search_run_not_found':
      return 'The saved basis for this action is no longer available.'
    case 'invalid_portable_preference':
    case 'non_portable_preference':
      return 'This preference cannot be shared as a portable method.'
    case 'invalid_teaching_selection':
    case 'teaching_selection_unavailable':
      return 'Choose different available results for the examples and the tests.'
    case 'evidence_invalid':
    case 'evidence_unavailable':
      return 'The original passage could not be verified.'
    case 'operation_not_supported':
      return 'This action is unavailable on the search server.'
    default:
      return 'Could not complete this action. Try again.'
  }
}
