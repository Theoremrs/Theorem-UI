// SOURCING: the real thread (assistant-ui's external store over a committed
// reply, with the thread's own composer), the real artifact runtime host, and
// the shell's workspace surface in the arrangement chat-shell gives them — the
// arrangement composer-float.tsx exists for: while the answer's App is focused
// the scene is the whole column and the composer floats over its foot. A
// development story, not a shipped surface.
import { useEffect } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { ArtifactRuntimeHost } from '@/components/artifacts/artifact-runtime-host'
import { useArtifactRuntimes } from '@/components/artifacts/artifact-runtime'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { Thread } from '@/components/assistant-ui/elements/thread.aui'
import { ComposerFloatHost } from '@/components/shell/composer-float'
import { WorkspaceSurface } from '@/components/shell/workspace-surface'
import { useAppearance } from '@/lib/appearance'
import { GRADIENT_DESCENT_KIT } from './fixtures/gradient-descent-kit'

const artifactId = 'composer-glass-scene'
/** The App the story runs: the gradient-descent kit the fake Theorem serves. */
export const COMPOSER_GLASS_DOCUMENT = 'doc_gradient_descent'

const messages: ThreadMessageLike[] = [
  {
    id: 'composer-glass-answer',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'text',
        text: 'Here is the scene. Open it to fill the workspace and write over it.',
      },
      {
        type: 'data',
        name: 'theorem-artifact',
        data: {
          artifactId,
          artifactRevision: 'scene-v1',
          artifactKind: 'app',
          rendererId: 'theorem-app',
          contractVersion: 'theorem-artifact-v1',
          lifecycle: 'ready',
          patchSequence: 1,
          fallbackText: 'The scene behind the glass',
          payload: {
            documentId: COMPOSER_GLASS_DOCUMENT,
            revision: { position: 1 },
            title: 'The scene behind the glass',
            content: GRADIENT_DESCENT_KIT,
            language: 'html',
          },
        },
      },
    ],
  },
]

/**
 * The composer's own material, set for the story and put back when it unmounts:
 * the float shows the scene through the pane only as liquid glass.
 */
function useLiquidComposer() {
  useEffect(() => {
    const appearance = useAppearance.getState()
    const before = appearance.appearance.materials.composer
    appearance.setOverrides({ materials: { composer: 'liquid' } })
    return () => {
      useAppearance.getState().setOverrides({ materials: { composer: before } })
    }
  }, [])
}

/** The shell's column: the conversation in its isolated stack, the workspace. */
function Column() {
  const concealed = useArtifactRuntimes((s) => s.expanded !== undefined)
  return (
    <div
      data-workspace-area=""
      className="relative flex h-dvh min-h-0 flex-col"
    >
      <div className="isolate h-full min-h-0">
        <Thread concealed={concealed} />
      </div>
      <WorkspaceSurface />
    </div>
  )
}

export function ComposerGlassStory() {
  useLiquidComposer()
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <ArtifactRuntimeHost />
      <ComposerFloatHost />
      <Column />
    </AssistantRuntimeProvider>
  )
}
