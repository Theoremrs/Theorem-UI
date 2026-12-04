// SOURCING: @assistant-ui/react's thread (aui.threads and aui.thread, as the chat's own controls start and continue a conversation), the shell's open-mode for Chat, and coss Textarea. The words go to the Theorem agent in a chat thread and the agent writes the dataView with its class tools; this file calls no model and does not name a tool to the agent (contract D5, D18). NP-QUERY-11
import { useAui } from '@assistant-ui/react'
import { useState } from 'react'
import { useOpenMode } from '@/components/shell/modes'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

/** What the agent is asked: the person's words, and the query when one is being changed. */
export function describeRequest(
  words: string,
  query?: { id: string; title: string },
): string {
  const said = words.trim()
  return query
    ? `Change the query "${query.title}" (data view ${query.id}): ${said}`
    : `Make a query in Notes: ${said}`
}

/** Sends a request to the Theorem agent in a new chat thread and shows the chat. */
export function useSendToAgent() {
  const aui = useAui()
  const openMode = useOpenMode()
  return async (text: string) => {
    await aui.threads.switchToNewThread()
    aui.thread.append(text)
    void openMode('chat')
  }
}

/** The words field and its send; `onSend` receives the request text. */
export function DescribeQueryForm({
  query,
  onSend,
}: {
  query?: { id: string; title: string }
  onSend: (request: string) => void | Promise<void>
}) {
  const [words, setWords] = useState('')
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (!words.trim()) return
        void onSend(describeRequest(words, query))
        setWords('')
      }}
    >
      <Textarea
        aria-label="Describe the query"
        value={words}
        onChange={(event) => setWords(event.target.value)}
        placeholder="Books I have not finished, with pages and a weeks column"
        rows={2}
      />
      <Button
        type="submit"
        size="sm"
        className="self-end"
        disabled={!words.trim()}
      >
        Ask Theorem
      </Button>
    </form>
  )
}

/** Describe a query in words; Theorem's agent writes it. */
export function DescribeQuery({
  query,
}: {
  query?: { id: string; title: string }
}) {
  const send = useSendToAgent()
  return <DescribeQueryForm query={query} onSend={send} />
}
