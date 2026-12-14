import { useComposerSend } from '@assistant-ui/core/react'
import { useAui, useAuiState } from '@assistant-ui/react'
import { useState } from 'react'
import type { FormEvent } from 'react'

export type HuginnChoice = {
  checked: boolean
  change: (allowed: boolean) => void
}

/** A private composer choice. Never store it with drafts, thread settings or model defaults. */
export function useHuginnReview(
  draftKey: string | undefined,
  available: boolean,
) {
  const aui = useAui()
  const { disabled, send } = useComposerSend()
  const localId = useAuiState((s) => s.threadListItem.id)
  const running = useAuiState((s) => s.thread.isRunning)
  const scope = available && !running ? (draftKey ?? localId) : undefined
  const [allowed, setAllowed] = useState<string>()
  // Discard the grant on leaving the draft, even if the user switches back.
  if (allowed !== undefined && allowed !== scope) setAllowed(undefined)
  const choice =
    scope === undefined
      ? undefined
      : {
          checked: allowed === scope,
          change: (checked: boolean) => setAllowed(checked ? scope : undefined),
        }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    if (!choice?.checked || event.defaultPrevented || disabled) return
    event.preventDefault()
    setAllowed(undefined)
    if (aui.threadListItem.getState().id !== localId) return
    // Use the same assistant-ui send primitive after the form's normal guards.
    // It snapshots runConfig synchronously, including for pending uploads.
    // Restore immediately so edits, retries and unrelated sends cannot inherit
    // the grant. Transport recovery still replays the exact original bytes.
    const composer = aui.composer
    const original = composer.getState().runConfig
    const options = original.custom?.theoremTurnOptions
    composer.setRunConfig({
      ...original,
      custom: {
        ...original.custom,
        theoremTurnOptions: {
          ...(options && typeof options === 'object' ? options : {}),
          cognitionEvidence: true,
        },
      },
    })
    try {
      send()
    } finally {
      composer.setRunConfig(original)
    }
  }
  return { choice, onSubmit }
}
