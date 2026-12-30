// SOURCING: bun:test over the page's App operations (app-operations.ts): the
// requests read off a conversation, the answers, and the receipts posted.
import { describe, expect, test } from 'bun:test'
import type { ThreadMessage } from '@assistant-ui/react'
import { onlineManager } from '@tanstack/react-query'
import { KIT_OPERATIONS } from '@/lib/kit/operations'
import { GENERATIVE_OPERATIONS } from '@/lib/generative/operations'
import { useKitStage } from '@/lib/kit/stage'
import { FACE_OPERATIONS } from '@/lib/face/operations'
import { useFaceStage } from '@/lib/face/store'
import { WORKBENCH_OPERATIONS } from '@/lib/workbench/agent/operations'
import { PYTHON_OPERATIONS } from '@/lib/python/operations'
import { clientSurfaceTurnOptions } from '@/lib/theorem/client-surface'
import { DISPLAYED_CAPABILITIES } from '@/lib/artifacts/capabilities/records'
import type { AppInspection } from './app-inspect'
import { libraryDeclarations } from './check/theorem-app.generated'
import {
  APP_OPERATIONS,
  answerAppRequest,
  appRequestsOf,
  appRequestsOfRun,
  serveAppRequests,
} from './app-operations'
import type { AppOperationHost, AppReceipt, AppRequest } from './app-operations'
import type { ObservableNotebook } from '@/lib/notebooks/forms'
import { useReciprocalControl } from './reciprocal-control'
import { actOnControl, listControls, registerControl } from './sandbox/controls'
import { call, rpcOver, serve } from './sandbox/protocol'
import type { FrameHandoffSnapshot, SandboxMethods } from './sandbox/protocol'

const CLEAN: AppInspection = {
  built: true,
  started: true,
  files: ['main.tsx'],
  problems: [],
  omitted: 0,
  typesChecked: true,
  ranMs: 1500,
  rendered: { text: 'Alder Birch', elements: 6 },
}

function host(overrides: Partial<AppOperationHost> = {}) {
  const inspected: Array<{
    html: string
    runMs?: number
    picture?: boolean
    cells?: ReadonlyArray<string>
    design?: boolean
  }> = []
  const loaded: Array<string> = []
  const notebooks: Array<ObservableNotebook> = []
  const asked: Array<string> = []
  const value: AppOperationHost = {
    running: { app: () => undefined, list: () => [] },
    inspect: async (html, options) => {
      inspected.push({ html, ...options })
      return CLEAN
    },
    load: async (documentId) => {
      loaded.push(documentId)
      const html = '<p>Saved</p>'
      return { html, form: 'html-app', publication: { form: 'html-app', title: 'Saved', html }, revision: { position: 7 } }
    },
    notebookPage: async (notebook) => {
      notebooks.push(notebook)
      return `<title>${notebook.title}</title>`
    },
    visible: async (documentId) => {
      asked.push(documentId)
      return undefined
    },
    ...overrides,
  }
  return { host: value, inspected, loaded, notebooks, asked }
}

const request = (
  args: Record<string, unknown>,
  ref = `ref-${Math.random()}`,
): AppRequest => ({
  runId: 'run-1',
  requestRef: ref,
  operation: 'app.check',
  args,
  expectedRevision: 3,
})

const operation = (data: Record<string, unknown>) =>
  ({ type: 'data', name: 'theorem-client_operation', data }) as const
const assistant = (...content: Array<ReturnType<typeof operation>>) =>
  ({
    role: 'assistant',
    content,
    metadata: { custom: { theoremRunId: 'run-1' } },
  }) as unknown as ThreadMessage

describe('the operations a turn declares', () => {
  test('app.check, which also reads library declarations, and app.control are declared within what Theorem admits of a declaration', () => {
    expect(APP_OPERATIONS.map(({ name }) => name)).toEqual(['app.check', 'app.control'])
    for (const declared of APP_OPERATIONS) {
      expect(declared.name).toMatch(/^[a-z][a-z0-9_.]{2,63}$/)
      expect(new TextEncoder().encode(declared.description).length).toBeLessThanOrEqual(1024)
      expect(JSON.stringify(declared.inputSchema).length).toBeLessThanOrEqual(
        8 * 1024,
      )
      expect(['read', 'presentation']).toContain(declared.effect)
    }
  })

  test('a send declares checking Apps and the workbench, and Kit beside them while Kit is on screen', () => {
    useKitStage.setState({ mounted: false })
    expect(clientSurfaceTurnOptions()).toEqual({
      clientOperations: [
        ...APP_OPERATIONS,
        ...PYTHON_OPERATIONS,
        ...WORKBENCH_OPERATIONS,
        ...GENERATIVE_OPERATIONS,
      ],
      clientSurface: { revision: 0, capabilities: [...DISPLAYED_CAPABILITIES] },
    })
    useKitStage.setState({ mounted: true, revision: 12 })
    try {
      const options = clientSurfaceTurnOptions()
      expect(options.clientSurface).toEqual({ revision: 12, capabilities: [...DISPLAYED_CAPABILITIES] })
      expect(options.clientOperations).toEqual([
        ...KIT_OPERATIONS,
        ...APP_OPERATIONS,
        ...PYTHON_OPERATIONS,
        ...WORKBENCH_OPERATIONS,
        ...GENERATIVE_OPERATIONS,
      ])
      // Theorem admits at most 20 operations for a run (client_operations.rs).
      expect(options.clientOperations.length).toBeLessThanOrEqual(20)
      // With Theo on screen too, every surface is declared and still within it.
      useFaceStage.setState({ mounted: true })
      const everything = clientSurfaceTurnOptions().clientOperations
      expect(everything).toEqual([
        ...KIT_OPERATIONS,
        ...APP_OPERATIONS,
        ...PYTHON_OPERATIONS,
        ...FACE_OPERATIONS,
        ...WORKBENCH_OPERATIONS,
        ...GENERATIVE_OPERATIONS,
      ])
      expect(everything.length).toBeLessThanOrEqual(20)
      expect(new Set(everything.map(({ name }) => name)).size).toBe(everything.length)
    } finally {
      useKitStage.setState({ mounted: false })
      useFaceStage.setState({ mounted: false })
    }
  })
})

describe('reading requests off a conversation', () => {
  test("the live turn's pending App requests, and nobody else's", () => {
    const messages = [
      assistant(
        operation({
          operation: 'app.check',
          requestRef: 'a',
          args: { html: '<p>Draft</p>' },
          expectedRevision: 4,
        }),
        operation({ operation: 'kit.wave', requestRef: 'b', args: {} }),
        operation({
          operation: 'app.check',
          requestRef: 'c',
          state: 'answered',
        }),
      ),
    ]
    expect(appRequestsOf(messages, true)).toEqual([
      {
        runId: 'run-1',
        requestRef: 'a',
        operation: 'app.check',
        args: { html: '<p>Draft</p>' },
        expectedRevision: 4,
      },
    ])
    // A turn that has ended has nobody waiting for an answer.
    expect(appRequestsOf(messages, false)).toEqual([])
  })

  test("a specialist's run is read by its own run id, while it works", () => {
    const working = {
      ...assistant(
        operation({
          operation: 'app.check',
          requestRef: 'w',
          args: { html: '<p>Built</p>' },
        }),
        operation({
          operation: 'app.check',
          requestRef: 'x',
          state: 'expired',
        }),
      ),
      status: { type: 'running' },
    } as ThreadMessage
    expect(appRequestsOfRun('worker-run', working)).toEqual([
      {
        runId: 'worker-run',
        requestRef: 'w',
        operation: 'app.check',
        args: { html: '<p>Built</p>' },
        expectedRevision: 0,
      },
    ])
    // A run that has ended, or one not read yet, has nothing to answer.
    const ended = {
      ...working,
      status: { type: 'complete', reason: 'stop' },
    } as ThreadMessage
    expect(appRequestsOfRun('worker-run', ended)).toEqual([])
    expect(appRequestsOfRun('worker-run', undefined)).toEqual([])
  })
})

describe('answering a check', () => {
  test('a draft is checked as it is given', async () => {
    const page = host()
    const answer = await answerAppRequest(
      request({ html: '<p>Draft</p>', runMs: 0 }),
      page.host,
    )
    expect(answer).toEqual({ outcome: 'applied', result: CLEAN })
    expect(page.inspected).toEqual([{ html: '<p>Draft</p>', runMs: 0 }])
    expect(page.loaded).toEqual([])
  })

  test('a picture is drawn only when it is asked for', async () => {
    const page = host()
    await answerAppRequest(
      request({ html: '<p>Draft</p>', picture: true }),
      page.host,
    )
    await answerAppRequest(
      request({ html: '<p>Draft</p>', picture: 'yes' }),
      page.host,
    )
    expect(page.inspected).toEqual([
      { html: '<p>Draft</p>', picture: true },
      { html: '<p>Draft</p>' },
    ])
  })

  test('design feedback is requested explicitly and returned unchanged', async () => {
    const design: AppInspection['design'] = {
      status: 'unavailable',
      reason: 'The App did not return design measurements.',
    }
    const page = host({
      inspect: async (_html, options) => ({
        ...CLEAN,
        ...(options?.design ? { design } : {}),
      }),
    })
    const answer = await answerAppRequest(
      request({ html: '<p>Draft</p>', design: true }),
      page.host,
    )
    expect(answer).toEqual({ outcome: 'applied', result: { ...CLEAN, design } })
    const ordinary = host()
    await answerAppRequest(request({ html: '<p>Draft</p>' }), ordinary.host)
    await answerAppRequest(
      request({ html: '<p>Draft</p>', design: 'yes' }),
      ordinary.host,
    )
    await answerAppRequest(
      request({ html: '<p>Draft</p>', design: true }),
      ordinary.host,
    )
    expect(ordinary.inspected).toEqual([
      { html: '<p>Draft</p>' },
      { html: '<p>Draft</p>' },
      { html: '<p>Draft</p>', design: true },
    ])
  })

  test('the operation tells the turn what a check takes within what a turn admits', () => {
    const [check] = APP_OPERATIONS
    expect(Object.keys(check.inputSchema.properties)).toEqual([
      'html',
      'artifact',
      'documentId',
      'runMs',
      'picture',
      'design',
      'library',
      'file',
      'files',
    ])
    // The server refuses a declaration whose description is over 1024 bytes.
    expect(
      new TextEncoder().encode(check.description).length,
    ).toBeLessThanOrEqual(1024)
  })

  const rainfall = {
    form: 'observable',
    title: 'Rainfall by month',
    cells: [
      { id: 'intro', kind: 'md', source: 'Rain in ${unit}, by month.' },
      { id: 'chart', kind: 'js', source: 'Plot.barY(data.rows, {x: "month", y: "mm"}).plot()' },
    ],
    data: { rows: [{ month: 'Jan', mm: 80 }] },
  }

  test('a notebook is read cell by cell, then its page is run as an App is', async () => {
    const page = host()
    const answer = await answerAppRequest(
      request({ artifact: rainfall, runMs: 0 }),
      page.host,
    )
    expect(page.notebooks.map((notebook) => notebook.title)).toEqual(['Rainfall by month'])
    expect(page.inspected).toEqual([
      { html: '<title>Rainfall by month</title>', runMs: 0, cells: ['intro', 'chart'] },
    ])
    // The Markdown cell is read as Markdown, and the name it reads is undefined.
    expect(answer).toEqual({
      outcome: 'applied',
      result: {
        ...CLEAN,
        problems: [{ kind: 'build', message: 'Cell 1 reads `unit`, which no cell defines.' }],
      },
    })
  })

  test('an App given as an artifact is checked as its html', async () => {
    const page = host()
    await answerAppRequest(
      request({ artifact: { form: 'html-app', title: 'List', html: '<p>Milk</p>' } }),
      page.host,
    )
    expect(page.inspected).toEqual([{ html: '<p>Milk</p>' }])
  })

  test('a form this page does not run first says what checks it instead', async () => {
    const page = host()
    const marimo = await answerAppRequest(
      request({ artifact: { form: 'marimo', title: 'Fit', source: 'import marimo', runtime: 'pyodide' } }),
      page.host,
    )
    expect(marimo.outcome).toBe('rejected')
    expect(marimo.reason).toContain('marimo')
    const broken = await answerAppRequest(
      request({ artifact: { form: 'observable', title: 'Empty' } }),
      page.host,
    )
    expect(broken.outcome).toBe('rejected')
    expect(broken.reason).toContain('cells')
    expect(page.inspected).toEqual([])
  })

  test('a published App is checked as it is saved, and says which revision', async () => {
    const page = host()
    const answer = await answerAppRequest(
      request({ documentId: 'app-document' }),
      page.host,
    )
    expect(page.loaded).toEqual(['app-document'])
    expect(page.inspected).toEqual([{ html: '<p>Saved</p>' }])
    expect(answer.result).toEqual({ ...CLEAN, revision: '7' })
  })

  test('a saved notebook is checked as the notebook it is saved as, the way its draft was', async () => {
    const page = host({
      load: async () => ({
        html: JSON.stringify(rainfall),
        form: 'observable',
        publication: rainfall as ObservableNotebook,
        revision: { position: 12 },
      }),
    })
    const answer = await answerAppRequest(request({ documentId: 'notebook-document' }), page.host)
    // Its page is built from the publication, not its saved JSON read as HTML.
    expect(page.notebooks.map((notebook) => notebook.title)).toEqual(['Rainfall by month'])
    expect(page.inspected).toEqual([
      { html: '<title>Rainfall by month</title>', cells: ['intro', 'chart'] },
    ])
    // Nobody has it open, so there is no open view to report.
    expect(page.asked).toEqual(['notebook-document'])
    expect(answer).toEqual({
      outcome: 'applied',
      result: {
        ...CLEAN,
        problems: [{ kind: 'build', message: 'Cell 1 reads `unit`, which no cell defines.' }],
        revision: '12',
      },
    })
  })

  test('a saved notebook someone has open adds what their view shows, apart from the check', async () => {
    const shown = {
      revision: 'r1',
      stage: 'mounted',
      cells: [{ id: 'chart', stage: 'ready', shows: 'figure' }],
    }
    const page = host({
      load: async () => ({
        html: JSON.stringify(rainfall),
        form: 'observable',
        publication: rainfall as ObservableNotebook,
        revision: { position: 12 },
      }),
      visible: async (documentId, notebook) =>
        documentId === 'notebook-document' && notebook.title === 'Rainfall by month'
          ? shown
          : undefined,
    })
    const answer = await answerAppRequest(request({ documentId: 'notebook-document' }), page.host)
    // The hidden run's own facts stay its own beside it.
    expect(answer).toMatchObject({
      outcome: 'applied',
      result: { visible: shown, started: true, revision: '12' },
    })
  })

  test('a saved artifact this page cannot read says why, and nothing runs', async () => {
    const page = host({
      load: async () => ({
        html: '{"form":"observable"',
        form: 'observable',
        unreadable: 'The saved observable source is not a publication: JSON Parse error',
        revision: { position: 3 },
      }),
    })
    const answer = await answerAppRequest(request({ documentId: 'broken' }), page.host)
    expect(answer).toEqual({
      outcome: 'rejected',
      reason: 'The saved observable source is not a publication: JSON Parse error',
    })
    expect(page.inspected).toEqual([])
  })

  test('problems are a check that was made, not one that failed', async () => {
    const found: AppInspection = {
      ...CLEAN,
      built: false,
      problems: [
        { kind: 'build', message: 'Unexpected "}"', file: 'main.tsx', line: 2 },
      ],
    }
    const answer = await answerAppRequest(
      request({ html: '<p>x</p>' }),
      host({ inspect: async () => found }).host,
    )
    expect(answer).toEqual({ outcome: 'applied', result: found })
  })

  test('a check that cannot be made says why', async () => {
    const answer = await answerAppRequest(
      request({ documentId: 'gone' }),
      host({
        load: async () => {
          throw new Error('This document is not an editable App')
        },
      }).host,
    )
    expect(answer).toEqual({
      outcome: 'failed',
      reason: 'This document is not an editable App',
    })
  })

  test('a request that names nothing, or another operation, is refused', async () => {
    expect((await answerAppRequest(request({}), host().host)).outcome).toBe(
      'rejected',
    )
    expect(
      (
        await answerAppRequest(
          { ...request({ html: '<p>x</p>' }), operation: 'app.publish' },
          host().host,
        )
      ).outcome,
    ).toBe('rejected')
  })
})

describe('acting on a running App\'s controls', () => {
  // The App's end of the bridge, serving what app-bridge.ts serves, over a real channel.
  function runningFrame() {
    const channel = new MessageChannel()
    const app = rpcOver(channel.port2)
    serve<SandboxMethods, 'controls.list'>(app, 'controls.list', () => listControls())
    serve<SandboxMethods, 'controls.act'>(app, 'controls.act', (act) => actOnControl(act))
    return rpcOver(channel.port1)
  }
  const control = (args: Record<string, unknown>): AppRequest => ({ ...request(args), operation: 'app.control' })

  test('lists, sets and presses through the functions the visible control calls, and reads back the value drawn', async () => {
    let feed = 0.037
    let paused = false
    const unregister = [
      registerControl({ name: 'feed', label: 'Feed rate', kind: 'number', min: 0.01, max: 0.09, step: 0.0001, read: () => feed, set: (value) => { feed = value as number } }),
      registerControl({ name: 'pause', label: 'Pause', kind: 'action', invoke: () => { paused = !paused } }),
    ]
    const rpc = runningFrame()
    const page = host({ running: { app: (id) => (id === 'doc-1' ? rpc : undefined), list: () => [{ documentId: 'doc-1', title: 'Gray–Scott' }] } })
    try {
      const listed = await answerAppRequest(control({ action: 'list' }), page.host)
      expect(listed).toEqual({
        outcome: 'applied',
        result: {
          documentId: 'doc-1',
          controls: [
            { name: 'feed', label: 'Feed rate', kind: 'number', value: 0.037, min: 0.01, max: 0.09, step: 0.0001 },
            { name: 'pause', label: 'Pause', kind: 'action' },
          ],
        },
      })
      // Held to the slider's range and step, as the slider would hold it.
      const set = await answerAppRequest(control({ action: 'set', name: 'feed', value: 0.12345 }), page.host)
      expect(set.result).toEqual({ documentId: 'doc-1', control: expect.objectContaining({ name: 'feed', value: 0.09 }) })
      await answerAppRequest(control({ action: 'set', name: 'feed', value: 0.05555 }), page.host)
      expect(feed).toBe(0.0556)
      await answerAppRequest(control({ action: 'invoke', name: 'pause', documentId: 'doc-1' }), page.host)
      expect(paused).toBe(true)
      const unknown = await answerAppRequest(control({ action: 'set', name: 'kill', value: 1 }), page.host)
      expect(unknown).toEqual({ outcome: 'rejected', reason: expect.stringContaining('["feed","pause"]') })
    } finally {
      for (const undo of unregister) undo()
    }
  })

  test('with no App running, or one not running, it says which are', async () => {
    expect(await answerAppRequest(control({ action: 'list' }), host().host)).toEqual({ outcome: 'rejected', reason: 'No App is running on the page.' })
    const page = host({ running: { app: () => undefined, list: () => [{ documentId: 'doc-1', title: 'A' }, { documentId: 'doc-2', title: 'B' }] } })
    expect((await answerAppRequest(control({ action: 'list' }), page.host)).reason).toBe('Name the App by documentId: doc-1 (A), doc-2 (B).')
  })

  test('app.control captures prior snapshot and records an attributed reciprocal control receipt that supports one-click undo (Spec §2.3)', async () => {
    useReciprocalControl.getState().reset()
    let wallMm = 180
    const unregister = registerControl({
      name: 'wallThicknessMm',
      label: 'Wall thickness',
      kind: 'number',
      min: 80,
      max: 400,
      step: 10,
      read: () => wallMm,
      set: (val) => {
        wallMm = val as number
      },
    })
    const channel = new MessageChannel()
    const app = rpcOver(channel.port2)
    serve<SandboxMethods, 'controls.list'>(app, 'controls.list', () => listControls())
    serve<SandboxMethods, 'controls.act'>(app, 'controls.act', (act) => actOnControl(act))
    serve<SandboxMethods, 'frame.export_state'>(app, 'frame.export_state', () => ({
      hasExporter: true,
      stateGeneration: 1,
      state: {
        schema: 'thermal/1',
        stateGeneration: 1,
        payload: { wallMm },
      },
    }))
    serve<SandboxMethods, 'frame.adopt_state'>(
      app,
      'frame.adopt_state',
      ({ snapshot }: { snapshot: FrameHandoffSnapshot }) => {
        wallMm = Number(snapshot.payload.wallMm)
        return { adopted: true }
      },
    )
    const rpc = rpcOver(channel.port1)
    const page = host({
      running: {
        app: (id) => (id === 'doc-thermal' ? rpc : undefined),
        list: () => [{ documentId: 'doc-thermal', title: 'Thermal Mass' }],
      },
    })
    try {
      const res = await answerAppRequest(
        control({ action: 'set', name: 'wallThicknessMm', value: 260, documentId: 'doc-thermal' }),
        page.host,
      )
      expect(res.outcome).toBe('applied')
      expect(wallMm).toBe(260)

      const receipt = useReciprocalControl.getState().receiptsByDocument['doc-thermal']
      expect(receipt).toBeDefined()
      expect(receipt!.actorKind).toBe('agent')
      expect(receipt!.actorLabel).toBe('Theo')
      expect(receipt!.priorControlValue).toBe(180)
      expect(receipt!.priorSnapshot?.payload).toEqual({ wallMm: 180 })

      // Undo restores prior snapshot via frame.adopt_state
      await call<SandboxMethods, 'frame.adopt_state'>(rpc, 'frame.adopt_state', {
        snapshot: receipt!.priorSnapshot!,
      })
      expect(wallMm).toBe(180)
    } finally {
      unregister()
      useReciprocalControl.getState().reset()
      channel.port1.close()
      channel.port2.close()
    }
  })
})

describe('serving requests', () => {
  test('each is answered once, in order, with the revision the run expects', async () => {
    const page = host()
    const posted: Array<[string, AppReceipt]> = []
    const post = async (asked: AppRequest, receipt: AppReceipt) => {
      posted.push([asked.requestRef, receipt])
    }
    const first = request({ html: '<p>One</p>' }, 'serve-1')
    const second = request({ html: '<p>Two</p>' }, 'serve-2')
    await serveAppRequests([first, second], post, page.host)
    // The conversation reports the same pending requests again as it re-renders.
    await serveAppRequests([first, second], post, page.host)
    expect(posted.map(([ref]) => ref)).toEqual(['serve-1', 'serve-2'])
    expect(posted[0]![1]).toEqual({
      outcome: 'applied',
      result: CLEAN,
      revision: 3,
    })
    expect(page.inspected.map(({ html }) => html)).toEqual([
      '<p>One</p>',
      '<p>Two</p>',
    ])
  })

  test('a receipt that fails to post is sent again without checking again', async () => {
    const page = host()
    let attempts = 0
    await serveAppRequests(
      [request({ html: '<p>Retry</p>' }, 'serve-retry')],
      async () => {
        attempts += 1
        if (attempts < 3) throw new Error('offline')
      },
      page.host,
      () => 1,
    )
    expect(attempts).toBe(3)
    expect(page.inspected).toHaveLength(1)
  })

  test('a receipt held while the page is offline goes once it is back, and the next check is answered', async () => {
    const page = host()
    const posted: Array<string> = []
    let attempts = 0
    const post = async (asked: AppRequest) => {
      attempts += 1
      if (attempts === 1) {
        onlineManager.setOnline(false)
        throw new Error('network down')
      }
      posted.push(asked.requestRef)
    }
    const served = serveAppRequests(
      [
        request({ html: '<p>Held</p>' }, 'serve-held'),
        request({ html: '<p>Next</p>' }, 'serve-next'),
      ],
      post,
      page.host,
      () => 0,
    )
    try {
      await Bun.sleep(20)
      expect(attempts).toBe(1)
    } finally {
      onlineManager.setOnline(true)
    }
    await served
    expect(posted).toEqual(['serve-held', 'serve-next'])
    expect(page.inspected).toHaveLength(2)
  })
})

describe('reading the declarations an App is checked against', () => {
  const ask = (args: Record<string, unknown>) =>
    answerAppRequest({
      runId: 'run-1',
      requestRef: 'ref-1',
      operation: 'app.check',
      args,
      expectedRevision: 0,
    })

  test('a library is listed with its index, and a file is read exactly as the check holds it', async () => {
    const listed = await ask({ library: '@theorem/runtime' })
    expect(listed.outcome).toBe('applied')
    const read = listed.result as {
      digest: string
      files: Array<{ name: string }>
      file: string
      text: string
    }
    expect(read.file).toBe('index.d.ts')
    expect(read.files.map((file) => file.name)).toContain('operations.d.ts')
    expect(read.text).toContain("from './operations'")
    const operations = await ask({
      library: '@theorem/runtime',
      file: 'operations.d.ts',
    })
    expect((operations.result as { text: string }).text).toBe(
      libraryDeclarations['@theorem/runtime']!['operations.d.ts']!,
    )
    // The same declarations are the same digest, whichever file is read.
    expect((operations.result as { digest: string }).digest).toBe(read.digest)
    const bridge = await ask({
      library: 'window.theorem',
      file: 'app-bridge.d.ts',
    })
    expect((bridge.result as { text: string }).text).toContain('artifacts: {')
  })

  test('several files are read at once, each as a read of it alone', async () => {
    const files = ['index.d.ts', 'operations.d.ts']
    const { outcome, result } = await ask({
      library: '@theorem/runtime',
      files: [...files, 'operations.d.ts', 'gone.d.ts'],
    })
    expect(outcome).toBe('applied')
    const held = libraryDeclarations['@theorem/runtime']!
    expect(result).toMatchObject({
      library: '@theorem/runtime',
      reads: files.map((file) => ({ file, text: held[file] })),
      missing: ['gone.d.ts'],
    })
    // The digest is the library's, so a read of one file names the same one.
    const alone = await ask({ library: '@theorem/runtime' })
    expect((result as { digest: string }).digest).toBe(
      (alone.result as { digest: string }).digest,
    )
    // One that found none of its files is refused as a single read is.
    const none = await ask({
      library: '@theorem/runtime',
      files: ['gone.d.ts'],
    })
    expect(none.outcome).toBe('rejected')
    expect(none.reason).toContain('has no file gone.d.ts')
  })

  test('a read of more than one answer holds names what it left out', async () => {
    const [library, held] = Object.entries(libraryDeclarations).find(
      ([, all]) =>
        Object.values(all).reduce((sum, text) => sum + text.length, 0) >
          96 * 1024 && Object.keys(all).length <= 32,
    )!
    const names = Object.keys(held)
    const { result } = await ask({ library, files: names })
    const { reads, omitted } = result as {
      reads: Array<{ file: string; text: string }>
      omitted: string[]
    }
    expect(omitted.length).toBeGreaterThan(0)
    expect([...reads.map(({ file }) => file), ...omitted].sort()).toEqual(
      [...names].sort(),
    )
    // Nothing is cut short: a file is whole or it is named.
    for (const { file, text } of reads) expect(text).toBe(held[file]!)
  })

  test('a library or file that is not held is refused with what there is', async () => {
    const library = await ask({ library: '@theorem/nothing' })
    expect(library.outcome).toBe('rejected')
    expect(library.reason).toContain('@theorem/runtime')
    const file = await ask({ library: '@theorem/spatial', file: 'secret.ts' })
    expect(file.outcome).toBe('rejected')
    expect(file.reason).toContain('engine.d.ts')
    expect((await ask({ library: '' })).outcome).toBe('rejected')
  })
})
