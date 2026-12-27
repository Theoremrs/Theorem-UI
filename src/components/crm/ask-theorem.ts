// SOURCING: @tanstack/react-router navigate, the composer's reference store (components/chat/composer-references) and the shell's open conversation (components/shell/shell-state)
import { useNavigate } from '@tanstack/react-router'
import {
  focusComposer,
  useComposerReferences,
} from '@/components/chat/composer-references'
import type { ComposerReference } from '@/components/chat/composer-references'
import { useShell } from '@/components/shell/shell-state'

/** Puts a reference in the next message's context and opens the conversation. */
export function useAskTheorem() {
  const navigate = useNavigate()
  return (reference: ComposerReference) => {
    useComposerReferences.getState().add(reference)
    // The conversation that was open, as the rail's chat destination opens it.
    // Read from the shell's state, not through shell/modes, which draws the CRM.
    const threadId = useShell.getState().chatThreadId
    const opened = threadId
      ? navigate({ to: '/c/$threadId', params: { threadId } })
      : navigate({ to: '/' })
    void opened.then(() => requestAnimationFrame(() => focusComposer()))
  }
}
