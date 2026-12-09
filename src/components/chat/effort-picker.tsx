// SOURCING: assistant-ui ReasoningEffort element (adapted in elements/reasoning-effort),
// coss Popover over Base UI, and the existing Theorem generation and catalog owners.
import { useMemo } from 'react'
import { ReasoningEffort } from '@/components/assistant-ui/elements/reasoning-effort'
import {
  Popover,
  PopoverDescription,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/coss/popover'
import { appearancePair } from '@/lib/appearance-policy'
import { Icon } from '@/components/icons'
import { effortLabel, useGenerationDefaults } from '@/lib/theorem/generation'
import { useModelCatalog, usePickedModels } from '@/lib/theorem/models'
import type { ModelOption } from '@/lib/theorem/models'
import { useConversationGeneration } from '@/lib/theorem/use-generation'

/**
 * The model the next turn runs on, as the catalog lists it: the picked one,
 * or Theorem's default when nothing is picked. Undefined until the catalog
 * says.
 */
export function useEffectiveModel(): { model: ModelOption | undefined } {
  const { data: catalog, list } = useModelCatalog()
  const selected = usePickedModels((s) => s.selected)
  const ref = selected ?? list?.defaultRef
  const model = useMemo(
    () => (ref ? catalog?.find((option) => option.ref === ref) : undefined),
    [catalog, ref],
  )
  return { model }
}

/**
 * The next turn's effort, beside the model picker, not inside its popup.
 * Provider-advertised levels are the only selectable explicit levels.
 * The persisted request survives model switches; the server owns any mapping.
 * Run details, not this next-turn control, report the previous effective effort.
 */
export function EffortPicker() {
  const { model } = useEffectiveModel()
  const { override, change } = useConversationGeneration()
  const accountEffort = useGenerationDefaults((s) => s.defaults.effort)
  const levels = model?.effortLevels ?? []
  if (!levels.length) return null

  const standing = accountEffort ?? model?.effortDefault
  const requested = override.effort ?? accountEffort
  const shown = requested ?? model?.effortDefault
  const unsupported = shown !== undefined && !levels.includes(shown)
  const label = shown ? effortLabel(shown) : 'Effort'
  const ownLimits =
    override.responseDetail !== undefined ||
    override.maxOutputTokens !== undefined ||
    override.runBudget !== undefined

  return (
    <Popover>
      <PopoverTrigger
        type="button"
        aria-label={`Reasoning effort: ${label}`}
        data-slot="reasoning-effort-trigger"
        {...appearancePair('secondary', 'composer')}
        className="flex min-h-8 shrink-0 items-center gap-1 rounded-md px-2 text-sm text-ink-muted transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus data-popup-open:bg-hover data-popup-open:text-ink [@media(pointer:coarse)]:min-h-11"
      >
        <span>{label}</span>
        <Icon.UpDown aria-hidden className="size-3.5 shrink-0" />
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" sideOffset={8} className="w-[22rem] max-w-(--available-width)">
        <div className="flex min-w-0 flex-col gap-3" data-slot="reasoning-effort-panel">
          <div className="flex flex-col gap-1">
            <PopoverTitle className="text-sm leading-5">Reasoning effort</PopoverTitle>
            <PopoverDescription className="text-xs leading-4 text-ink-muted">
              For the next response
            </PopoverDescription>
          </div>
          <ReasoningEffort
            levels={levels.map((key) => ({ key, label: effortLabel(key) }))}
            selectedKey={unsupported ? undefined : shown}
            onSelect={(effort) => change({ effort })}
          />
          {unsupported && (
            <p className="text-xs leading-relaxed text-ink-muted" data-slot="effort-mapping-note">
              {label} requested. This model does not list that level; Theorem resolves it when the turn runs.
            </p>
          )}
          <div className="flex flex-col gap-1 border-t border-separator pt-2">
            <button
              type="button"
              aria-pressed={override.effort === undefined}
              data-slot="reasoning-effort-default"
              className="flex min-h-8 flex-wrap items-baseline justify-between gap-x-2 gap-y-1 rounded-md px-1 text-xs text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11"
              onClick={() => change({ effort: undefined })}
            >
              <span>Use default</span>
              <span>{standing ? effortLabel(standing) : 'Model setting'}</span>
            </button>
            {ownLimits && (
              <button
                type="button"
                className="min-h-8 rounded-md px-1 text-start text-xs text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11"
                onClick={() =>
                  change({ responseDetail: undefined, maxOutputTokens: undefined, runBudget: undefined })
                }
              >
                Use account response limits
              </button>
            )}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  )
}
