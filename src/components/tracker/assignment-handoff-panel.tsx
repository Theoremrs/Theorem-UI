// Continuing assignment & handoff panel (SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0
// W-09, W-10, W-12; CAN-049, AC-31).
//
// Keeps spec approval, readiness, implementer claims, independent conformance
// assessment, human feature acceptance, fresh attempts (new run_id &
// continuation_id), and same-run durable resumes (preserving settled effect ids)
// strictly distinct.
import { useState } from 'react'
import type { TrackerCallerRole } from './tracker-surface'

export type AssignmentAttemptSummary = {
  attemptId: string
  runId: string
  continuationId: string
  candidateRevision: string
  status: 'running' | 'parked' | 'completed' | 'superseded'
  activationCount: number
  settledEffectIds: string[]
  handoffPacketId?: string
}

export type AssignmentHandoffSummary = {
  assignmentId: string
  featureId: string
  featureTitle: string
  specRevision: string
  rubricRevision: number
  readyForReview: boolean
  handoffPacket?: {
    packetId: string
    priorCandidateRevision?: string
    unresolvedGaps: string[]
    priorDecisions: string[]
  }
  attempts: AssignmentAttemptSummary[]
}

export type AssignmentHandoffPanelProps = {
  assignment: AssignmentHandoffSummary
  callerRole: TrackerCallerRole
  onSubmitClaim: (summary: string) => void
  onMarkReadyForReview: () => void
  onStartFreshAttempt: (candidateRevision: string, handoffPacketId?: string) => void
  onResumeSameRun: (attemptId: string) => void
  onRecordConformanceReview?: (percent: number, rationale: string) => void
  onRecordAcceptanceDecision?: (percent: number, rationale: string) => void
}

export function AssignmentHandoffPanel({
  assignment,
  callerRole,
  onSubmitClaim,
  onMarkReadyForReview,
  onStartFreshAttempt,
  onResumeSameRun,
  onRecordConformanceReview,
  onRecordAcceptanceDecision,
}: AssignmentHandoffPanelProps) {
  const [claimText, setClaimText] = useState('')
  const [nextRevision, setNextRevision] = useState('')
  const [reviewPercent, setReviewPercent] = useState(100)
  const [reviewRationale, setReviewRationale] = useState('')

  const isImplementer = callerRole === 'implementer'
  const canAssessConformance = callerRole === 'conformance_assessor'
  const canAssessAcceptance = callerRole === 'acceptance_assessor'

  return (
    <section
      aria-label={`Assignment handoffs for ${assignment.featureTitle}`}
      data-slot="assignment-handoff-panel"
      data-assignment-id={assignment.assignmentId}
      className="space-y-4 rounded-lg border border-border p-4 text-xs"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{assignment.featureTitle}</h3>
          <p className="text-[11px] opacity-75">
            Assignment <code>{assignment.assignmentId}</code> · Spec{' '}
            <code>{assignment.specRevision}</code> · Rubric v{assignment.rubricRevision} · Ready:{' '}
            <strong>{assignment.readyForReview ? 'Yes' : 'No'}</strong>
          </p>
        </div>
        <button
          type="button"
          onClick={onMarkReadyForReview}
          className="rounded bg-muted px-2.5 py-1 font-medium hover:bg-hover"
        >
          Mark ready for review
        </button>
      </header>

      {assignment.handoffPacket ? (
        <div
          className="space-y-1.5 border-t border-border pt-3"
          data-slot="handoff-packet-card"
        >
          <div className="font-medium">
            Handoff packet <code>{assignment.handoffPacket.packetId}</code>
          </div>
          {assignment.handoffPacket.unresolvedGaps.length > 0 ? (
            <div>
              <span className="font-medium opacity-85">Unresolved gaps:</span>
              <ul className="list-disc pl-4 opacity-80">
                {assignment.handoffPacket.unresolvedGaps.map((gap) => (
                  <li key={gap}>{gap}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {assignment.handoffPacket.priorDecisions.length > 0 ? (
            <div>
              <span className="font-medium opacity-85">Prior decisions:</span>
              <ul className="list-disc pl-4 opacity-80">
                {assignment.handoffPacket.priorDecisions.map((dec) => (
                  <li key={dec}>{dec}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-2 border-t border-border pt-3" data-slot="attempt-list">
        <div className="font-medium">Attempts ({assignment.attempts.length})</div>
        <div className="divide-y divide-border">
          {assignment.attempts.map((attempt) => (
            <div
              key={attempt.attemptId}
              data-attempt-id={attempt.attemptId}
              className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
            >
              <div className="opacity-90">
                <span className="font-mono font-medium">{attempt.attemptId}</span> · run{' '}
                <code>{attempt.runId}</code> · continuation <code>{attempt.continuationId}</code> ·
                rev <code>{attempt.candidateRevision}</code> · activations: {attempt.activationCount}{' '}
                · settled effects: {attempt.settledEffectIds.length}
              </div>
              {attempt.status === 'parked' || attempt.status === 'running' ? (
                <button
                  type="button"
                  onClick={() => onResumeSameRun(attempt.attemptId)}
                  className="rounded bg-muted px-2 py-0.5 font-medium hover:bg-hover"
                >
                  Resume same run
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-4 border-t border-border pt-3 md:grid-cols-2">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!claimText.trim()) return
            onSubmitClaim(claimText.trim())
            setClaimText('')
          }}
          className="space-y-1.5"
        >
          <div className="font-medium">Implementer claim (never mutates official %)</div>
          <input
            type="text"
            aria-label="Implementer claim summary"
            value={claimText}
            onChange={(e) => setClaimText(e.target.value)}
            placeholder="Describe verified candidate changes"
            className="w-full rounded bg-muted/60 px-2.5 py-1.5 focus:outline-1 focus:outline-ring"
          />
          <button
            type="submit"
            className="rounded bg-muted px-2.5 py-1 font-medium hover:bg-hover"
          >
            Submit claim
          </button>
        </form>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!nextRevision.trim()) return
            onStartFreshAttempt(nextRevision.trim(), assignment.handoffPacket?.packetId)
            setNextRevision('')
          }}
          className="space-y-1.5"
        >
          <div className="font-medium">Fresh attempt (new run &amp; continuation)</div>
          <input
            type="text"
            aria-label="Next candidate revision"
            value={nextRevision}
            onChange={(e) => setNextRevision(e.target.value)}
            placeholder="Candidate revision SHA"
            className="w-full rounded bg-muted/60 px-2.5 py-1.5 focus:outline-1 focus:outline-ring"
          />
          <button
            type="submit"
            className="rounded bg-muted px-2.5 py-1 font-medium hover:bg-hover"
          >
            Start fresh attempt
          </button>
        </form>
      </div>

      <div className="border-t border-border pt-3" data-slot="official-review-controls">
        <div className="mb-1.5 font-medium">Official review &amp; acceptance (separated authority)</div>
        {isImplementer ? (
          <p className="text-[11px] opacity-75">
            Implementing principals cannot record official conformance or feature acceptance scores.
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="number"
              min={0}
              max={100}
              aria-label="Official score percent"
              value={reviewPercent}
              onChange={(e) => setReviewPercent(Number(e.target.value))}
              className="w-20 rounded bg-muted/60 px-2 py-1 focus:outline-1 focus:outline-ring"
            />
            <input
              type="text"
              aria-label="Official review rationale"
              value={reviewRationale}
              onChange={(e) => setReviewRationale(e.target.value)}
              placeholder="Evidence-backed rationale"
              className="flex-1 rounded bg-muted/60 px-2.5 py-1 focus:outline-1 focus:outline-ring"
            />
            {canAssessConformance && onRecordConformanceReview ? (
              <button
                type="button"
                onClick={() => onRecordConformanceReview(reviewPercent, reviewRationale)}
                className="rounded bg-muted px-2.5 py-1 font-medium hover:bg-hover"
              >
                Record conformance review
              </button>
            ) : null}
            {canAssessAcceptance && onRecordAcceptanceDecision ? (
              <button
                type="button"
                onClick={() => onRecordAcceptanceDecision(reviewPercent, reviewRationale)}
                className="rounded bg-muted px-2.5 py-1 font-medium hover:bg-hover"
              >
                Record human acceptance
              </button>
            ) : null}
          </div>
        )}
      </div>
    </section>
  )
}
