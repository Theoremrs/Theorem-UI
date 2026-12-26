// SOURCING: Twenty's record side panel (title, label and value rows, then tabs), as ./side-panel draws it for the Index; the shared belief inspector (./belief-inspector); the review answers (./review-decisions); the ported Twenty Chip
import { useQuery } from '@tanstack/react-query'
import { Box, CircleDot, Layers, User } from 'lucide-react'
import { describeError } from '@/lib/theorem/client'
import { explainTarget } from '@/lib/theorem/memory'
import type { BeliefAssessmentView } from '@/lib/theorem/memory'
import { BeliefInspector, EpistemicStatusBadge } from './belief-inspector'
import { RecordLink } from './context-manifest-part'
import { ReviewAnswer, UndoBar } from './review-decisions'
import { useReviews } from './review-view'
import { FieldRows, SidePanel } from './side-panel'

/** A field key or predicate in words: `due_on` is "Due on". */
export const predicateWords = (predicate: string) => {
  const spaced = predicate.replaceAll('_', ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function About({ assessment }: { assessment: BeliefAssessmentView }) {
  const ref = assessment.crmFieldRef
  return (
    <FieldRows
      rows={[
        {
          label: 'Value',
          icon: Box,
          value: assessment.displayValue,
        },
        {
          label: 'Status',
          icon: CircleDot,
          value: (
            <EpistemicStatusBadge badge={assessment.epistemicBadge} />
          ),
        },
        ...(ref
          ? [
              {
                label: 'About',
                icon: User,
                value: (
                  <RecordLink
                    type={undefined}
                    typeName={ref.objectType}
                    recordId={ref.recordId}
                  >
                    {`Open ${ref.objectType.toLowerCase()}`}
                  </RecordLink>
                ),
              },
            ]
          : []),
        { label: 'Scope', icon: Layers, value: assessment.scope },
      ]}
    />
  )
}

export function BeliefPanel({
  issueKey,
  onClose,
  className,
}: {
  issueKey: string
  onClose: () => void
  className?: string
}) {
  const explained = useQuery({
    queryKey: ['theorem', 'memory', 'explain', issueKey],
    queryFn: () => explainTarget(issueKey),
    retry: false,
  })
  const question = useReviews().data?.find((item) => item.issueKey === issueKey)
  // The question carries the belief too, for when the explanation is not here yet.
  const assessment = explained.data?.issueKey
    ? explained.data
    : question?.currentAssessment
  const title = question?.prompt ?? (assessment && predicateWords(assessment.predicate))
  return (
    <SidePanel
      kind="Belief"
      label={title ? `Belief: ${title}` : 'Belief'}
      onClose={onClose}
      className={className}
    >
      {explained.error && !question ? (
        <p role="alert" className="px-4 py-4 text-[13px] text-error-ink">
          Could not load this belief: {describeError(explained.error)}
        </p>
      ) : !assessment ? (
        <p role="status" className="px-4 py-4 text-[13px] text-ink-muted">
          Loading belief provenance…
        </p>
      ) : (
        <>
          {explained.error && (
            <p role="alert" className="px-4 pt-3 text-xs text-error-ink">
              Could not load this belief: {describeError(explained.error)}
            </p>
          )}
          <div className="flex flex-col gap-3 px-4 pt-4 pb-3">
            <h2 className="text-base font-medium text-ink">{title}</h2>
            <About assessment={assessment} />
            {question && (
              <div className="flex flex-col gap-2 border-t border-separator pt-3">
                <p className="text-xs text-ink-muted">
                  {question.evidenceSummary} · Why now: {question.whyNow}
                </p>
                <ReviewAnswer key={question.currentAssessment.revision} item={question} />
              </div>
            )}
          </div>
          <UndoBar />
          <div className="border-t border-separator px-4 py-3">
            <BeliefInspector
              recordId={assessment.crmFieldRef?.recordId}
              field={assessment.crmFieldRef?.field}
              initialAssessment={assessment}
            />
          </div>
        </>
      )}
    </SidePanel>
  )
}
