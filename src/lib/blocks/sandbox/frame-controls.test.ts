// SOURCING: the two bundles a hosted notebook frame carries, built by the same
// functions the page builds them with — the App bridge (`export.ts`'s
// `bundleAppBridge`, sandbox/app-bridge.ts) and the notebook runtime
// (`bundleNotebookRuntime`, sandbox/notebook.ts over views.ts) — loaded into one
// window in the order the page loads them, the page's own cells script
// (`notebooks/observable-document.ts`), the page's half of the frame handshake
// (`bridge.ts`'s `serveBridge`, which `executor.ts`'s FrameConnection hands a
// real `<iframe>`), and the page's operation for a running App
// (`app-operations.ts`'s `app.control`).
//
// What these tests hold is AC-14's agent path, which the journey test recorded as
// a gap: a mounted notebook's parametrised cell is ONE control, in the frame's
// ONE registry, so the page's registry names it, an agent's `app.control` drives
// it and the cell re-renders, and the person's pointer reaches that same control
// — not a second registry beside the bridge's.
import { afterAll, afterEach, expect, test } from 'bun:test'
import * as esbuild from 'esbuild-wasm'
import { APP_CONTROL, answerAppRequest } from '@/lib/blocks/app-operations'
import type { AppOperationHost, AppRequest } from '@/lib/blocks/app-operations'
import { serveBridge } from '@/lib/blocks/bridge'
import type { BridgeHost } from '@/lib/blocks/bridge'
import { bundleAppBridge, bundleNotebookRuntime } from '@/lib/blocks/export'
import { notebookCellsScript } from '@/lib/notebooks/observable-document'
import type { ObservableRun } from '@/lib/notebooks/observable-document'
import { CONNECT_MESSAGE, READY_MESSAGE, call, rpcOver } from './protocol'
import type {
  ControlState,
  Rpc,
  SandboxMethods,
  SandboxObservation,
} from './protocol'

/** The page's document id for the notebook mounted below. */
const DOCUMENT = 'swing-notebook'

/**
 * A notebook whose parameter is the cell's own input: `rate` is the value the
 * person's pointer moves, the cell after it draws that value, and the control the
 * agent should reach is the same `rate`.
 */
const NOTEBOOK: ObservableRun = {
  title: 'Swing',
  cells: [
    {
      id: 'rate',
      kind: 'js',
      source:
        'const rate = view(views.param(Inputs.range([0, 10], {value: 3, step: 1}), "rate"))',
    },
    { id: 'reads', kind: 'js', source: '`rate ${rate}`' },
  ],
}

/** What the page gives a frame: files, state and runs this Notebook never asks for. */
const host = (): BridgeHost => ({
  client: {
    read: async () => ({ bytes: new Uint8Array(), hash: 'sha256-test' }),
    tree: async () => [],
    write: async () => ({ hash: 'sha256-test' }),
  },
  state: {
    snapshot: () => ({}),
    set: () => {},
    delete: () => {},
    subscribe: () => () => {},
  },
  run: async (target) => ({ status: 'not-wired', target, message: 'no agent' }),
})

/**
 * The page's half of the frame handshake, as FrameConnection does it for a real
 * `<iframe>`: only the frame that said it was ready is handed a port. Here the
 * frame is this window, so the port is dispatched as the message `postMessage`
 * would carry — happy-dom's `postMessage` drops a transfer list.
 */
function pageHalf(onObservation?: BridgeHost['onObservation']): Rpc {
  const channel = new MessageChannel()
  const page = rpcOver(channel.port1)
  serveBridge(page, { ...host(), onObservation })
  const onMessage = (event: MessageEvent) => {
    if ((event.data as { type?: unknown } | null)?.type !== READY_MESSAGE)
      return
    window.removeEventListener('message', onMessage)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: CONNECT_MESSAGE },
        ports: [channel.port2],
        source: window,
      }),
    )
  }
  window.addEventListener('message', onMessage)
  return page
}

/** The page's operation for the notebook: `app.control`, on its running frame. */
const operation = (args: Record<string, unknown>): AppRequest => ({
  runId: 'run-1',
  requestRef: `ref-${String(args.action)}`,
  operation: APP_CONTROL,
  args,
  expectedRevision: 1,
})

const pageOf = (running: Rpc): AppOperationHost => ({
  running: {
    app: (id) => (id === DOCUMENT ? running : undefined),
    list: () => [{ documentId: DOCUMENT, title: NOTEBOOK.title }],
  },
  inspect: async () => {
    throw new Error('app.control inspects nothing')
  },
  load: async () => {
    throw new Error('app.control loads nothing')
  },
  notebookPage: async () => {
    throw new Error('app.control builds no page')
  },
  visible: async () => undefined,
})

/** Polls until `found` holds: the notebook's cells settle on their own schedule. */
async function until<T>(
  found: () => T | null | undefined | false,
  timeout = 20000,
): Promise<T> {
  const start = Date.now()
  for (;;) {
    const value = found()
    if (value) return value
    if (Date.now() - start > timeout) throw new Error('nothing found in time')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** The frame's registry, as the page's own script reaches it (`window.theorem`). */
const registry = () =>
  (
    window as unknown as {
      theorem?: { controls?: { list: () => Array<ControlState> } }
    }
  ).theorem?.controls

let bridgeScript: Promise<string> | undefined
let runtimeScript: Promise<string> | undefined
let page: Rpc | undefined
let started: { runtime: { dispose: () => void } } | undefined

/**
 * The frame, loaded as the page loads it: the bridge first (so the page's own
 * scripts find `window.theorem`), then the notebook runtime, then the cells the
 * page compiled.
 */
async function loadBridge(onObservation?: BridgeHost['onObservation']) {
  page = pageHalf(onObservation)
  bridgeScript ??= bundleAppBridge(esbuild)
  // The bridge defines `window.theorem` once and for all (app-bridge.ts); a
  // suite after this one loads its own bridge over the same window, so the
  // property is made removable here.
  const define = Object.defineProperty
  Object.defineProperty = ((
    target: object,
    key: PropertyKey,
    descriptor: PropertyDescriptor,
  ) =>
    define(target, key, { ...descriptor, configurable: true })) as typeof define
  try {
    ;(0, eval)(await bridgeScript)
  } finally {
    Object.defineProperty = define
  }
  return page
}

async function frame(notebook: ObservableRun = NOTEBOOK) {
  await loadBridge()
  runtimeScript ??= bundleNotebookRuntime(esbuild)
  ;(0, eval)(await runtimeScript)
  started?.runtime.dispose()
  const main = document.createElement('main')
  document.body.replaceChildren(main)
  started = (0, eval)(notebookCellsScript(notebook)) as typeof started
  return main
}

afterAll(() => {
  // The page's bridge belongs to the frame that loaded it: a suite after this
  // one brings its own (`annotate/layer.test.tsx`, `ui/stage.test.tsx`).
  delete (window as { theorem?: unknown }).theorem
})

afterEach(async () => {
  started?.runtime.dispose()
  started = undefined
  document.body.replaceChildren()
  document.querySelector('style[data-theorem-views]')?.remove()
  // A cell that ran again takes its control with it (views.ts): the watch that
  // unregisters it is a MutationObserver, so one turn of the queue is enough.
  await tick()
})

test('a notebook cell’s parameter is named by the frame’s one registry, and the agent’s operation drives it', async () => {
  const main = await frame()
  const slider = await until(() =>
    main.querySelector<HTMLInputElement>(
      '[data-cell-id="rate"] input[type="range"]',
    ),
  )
  // The inspector draws a string cell with its quotes, so the cell's text is
  // read for the value it shows, not compared whole.
  const shows = () =>
    main.querySelector('[data-cell-id="reads"]')?.textContent.trim()
  await until(() => shows()?.includes('rate 3'))

  // The page's own registry — the one the bridge serves `controls.list` from —
  // names the cell's control. Before the unification this was empty: the
  // notebook runtime kept a registry of its own beside the bridge's.
  expect(registry()?.list()).toEqual([
    {
      name: 'rate',
      label: 'rate',
      kind: 'number',
      value: 3,
      min: 0,
      max: 10,
      step: 1,
    },
  ])

  // The agent reads the same control through the page's operation.
  const listed = await answerAppRequest(
    operation({ action: 'list' }),
    pageOf(page!),
  )
  expect(listed).toEqual({
    outcome: 'applied',
    result: {
      documentId: DOCUMENT,
      controls: [
        {
          name: 'rate',
          label: 'rate',
          kind: 'number',
          value: 3,
          min: 0,
          max: 10,
          step: 1,
        },
      ],
    },
  })

  // It drives the control the person's pointer drives, and the cell that reads
  // the parameter draws the new value.
  const set = await answerAppRequest(
    operation({ action: 'set', name: 'rate', value: 8 }),
    pageOf(page!),
  )
  expect(set).toEqual({
    outcome: 'applied',
    result: {
      documentId: DOCUMENT,
      control: expect.objectContaining({ name: 'rate', value: 8 }),
    },
  })
  expect(slider.value).toBe('8')
  await until(() => shows()?.includes('rate 8'))

  // And the person's pointer is the same control: moving it is what the agent
  // reads back, through the one registry.
  slider.value = '5'
  slider.dispatchEvent(new Event('input', { bubbles: true }))
  await until(() => shows()?.includes('rate 5'))
  expect(registry()?.list()).toEqual([
    expect.objectContaining({ name: 'rate', value: 5 }),
  ])
}, 120_000)

test('the bundled App bridge drops a restored preview even when released before dispatch', async () => {
  const sent: Array<string> = []
  const rpc = await loadBridge((observation) => {
    sent.push(observation.summary)
  })
  const input = document.createElement('input')
  input.id = 'wall'
  document.body.append(input)
  const { observe } = (
    window as unknown as {
      theorem: {
        observe: (value: SandboxObservation) => Promise<{ accepted: boolean }>
      }
    }
  ).theorem
  const preview = (summary: string) =>
    observe({ kind: 'parameter_change', summary })
  let restored: Promise<{ accepted: boolean }> | undefined
  input.addEventListener('input', () => {
    restored = preview('restore')
  })
  await call<SandboxMethods, 'frame.restore_place'>(
    rpc,
    'frame.restore_place',
    {
      place: {
        fields: [
          {
            keys: ['id:wall'],
            kind: 'input:text',
            changed: true,
            value: '240',
          },
        ],
      },
    },
  )
  await call<SandboxMethods, 'module.action'>(rpc, 'module.action', {
    name: 'resume',
    payload: null,
  })
  expect(await restored).toEqual({ accepted: false })
  expect(await preview('person')).toEqual({ accepted: true })
  expect(sent).toEqual(['person'])
}, 120_000)
