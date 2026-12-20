// SOURCING: none — bun:test over ./port, which is answered with what the real owner said (recorded for the pane's own tests in terminal/crates/workbench-lineage), and the environment's stub host
import { describe, expect, test } from 'bun:test'
import recorded from '../../../../terminal/crates/workbench-lineage/tests/answers.json'
import {
  FakeLive,
  HttpError,
  op,
  stubHost,
  testEnvironment,
} from '../environment/test-host'
import { createLineagePort } from './port'

interface Said {
  operation: string
  arguments: unknown
  answer?: Record<string, unknown>
  refusal?: { code: string; reason: string }
}

const SAID = recorded as unknown as Record<string, Said[]>
const ALL = [
  'of',
  'show',
  'compare',
  'without',
  'recompute',
  'apply',
  'since',
  'seen',
].map((name) => op(`changes.${name}`))

/** What the pane asks with, for each operation of the owner. */
const KIND: Record<string, string> = {
  'changes.of': 'lineageOpen',
  'changes.show': 'lineageShow',
  'changes.compare': 'lineageCompare',
  'changes.without': 'lineageWithout',
  'changes.recompute': 'lineageRecompute',
  'changes.apply': 'lineageApply',
  'changes.since': 'lineageSince',
  'changes.seen': 'lineageSeen',
}

async function setup(operations = ALL) {
  const stub = stubHost(operations)
  const { environment } = testEnvironment(stub, new FakeLive())
  await environment.settled()
  const calls: { operation: string; body: unknown; key?: string }[] = []
  const state: { away: boolean; open: boolean; says?: Said } = {
    away: false,
    open: true,
  }
  const port = createLineagePort(environment, {
    call: (path, body, headers) => {
      const operation = path.split('/').at(-1)!
      calls.push({ operation, body, key: headers['Idempotency-Key'] })
      if (state.away) return Promise.reject(new HttpError())
      if (!state.open)
        return Promise.reject(
          new HttpError(404, { code: 'workspace_not_open' }),
        )
      const { answer, refusal } = state.says ?? { answer: {} }
      return answer
        ? Promise.resolve(answer)
        : Promise.reject(
            new HttpError(409, {
              code: refusal!.code,
              message: refusal!.reason,
            }),
          )
    },
  })
  let id = 0
  const perform = (kind: string, payload?: unknown) =>
    port.perform(
      {
        id: ++id,
        resource: { type: 'lineage', workspace: 'w1', target: { what: '' } },
        kind,
        payload,
      } as never,
      `r${id}`,
    )
  /** The pane's question that led to something the owner said. */
  const again = (said: Said) => {
    state.says = said
    const asked = said.arguments as Record<string, unknown>
    return perform(
      KIND[said.operation]!,
      said.operation === 'changes.of' ? asked.target : asked,
    )
  }
  return { stub, calls, state, perform, again }
}

/** The first thing it said to an operation, in one set of questions. */
const said = (set: string, operation: string, refused = false) =>
  SAID[set]!.find(
    (it) => it.operation === operation && refused === !!it.refusal,
  )!

describe('what the owner is asked, and what it said', () => {
  test('every question goes out as the owner was asked it', async () => {
    const t = await setup()
    for (const it of Object.values(SAID).flat()) {
      await t.again(it)
      expect(t.calls.at(-1)).toMatchObject({
        operation: it.operation,
        body: it.arguments,
      })
    }
    expect(new Set(t.calls.map((it) => it.operation)).size).toBe(ALL.length)
  })

  test('a history comes back as it is', async () => {
    const t = await setup()
    const walk = said('walk', 'changes.of')
    const answer = await t.again(walk)
    expect(answer).toEqual({
      outcome: 'accepted',
      value: { type: 'lineage', ...walk.answer } as never,
    })
  })

  test('each of the other answers has its own name', async () => {
    const t = await setup()
    const named = async (set: string, operation: string) => {
      const answer = await t.again(said(set, operation))
      return answer.outcome === 'accepted' ? answer.value?.type : answer
    }
    expect(await named('walk', 'changes.show')).toBe('lineageShown')
    expect(await named('walk', 'changes.compare')).toBe('lineageShown')
    expect(await named('walk', 'changes.without')).toBe('lineagePreview')
    expect(await named('readings', 'changes.recompute')).toBe('lineageWorked')
    expect(await named('after', 'changes.apply')).toBe('lineageApplied')
  })

  test('what is new is one history that says since when, and the first look has no such time', async () => {
    const t = await setup()
    const news = said('news', 'changes.since')
    const { history, cursor, sinceMs } = news.answer as {
      history: object
      cursor: string
      sinceMs: number
    }
    expect(await t.again(news)).toEqual({
      outcome: 'accepted',
      value: { type: 'lineage', ...history, cursor, sinceMs } as never,
    })
    const first = { ...news, answer: { ...news.answer, sinceMs: null } }
    const answer = await t.again(first)
    expect(answer).toMatchObject({ value: { cursor } })
    expect(
      answer.outcome === 'accepted' && 'sinceMs' in (answer.value ?? {}),
    ).toBe(false)
    expect(await t.perform('lineageSeen', { cursor })).toEqual({
      outcome: 'accepted',
    })
  })

  test('the receipt of what was put back leaves the texts with the owner', async () => {
    const t = await setup()
    const applied = said('after', 'changes.apply')
    // The host adds what became of the document.
    const document = { revision: 3, text: 'the whole file' }
    const answer = await t.again({
      ...applied,
      answer: { ...applied.answer, document },
    })
    expect(answer.outcome === 'accepted' && answer.value).toEqual({
      type: 'lineageApplied',
      change: applied.answer!.change,
      request: applied.answer!.request,
      path: applied.answer!.path,
      again: false,
    } as never)
  })

  test('a refusal keeps its name', async () => {
    const t = await setup()
    expect(await t.again(said('walk', 'changes.without', true))).toMatchObject({
      outcome: 'refused',
      code: 'not_removable',
    })
  })
})

describe('what can go wrong', () => {
  test('a lost answer is uncertain when something may have been written, and is not sent again', async () => {
    const t = await setup()
    t.state.away = true
    expect(await t.perform('lineageApply', {})).toMatchObject({
      outcome: 'uncertain',
    })
    expect(t.calls).toHaveLength(1)
    expect(await t.perform('lineageOpen', { what: 'file:a.md' })).toMatchObject(
      { outcome: 'failed' },
    )
    // A preview writes nothing, so nothing is uncertain.
    expect(await t.perform('lineageWithout', {})).toMatchObject({
      outcome: 'failed',
    })
  })

  test('a workspace the host had let go of is opened and asked once more', async () => {
    const t = await setup()
    t.state.open = false
    t.stub.on('open', () => {
      t.state.open = true
      return { workspace_id: 'w1', active: true, durable: true }
    })
    expect(await t.perform('lineageSeen', { cursor: 'c' })).toMatchObject({
      outcome: 'accepted',
    })
    expect(t.calls).toHaveLength(2)
    expect(t.calls[0]!.key).toBe(t.calls[1]!.key)
  })

  test('a host that keeps no changes is asked nothing', async () => {
    const t = await setup([op('run.start')])
    expect(await t.perform('lineageSince')).toMatchObject({
      outcome: 'refused',
      code: 'missing_capability',
    })
    expect(t.calls).toEqual([])
  })
})
