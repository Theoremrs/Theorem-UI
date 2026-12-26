// SOURCING: @tanstack/react-query over lib/theorem/memory queryBeliefs: one read per record says which fields hold a believed value
import { useQuery } from '@tanstack/react-query'
import { queryBeliefs } from '@/lib/theorem/memory'
import type { BeliefAssessmentView } from '@/lib/theorem/memory'
import { isNotServed } from '@/lib/theorem/passthrough'

export function useFieldBeliefs(recordId: string) {
  const query = useQuery({
    queryKey: ['theorem', 'memory', 'beliefs', recordId],
    queryFn: () => queryBeliefs({ recordId }),
    retry: false,
  })
  const byField = new Map<string, BeliefAssessmentView>()
  for (const belief of query.data?.beliefs ?? []) {
    const ref = belief.crmFieldRef
    if (ref?.recordId === recordId) byField.set(ref.field, belief)
  }
  return {
    byField,
    failed: Boolean(query.error) && !isNotServed(query.error),
  }
}
