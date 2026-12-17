// SOURCING: shared Base UI Dialog (components/ui/dialog), Button (components/ui/button), lib/theorem/automatic-runs (admitAutomaticRun, lintAutomaticContractDraft, useAutomaticContractDialog)
import { useEffect, useMemo, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  admitAutomaticRun,
  lintAutomaticContractDraft,
  useAutomaticContractDialog,
} from '@/lib/theorem/automatic-runs'
import type {
  AutomaticContractDraft,
  AutomaticContractSeed,
  AutomaticLimitsInput,
  EnvelopePreset,
} from '@/lib/theorem/automatic-runs'

const INITIAL_LIMITS: Partial<AutomaticLimitsInput> = {
  max_output_tokens: 64_000,
  max_cost_microunits: 5_000_000,
  max_steps: 60,
  max_correction_rounds: 3,
  stall_rounds: 2,
  max_plan_attempts: 2,
  max_verifier_resubmits: 1,
  max_escalations: 2,
  max_auto_resumes: 1,
  max_store_retries: 2,
  cancel_ack_timeout_ms: 5_000,
  escalation_timeout_ms: 900_000,
  retry_ceiling: 2,
  max_turns_per_task: 12,
  max_parallel: 2,
  max_delegations: 4,
  verifier_time_budget_ms: 600_000,
  wrap_up_reserve_ms: 600_000,
  host_heavy_jobs: 1,
}

function buildInitialDraft(seed?: AutomaticContractSeed): AutomaticContractDraft {
  const now = Date.now()
  const criteria =
    seed?.criteria && seed.criteria.length > 0
      ? seed.criteria.map((text, idx) => ({
          criterion_id: `SC${idx + 1}`,
          criterion_text: text,
          command: '',
          pass_criterion: 'exit 0',
          oracle_class: 'local_process' as const,
        }))
      : [
          {
            criterion_id: 'SC1',
            criterion_text: '',
            command: '',
            pass_criterion: 'exit 0',
            oracle_class: 'local_process' as const,
          },
        ]
  return {
    goal: seed?.goal ?? '',
    criteria,
    non_goals: seed?.nonGoals ?? [],
    non_goals_none_reason: '',
    // AIW-P02: never default to full_access_isolated; require explicit user selection.
    preset: undefined,
    baseline_repo: '',
    baseline_commit: '',
    deadline_ms: now + 2 * 60 * 60 * 1000,
    on_stall: 'close',
    limits: { ...INITIAL_LIMITS },
  }
}

export function AutomaticContractDialog({
  fallbackRunId,
  onAdmitted,
}: {
  fallbackRunId?: string
  onAdmitted?: (runId: string) => void
}) {
  const open = useAutomaticContractDialog((s) => s.open)
  const seed = useAutomaticContractDialog((s) => s.seed)
  const closeDialog = useAutomaticContractDialog((s) => s.closeDialog)

  const [draft, setDraft] = useState<AutomaticContractDraft>(() =>
    buildInitialDraft(seed),
  )
  const [nonGoalsText, setNonGoalsText] = useState(
    () => (seed?.nonGoals ?? []).join('\n'),
  )
  const [submitting, setSubmitting] = useState(false)
  const [notServed, setNotServed] = useState(false)
  const [error, setError] = useState<string>()

  useEffect(() => {
    if (open) {
      setDraft(buildInitialDraft(seed))
      setNonGoalsText((seed?.nonGoals ?? []).join('\n'))
      setNotServed(false)
      setError(undefined)
    }
  }, [open, seed])

  const effectiveDraft = useMemo<AutomaticContractDraft>(
    () => ({
      ...draft,
      non_goals: nonGoalsText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    }),
    [draft, nonGoalsText],
  )

  const defects = useMemo(
    () => lintAutomaticContractDraft(effectiveDraft),
    [effectiveDraft],
  )

  const targetRunId = seed?.runId ?? fallbackRunId

  const submit = async () => {
    if (defects.length > 0) return
    if (!targetRunId) {
      setError('Start or select a conversation run before admitting Automatic mode.')
      return
    }
    setSubmitting(true)
    setError(undefined)
    try {
      const result = await admitAutomaticRun(
        targetRunId,
        effectiveDraft,
        seed?.intentId,
      )
      if (result.status === 'not-served') {
        setNotServed(true)
        return
      }
      onAdmitted?.(result.runId || targetRunId)
      closeDialog()
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeDialog()
      }}
    >
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogTitle>Run automatically</DialogTitle>
        <DialogDescription>
          Admit an explicit goal contract, verification checks, non-goals,
          permission envelope, baseline commit, and bounds.
        </DialogDescription>

        {notServed ? (
          <div
            data-slot="automatic-contract-unavailable"
            className="rounded-md border border-separator bg-raised p-3 text-xs text-ink-muted"
          >
            Unavailable — this Theorem server does not serve Automatic workflow
            admission yet.
          </div>
        ) : (
          <div
            data-slot="automatic-contract-form"
            className="flex flex-col gap-3 text-xs"
          >
            <label className="flex flex-col gap-1">
              <span className="font-medium text-ink-muted">Goal</span>
              <input
                type="text"
                aria-label="Goal"
                value={draft.goal}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, goal: e.target.value }))
                }
                placeholder="Implement and verify the bounded change"
                className="rounded-md border border-separator bg-surface px-2.5 py-1.5 text-sm text-ink"
              />
            </label>

            <div className="flex flex-col gap-2">
              <span className="font-medium text-ink-muted">
                Success criteria & executable checks
              </span>
              {draft.criteria.map((c, index) => (
                <div
                  key={c.criterion_id}
                  className="flex flex-col gap-1.5 rounded-md border border-separator p-2.5"
                >
                  <input
                    type="text"
                    aria-label={`Criterion ${index + 1}`}
                    value={c.criterion_text}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        criteria: prev.criteria.map((item, i) =>
                          i === index
                            ? { ...item, criterion_text: e.target.value }
                            : item,
                        ),
                      }))
                    }
                    placeholder="What must hold when accepted"
                    className="rounded border border-separator bg-surface px-2 py-1 text-xs text-ink"
                  />
                  <input
                    type="text"
                    aria-label={`Check command ${index + 1}`}
                    value={c.command}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        criteria: prev.criteria.map((item, i) =>
                          i === index ? { ...item, command: e.target.value } : item,
                        ),
                      }))
                    }
                    placeholder="cargo test --locked -p crate_name"
                    className="rounded border border-separator bg-surface px-2 py-1 font-mono text-xs text-ink"
                  />
                  <input
                    type="text"
                    aria-label={`Pass criterion ${index + 1}`}
                    value={c.pass_criterion}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        criteria: prev.criteria.map((item, i) =>
                          i === index
                            ? { ...item, pass_criterion: e.target.value }
                            : item,
                        ),
                      }))
                    }
                    placeholder="exit 0 and 0 failed tests"
                    className="rounded border border-separator bg-surface px-2 py-1 text-xs text-ink"
                  />
                </div>
              ))}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    criteria: [
                      ...prev.criteria,
                      {
                        criterion_id: `SC${prev.criteria.length + 1}`,
                        criterion_text: '',
                        command: '',
                        pass_criterion: 'exit 0',
                        oracle_class: 'local_process',
                      },
                    ],
                  }))
                }
              >
                Add criterion
              </Button>
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-medium text-ink-muted">
                Non-goals (one per line)
              </span>
              <textarea
                rows={2}
                aria-label="Non-goals"
                value={nonGoalsText}
                onChange={(e) => setNonGoalsText(e.target.value)}
                placeholder="Do not modify production deployments or public schemas"
                className="rounded-md border border-separator bg-surface px-2.5 py-1.5 text-xs text-ink"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-medium text-ink-muted">
                Permission envelope preset
              </span>
              <select
                aria-label="Permission envelope preset"
                value={draft.preset ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    preset: (e.target.value || undefined) as
                      | EnvelopePreset
                      | undefined,
                  }))
                }
                className="rounded-md border border-separator bg-surface px-2.5 py-1.5 text-xs text-ink"
              >
                <option value="">Choose a preset…</option>
                <option value="advisory">Advisory (read-only analysis)</option>
                <option value="full_access_isolated">
                  Full access (isolated worktree lease; §9.3 still escalates)
                </option>
              </select>
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="font-medium text-ink-muted">Baseline repo</span>
                <input
                  type="text"
                  aria-label="Baseline repo"
                  value={draft.baseline_repo}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      baseline_repo: e.target.value,
                    }))
                  }
                  placeholder="Theoremrs/Theorem"
                  className="rounded-md border border-separator bg-surface px-2 py-1 text-xs text-ink"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-medium text-ink-muted">
                  Baseline commit SHA
                </span>
                <input
                  type="text"
                  aria-label="Baseline commit SHA"
                  value={draft.baseline_commit}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      baseline_commit: e.target.value,
                    }))
                  }
                  placeholder="40-char lowercase git SHA"
                  className="rounded-md border border-separator bg-surface px-2 py-1 font-mono text-xs text-ink"
                />
              </label>
            </div>

            {defects.length > 0 && (
              <ul
                data-slot="automatic-lint-defects"
                aria-label="Admission lint issues"
                className="flex flex-col gap-1 rounded-md border border-separator bg-raised px-3 py-2 text-xs text-ink-muted"
              >
                {defects.map((d) => (
                  <li key={`${d.field}:${d.code}`} data-defect-code={d.code}>
                    {d.message}
                  </li>
                ))}
              </ul>
            )}

            {error && (
              <p role="alert" className="text-xs text-error-ink">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={closeDialog}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="xs"
                data-action="admit-automatic"
                disabled={defects.length > 0 || submitting}
                onClick={() => void submit()}
              >
                {submitting ? 'Admitting…' : 'Admit & run automatically'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
