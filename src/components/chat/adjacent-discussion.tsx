import {
  AssistantRuntimeProvider,
  AuiIf,
  ComposerPrimitive,
  ThreadPrimitive,
  useLocalRuntime,
} from '@assistant-ui/react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { ThreadMessage } from '@/components/assistant-ui/elements/thread.aui'
import { createSideChatModel } from '@/lib/workbench/conversation/side-chat-model'
import type { SideChatModel } from '@/lib/workbench/conversation/side-chat-model'
import { IndependentTranscript } from './xanadu-surface'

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
      turnOptions: {},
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
  const runtime = useLocalRuntime(model.adapter, {
    adapters: { history: model.history },
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <IndependentTranscript>
        <ThreadPrimitive.Root aria-label="Side discussion" className="min-w-0">
          <ThreadPrimitive.Messages>
            {() => <ThreadMessage />}
          </ThreadPrimitive.Messages>
          <ComposerPrimitive.Root
            data-slot="xanadu-side-thread-composer"
            className="mt-3 flex items-end gap-2 border-t border-separator pt-3"
          >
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
          </ComposerPrimitive.Root>
        </ThreadPrimitive.Root>
      </IndependentTranscript>
    </AssistantRuntimeProvider>
  )
}
