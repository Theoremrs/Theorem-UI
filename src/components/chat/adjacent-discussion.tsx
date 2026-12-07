import {
  AssistantRuntimeProvider,
  AuiIf,
  ComposerPrimitive,
  ThreadPrimitive,
  useLocalRuntime,
} from '@assistant-ui/react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { ThreadMessage } from '@/components/assistant-ui/elements/thread.aui'
import {
  createSideChatModel,
  type SideChatModel,
} from '@/lib/workbench/conversation/side-chat-model'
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
            className="mt-3 flex items-end gap-2 border-t border-edge pt-3"
          >
            <ComposerPrimitive.Input
              aria-label="Reply to side discussion"
              placeholder="Reply here…"
              className="min-w-0 flex-1 resize-none bg-transparent text-sm"
            />
            <AuiIf condition={(s) => !s.thread.isRunning}>
              <ComposerPrimitive.Send className="text-xs text-ink-muted">
                Send
              </ComposerPrimitive.Send>
            </AuiIf>
            <AuiIf condition={(s) => s.thread.isRunning}>
              <ComposerPrimitive.Cancel className="text-xs text-ink-muted">
                Stop
              </ComposerPrimitive.Cancel>
            </AuiIf>
          </ComposerPrimitive.Root>
        </ThreadPrimitive.Root>
      </IndependentTranscript>
    </AssistantRuntimeProvider>
  )
}
