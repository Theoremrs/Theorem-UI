import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { AssistantRuntimeProvider, ExportedMessageRepository, useLocalRuntime } from '@assistant-ui/react'
import type { AssistantRuntime, ChatModelAdapter } from '@assistant-ui/react'
import { useEffect } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { problem, stubTheorem } from '@/components/crm/memory-test-kit'
import { bindIsolationExit, endIncognito, mayLeave, memoryTurnOptions, sessionOfMessage, shareable, useIncognitoMode } from './memory-session'
import { toHistoryMessages } from './message-history'

const realFetch = window.fetch
const page = (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  useIncognitoMode.setState({ byThread: {}, sessions: {}, live: {}, conflicts: {}, movedTo: {} })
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
      () => bindIsolationExit(runtime, () => ({ localId: threadKey }), () => { held.dropped += 1 }),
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

test('an edit box left open over an ordinary message loses what was typed in the session', async () => {
  stubTheorem(() => ({ purged: true }))
  const { thread, texts, say } = await chat('t-edit-open')
  await say('normal before')
  useIncognitoMode.getState().set('t-edit-open', true)
  memoryTurnOptions('t-edit-open', 't-edit-open')
  const edit = thread().getMessageByIndex(0).composer
  edit.beginEdit()
  edit.setText('private words in an edit box')

  await endIncognito('t-edit-open')

  expect(edit.getState().isEditing).toBe(false)
  expect(JSON.stringify(thread().export())).not.toContain('private words')
  expect(texts()).toEqual(['normal before', 'Re: normal before'])
})

test('a copy made by editing a private message is private to the same session, and goes with it', async () => {
  stubTheorem(() => ({ purged: true }))
  const { thread, texts, say } = await chat('t-copy')
  await say('normal before')
  useIncognitoMode.getState().set('t-copy', true)
  memoryTurnOptions('t-copy', 't-copy')
  await say('private turn')
  const original = thread().getState().messages[2]!
  const edit = thread().getMessageById(original.id).composer
  edit.beginEdit()
  edit.setText('private turn, reworded')
  edit.send()
  await waitFor(() => texts().includes('Re: private turn, reworded'))
  const copy = thread().getState().messages[2]!
  expect(copy.id).not.toBe(original.id)
  expect(sessionOfMessage(copy.id)).toBe(sessionOfMessage(original.id))
  expect(mayLeave(copy.id, 't-copy')).toBe(true)

  await endIncognito('t-copy')

  expect(mayLeave(copy.id, 't-copy')).toBe(false)
  expect(JSON.stringify(thread().export())).not.toContain('private turn')
  // Turning Incognito on again is another session, not the one it was made in.
  useIncognitoMode.getState().set('t-copy', true)
  expect(mayLeave(copy.id, 't-copy')).toBe(false)
})

test('a message nothing is known about may not leave a chat that has been private', () => {
  expect(mayLeave('never-seen', 't-unknown')).toBe(true)
  useIncognitoMode.getState().set('t-unknown', true)
  expect(mayLeave('never-seen', 't-unknown')).toBe(false)
  useIncognitoMode.getState().set('t-unknown', false)
  expect(mayLeave('never-seen', 't-unknown')).toBe(false)
  expect(mayLeave(undefined, 't-unknown')).toBe(false)
  expect(shareable([{ id: 'never-seen' }], 't-unknown')).toEqual([])
  expect(shareable([{ id: 'never-seen' }], 't-other')).toHaveLength(1)
})

test('stored messages that arrive during a session are not taken for private ones', async () => {
  stubTheorem(() => ({ purged: true }))
  const { thread, texts } = await chat('t-late')
  useIncognitoMode.getState().set('t-late', true)
  memoryTurnOptions('t-late', 't-late')
  const stored = toHistoryMessages(
    [{ messageId: 'stored-1', role: 'user', createdAtMs: 1, parts: [{ partId: 'p', type: 'text', payload: { text: 'from the server' } }] }] as never,
    { threadId: 't-late', projectId: 'p', revision: 1 } as never,
  )
  thread().import(ExportedMessageRepository.fromArray(stored))
  expect(sessionOfMessage('stored-1')).toBeUndefined()

  await endIncognito('t-late')

  expect(texts()).toEqual(['from the server'])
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
