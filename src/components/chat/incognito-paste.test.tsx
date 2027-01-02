// The composer as a person uses it, over the real runtime: what a long paste
// becomes in Incognito, and which requests leave the page for it.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useAui } from '@assistant-ui/react'
import type { AssistantClient } from '@assistant-ui/store'
import { act, useEffect } from 'react'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'
import { problem, stubTheorem } from '@/components/crm/memory-test-kit'
import type { StubbedRequest } from '@/components/crm/memory-test-kit'
import { toastManager } from '@/components/coss/toast'
import { useActiveMemoryFork, useIncognitoMode } from '@/lib/theorem/memory-session'
import { TheoremRuntimeProvider } from '@/lib/theorem/runtime'
import { Composer } from './composer'
import { PASTED_TEXT_MIN_LINES } from './pasted-text'

const page = (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM
const realFetch = window.fetch
const realAdd = toastManager.add
let said: string[] = []

beforeAll(() => {
  page.setURL('http://localhost:3000/')
  toastManager.add = ((toast: { title?: unknown; description?: unknown }) => {
    said.push(`${String(toast.title)} ${String(toast.description ?? '')}`)
    return ''
  })
})
afterAll(() => {
  toastManager.add = realAdd
  page.setURL('about:blank')
})
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  window.sessionStorage.clear()
  useIncognitoMode.setState({ byThread: {}, sessions: {}, live: {}, conflicts: {}, movedTo: {} })
  useActiveMemoryFork.setState({ byThread: {}, nextNewThreadFork: null })
  said = []
})

const LONG = Array.from({ length: PASTED_TEXT_MIN_LINES * 3 }, (_, line) => `zzpaste line ${line + 1}: request served`).join('\n')

let threads = 0

async function chat() {
  const id = `t-paste-${++threads}`
  const seen = stubTheorem(({ url, method }) => {
    const path = url.pathname
    if (path === '/api/memory/v1/settings') return { generativeModelsDisabled: false, pendingAnalyses: [] }
    if (path.includes('/incognito/')) return { purged: true }
    if (path.endsWith('/messages') && method === 'POST')
      return Response.json({ record: { messageId: 'm1' }, run: { runId: 'run-1' } }, { status: 201 })
    if (path.endsWith('/events'))
      return new Response(`data: ${JSON.stringify({ seq: 1, sourceEventType: 'RUN.CLOSED', payload: {} })}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    if (path.endsWith('/projects'))
      return { items: [{ projectId: 'project', title: 'Chats', instructions: '', createdAtMs: 1, revision: 1 }] }
    if (path.endsWith('/threads')) return { items: [] }
    if (/\/threads\/[^/]+$/.test(path))
      return { thread: { threadId: id, projectId: 'project', title: 'Chat', status: 'regular', selectedBranchId: 'b', revision: 1 }, messages: [] }
    return problem(404, 'Not served here')
  })
  // An upload's body is the file's own bytes, so these are answered and counted here.
  const uploaded: string[] = []
  const rest = window.fetch
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost:3000')
    if (!url.pathname.includes('/uploads')) return rest(input, init)
    uploaded.push(url.pathname)
    return Response.json({ uploadId: 'upload-1', record: { uploadId: 'upload-1' }, sha256: 'x' }, { status: 201 })
  }) as typeof fetch
  let aui: AssistantClient
  function Probe() {
    const held = useAui()
    useEffect(() => { aui = held }, [held])
    return null
  }
  const { container } = await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TheoremRuntimeProvider projectId="project" threadId={id} onThreadIdChange={() => {}}>
        <Probe />
        <Composer autoFocus={false} />
      </TheoremRuntimeProvider>
    </QueryClientProvider>,
  )
  const editor = () => container.querySelector<HTMLElement>(
    '[data-composer-ready="true"] [data-block-id][contenteditable="true"]',
  )
  await waitFor(() => aui.threadListItem().getState().remoteId === id && editor())
  await waitFor(() => container.querySelector('[data-incognito]'))
  const composer = () => aui.thread().composer().getState()
  return {
    id,
    container,
    seen,
    composer,
    editor: () => editor()!,
    uploads: () => uploaded,
    sends: () => seen.filter((r: StubbedRequest) => r.method === 'POST' && r.url.pathname.endsWith('/messages')),
    incognito: () => container.querySelector<HTMLElement>('[data-incognito]')!,
    /** A person's click on the switch and its word. */
    toggle: () => click(container.querySelector('[data-incognito]')!.closest('label')!),
  }
}

async function paste(target: Element, text: string) {
  const data = new DataTransfer()
  data.setData('text/plain', text)
  const event = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: data })
  await act(async () => {
    target.dispatchEvent(event)
    await Bun.sleep(30)
  })
}

const pressEnter = (target: Element) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
    await Bun.sleep(80)
  })

test('outside Incognito a long paste still becomes a file, and is uploaded when sent', async () => {
  const { editor, composer, uploads, sends } = await chat()
  await paste(editor(), LONG)
  await waitFor(() => composer().attachments.length === 1)
  expect(composer().attachments[0]!.name).toBe('Pasted text.txt')
  await pressEnter(editor())
  await waitFor(() => uploads().length > 0 && sends().length === 1)
})

test('in Incognito a long paste stays text in the message and nothing is uploaded', async () => {
  const { editor, composer, uploads, sends, toggle } = await chat()
  await toggle()
  await paste(editor(), LONG)
  await waitFor(() => composer().text.includes(`zzpaste line ${PASTED_TEXT_MIN_LINES * 3}:`))
  expect(composer().attachments).toHaveLength(0)
  await pressEnter(editor())
  await waitFor(() => sends().length === 1)
  expect(sends()[0]!.body).toMatchObject({ incognito: true })
  expect(String(sends()[0]!.body!.text)).toContain('zzpaste line 1:')
  expect(uploads()).toHaveLength(0)
})

test('a comparison pastes long text into the message without attaching a file', async () => {
  const { id, editor, composer, uploads, sends } = await chat()
  await act(() => useActiveMemoryFork.getState().set(id, {
    forkId: 'test-comparison',
    label: 'Comparison',
    isolationMode: 'strict',
    excludedSummary: 'A source',
    expiresAt: '2040-01-01T00:00:00Z',
  }))
  await paste(editor(), LONG)
  expect(composer().attachments).toHaveLength(0)
  await pressEnter(editor())
  await waitFor(() => sends().length === 1)
  expect(sends()[0]!.body).toMatchObject({ memoryForkId: 'test-comparison' })
  expect(String(sends()[0]!.body!.text)).toContain(LONG)
  expect(uploads()).toHaveLength(0)
})

test('switching Incognito off with a long paste unsent drops it, and no path sends or uploads it', async () => {
  const { editor, composer, seen, uploads, incognito, toggle } = await chat()
  await toggle()
  await paste(editor(), LONG)
  await waitFor(() => composer().text.includes('zzpaste line 1:'))
  await toggle()
  await waitFor(() => composer().text === '' && incognito().getAttribute('data-incognito') === 'off')
  await waitFor(() => !editor().textContent.includes('zzpaste'))
  await pressEnter(editor())
  expect(composer().attachments).toHaveLength(0)
  expect(uploads()).toHaveLength(0)
  expect(seen.filter((r) => r.method !== 'GET' && JSON.stringify(r.body ?? {}).includes('zzpaste'))).toHaveLength(0)
  expect(JSON.stringify(Object.entries(window.sessionStorage))).not.toContain('zzpaste')
})

test('a file made before Incognito was switched on is still shown as a file', async () => {
  const { container, editor, composer, uploads, toggle } = await chat()
  await paste(editor(), LONG)
  await waitFor(() => composer().attachments.length === 1)
  await toggle()
  expect(composer().attachments).toHaveLength(1)
  await waitFor(() => container.querySelector('[aria-label="Preview Pasted text.txt"]'))
  expect(container.querySelector('[data-incognito-disclosure]')!.textContent).toContain('Files cannot be uploaded here')
  expect(uploads()).toHaveLength(0)
})

test('text too long for one message is said so and left in the composer, never made a file', async () => {
  const { container, editor, composer, sends, uploads, toggle } = await chat()
  await toggle()
  await paste(editor(), 'zzpaste '.repeat(40_000))
  await waitFor(() => composer().text.length > 300_000)
  await pressEnter(editor())
  expect(sends()).toHaveLength(0)
  expect(uploads()).toHaveLength(0)
  expect(composer().attachments).toHaveLength(0)
  expect(composer().text.length).toBeGreaterThan(300_000)
  expect(said.join(' ')).toContain('too long to send')
  // The button is the other way to send, and is held to the same.
  said = []
  await click(container.querySelector('[aria-label="Send message"]')!)
  await act(() => Bun.sleep(80))
  expect(sends()).toHaveLength(0)
  expect(composer().text.length).toBeGreaterThan(300_000)
  expect(said.join(' ')).toContain('too long to send')
})

test('selected text dropped on the composer in Incognito is never made a file', async () => {
  const { container, editor, composer, uploads, toggle } = await chat()
  await toggle()
  const data = new DataTransfer()
  data.setData('text/plain', LONG)
  for (const target of [editor(), container.querySelector('[data-slot="aui_composer-shell"]')!]) {
    await act(async () => {
      target.dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: data }))
      await Bun.sleep(30)
    })
  }
  expect(composer().attachments).toHaveLength(0)
  expect(uploads()).toHaveLength(0)
})

// What an editor that reads Markdown would otherwise rewrite.
const AS_PASTED = [
  'def serve(request):',
  '    if request.ok:',
  '        return 1  # done',
  '',
  '',
  '* not a list',
  '1) nor this',
  '<div>kept</div> a_b_c **x** [y](z) \\n & &amp;',
  '```',
  'a fence of its own',
  '```',
  '\ttabbed',
  '---',
  ...Array.from({ length: PASTED_TEXT_MIN_LINES }, (_, n) => `zzpaste ${n}`),
  'last line',
].join('\n')

test('what is sent for a long paste in Incognito is exactly what was pasted', async () => {
  const { editor, sends, uploads, toggle } = await chat()
  await toggle()
  await paste(editor(), AS_PASTED)
  await act(() => Bun.sleep(100))
  await pressEnter(editor())
  await waitFor(() => sends().length === 1)
  expect(String(sends()[0]!.body!.text)).toContain(AS_PASTED)
  expect(uploads()).toHaveLength(0)
})
