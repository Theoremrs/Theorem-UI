// SOURCING: none — bun:test over ./port, which is answered with what the real owner said (recorded for the pane's own tests in terminal/crates/workbench-work), and the environment's stub host
import { describe, expect, test } from 'bun:test'
import recorded from '../../../../terminal/crates/workbench-work/tests/answers.json'
import {
  FakeLive,
  HttpError,
  op,
  stubHost,
  testEnvironment,
} from '../environment/test-host'
import { createWorkPort } from './port'

interface Said {
  operation: string
  arguments: unknown
  answer?: Record<string, unknown>
  refusal?: { code: string; reason: string }
}

const SAID = recorded as unknown as Record<string, Said[]>
const ALL = ['list', 'open', 'show', 'relate', 'write'].map((name) =>
  op(`work.${name}`),
)

/** What the pane asks with, for each operation of the owner, and the name its answer has. */
const KIND: Record<string, [string, string]> = {
  'work.list': ['workList', 'workAll'],
  'work.open': ['workOpen', 'work'],
  'work.show': ['workShow', 'workShown'],
  'work.relate': ['workRelate', 'workProposed'],
  'work.write': ['workWrite', 'workWritten'],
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
  const port = createWorkPort(environment, {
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
        resource: { type: 'work', workspace: 'w1', target: { what: '' } },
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
      KIND[said.operation]![0],
      said.operation === 'work.list'
        ? undefined
        : said.operation === 'work.open'
          ? asked.target
          : asked,
    )
  }
  return { stub, calls, state, perform, again }
}

describe('what the owner is asked, and what it said', () => {
  test('every question goes out as the owner was asked it, and every answer comes back as it is', async () => {
    const t = await setup()
    for (const it of Object.values(SAID).flat()) {
      const answer = await t.again(it)
      expect(t.calls.at(-1)).toMatchObject({
        operation: it.operation,
        body: it.arguments,
      })
      expect(answer).toMatchObject(
        it.answer
          ? {
              outcome: 'accepted',
              value: { type: KIND[it.operation]![1], ...it.answer } as never,
            }
          : { outcome: 'refused', code: it.refusal!.code },
      )
    }
    expect(new Set(t.calls.map((it) => it.operation)).size).toBe(ALL.length)
  })

  test('what became of the document stays with the document', async () => {
    const t = await setup()
    const written = Object.values(SAID)
      .flat()
      .find((it) => it.operation === 'work.write')!
    const answer = await t.again({
      ...written,
      answer: { ...written.answer, document: { revision: 3, text: 'all' } },
    })
    expect(answer.outcome === 'accepted' && answer.value).toEqual({
      type: 'workWritten',
      ...written.answer,
    } as never)
  })
})

describe('what can go wrong', () => {
  test('a lost answer is uncertain when a relation may have been written, and is not sent again', async () => {
    const t = await setup()
    t.state.away = true
    expect(await t.perform('workWrite', {})).toMatchObject({
      outcome: 'uncertain',
    })
    expect(t.calls).toHaveLength(1)
    // A preview writes nothing, so nothing is uncertain.
    expect(await t.perform('workRelate', {})).toMatchObject({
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
    expect(await t.perform('workList')).toMatchObject({ outcome: 'accepted' })
    expect(t.calls).toHaveLength(2)
    expect(t.calls[0]!.key).toBe(t.calls[1]!.key)
  })

  test('a host that knows no linked work is asked nothing', async () => {
    const t = await setup([op('run.start')])
    expect(await t.perform('workOpen', { what: 'plan:1' })).toMatchObject({
      outcome: 'refused',
      code: 'missing_capability',
    })
    expect(t.calls).toEqual([])
  })
})
