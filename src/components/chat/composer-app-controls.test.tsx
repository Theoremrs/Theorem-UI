// SOURCING: bun:test over happy-dom with the repo's render helpers (test/blocks/render); assistant-ui's local runtime under the real Composer, and the App's controls mounted through the real artifact composer slot (AppComposerTools). happy-dom runs the browser's constraint validation on submit, as Chromium does.
import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { AssistantRuntimeProvider, useLocalRuntime } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AssistantRuntime, ChatModelAdapter } from '@assistant-ui/react'
import { AppComposerTools } from '@/components/blocks/app-composer-tools'
import { useArtifactComposerSlot } from '@/components/artifacts/artifact-composer-slot'
import type { ControlState } from '@/lib/blocks/sandbox/protocol'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { Composer } from './composer'

let runtime: AssistantRuntime | undefined
const asked: string[] = []
const queries = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } })

const adapter: ChatModelAdapter = {
  async *run({ messages }) {
    const last = messages.at(-1)
    asked.push(last?.content.map((part) => (part.type === 'text' ? part.text : '')).join('') ?? '')
    yield { content: [{ type: 'text', text: 'ok' }], status: { type: 'complete', reason: 'stop' } }
  },
}

function Chat() {
  const local = useLocalRuntime(adapter)
  runtime = local
  return (
    <QueryClientProvider client={queries}>
      <AssistantRuntimeProvider runtime={local}>
        <Composer autoFocus={false} />
      </AssistantRuntimeProvider>
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  useArtifactComposerSlot.getState().clearArtifactSlot()
  asked.length = 0
})

// A running App's own number, as the live Instrument reported it: a feed rate
// of 0.055 on a control whose step is 1. To the browser that field is invalid.
const feed: ControlState = { name: 'feed', label: 'Feed', kind: 'number', value: 0.055, min: 0, max: 1, step: 1 }

test("an App control the browser calls invalid does not stop the person's message", async () => {
  useArtifactComposerSlot.getState().setArtifactSlot({
    active: true,
    tools: <AppComposerTools controls={[feed]} act={async () => {}} />,
  })
  const view = await render(<Chat />)
  const field = await waitFor(() => view.container.querySelector<HTMLInputElement>('input[data-app-control="feed"]'))
  // The positive control: the field really is invalid, so the form's own
  // validation would refuse a submit that it is asked to check.
  expect(field.checkValidity()).toBe(false)
  const form = field.form
  expect(form).not.toBeNull()

  await act(async () => runtime!.thread.composer.setText('Reuse the contour lines here'))
  const send = await waitFor(() => view.container.querySelector<HTMLButtonElement>('button.aui-composer-send:not([disabled])'))
  await act(async () => send.click())
  await waitFor(() => (asked.length ? asked : null))
  expect(asked).toEqual(['Reuse the contour lines here'])
})

test("Enter in an App's field stays with the App and sends no message", async () => {
  const sent: unknown[] = []
  const name: ControlState = { name: 'label', label: 'Label', kind: 'text', value: 'relief' }
  useArtifactComposerSlot.getState().setArtifactSlot({
    active: true,
    tools: <AppComposerTools controls={[feed, name]} act={async (request) => void sent.push(request.value)} />,
  })
  const view = await render(<Chat />)
  await act(async () => runtime!.thread.composer.setText('A draft the person has not sent'))
  for (const selector of ['input[data-app-control="feed"]', 'input[data-app-control="label"]']) {
    const field = await waitFor(() => view.container.querySelector<HTMLInputElement>(selector))
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    await act(async () => void field.dispatchEvent(enter))
    // A prevented Enter is what stops the browser's implicit submission of the
    // form around the field.
    expect(enter.defaultPrevented).toBe(true)
  }
  expect(sent).toEqual(['relief'])
  expect(asked).toEqual([])
  expect(runtime!.thread.composer.getState().text).toBe('A draft the person has not sent')
})
