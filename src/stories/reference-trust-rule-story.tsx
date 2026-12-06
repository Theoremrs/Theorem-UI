// SOURCING: the real Thread and the real composer float over the trust rule —
// the scene is the whole column, the transcript stays mounted and out of the way,
// and the composer is the shell's one element over the scene's foot. The scene is
// the one in `fixtures/reference-trust-rule`: Phaser draws it and a Phaser game
// plays its rounds.
import { useMemo } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { Thread } from '@/components/assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { ComposerFloatHost } from '@/components/shell/composer-float'
import { TrustRuleScene } from './fixtures/reference-trust-rule'
import { startTrustChain } from './fixtures/reference/trust-rule'

const MESSAGES: ThreadMessageLike[] = [
  {
    id: 'reference-trust-rule-answer',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'text',
        text: 'Three participants in a chain of trust: each hands out by its strategy, and what the one before it handed out is what can come back. Pick one, change the rule it plays by, or press Re-pay and then press who should pay it — the next rounds will say what that changed.',
      },
    ],
  },
]

/** The trust rule as the whole workspace, with the real glass composer. */
export function ReferenceTrustRuleStory() {
  const chain = useMemo(() => startTrustChain(), [])
  const runtime = useExternalStoreRuntime({
    messages: MESSAGES,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <div
        data-workspace-area=""
        className="relative flex h-dvh min-h-0 flex-col bg-canvas text-ink"
      >
        <div className="absolute inset-0 z-1">
          <TrustRuleScene chain={chain} />
        </div>
        <Thread concealed autoFocus={false} />
        <ComposerFloatHost />
      </div>
    </AssistantRuntimeProvider>
  )
}
