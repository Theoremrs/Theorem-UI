// SOURCING: @tanstack/react-query useMutation over lib/theorem/memory decideBelief; coss Input and ui Button as the other CRM forms use them
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { decideBelief } from '@/lib/theorem/memory'
import type { BeliefAssessmentView, BeliefDecideRequest } from '@/lib/theorem/memory'
import { describeDecisionError, describeDraftsAffected } from './belief-model'
import { crmKeys } from './queries'

/**
 * Says what is wrong with the belief: it was never right (a correction of the
 * past), or it was right until a date (a change on that day). Both go with the
 * revision the person was looking at, so a belief that moved meanwhile refuses.
 */
export function BeliefDecisionForm({
  assessment,
}: {
  assessment: BeliefAssessmentView
}) {
  const queryClient = useQueryClient()
  const [value, setValue] = useState('')
  const [changedOn, setChangedOn] = useState('')
  const decide = useMutation({
    mutationFn: (request: BeliefDecideRequest) =>
      decideBelief(assessment.issueKey, {
        ...request,
        newValue: value.trim(),
        expectedRevision: assessment.revision,
      }),
    onSuccess: () => {
      const recordId = assessment.crmFieldRef?.recordId ?? assessment.subjectId
      void queryClient.invalidateQueries({ queryKey: ['theorem', 'memory'] })
      void queryClient.invalidateQueries({ queryKey: crmKeys.record(recordId) })
      void queryClient.invalidateQueries({ queryKey: crmKeys.changes(recordId) })
    },
  })
  const ready = value.trim() !== '' && !decide.isPending
  return (
    <div className="flex flex-col gap-2 border-t border-separator pt-2.5">
      <div className="flex flex-wrap items-end gap-2">
        <Input
          size="sm"
          aria-label="New value"
          placeholder="New value"
          className="min-w-44 flex-1"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button
          size="xs"
          disabled={!ready}
          onClick={() =>
            decide.mutate({ action: 'edit', effectiveMode: 'correction' })
          }
        >
          Correct it
        </Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Input
          size="sm"
          type="date"
          aria-label="Changed on"
          className="w-40"
          value={changedOn}
          onChange={(e) => setChangedOn(e.target.value)}
        />
        <Button
          size="xs"
          variant="outline"
          disabled={!ready || !changedOn}
          onClick={() =>
            decide.mutate({
              action: 'changed_on',
              effectiveMode: 'rescheduled',
              effectiveFrom: changedOn,
            })
          }
        >
          It changed on
        </Button>
      </div>
      {decide.error && (
        <p role="alert" className="text-error-ink">
          {describeDecisionError(decide.error)}
        </p>
      )}
      {decide.data && (
        <p role="status" className="text-ink-muted">
          {describeDraftsAffected(decide.data.staleDraftIds.length)}
        </p>
      )}
    </div>
  )
}
