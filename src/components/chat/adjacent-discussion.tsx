import {
  AssistantRuntimeProvider,
  AuiIf,
  ComposerPrimitive,
  ThreadPrimitive,
  useLocalRuntime,
} from '@assistant-ui/react'
import type { ChatModelAdapter } from '@assistant-ui/react'
import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { ThreadMessage } from '@/components/assistant-ui/elements/thread.aui'
import {
  ComposerReferences,
  useComposerReferences,
} from '@/components/chat/composer-references'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { DISPLAYED_CAPABILITIES } from '@/lib/artifacts/capabilities/records'
import { appTurnOptions, useAppRequests } from '@/lib/blocks/app-operations'
import {
  generativeTurnOptions,
  usePresentRequests,
} from '@/lib/generative/operations'
import type { TurnOptions } from '@/lib/theorem/runtime'
import { createSideChatModel } from '@/lib/workbench/conversation/side-chat-model'
import type { SideChatModel } from '@/lib/workbench/conversation/side-chat-model'
import { IndependentTranscript } from './xanadu-surface'

function sideDiscussionTurnOptions(): TurnOptions {
  return {
    clientOperations: [
      ...appTurnOptions().clientOperations,
      ...generativeTurnOptions().clientOperations,
    ],
    clientSurface: {
      revision: 0,
      capabilities: [...DISPLAYED_CAPABILITIES],
    },
  } as TurnOptions
}

export function AdjacentDiscussion({
  projectId,
  threadId,
}: {
  projectId: string
  threadId: string
}) {
  const [model, setModel] = useState<SideChatModel>()
  useEffect(() => {
    let open = true
    void createSideChatModel(projectId, {
      scope: 'fresh',
      reopen: threadId,
      turnOptions: sideDiscussionTurnOptions(),
    }).then((next) => {
      if (open) setModel(next)
    })
    return () => {
      open = false
    }
  }, [projectId, threadId])
  return model ? <DiscussionRuntime model={model} /> : null
}

function DiscussionRuntime({ model }: { model: SideChatModel }) {
  // Detach the side reader before assistant-ui tears down its abort signal.
  useLayoutEffect(() => {
    model.attach?.()
    return () => model.detach?.()
  }, [model])
  // Forward any cited context references attached via ComposerReferences into
  // the side-discussion turn so side investigations have full parity with the
  // main thread.
  const adapter = useMemo<ChatModelAdapter>(
    () => ({
      async *run(options) {
        const custom = options.runConfig.custom ?? {}
        const configured = custom.theoremTurnOptions as
          | Record<string, unknown>
          | undefined
        const pendingRefs = useComposerReferences.getState().references
        const composed =
          pendingRefs.length > 0
            ? {
                ...options,
                runConfig: {
                  ...options.runConfig,
                  custom: {
                    ...custom,
                    theoremTurnOptions: {
                      ...configured,
                      contextReferences: pendingRefs,
                    },
                  },
                },
              }
            : options
        let consumed = false
        const stream = model.adapter.run(composed)
        if (Symbol.asyncIterator in stream) {
          for await (const step of stream) {
            if (!consumed && pendingRefs.length > 0) {
              consumed = true
              useComposerReferences.getState().take()
            }
            yield step
          }
          return
        }
        const result = await stream
        if (pendingRefs.length > 0) {
          useComposerReferences.getState().take()
        }
        yield result
      },
    }),
    [model.adapter],
  )
  const runtime = useLocalRuntime(adapter, {
    adapters: { history: model.history },
  })
  useAppRequests(runtime)
  usePresentRequests(runtime)
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <IndependentTranscript>
        <ThreadPrimitive.Root aria-label="Side discussion" className="min-w-0">
          <ThreadPrimitive.Messages>
            {() => <ThreadMessage />}
          </ThreadPrimitive.Messages>
          <ComposerPrimitive.Root
            data-slot="xanadu-side-thread-composer"
            className="mt-3 flex flex-col gap-2 border-t border-separator pt-3"
          >
            <ComposerReferences />
            <div className="flex items-end gap-2">
              <ComposerPrimitive.Input
                aria-label="Reply to side discussion"
                placeholder="Reply here…"
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    !event.shiftKey &&
                    (event.nativeEvent.isComposing || event.keyCode === 229)
                  ) {
                    event.preventDefault()
                    event.stopPropagation()
                  }
                }}
                className="min-h-6 min-w-0 flex-1 resize-none rounded bg-transparent px-1.5 py-1 text-sm text-ink placeholder:text-ink-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              />
              <AuiIf condition={(s) => !s.thread.isRunning}>
                <ComposerPrimitive.Send className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-2.5 py-1 text-xs font-medium text-ochre-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:text-ink-faint disabled:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11">
                  Send
                </ComposerPrimitive.Send>
              </AuiIf>
              <AuiIf condition={(s) => s.thread.isRunning}>
                <ComposerPrimitive.Cancel className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-2.5 py-1 text-xs text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11">
                  Stop
                </ComposerPrimitive.Cancel>
              </AuiIf>
            </div>
          </ComposerPrimitive.Root>
        </ThreadPrimitive.Root>
      </IndependentTranscript>
    </AssistantRuntimeProvider>
  )
}
