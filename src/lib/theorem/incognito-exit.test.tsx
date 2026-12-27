import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { AssistantRuntimeProvider, useLocalRuntime } from '@assistant-ui/react'
import type { AssistantRuntime, ChatModelAdapter } from '@assistant-ui/react'
import { useEffect } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { problem, stubTheorem } from '@/components/crm/memory-test-kit'
import { bindIncognitoExit, endIncognito, memoryTurnOptions, useIncognitoMode } from './memory-session'

const realFetch = window.fetch
const page = (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  useIncognitoMode.setState({ byThread: {}, live: {}, conflicts: {} })
})

const echo: ChatModelAdapter = {
  async run({ messages }) {
    const last = messages.at(-1)!.content[0]
    return { content: [{ type: 'text', text: `Re: ${last?.type === 'text' ? last.text : ''}` }] }
  },
}

async function chat(threadKey: string) {
  const held: { runtime?: AssistantRuntime; dropped: number } = { dropped: 0 }
  function Chat() {
    const runtime = useLocalRuntime(echo)
    held.runtime = runtime
    useEffect(
      () => bindIncognitoExit(runtime, () => threadKey, () => { held.dropped += 1 }),
      [runtime],
    )
    return <AssistantRuntimeProvider runtime={runtime}>chat</AssistantRuntimeProvider>
  }
  await render(<Chat />)
  const thread = () => held.runtime!.thread
  const texts = () =>
    thread().getState().messages.flatMap((message) =>
      message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])),
    )
  const say = async (text: string) => {
    thread().append(text)
    await waitFor(() => texts().includes(`Re: ${text}`))
  }
  return { held, thread, texts, say }
}

test('A1: ending Incognito drops its turns and its unsent draft, and keeps what came before', async () => {
  stubTheorem(() => ({ purged: true, postExitCatchupQueued: 0 }))
  const { held, thread, texts, say } = await chat('t-exit')
  await say('normal before')
  useIncognitoMode.getState().set('t-exit', true)
  memoryTurnOptions('t-exit', 't-exit')
  await say('private turn')
  thread().composer.setText('private draft')

  await endIncognito('t-exit')

  await waitFor(() => !texts().includes('private turn'))
  expect(texts()).toEqual(['normal before', 'Re: normal before'])
  expect(thread().composer.getState().text).toBe('')
  expect(held.dropped).toBe(1)
})

test('A1: a failed cleanup keeps Incognito and everything in it', async () => {
  stubTheorem(() => problem(500, 'Could not end the session'))
  const { thread, texts, say } = await chat('t-fail')
  useIncognitoMode.getState().set('t-fail', true)
  memoryTurnOptions('t-fail', 't-fail')
  await say('private turn')
  thread().composer.setText('private draft')

  await expect(endIncognito('t-fail')).rejects.toThrow()

  expect(useIncognitoMode.getState().byThread['t-fail']).toBe(true)
  expect(texts()).toContain('private turn')
  expect(thread().composer.getState().text).toBe('private draft')
})

test('A1: a new chat getting its durable id is not the end of Incognito', async () => {
  const { held, texts, say } = await chat('__LOCALID_new')
  useIncognitoMode.getState().set('__LOCALID_new', true)
  await say('private turn')

  // The turn learns the durable id before the chat's own state does.
  useIncognitoMode.getState().adopt('__LOCALID_new', 't-durable')

  expect(texts()).toContain('private turn')
  expect(held.dropped).toBe(0)
})
