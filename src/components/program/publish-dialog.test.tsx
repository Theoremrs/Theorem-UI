// SOURCING: none — bun:test over the publish dialog and a refused run's notice, with
// test/media-theorem's fixtures in the shape of the engine's publish and catalog answers
// and its host access refusal. These show what the page does with those answers, not what
// Theorem produces.
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { installMediaFake } from '../../../test/media-theorem'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import type { ProgramDefinition } from '@/lib/program/contracts'
import { hostRefusal, hostSteps, startsOnItsOwn } from '@/lib/program/publish'
import { useProgramDoc } from '@/lib/program/store'
import {
  PublishDialog,
  RunFailure,
  Steps,
  usePublishDialog,
} from './publish-dialog'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))

let fake: ReturnType<typeof installMediaFake> | undefined
afterEach(async () => {
  await cleanup()
  usePublishDialog.getState().setOpen(false)
  useProgramDoc.getState().close()
  fake?.restore()
  fake = undefined
})

const node = (id: string, block_id: string, more: object = {}) => ({
  id,
  block_id,
  kind: 'rule',
  expression_root: id,
  inputs: [],
  outputs: [],
  bypassed: false,
  muted: false,
  ...more,
})

const graph = (more: object = {}) =>
  ({
    tenant_id: 't',
    name: 'Digest',
    intent: '',
    authority: 'advisory',
    trigger: { kind: 'manual' },
    metadata: {},
    nodes: [node('plain', 'theorem.data.filter')],
    edges: [],
    ...more,
  }) as unknown as ProgramDefinition

const risky = () =>
  graph({
    parent_program_id: 'program:parent',
    trigger: { kind: 'schedule', cron: '0 9 * * *' },
    metadata: {
      code_nodes: { sum: { runtime: 'quick_js', source: 'return 1;' } },
    },
    nodes: [
      node('plain', 'theorem.data.filter'),
      node('sum', 'theorem.code.quickjs'),
      node('face', 'theorem.person.fit'),
      node('remote', 'theorem.spatial.fuse_rig', {
        parameters: {
          workerUrl: 'https://someone:secret@worker.example/run?token=abc',
          workerToken: 'abc',
        },
      }),
      node('inner', 'theorem.compound', {
        kind: 'compound',
        interior_program_id: 'program:inner',
        pinned_content_id: 'program:inner',
      }),
    ],
  })

/** Puts a graph on screen as the engine's `load` leaves it: saved, with its content id. */
function open(program: ProgramDefinition, contentId = 'program:shown') {
  useProgramDoc.getState().open(
    {
      node_id: 'program-draft:t:1',
      program,
      content_id: contentId,
      layout: null,
      status: 'draft',
    },
    {},
  )
}

const catalog = (published: Array<string>) => () => ({
  catalog: { entries: [] },
  published_blocks: published.map((id) => ({
    id: `block:${id}`,
    published_program_id: id,
  })),
})

async function dialog(more: { failure?: string } = {}) {
  await render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
          },
        })
      }
    >
      <RunFailure failure={more.failure} />
      <PublishDialog />
    </QueryClientProvider>,
  )
}

const shown = () => document.body.textContent
const publishes = () =>
  fake!.calls.filter((call) => call.body?.action === 'publish')
const inDialog = () => document.querySelector('[role="dialog"]')!
// The button stays focusable when it is off, so it says so with ARIA.
const off = (button: Element) => button.getAttribute('aria-disabled') === 'true'
const readyButton = (label: string) =>
  waitFor(() => {
    const button = buttonNamed(inDialog(), label)
    return button && !off(button) ? button : undefined
  })
const show = () => act(async () => usePublishDialog.getState().setOpen(true))

test('the host steps of a graph are named, and plain ones are not', () => {
  expect(
    hostSteps(risky()).map((step) => [step.nodeId, step.kind, step.address]),
  ).toEqual([
    ['sum', 'code', undefined],
    ['face', 'person', undefined],
    ['remote', 'worker', 'worker.example'],
    ['inner', 'nested', undefined],
  ])
  expect(hostSteps(risky())[0]!.source).toBe('return 1;')
  expect(hostSteps(graph())).toEqual([])
  expect(startsOnItsOwn(risky())).toBe('on the schedule 0 9 * * *')
  expect(startsOnItsOwn(graph())).toBeUndefined()
})

// Theorem's own sentences.
const UNPUBLISHED =
  'sum: host_access_refused: running a code cell was refused. This program (program:shown) has no publication by anyone holding host access, so it runs without yours. Review it, have someone whose sign-in holds `execute` publish this revision with `programmable_graph_apply` (`action: publish`), then run it again. That also fixes a revision they published before.'
const NO_ACCESS =
  'sum: host_access_refused: running a code cell is limited to the person who runs this server. Ask them to do it for you, or if that is you, sign in with the credential that has the `execute` scope.'

test('a refusal says whether publishing would help', () => {
  expect(hostRefusal(UNPUBLISHED)).toBe('unpublished')
  expect(hostRefusal(NO_ACCESS)).toBe('no-access')
  expect(hostRefusal('sum: the input was empty')).toBeUndefined()
  expect(hostRefusal(undefined)).toBeUndefined()
})

test('the dialog says what publishing covers before anything is sent', async () => {
  fake = installMediaFake({ tools: { catalog: catalog([]) } })
  open(risky())
  await dialog()
  await show()
  for (const words of [
    'Steps that can reach the server',
    'sum runs code',
    'face uses the person worker',
    'remote sends data to a worker address written in this graph: worker.example',
    'inner runs another program',
    'return 1;',
    'does not say who wrote',
    'forked from another',
    'on the schedule 0 9 * * *',
    'If your sign-in has host access, publishing vouches for these',
    'Versions published earlier stay',
  ])
    expect(shown()).toContain(words)
  expect(shown()).not.toContain('secret')
  expect(shown()).not.toContain('token=abc')
  expect(publishes()).toHaveLength(0)
})

test('a graph without such steps is not warned about them', async () => {
  fake = installMediaFake({ tools: { catalog: catalog([]) } })
  open(graph())
  await dialog()
  await show()
  expect(shown()).toContain('adds it to this workspace’s tools')
  expect(shown()).not.toContain('Steps that can reach the server')
  expect(shown()).not.toContain('start on its own')
})

test('publishing sends the definition on screen and then says it is published', async () => {
  const published: Array<string> = []
  fake = installMediaFake({
    tools: {
      catalog: () => catalog(published)(),
      publish: () => {
        published.push('program:shown')
        return { program_id: 'program:shown', block_id: 'block:1' }
      },
    },
  })
  const program = graph()
  open(program)
  await dialog()
  await show()
  // Held on open while staying focusable; an immediate click does not send.
  const initialBtn = buttonNamed(inDialog(), 'Publish')!
  expect(off(initialBtn)).toBe(true)
  expect(initialBtn.disabled).toBe(false)
  await click(initialBtn)
  expect(publishes()).toHaveLength(0)

  await click(await readyButton('Publish'))
  await waitFor(() => shown().includes('Published. Run the graph'))
  expect(publishes()).toHaveLength(1)
  expect(publishes()[0]!.body.program).toEqual(
    JSON.parse(JSON.stringify(program)),
  )
  expect(publishes()[0]!.body.publication).toBeUndefined()
  expect(off(buttonNamed(inDialog(), 'Publish')!)).toBe(true)

  // An edit is another version: nothing says it is published, and it waits to be saved.
  await act(async () => useProgramDoc.getState().setIdentity({ name: 'Later' }))
  expect(shown()).not.toContain('Published. Run the graph')
  expect(shown()).toContain('not saved yet')
  const button = buttonNamed(inDialog(), 'Publish')!
  expect(off(button)).toBe(true)
  expect(button.disabled).toBe(false)
  await click(button)
  expect(publishes()).toHaveLength(1)

  // Saved under its own content id, it restarts the settle wait before Publish unlocks.
  await act(async () =>
    useProgramDoc
      .getState()
      .saved(
        'program-draft:t:1',
        'program:later',
        useProgramDoc.getState().definitionRevision,
      ),
  )
  expect(shown()).not.toContain('You have published this version')
  expect(off(buttonNamed(inDialog(), 'Publish')!)).toBe(true)
  expect(buttonNamed(inDialog(), 'Publish')!.disabled).toBe(false)
  await readyButton('Publish')
  expect(off(buttonNamed(inDialog(), 'Publish')!)).toBe(false)
})

test('two clicks before the screen catches up send one publish', async () => {
  fake = installMediaFake({
    tools: {
      catalog: catalog([]),
      publish: () => ({ program_id: 'program:shown' }),
    },
  })
  open(graph())
  await dialog()
  await show()
  const button = await readyButton('Publish')
  await act(async () => {
    button.click()
    button.click()
  })
  await waitFor(() => shown().includes('Published. Run the graph'))
  expect(publishes()).toHaveLength(1)
})

test('after a refused publish, Publish can be pressed again', async () => {
  let refused = true
  fake = installMediaFake({
    tools: {
      catalog: catalog([]),
      publish: () => {
        if (!refused) return { program_id: 'program:shown' }
        refused = false
        return new Response('{}', { status: 500 })
      },
    },
  })
  open(graph())
  await dialog()
  await show()
  await click(await readyButton('Publish'))
  await waitFor(() => publishes().length === 1)
  await click(await readyButton('Publish'))
  await waitFor(() => shown().includes('Published. Run the graph'))
  expect(publishes()).toHaveLength(2)
})

test('a version already listed as published says so', async () => {
  fake = installMediaFake({
    tools: { catalog: catalog(['program:shown']) },
  })
  open(graph())
  await dialog()
  await show()
  await waitFor(() => shown().includes('You have published this version'))
  // Publish again is held while settling, then unlocks.
  expect(off(buttonNamed(inDialog(), 'Publish again')!)).toBe(true)
  await readyButton('Publish again')
  expect(off(buttonNamed(inDialog(), 'Publish again')!)).toBe(false)
})

test('a refused publish shows why and claims nothing', async () => {
  fake = installMediaFake({
    tools: {
      catalog: catalog([]),
      publish: () =>
        new Response(
          JSON.stringify({
            ok: true,
            result: {
              ok: false,
              refusal: {
                code: 'program_cycle',
                message: 'the graph has a cycle',
              },
            },
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
    },
  })
  open(graph())
  await dialog()
  await show()
  await click(await readyButton('Publish'))
  await waitFor(() => shown().includes('the graph has a cycle'))
  expect(shown()).not.toContain('Published.')
})

test('a run refused for an unpublished version offers to publish it', async () => {
  fake = installMediaFake({
    tools: {
      catalog: catalog([]),
      publish: () => ({ program_id: 'program:shown' }),
    },
  })
  open(graph())
  useProgramDoc.getState().setRunFailure(UNPUBLISHED)
  await dialog({ failure: UNPUBLISHED })
  expect(shown()).toContain('has no publication by anyone')
  expect(shown()).toContain('Review it, publish it')
  await click(buttonNamed(document.body, 'Publish this version')!)
  await click(await readyButton('Publish'))
  await waitFor(() => shown().includes('Published. Run the graph'))
  expect(useProgramDoc.getState().run?.failure).toBeUndefined()
})

test('a run refused to someone without host access offers no publish', async () => {
  fake = installMediaFake({ tools: { catalog: catalog([]) } })
  open(graph())
  await dialog({ failure: NO_ACCESS })
  expect(shown()).toContain('The owner of this server has to publish')
  expect(buttonNamed(document.body, 'Publish this version')).toBeUndefined()
})

test('what a person vouches for is shown as it is, or said to be out of sight', async () => {
  fake = installMediaFake({
    tools: {
      catalog: catalog([]),
      publish: () =>
        new Response(
          JSON.stringify({
            ok: true,
            result: {
              ok: false,
              refusal: {
                code: 'host_access_refused',
                message: 's\u202Eum: host_access_refused',
              },
            },
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
    },
  })
  open(
    graph({
      name: 'Di\u200Bgest',
      trigger: { kind: 'schedule', cron: '0 * * * *\u202E' },
      metadata: {
        code_nodes: {
          's\u202Eum': {
            runtime: 'quick_js',
            source: 'if (a\u202E) {\n  go()\n}',
          },
          bom: { runtime: 'quick_js', source: '\uFEFF' },
          blob: { runtime: 'wasm' },
        },
      },
      nodes: [
        node('toString', 'theorem.text.template'),
        node('s\u202Eum', 'theorem.code.quickjs'),
        node('bom', 'theorem.code.quickjs'),
        node('blob', 'theorem.code.wasm'),
      ],
    }),
  )
  await dialog()
  await show()
  const pres = [...inDialog().querySelectorAll('pre')]
  expect(pres[0]!.textContent).toBe('if (a⟨U+202E⟩) {\n  go()\n}')
  expect(pres[1]!.textContent).toBe('⟨U+FEFF⟩')
  expect(shown()).toContain('“Di⟨U+200B⟩gest”')
  expect(shown()).toContain('on the schedule 0 * * * *⟨U+202E⟩')
  const items = [...inDialog().querySelectorAll('li')]
  expect(items).toHaveLength(3)
  expect(items[0]!.textContent).toContain('s⟨U+202E⟩um')
  expect(items[0]!.textContent).not.toContain('can’t be shown')
  expect(items[1]!.textContent).toContain('bom')
  expect(items[1]!.textContent).not.toContain('can’t be shown')
  expect(items[2]!.textContent).toContain('Its code can’t be shown here.')
  expect(shown()).not.toContain('toString runs code')

  // Server error text in the dialog spells out hidden/reordering characters too.
  await click(await readyButton('Publish'))
  await waitFor(() => shown().includes('s⟨U+202E⟩um: host_access_refused'))

  // Worker step.address spells out hidden/reordering characters via VisibleText.
  const { container } = await render(
    <Steps
      steps={[
        { nodeId: 'remote', kind: 'worker', address: 'host\u202E.example' },
      ]}
    />,
  )
  expect(container.textContent).toContain('host⟨U+202E⟩.example')
  expect(container.textContent).not.toContain('\u202E')
})

test('an array code_nodes entry does not classify plain nodes as code', async () => {
  fake = installMediaFake({ tools: { catalog: catalog([]) } })
  open(
    graph({
      metadata: { code_nodes: [{ runtime: 'quick_js', source: 'x' }] },
      nodes: [node('0', 'theorem.text.template')],
    }),
  )
  await dialog()
  await show()
  expect(inDialog().querySelectorAll('li')).toHaveLength(0)
  expect(shown()).not.toContain('Steps that can reach the server')
})
