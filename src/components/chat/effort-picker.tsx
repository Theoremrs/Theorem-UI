// SOURCING: T3 Code ComposerModelEffort's docked options column (MIT,
// 5b581ee233492dc084833795b7ef4d48dc0670d6), assistant-ui ReasoningEffort,
// and the existing Theorem generation and catalog owners.
import { ReasoningEffort } from '@/components/assistant-ui/elements/reasoning-effort'
import { effortLabel, useGenerationDefaults } from '@/lib/theorem/generation'
import type { ModelOption } from '@/lib/theorem/models'
import { useConversationGeneration } from '@/lib/theorem/use-generation'
import { Icon } from '@/components/icons'

/** One projection of the next request; never substitute a previous run's effective level. */
export function useModelEffort(model: ModelOption | undefined) {
  const { override, change } = useConversationGeneration()
  const accountEffort = useGenerationDefaults((s) => s.defaults.effort)
  const levels = model?.effortLevels ?? []
  const standing = accountEffort ?? model?.effortDefault
  const shown = override.effort ?? standing
  const unsupported = shown !== undefined && !levels.includes(shown)
  const label = levels.length
    ? shown
      ? effortLabel(shown)
      : 'Effort'
    : undefined
  const ownLimits =
    override.responseDetail !== undefined ||
    override.maxOutputTokens !== undefined ||
    override.runBudget !== undefined
  return {
    levels,
    standing,
    shown,
    unsupported,
    label,
    override,
    change,
    ownLimits,
  }
}

export function EffortColumn({
  model,
  effort,
}: {
  model: ModelOption | undefined
  effort: ReturnType<typeof useModelEffort>
}) {
  const {
    levels,
    standing,
    shown,
    unsupported,
    label,
    override,
    change,
    ownLimits,
  } = effort
  return (
    <div
      data-model-picker-effort=""
      data-slot="reasoning-effort-panel"
      className="theorem-model-picker-effort flex min-h-0 min-w-0 flex-col"
    >
      <div className="flex min-h-12 shrink-0 flex-col justify-center gap-0.5 border-b border-separator px-3 py-1.5">
        <span className="text-sm text-ink-muted">Reasoning effort</span>
        {model && (
          <span
            className="min-w-0 truncate text-xs text-ink-muted"
            title={model.name}
          >
            {model.name}
          </span>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain p-2">
        {levels.length ? (
          <>
            <ReasoningEffort
              levels={levels.map((key) => ({ key, label: effortLabel(key) }))}
              selectedKey={unsupported ? undefined : shown}
              onSelect={(level) => change({ effort: level })}
            />
            {unsupported && (
              <p
                className="px-2 text-xs leading-relaxed text-ink-muted"
                data-slot="effort-mapping-note"
              >
                {label} requested. This model does not list that level; Theorem
                resolves it when the turn runs.
              </p>
            )}
            <button
              type="button"
              aria-pressed={override.effort === undefined}
              data-slot="reasoning-effort-default"
              className="flex min-h-8 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-md px-2 text-start text-xs text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11"
              onClick={() => change({ effort: undefined })}
            >
              <span>Use default</span>
              <span className="flex items-center gap-1">
                {standing ? effortLabel(standing) : 'Model setting'}
                {override.effort === undefined && (
                  <Icon.Check aria-hidden className="size-3" />
                )}
              </span>
            </button>
          </>
        ) : (
          <p className="px-2 py-2 text-sm text-ink-muted">
            {model ? 'No effort levels exposed' : 'Choose a model'}
          </p>
        )}
        {ownLimits && (
          <button
            type="button"
            className="min-h-8 rounded-md px-2 text-start text-xs text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11"
            onClick={() =>
              change({
                responseDetail: undefined,
                maxOutputTokens: undefined,
                runBudget: undefined,
              })
            }
          >
            Use account response limits
          </button>
        )}
      </div>
    </div>
  )
}
