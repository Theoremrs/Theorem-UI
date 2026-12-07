// SOURCING: the real conversation's Thread and the real composer float (WP1's
// `composer-float.tsx`) over the fixture the construction is drawn in. The scene
// is the workspace column, `Thread` is told the workspace covers it (so the
// transcript stays mounted and out of the way, and the composer — the same
// element — floats over the scene's foot), and the fixture is the only thing
// drawn: no new shell.
import { useMemo } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { Thread } from '@/components/assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { ComposerFloatHost } from '@/components/shell/composer-float'
import {
  ConstructionScene,
  startConstruction,
} from './fixtures/immersive-construction'

const MESSAGES: ThreadMessageLike[] = [
  {
    id: 'immersive-construction-answer',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'text',
        text: 'Two masses on a ten metre surface. Drag one, tab to one and use the arrow keys, or add another.',
      },
    ],
  },
]

/** The construction in the workspace, with the real glass composer over its foot. */
export function ImmersiveConstructionStory() {
  const scene = useMemo(() => startConstruction(), [])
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
        {/* The scene is the column, edge to edge, to its foot — and above the
            conversation it took the workspace from, as the shell's own
            workspace surface is (z-1, over the transcript, under the composer
            float's z-31). */}
        <div className="absolute inset-0 z-1">
          <ConstructionScene scene={scene} />
        </div>
        {/* The transcript is behind the scene and stays mounted; the composer
            below it keeps working, in the float host over the scene's foot. */}
        <Thread concealed autoFocus={false} />
        <ComposerFloatHost />
      </div>
    </AssistantRuntimeProvider>
  )
}
