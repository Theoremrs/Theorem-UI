// SOURCING: none — bun:test over ./structure and the real language owner's `symbols`, on the environment's test host. No language server is available here, so the host's document-symbols answers are fixtures in the shape the owner reads; they are not LSP output.
import { describe, expect, test } from 'bun:test'
import {
  FakeLive,
  op,
  stubHost,
  testEnvironment,
} from '../environment/test-host'
import { createLanguage } from './language'
import { createStructure, flatten } from './structure'

const range = (line: number, end = line) => ({
  start: { line, character: 0 },
  end: { line: end, character: 1 },
})

/** What a provider sends for a TypeScript module: general, semantic data. */
const TS_ANSWER = {
  provider: 'ts-fixture',
  source: 'semantic',
  revision: 3,
  symbols: [
    {
      name: 'Greeter',
      kind: 5,
      range: range(0, 5),
      selection_range: range(0),
      children: [{ name: 'greet', kind: 6, range: range(1, 3) }],
    },
    { name: 'IGreeting', kind: 11, range: range(7, 9) },
    { name: 'main', kind: 12, range: range(11, 14) },
  ],
}

/** What a Rust adapter sends: parser inference, scoped to Rust. */
const RUST_ANSWER = {
  provider: 'rust-syn-fixture',
  source: 'syntactic',
  scope: 'rust',
  revision: 3,
  partial: true,
  symbols: [
    {
      name: 'Config',
      kind: 23,
      range: range(0, 4),
      children: [{ name: 'load', kind: 12, range: range(6, 9) }],
    },
    { name: 'Render', kind: 11, range: range(11, 13) },
  ],
}

async function setup(operations = ['language.symbols']) {
  const host = stubHost(operations.map((name) => op(name)))
  let answer: unknown = {}
  let gate: Promise<void> | undefined
  host.client = {
    ...host.client,
    ide: {
      workspace: host.client.ide.workspace,
      language: {
        documentSymbols: async () => {
          const reply = answer
          await gate
          return reply
        },
      },
    },
  } as never
  const { environment } = testEnvironment(host, new FakeLive())
  await environment.settled()
  const language = createLanguage(environment as never)
  return {
    language,
    structure: createStructure(language),
    answer: (next: unknown) => void (answer = next),
    hold: () => {
      let release!: () => void
      gate = new Promise<void>((resolve) => (release = resolve))
      return () => {
        gate = undefined
        release()
      }
    },
  }
}

const request = (resourceId: string, revision = 3) => ({
  requestId: `r-${resourceId}-${revision}`,
  resourceId,
  revision,
})

describe('Structure for the Rust and TypeScript fixtures (IDE-013)', () => {
  test('a TypeScript outline is the provider’s symbols, labelled as provider data with no language scope', async () => {
    const { structure, answer } = await setup()
    answer(TS_ANSWER)
    const state = await structure.load(request('src/greeter.ts'), () => 3)
    if (state.type !== 'ready') throw new Error(`got ${state.type}`)
    expect(
      flatten(state.items).map(({ item, depth }) => [item.name, depth]),
    ).toEqual([
      ['Greeter', 0],
      ['greet', 1],
      ['IGreeting', 0],
      ['main', 0],
    ])
    expect(state.items[0]?.selectionRange).toEqual(range(0))
    expect(state.label).toEqual({
      text: 'Provider symbols (ts-fixture)',
      source: 'semantic',
      partial: false,
    })
  })

  test('a Rust outline from a parser adapter is labelled syntax-only, Rust-scoped and partial', async () => {
    const { structure, answer } = await setup()
    answer(RUST_ANSWER)
    const state = await structure.load(request('src/lib.rs'), () => 3)
    if (state.type !== 'ready') throw new Error(`got ${state.type}`)
    expect(state.items.map((item) => item.name)).toEqual(['Config', 'Render'])
    expect(state.items[0]?.children.map((item) => item.name)).toEqual(['load'])
    expect(state.label).toMatchObject({
      source: 'syntactic',
      scope: 'rust',
      partial: true,
    })
    expect(state.label.text).toBe(
      'Syntax only (rust-syn-fixture), not compiler analysis — rust-only analysis — partial, still indexing',
    )
  })

  test('items without a stable id get the path of names, so identity survives a reload', async () => {
    const { language, answer } = await setup()
    answer(TS_ANSWER)
    const done = await language.symbols(request('a.ts'))
    if (done.outcome !== 'accepted') throw new Error(done.outcome)
    expect(done.value.items[0]?.children[0]?.id).toBe('/Greeter/greet')
  })

  test('a host that lists no language.symbols is reported unavailable, not given an invented outline', async () => {
    const { structure } = await setup([])
    const state = await structure.load(request('a.ts'), () => 3)
    expect(state).toMatchObject({
      type: 'unavailable',
      code: 'missing_capability',
    })
  })

  test('an outline answered for a revision the document has left is stale, not shown', async () => {
    const { structure, answer } = await setup()
    answer(TS_ANSWER)
    expect(await structure.load(request('a.ts'), () => 4)).toEqual({
      type: 'stale',
      resourceId: 'a.ts',
      answeredAt: 3,
      current: 4,
    })
  })

  test('an older request answering after a newer one for the same document is stale', async () => {
    const { structure, answer, hold } = await setup()
    answer(TS_ANSWER)
    const release = hold()
    const older = structure.load(request('a.ts', 3), () => 3)
    const newer = structure.load(request('a.ts', 3), () => 3)
    release()
    expect((await older).type).toBe('stale')
    expect((await newer).type).toBe('ready')
  })

  test('a document outside the workspace is refused before the host is asked', async () => {
    const { structure } = await setup()
    expect(
      await structure.load(request('../secret.rs'), () => 3),
    ).toMatchObject({ type: 'unavailable', code: 'outside_workspace' })
  })
})
