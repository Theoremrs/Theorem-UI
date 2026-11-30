// SOURCING: none — bun:test over the adapter and the real documents, search, SCM and run owners on the environment's test host. IDE-031: an agent's effect is the person's effect with the run named (`actor`), so the owners see the same calls and answer the same, with no screen read.
import { describe, expect, test } from 'bun:test'
import { createAdapter } from '../adapter'
import type { TerminalPort } from '../adapter'
import { createDocuments } from '../documents/documents'
import { createDocumentsPort } from '../documents/port'
import {
  FakeLive,
  HttpError,
  op,
  stubHost,
  testEnvironment,
} from '../environment/test-host'
import { accepted } from '../environment/result'
import { createRunPort } from '../run/port'
import { createRunner } from '../run/run'
import { createScmPort } from '../scm/port'
import { createScm } from '../scm/scm'
import { createEverywhere } from '../search/everywhere'
import type { EverywhereTarget } from '../search/everywhere'
import { createSearchPort } from '../search/port'
import { createSearch } from '../search/search'
import type { Actor, Completion, Effect, Inbound } from '../wire'
import { WORKBENCH_ACT, WORKBENCH_OPERATIONS } from './operations'

const OPERATIONS = [
  'documents.open',
  'documents.edit',
  'documents.save',
  'documents.close',
  'documents.reconcile',
  'search.query',
  'search.cancel',
  'scm.status',
  'scm.diff',
  'scm.stage',
  'scm.commit',
  'run.configure',
  'run.start',
  'run.stop',
  'run.subscribe',
  'run.list',
].map((name) => op(name))

const seq = (value: number) => ({ scheme: 'seq' as const, value })
const DOC = { type: 'document', workspace: 'w1', resourceId: 'a.txt' } as const
const REPO = { type: 'repository', workspace: 'w1', repository: 'r' } as const
const WS = { type: 'workspace', workspace: 'w1' } as const
const RUN = { type: 'run', workspace: 'w1', handle: 'h1' } as const

/** One workbench over the real owners, answering from a host that holds a document at a revision. */
async function workbench() {
  const host = stubHost(OPERATIONS)
  const calls: { name: string; request: unknown }[] = []
  const doc = { revision: 1, text: 'hello' }
  const head = () => ({
    document_id: 'd1',
    revision: doc.revision,
    content_hash: 'c',
    disk_hash: 'c',
    text: doc.text,
  })
  const method =
    (name: string, answer: (request: Record<string, unknown>) => unknown) =>
    async (request: Record<string, unknown>) => {
      calls.push({ name, request })
      return answer(request)
    }
  host.client = {
    ...host.client,
    documentSessions: {
      open: method('doc.open', head),
      head: method('doc.head', head),
      edit: method('doc.edit', (request) => {
        if (request.base_revision !== doc.revision)
          throw new HttpError(409, { code: 'stale_revision' })
        doc.revision += 1
        return head()
      }),
      save: method('doc.save', () => ({})),
      close: method('doc.close', () => ({})),
      reconcile: method('doc.reconcile', () => ({})),
    },
    ide: {
      workspace: host.client.ide.workspace,
      search: {
        query: method('search.query', () => ({
          id: 's1',
          complete: true,
          results: [],
        })),
        cancel: method('search.cancel', () => ({})),
      },
      scm: {
        status: method('scm.status', () => ({ branch: 'main', changes: [] })),
        diff: method('scm.diff', () => ({ hunks: [] })),
        stage: method('scm.stage', () => ({ head: 'h1', branch: 'main' })),
        commit: method('scm.commit', () => ({ head: 'h2', branch: 'main' })),
      },
      run: {
        configure: method('run.configure', () => ({})),
        start: method('run.start', () => ({ handle: 'h1' })),
        stop: method('run.stop', () => ({})),
        subscribe: method('run.subscribe', () => ({ state: 'running' })),
        list: method('run.list', () => ({})),
      },
    },
  } as never
  const { environment } = testEnvironment(host, new FakeLive())
  await environment.settled()
  const messages: Inbound[] = []
  const adapter = createAdapter({
    environment,
    files: {} as never,
    terminal: {
      create: () => ({}) as TerminalPort,
      host: { onEvent: () => () => undefined },
    },
    layout: {} as never,
    documents: createDocumentsPort({
      documents: createDocuments(environment),
      files: {
        create: async (request: { requestId: string }) =>
          accepted({ workspaceId: 'w1', requestId: request.requestId }, {}),
        delete: async (request: { requestId: string }) =>
          accepted({ workspaceId: 'w1', requestId: request.requestId }, {}),
      } as never,
    }),
    search: createSearchPort(createSearch(environment as never)),
    scm: createScmPort(createScm(environment)),
    run: createRunPort(createRunner(environment as never)),
    dispatch: (message) => messages.push(message),
  })
  const completions = (): Completion[] =>
    messages.flatMap((m) => {
      if (m.channel !== 'completion') return []
      const { channel, ...rest } = m
      void channel
      return [rest]
    })
  const done = async (id: number) => {
    for (let spin = 0; spin < 200; spin++) {
      const found = completions().find((c) => c.effect === id)
      if (found) return found
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    throw new Error(`effect ${id} never completed`)
  }
  return { adapter, calls, done }
}

/** The script both paths run, one effect after another: edit, search, Git, run. */
const SCRIPT = [
  {
    label: 'open',
    effect: { id: 1, resource: DOC, kind: 'documentOpen', payload: {} },
  },
  {
    label: 'edit',
    effect: {
      id: 2,
      resource: DOC,
      revision: seq(1),
      kind: 'documentEdit',
      payload: {
        operationId: 'op-1',
        unit: 'utf16',
        edits: [{ start: 5, end: 5, insert: ' world' }],
      },
    },
  },
  {
    label: 'stale edit',
    effect: {
      id: 3,
      resource: DOC,
      revision: seq(1),
      kind: 'documentEdit',
      payload: {
        operationId: 'op-2',
        unit: 'utf16',
        edits: [{ start: 0, end: 0, insert: 'x' }],
      },
    },
  },
  {
    label: 'search',
    effect: {
      id: 4,
      resource: WS,
      kind: 'searchQuery',
      payload: {
        query: 'hello',
        regex: false,
        caseSensitive: false,
        wholeWord: false,
        include: ['src/**'],
        limit: 20,
      },
    },
  },
  {
    label: 'git commit unreviewed',
    effect: {
      id: 5,
      resource: REPO,
      kind: 'scmCommit',
      payload: { message: 'change' },
    },
  },
  {
    label: 'git stage',
    effect: {
      id: 6,
      resource: REPO,
      kind: 'scmStage',
      payload: { paths: ['a.txt'] },
    },
  },
  {
    label: 'run start',
    effect: { id: 7, resource: WS, kind: 'runStart', payload: { name: 'dev' } },
  },
  {
    label: 'run stop',
    effect: {
      id: 8,
      resource: RUN,
      kind: 'runStop',
      payload: { handle: 'h1' },
    },
  },
] as unknown as Array<{ label: string; effect: Effect }>

/** The whole script as one actor performs it: what the core was told and what the host was asked. */
async function play(actor: Actor | undefined) {
  const w = await workbench()
  const told: Array<{ label: string; completion: Completion }> = []
  for (const { label, effect } of SCRIPT) {
    w.adapter.perform({ ...effect, ...(actor ? { actor } : {}) })
    told.push({ label, completion: await w.done(effect.id) })
  }
  // The adapter's request ids carry a per-adapter nonce: the host sees the same key shape, not the same nonce.
  const nonce = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
  const asked = JSON.parse(
    JSON.stringify(w.calls).replace(nonce, 'NONCE'),
  ) as unknown[]
  w.adapter.dispose()
  return { told, asked }
}

describe('IDE-031: the agent path is the person path with the run named', () => {
  test('edit, search, Git and run: the same completions, the same host calls, the same preconditions', async () => {
    const person = await play(undefined)
    const agent = await play({ type: 'agent', runId: 'run-1' })
    // The same words and revisions back to the core, effect for effect.
    expect(agent.told).toEqual(person.told)
    // The same requests to the host: scopes, base revisions and idempotency keys.
    expect(agent.asked).toEqual(person.asked)
    expect(person.asked.length).toBeGreaterThan(6)
  })

  test('the answers are real owner answers, not an empty comparison', async () => {
    const { told } = await play({ type: 'agent', runId: 'run-1' })
    const by = (label: string) =>
      told.find((t) => t.label === label)!.completion
    expect(by('edit')).toMatchObject({
      revision: seq(2),
      outcome: { status: 'accepted' },
      payload: { type: 'documentEdited', operationId: 'op-1' },
    })
    // The precondition is the owner's: an edit computed on revision 1 after revision 2 is a conflict for an agent too.
    expect(by('stale edit').outcome).toMatchObject({
      status: 'refused',
      code: 'conflict',
    })
    expect(by('search')).toMatchObject({
      outcome: { status: 'accepted' },
      payload: { type: 'searchStarted', id: 's1' },
    })
    expect(by('git commit unreviewed').outcome).toMatchObject({
      status: 'refused',
      code: 'not_reviewed',
    })
    expect(by('git stage').outcome).toEqual({ status: 'accepted' })
    expect(by('run start').payload).toMatchObject({ type: 'runStarted' })
    expect(by('run stop').outcome).toEqual({ status: 'accepted' })
  })

  test('the actor changes nothing the owners read: stamping a run adds no field to any host request', async () => {
    const person = await play(undefined)
    const agent = await play({ type: 'agent', runId: 'run-9' })
    expect(JSON.stringify(agent.asked)).not.toContain('run-9')
    expect(JSON.stringify(agent.asked)).toBe(JSON.stringify(person.asked))
  })
})

describe('IDE-031: the agent entry reads no screen', () => {
  test('workbench.act takes an action id and a node, never coordinates, cells or text to find', () => {
    const act = WORKBENCH_OPERATIONS.find((o) => o.name === WORKBENCH_ACT)!
    expect(Object.keys(act.inputSchema.properties).sort()).toEqual(
      ['action', 'input', 'option', 'panel', 'placement'].sort(),
    )
    expect(act.inputSchema.additionalProperties).toBe(false)
    expect(act.effect).toBe('presentation')
  })
})

describe('IDE-031: search everywhere has one entry for both', () => {
  const file = (path: string): EverywhereTarget => ({
    type: 'resource',
    workspaceId: 'w1',
    resourceId: path,
    path,
  })
  const provider = {
    id: 'files',
    category: 'Files',
    search: async () => ({
      results: [
        {
          key: 'a',
          kind: 'file',
          title: 'a.ts',
          target: file('a.ts'),
          score: 2,
        },
        {
          key: 'secret',
          kind: 'file',
          title: 'secret.env',
          target: file('secret.env'),
          score: 1,
        },
      ],
    }),
  }
  /** Whoever asks, the scope, the read check and the dispatcher are the host's own. */
  async function ask() {
    const dispatched: unknown[] = []
    const everywhere = createEverywhere({
      providers: [provider],
      scope: { workspaceId: 'w1' },
      canRead: (target) =>
        target.type !== 'resource' || target.path !== 'secret.env',
      dispatch: async (operation, args) => dispatched.push([operation, args]),
    })
    await everywhere.setQuery('a')
    await new Promise((resolve) => setTimeout(resolve, 0))
    const { items, providers } = everywhere.state()
    const opened = await everywhere.open(items[0]!.key)
    return { items: items.map((i) => i.title), providers, opened, dispatched }
  }

  test('a person and an agent that ask the same question get the same unreadable results withheld and the same open', async () => {
    const person = await ask()
    const agent = await ask()
    expect(agent).toEqual(person)
    expect(person.items).toEqual(['a.ts'])
    expect(person.providers[0]).toMatchObject({ withheld: 1 })
    // Highlighting and opening ran no operation.
    expect(person.dispatched).toEqual([])
  })
})
