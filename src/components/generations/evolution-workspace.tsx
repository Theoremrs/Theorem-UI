// SOURCING: React + native /api/generations/v1/* contracts (HG-TR14, HG-A33, HG-A34)
import * as React from 'react'
import type {
  CandidateComparisonSummary,
  DataLocality,
  EvolutionPurpose,
  ExperienceEligibilitySummary,
  ExperienceRecord,
  ExperimentAuthorizationInput,
  HarnessIdentity,
} from '@/lib/theorem/harness-generations'

export type EvolutionWorkspaceProps = {
  identity: HarnessIdentity
  experiences: readonly ExperienceRecord[]
  summary: ExperienceEligibilitySummary
  candidates: readonly CandidateComparisonSummary[]
  defaultConsentGrantId: string
  defaultModelBindingKey: string
  onToggleEvolution: (enabled: boolean) => void
  onAuthorizeExperiment: (input: ExperimentAuthorizationInput) => void
  onRejectCandidate: (candidateDigest: string, reason: string) => void
  onAdoptCandidate: (candidateDigest: string) => void
  onDeclineAll: () => void
  onRestoreGeneration?: (ordinal: number) => void
}

function outcomeLabel(rec: ExperienceRecord): string {
  switch (rec.outcome.kind) {
    case 'success':
      return 'Success'
    case 'user_corrected':
      return `User corrected: ${rec.outcome.correction_summary}`
    case 'failed':
      return `Failed: ${rec.outcome.failure_summary}`
    case 'unresolved':
      return 'Unknown (unresolved)'
    case 'unevaluable':
      return 'Unknown (unevaluable)'
  }
}

/**
 * Calm, opt-in Evolution Workspace (HG-TR14, HG-A33, HG-A34).
 *
 * - Default OFF; turning off preserves all ordinary history and work.
 * - Preserves unresolved/unevaluable outcomes honestly as Unknown (zero XP/streaks/gamification).
 * - Requires explicit goal, locality, budget, and authorization click before creating any job.
 * - Adoption requires qualified receipt; inconclusive/regressive candidates cannot be adopted.
 */
export function EvolutionWorkspace({
  identity,
  experiences,
  summary,
  candidates,
  defaultConsentGrantId,
  defaultModelBindingKey,
  onToggleEvolution,
  onAuthorizeExperiment,
  onRejectCandidate,
  onAdoptCandidate,
  onDeclineAll,
  onRestoreGeneration,
}: EvolutionWorkspaceProps) {
  const [selectedIds, setSelectedIds] = React.useState<string[]>(() =>
    summary.eligible_experience_ids.slice(),
  )
  const [goalDescription, setGoalDescription] = React.useState(
    'Reduce context bloat while preserving tool-call integrity',
  )
  const [constraintsText, setConstraintsText] = React.useState(
    'Preserve safety policy; no broadened capabilities',
  )
  const [purpose, setPurpose] = React.useState<EvolutionPurpose>(
    'local_candidate_discovery',
  )
  const [locality, setLocality] = React.useState<DataLocality>('local_only')
  const [budget, setBudget] = React.useState('2.5')
  const [draftOpen, setDraftOpen] = React.useState(false)

  const toggleExperience = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const handleAuthorize = () => {
    const parsedBudget = Number(budget)
    if (!Number.isFinite(parsedBudget) || parsedBudget <= 0) return
    onAuthorizeExperiment({
      experiment_id: `exp-${identity.harness_id}-${Date.now()}`,
      objective_id: `obj-${identity.harness_id}-${Date.now()}`,
      goal_description: goalDescription.trim(),
      constraints: constraintsText
        .split(';')
        .map((c) => c.trim())
        .filter(Boolean),
      permitted_component_roles: ['context'],
      selected_experience_ids: selectedIds,
      consent_grant_id: defaultConsentGrantId,
      requested_purpose: purpose,
      requested_locality: locality,
      max_budget_units: parsedBudget,
      target_model_binding_key: defaultModelBindingKey,
      task_family: 'coding',
      evaluator_pin: 'theorem-eval/v1',
      optimizer_pin:
        purpose === 'hosted_structural_optimization'
          ? 'openevolve==0.4.1'
          : 'local-discovery/v1',
    })
    setDraftOpen(false)
  }

  return (
    <div data-testid="evolution-workspace" className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
        <div>
          <h1 className="text-base font-semibold">Harness Evolution</h1>
          <p className="text-xs text-muted-foreground">
            Personal Generation {identity.current_generation_ordinal} · Theorem
            Release {identity.current_platform_release} · Cohort{' '}
            {identity.genesis_cohort.cohort_id}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="toggle-evolution"
            onClick={() => onToggleEvolution(!identity.evolution_enabled)}
            className="rounded-md border px-3 py-1.5 text-xs font-medium"
          >
            {identity.evolution_enabled
              ? 'Pause Personal Evolution (Keep Work)'
              : 'Enable Personal Evolution'}
          </button>
          {onRestoreGeneration && identity.current_generation_ordinal > 1 ? (
            <button
              type="button"
              data-testid="restore-previous"
              onClick={() =>
                onRestoreGeneration(identity.current_generation_ordinal - 1)
              }
              className="rounded-md border px-3 py-1.5 text-xs font-medium"
            >
              Restore Gen {identity.current_generation_ordinal - 1}
            </button>
          ) : null}
        </div>
      </header>

      <section aria-label="Eligible Experiences" className="rounded-xl border p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">Retained Experiences</h2>
            <p className="text-xs text-muted-foreground" data-testid="experience-summary">
              {summary.total_retained_records} record(s) across{' '}
              {summary.distinct_causal_lineages} distinct causal lineage(s) ·{' '}
              {summary.unknown_outcome_lineages} unknown ·{' '}
              {summary.opted_out_records} opted out
            </p>
          </div>
          <button
            type="button"
            data-testid="open-experiment-draft"
            disabled={!identity.evolution_enabled}
            onClick={() => setDraftOpen(true)}
            className="rounded-md border px-3 py-1.5 text-xs font-medium disabled:opacity-50"
          >
            Choose Evolutionary Direction
          </button>
        </div>

        <ul className="space-y-2 text-xs">
          {experiences.map((exp) => {
            const eligible =
              !exp.learning_opted_out &&
              summary.eligible_experience_ids.includes(exp.experience_id)
            return (
              <li
                key={exp.experience_id}
                data-testid={`experience-${exp.experience_id}`}
                className="flex items-center justify-between rounded-lg border px-3 py-2"
              >
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={!eligible || !identity.evolution_enabled}
                    checked={selectedIds.includes(exp.experience_id)}
                    onChange={() => toggleExperience(exp.experience_id)}
                  />
                  <span className="font-mono">{exp.experience_id}</span>
                  <span>{outcomeLabel(exp)}</span>
                  {exp.learning_opted_out ? (
                    <span className="rounded border px-1.5 py-0.5 text-[10px]">
                      learning_opt_out
                    </span>
                  ) : null}
                </label>
                <span className="font-mono text-muted-foreground">
                  Gen {exp.effective_generation_ordinal} · {exp.model_binding_key}
                </span>
              </li>
            )
          })}
        </ul>

        {draftOpen ? (
          <div
            data-testid="experiment-authoring-panel"
            className="mt-4 space-y-3 rounded-lg border bg-muted/20 p-4 text-xs"
          >
            <h3 className="font-semibold">Authorize Scoped Experiment</h3>
            <label className="block space-y-1">
              <span>Objective</span>
              <input
                type="text"
                data-testid="objective-input"
                value={goalDescription}
                onChange={(e) => setGoalDescription(e.target.value)}
                className="w-full rounded border px-2 py-1"
              />
            </label>
            <label className="block space-y-1">
              <span>Constraints (semicolon-separated)</span>
              <input
                type="text"
                data-testid="constraints-input"
                value={constraintsText}
                onChange={(e) => setConstraintsText(e.target.value)}
                className="w-full rounded border px-2 py-1"
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
                <span>Purpose</span>
                <select
                  data-testid="purpose-select"
                  value={purpose}
                  onChange={(e) =>
                    setPurpose(e.target.value as EvolutionPurpose)
                  }
                  className="w-full rounded border px-2 py-1"
                >
                  <option value="local_candidate_discovery">
                    Local Candidate Discovery
                  </option>
                  <option value="hosted_structural_optimization">
                    Hosted Structural Optimization
                  </option>
                  <option value="semantic_prompt_optimization">
                    Semantic Prompt Optimization
                  </option>
                </select>
              </label>
              <label className="block space-y-1">
                <span>Data Locality</span>
                <select
                  data-testid="locality-select"
                  value={locality}
                  onChange={(e) => setLocality(e.target.value as DataLocality)}
                  className="w-full rounded border px-2 py-1"
                >
                  <option value="local_only">Local Only</option>
                  <option value="hosted_control_plane">
                    Hosted Control Plane
                  </option>
                  <option value="external_gpu_worker">
                    External GPU Worker
                  </option>
                </select>
              </label>
              <label className="block space-y-1">
                <span>Budget Cap (units)</span>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  data-testid="budget-input"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  className="w-full rounded border px-2 py-1"
                />
              </label>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                data-testid="cancel-experiment-draft"
                onClick={() => setDraftOpen(false)}
                className="rounded border px-3 py-1"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="authorize-experiment-submit"
                onClick={handleAuthorize}
                className="rounded bg-primary px-3 py-1 text-primary-foreground"
              >
                Authorize Experiment
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section aria-label="Candidate Comparisons" className="rounded-xl border p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Candidate Comparisons</h2>
          <button
            type="button"
            data-testid="decline-all-candidates"
            onClick={onDeclineAll}
            className="rounded border px-2.5 py-1 text-xs"
          >
            Decline All &amp; Keep Current Gen
          </button>
        </div>

        <ul className="space-y-3 text-xs">
          {candidates.map((cand) => {
            const isQualified =
              cand.qualification.status === 'qualified' &&
              cand.selection_state.status === 'selectable'
            return (
              <li
                key={cand.candidate_digest}
                data-testid={`candidate-${cand.candidate_digest}`}
                className="rounded-lg border p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-semibold">
                      {cand.candidate_digest}
                    </span>
                    <span
                      data-testid={`verdict-${cand.candidate_digest}`}
                      className="ml-2 rounded border px-1.5 py-0.5 uppercase"
                    >
                      {cand.qualification.status}
                    </span>
                    {cand.model_binding_key ? (
                      <span className="ml-2 text-muted-foreground">
                        Scope: {cand.model_binding_key}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid={`reject-${cand.candidate_digest}`}
                      disabled={cand.selection_state.status !== 'selectable'}
                      onClick={() =>
                        onRejectCandidate(
                          cand.candidate_digest,
                          cand.qualification.status === 'inconclusive'
                            ? cand.qualification.reason
                            : 'declined by user',
                        )
                      }
                      className="rounded border px-2.5 py-1 disabled:opacity-50"
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      data-testid={`adopt-${cand.candidate_digest}`}
                      disabled={!isQualified}
                      onClick={() => onAdoptCandidate(cand.candidate_digest)}
                      className="rounded bg-primary px-2.5 py-1 text-primary-foreground disabled:opacity-40"
                    >
                      Adopt Qualified Candidate
                    </button>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-4 font-mono text-[11px] text-muted-foreground">
                  {typeof cand.paired_delta_mean === 'number' ? (
                    <span>
                      Paired delta: {(cand.paired_delta_mean * 100).toFixed(1)}%
                    </span>
                  ) : null}
                  {typeof cand.posterior_superiority_prob === 'number' ? (
                    <span>
                      P(better):{' '}
                      {(cand.posterior_superiority_prob * 100).toFixed(1)}%
                    </span>
                  ) : null}
                  {cand.candidate_ci95 ? (
                    <span>
                      95% CI: [{cand.candidate_ci95[0].toFixed(2)},{' '}
                      {cand.candidate_ci95[1].toFixed(2)}]
                    </span>
                  ) : null}
                  {typeof cand.inconclusive_pairs === 'number' &&
                  cand.inconclusive_pairs > 0 ? (
                    <span>Inconclusive pairs: {cand.inconclusive_pairs}</span>
                  ) : null}
                  {cand.hard_gate_failures &&
                  cand.hard_gate_failures.length > 0 ? (
                    <span>
                      Hard gates failed: {cand.hard_gate_failures.join(', ')}
                    </span>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}
