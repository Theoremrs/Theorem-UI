// SOURCING: bun:test with the workspace render harness, a real ProseMirror view (editor-plugins/test-doc) under the markup host, and window.fetch answering Theorem's documents list and message routes as lib/documents/asks.test does. NP-AI-02: `@Proj` in the Ask popover offers "Project Alpha"; picking it holds a chip and sends the object as a context reference.
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, settle, waitFor } from '../../../../test/workspace'
import { AskPopover } from '@/components/handlers/markdown/ask-popover'
import { createMarkupHost } from '@/components/handlers/markdown/markup-host'
import { createFixtureServer, fixtureFetch } from '@/components/crm/fixture'
import { useDocumentAsks } from '@/lib/documents/ask-store'
import { docOf, p, viewOf } from '../editor-plugins/test-doc'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const fetched = spyOn(window, 'fetch')
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => {
  fetched.mockRestore()
  page.setURL('about:blank')
})
afterEach(() => {
  fetched.mockReset()
  cleanup()
  document.body.innerHTML = ''
})

type Send = { text: string; contextReferences: unknown }

function serve(sends: Send[]) {
  const server = createFixtureServer()
  const workshop = server.state.nodes.find((n) => n.id === 'activity:workshop')!
  server.state.nodes.push({
    ...workshop,
    id: 'activity:alpha',
    properties: { ...workshop.properties, name: 'Project Alpha' },
  })
  const graphql = fixtureFetch(server)
  fetched.mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path === '/graphql') return graphql(input, init)
    if (path.endsWith('/bootstrap'))
      return Response.json({ csrfToken: 'csrf', tenantId: 't' })
    if (path === '/api/documents/v2/documents' && request.method === 'GET')
      return Response.json({
        documents: [
          {
            documentId: 'doc-alpha',
            title: 'Project Alpha',
            documentKind: 'authored',
            collectionIds: [],
            projectionDigest: 'p',
            schema: 'theorem-document/2',
            readOnly: false,
            origin: { kind: 'user_authored' },
            actors: [],
            updatedPosition: 2,
            createdPosition: 1,
            revision: { position: 2, contentDigest: 'h' },
          },
        ],
      })
    if (path.endsWith('/messages') && request.method === 'POST') {
      const { text, contextReferences } = (await request.json()) as Send
      sends.push({ text, contextReferences })
      return Response.json({ run: { runId: 'run-1' } }, { status: 201 })
    }
    if (path.endsWith('/events'))
      return new Response(
        'data: {"seq":1,"sourceEventType":"RUN.CLOSED","payload":{}}\n\n',
        {
          headers: { 'content-type': 'text/event-stream' },
        },
      )
    return Response.json({
      thread: { selectedBranchId: 'b', revision: 1 },
      messages: [],
    })
  }) as unknown as typeof fetch)
}

const typeInto = (input: HTMLInputElement, value: string) =>
  act(async () => {
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!
    set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

test('NP-AI-02: typing @Proj in the Ask popover offers Project Alpha; picking it holds a chip and sends the context reference', async () => {
  const sends: Send[] = []
  serve(sends)
  const { view } = viewOf(docOf(p('The whole passage.')))
  const host = createMarkupHost()
  host.update(view)
  useDocumentAsks.getState().setThread('note-ai02', 'thread-ai02')
  host.store.setState({
    asking: { from: 1, to: 10, at: { x: 10, y: 10 }, mode: 'ask' },
  })
  await render(
    <AskPopover
      host={host}
      file={{
        key: 'note-ai02',
        projectId: 'project-1',
        workspaceId: 'workspace-1',
        path: 'note.md',
        title: 'Note',
      }}
      onAsked={() => {}}
    />,
  )
  const input = await waitFor(() =>
    document.querySelector<HTMLInputElement>(
      '[aria-label="Ask Theorem about this passage"]',
    ),
  )
  await typeInto(input, 'Compare with @Proj')
  const option = await waitFor(() =>
    [...document.querySelectorAll('[role="option"]')].find((o) =>
      o.textContent.includes('Project Alpha'),
    ),
  )
  await act(async () => {
    option.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
    )
  })
  const chip = await waitFor(() =>
    document.querySelector('[aria-label="Remove Project Alpha"]'),
  )
  expect(chip.textContent).toBe('@Project Alpha')
  expect(input.value).toBe('Compare with ')
  await typeInto(input, 'Compare with ')
  await act(async () => {
    input.form!.requestSubmit()
  })
  await waitFor(() => sends.length > 0)
  await settle()
  expect(sends[0]!.text).toContain('Compare with')
  expect(JSON.stringify(sends[0]!.contextReferences)).toContain(
    'activity:alpha',
  )
  expect(JSON.stringify(sends[0]!.contextReferences)).toContain('Project Alpha')
})
