// SOURCING: bun:test over stories/fake-theorem; the server's own import and export are theorem-canvas's (jsoncanvas.rs), so this holds the UI's half: the file goes up and comes down byte for byte, and the new board opens
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { exportJsonCanvas } from '@/lib/theorem/canvas-wire'
import { useCanvasView } from './canvas-view'
import { importJsonCanvasFile } from './json-canvas-actions'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
let restore = () => {}
afterEach(() => restore())

// Obsidian's own spellings: paint order, ids, a key the spec does not know.
const FILE = `{
  "nodes":[
    {"id":"b","type":"text","text":"second","x":0,"y":0,"width":200,"height":80,"styleAttributes":{"x":1}},
    {"id":"a","type":"group","label":"Frame","x":-20,"y":-20,"width":300,"height":200,"color":"3"}
  ],
  "edges":[{"id":"e","fromNode":"b","toNode":"a","toEnd":"arrow","label":"in","color":"1","extra":true}],
  "metadata":{"version":"1.0-1.0"}
}`

test('an imported .canvas goes up as written and its board opens', async () => {
  let sent:
    { body: string; type: string | null; title: string | null } | undefined
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'POST /api/spaces/v1/jsoncanvas/imports': async (_, request) => {
      sent = {
        body: await request.text(),
        type: request.headers.get('content-type'),
        title: new URL(request.url).searchParams.get('title'),
      }
      return new Response(
        JSON.stringify({ revision: 1, space: { id: 'space:canvas:new' } }),
        {
          status: 201,
          headers: { 'content-type': 'application/json' },
        },
      )
    },
  })
  useCanvasView.setState({ canvas: { focus: () => {} }, trail: [] })
  await importJsonCanvasFile(new File([FILE], 'Research.canvas'))
  expect(sent?.body).toBe(FILE)
  expect(sent?.type).toBe('application/json')
  expect(sent?.title).toBe('Research')
  expect(useCanvasView.getState().trail.at(-1)).toEqual({
    spaceId: 'space:canvas:new',
    title: 'Research',
  })
})

test('an export comes down as the server wrote it, key order and unknown keys included', async () => {
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/spaces/v1/:id/jsoncanvas': () =>
      new Response(FILE, { headers: { 'content-type': 'application/json' } }),
  })
  expect(await exportJsonCanvas('space:canvas:new')).toBe(FILE)
})
