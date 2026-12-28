import { describe, expect, test } from 'bun:test'
import type { ProgramDefinition, ProgramNode, ProgramRunReceipt } from '@/lib/program/contracts'
import { BINDINGS_SCHEMA, studioBindings, valueProblem } from './contract'
import { designText, editLayer, findLayer, readDesign, shiftLayer } from './design'
import { bindingProblems, exposables, readFields, startingWith } from './expose'
import { bindingsOf, defaultChoice, makeInterface, removeControl } from './interface'
import type { StudioInterface } from './interface'
import { compilePlan, drawnControls, undrawnControls } from './plan'
import { createRunner, isApprovalStale, isStale, shownOutput } from './runner'
import type { RunOptions, RunPort } from './runner'
import { openStudioView } from './view'
import type { AgencyProposalRow } from '@/lib/program/api'
import type { RunResult as MediaRunResult } from '@/lib/program/media-contracts'
import { hasUnsettledOutcome } from '@/lib/program/media-contracts'
import { resolveView } from '@/lib/blocks/running-apps'
import { call } from '@/lib/blocks/sandbox/protocol'
import type { SandboxMethods } from '@/lib/blocks/sandbox/protocol'

const SOURCE = `sha256:${'a'.repeat(64)}`

/** The engine's own QuickJS case: 40 and 2 answer 42. */
const quick = (source = 'return { value: input.value + tweak.increment };') =>
  ({
    name: 'sandboxed quickjs',
    nodes: [
      {
        id: 'quick',
        block_id: 'theorem.code.quickjs',
        contract: { id: 'c', name: 'QuickJS', version: '1', description: '', capabilities: [] },
        inputs: [{ id: 'value', shape_id: 'any' }],
        // The catalog's own port: the engine keys the outputs by what the cell returns.
        outputs: [{ id: 'output', shape_id: 'any' }],
        bypassed: false,
        muted: false,
        kind: 'stochastic',
        affordance_id: 'theorem.code.quickjs',
      } as ProgramNode,
    ],
    edges: [],
    metadata: { code_nodes: { quick: { runtime: 'quick_js', source } } },
  }) as unknown as ProgramDefinition

const PROGRAM = { record: 'program-draft:quick', content: 'program:sha256:one' }

function calculator(): StudioInterface {
  const { offered } = exposables(quick())
  const of = (key: string) => offered.find((one) => one.key === key)!
  return makeInterface('Calculator', PROGRAM, [
    { ...of('quick/input/value'), kind: 'number', initial: 40 },
    { ...of('quick/tweak/increment'), kind: 'number', limits: { min: 0, max: 10, step: 1 }, initial: 2 },
    { ...of('quick/output/value'), kind: 'output' },
  ])
}

const planOf = (held: StudioInterface) => compilePlan(held.design, bindingsOf(held, SOURCE))

/** An engine that adds, answering in whatever order the test settles it. */
function engine() {
  const asked: Array<RunOptions> = []
  const waiting = new Map<string, () => void>()
  const port: RunPort = {
    start: async (options) => {
      asked.push(options)
      return `run-${options.invocation_id}`
    },
    settled: (runId) =>
      new Promise((done) => waiting.set(runId, () => done({}))),
    receipt: async (runId) => {
      const options = asked.find((one) => `run-${one.invocation_id}` === runId)!
      const value = Number(options.inputs.quick!.value) + Number(options.tweaks.quick!.increment)
      return {
        run_id: runId,
        // The engine's receipt id names the program, not the run.
        receipt_id: 'program-receipt:one',
        inspections: { quick: { node_id: 'quick', outputs: { storage: 'inline', value: { value } }, pinned: false, stale: false } },
      } as unknown as ProgramRunReceipt
    },
  }
  const settle = async (at: number) => {
    waiting.get(`run-${asked[at]!.invocation_id}`)!()
    await new Promise((next) => setTimeout(next, 0))
  }
  return { port, asked, settle }
}
const tick = () => new Promise((next) => setTimeout(next, 0))

describe('what a graph offers', () => {
  test('a cell offers the fields it reads, however it reads them', () => {
    expect(readFields("const { rate } = tweak; return input.a + tweak['b'] + tweak.rate + input[key]")).toEqual({
      input: ['a'],
      tweak: ['rate', 'b'],
      returned: [],
    })
    expect(readFields('const f = () => { return { no: 1 } }; if (input.a) return { total: 1 }; return { total, count: 2 }').returned).toEqual(['total', 'count'])
    expect(readFields('return {')).toEqual({ input: [], tweak: [], returned: [] })
  })

  test('an input a wire feeds is shown with what feeds it, and never offered', () => {
    const program = quick()
    program.nodes.push({ ...program.nodes[0]!, id: 'before' })
    program.edges = [{ id: 'e', from_node: 'before', from_port: 'value', to_node: 'quick', to_port: 'value' }]
    const { offered, withheld } = exposables(program)
    expect(offered.map(({ key }) => key)).not.toContain('quick/input/value')
    expect(withheld).toContainEqual(
      expect.objectContaining({ key: 'quick/input/value', reason: 'wired', source: 'before' }),
    )
    expect(program.edges).toHaveLength(1)
  })

  test('a large graph starts with as much as is read as one panel, and the results it is for', () => {
    const program = quick()
    const cell = program.nodes[0]!
    program.nodes = Array.from({ length: 40 }, (_, n) => ({ ...cell, id: `n${n}` }))
    program.metadata = { code_nodes: Object.fromEntries(program.nodes.map(({ id }) => [id, { runtime: 'quick_js', source: 'return { value: input.value + tweak.increment };' }])) }
    // Every one but the last hands its result on.
    program.edges = program.nodes.slice(1).map(({ id }, n) => ({ id: `e${n}`, from_node: `n${n}`, from_port: 'value', to_node: id, to_port: 'other' }))
    const { offered } = exposables(program)
    const start = startingWith(program, offered)
    expect(offered.length).toBeGreaterThan(100)
    expect(start.filter(({ kinds }) => kinds[0] !== 'output')).toHaveLength(12)
    const results = start.filter(({ kinds }) => kinds[0] === 'output')
    expect(results).toHaveLength(4)
    expect(results.at(-1)!.nodeId).toBe('n39')
    // A graph that is read at once is all there.
    expect(startingWith(quick(), exposables(quick()).offered)).toEqual(exposables(quick()).offered)
  })

  test('a control whose field, node or port is gone says so by its own id', () => {
    const { controls } = calculator()
    expect(bindingProblems(controls, quick())).toEqual([])
    expect(bindingProblems(controls, quick('return { value: input.value + tweak.step };'))).toEqual([
      expect.objectContaining({ controlId: 'increment', code: 'field_missing' }),
    ])
    const gone = quick()
    gone.nodes[0]!.id = 'other'
    expect(bindingProblems(controls, gone).map(({ code }) => code)).toEqual([
      'node_missing',
      'node_missing',
      'node_missing',
    ])
  })

  test('external blocks offer their verified tweakable declared parameters and withhold wired or non-tweakable ones', () => {
    const mediaProgram = {
      name: 'Image to mixed artifact',
      nodes: [
        {
          id: 'generate',
          block_id: 'theorem.media.image_generate',
          kind: 'sink',
          effect: 'external',
          bypassed: false,
          muted: false,
          parameters: { prompt: 'A sunlit courtyard', model_id: 'google/gemini-2.5-flash-image', aspect_ratio: '4:3' },
          contract: {
            id: 'contract:theorem.media.image_generate',
            name: 'Generate Image',
            version: '1.0.0',
            description: '',
            capabilities: [
              {
                name: 'image_generate',
                description: '',
                has_side_effects: true,
                input_schema: {
                  type: 'object',
                  properties: {
                    prompt: { type: 'string', title: 'Prompt', default: '', 'x-control': 'textarea' },
                    model_id: {
                      type: 'string',
                      title: 'Model',
                      enum: ['google/gemini-2.5-flash-image', 'openai/gpt-5-image'],
                      default: 'google/gemini-2.5-flash-image',
                    },
                    aspect_ratio: { type: 'string', title: 'Aspect ratio', enum: ['1:1', '4:3'], default: '4:3' },
                  },
                },
              },
            ],
          },
          inputs: [{ id: 'prompt', shape_id: 'theorem.text.v1' }],
          outputs: [{ id: 'asset', shape_id: 'theorem.media.asset.v1' }],
        },
        {
          id: 'artifact',
          block_id: 'theorem.artifact.compose_mixed',
          kind: 'sink',
          effect: 'advisory',
          bypassed: false,
          muted: false,
          parameters: { title: 'Visual study' },
          contract: {
            id: 'contract:compose_mixed',
            name: 'Compose Mixed',
            version: '1.0.0',
            description: '',
            capabilities: [
              {
                name: 'compose',
                description: '',
                has_side_effects: false,
                input_schema: {
                  type: 'object',
                  properties: {
                    title: { type: 'string', title: 'Title', default: 'Visual study' },
                  },
                },
              },
            ],
          },
          inputs: [{ id: 'media', shape_id: 'theorem.media.asset.v1' }],
          outputs: [{ id: 'artifact', shape_id: 'theorem.artifact.mixed.v1' }],
        },
      ],
      edges: [{ id: 'e1', from_node: 'generate', from_port: 'asset', to_node: 'artifact', to_port: 'media' }],
      metadata: {},
    } as unknown as ProgramDefinition

    const { offered, withheld } = exposables(mediaProgram)
    const prompt = offered.find((one) => one.key === 'generate/tweak/prompt')
    const model = offered.find((one) => one.key === 'generate/tweak/model_id')
    const ratio = offered.find((one) => one.key === 'generate/tweak/aspect_ratio')
    expect(prompt).toMatchObject({
      label: 'Prompt',
      kinds: ['text'],
      initial: 'A sunlit courtyard',
      target: { kind: 'runTweak', nodeId: 'generate', field: 'prompt' },
    })
    expect(model).toMatchObject({
      label: 'Model',
      kinds: ['choice'],
      limits: { options: ['google/gemini-2.5-flash-image', 'openai/gpt-5-image'] },
      initial: 'google/gemini-2.5-flash-image',
      target: { kind: 'runTweak', nodeId: 'generate', field: 'model_id' },
    })
    expect(ratio).toMatchObject({
      label: 'Aspect ratio',
      kinds: ['choice'],
      limits: { options: ['1:1', '4:3'] },
      initial: '4:3',
    })
    // Non-tweakable blocks stay withheld as graph definition parameters.
    expect(withheld).toContainEqual(
      expect.objectContaining({ key: 'artifact/parameter/title', reason: 'definition', source: 'artifact' }),
    )

    // defaultChoice preserves real kind, limits, and initial from node parameters.
    const made = makeInterface('Image to mixed artifact', PROGRAM, offered.map(defaultChoice))
    expect(made.controls.find((c) => c.id === 'prompt')).toMatchObject({ kind: 'text', initial: 'A sunlit courtyard' })
    expect(made.controls.find((c) => c.id === 'model')).toMatchObject({
      kind: 'choice',
      limits: { options: ['google/gemini-2.5-flash-image', 'openai/gpt-5-image'] },
      initial: 'google/gemini-2.5-flash-image',
    })

    // Wiring `prompt` moves it from offered into withheld (reason: 'wired').
    const wiredProgram: ProgramDefinition = {
      ...mediaProgram,
      edges: [
        ...mediaProgram.edges,
        { id: 'e2', from_node: 'upstream', from_port: 'text', to_node: 'generate', to_port: 'prompt' },
      ],
    }
    const afterWire = exposables(wiredProgram)
    expect(afterWire.offered.map((one) => one.key)).not.toContain('generate/tweak/prompt')
    expect(afterWire.withheld).toContainEqual(
      expect.objectContaining({ key: 'generate/tweak/prompt', reason: 'wired', source: 'upstream' }),
    )
    expect(bindingProblems(made.controls, wiredProgram)).toContainEqual(
      expect.objectContaining({ controlId: 'prompt', code: 'wired' }),
    )
  })

  test('shownOutput reads direct media and mixed artifact values on runOutput controls', () => {
    const assetControl = {
      id: 'generateResult',
      node: 'generateResult-layer',
      kind: 'output' as const,
      target: { kind: 'runOutput' as const, nodeId: 'generate', port: 'asset' },
    }
    const mediaPayload = { assetId: 'asset:sha256:abc', mediaType: 'image/png', prompt: 'Courtyard' }
    const receipt = {
      run_id: 'run-media',
      receipt_id: 'program-receipt:media',
      inspections: {
        generate: {
          node_id: 'generate',
          outputs: { storage: 'inline', value: mediaPayload },
          pinned: false,
          stale: false,
        },
      },
    } as unknown as ProgramRunReceipt
    expect(shownOutput(assetControl, { runId: 'run-media', values: {}, receipt })).toEqual({
      kind: 'value',
      value: mediaPayload,
    })
    // Still returns missing for an arbitrary object lacking the named port.
    const emptyReceipt = {
      ...receipt,
      inspections: {
        generate: { node_id: 'generate', outputs: { storage: 'inline', value: { other: 1 } }, pinned: false, stale: false },
      },
    } as unknown as ProgramRunReceipt
    expect(shownOutput(assetControl, { runId: 'run-media', values: {}, receipt: emptyReceipt })).toEqual({
      kind: 'missing',
    })
  })
})

describe('the binding record', () => {
  test('names owners and holds nothing else', () => {
    const record = bindingsOf(calculator(), SOURCE)
    expect(studioBindings.parse(record)).toEqual(record)
    expect(record.schema).toBe(BINDINGS_SCHEMA)
    const with_ = (over: object) =>
      studioBindings.safeParse({ ...record, controls: [{ ...record.controls[0]!, ...over }] }).success
    expect(with_({ onClick: 'alert(1)' })).toBe(false)
    expect(with_({ target: { kind: 'runTweak', nodeId: 'quick', field: 'x', url: 'https://a' } })).toBe(false)
    expect(with_({ kind: 'action' })).toBe(false)
    expect(studioBindings.safeParse({ ...record, program: undefined }).success).toBe(false)
    expect(
      studioBindings.safeParse({ ...record, controls: [record.controls[0], record.controls[0]] }).success,
    ).toBe(false)
  })

  test('a value outside what a control takes is refused in words', () => {
    const [, increment] = calculator().controls
    expect(valueProblem(increment!, 11)).toBe('The largest value is 10.')
    expect(valueProblem(increment!, Number.NaN)).toBe('Enter a number.')
    expect(valueProblem(increment!, 3)).toBeUndefined()
  })
})

describe('the design', () => {
  test('is drawn from its layers, in reading order, with its labels', () => {
    const plan = planOf(calculator())
    expect(drawnControls(plan.root)).toEqual(['value', 'increment', 'run', 'quickResult'])
    expect(plan.limits).toEqual([])
    expect(JSON.stringify(plan)).toContain('"labels":"increment"')
    expect(JSON.stringify(plan)).toContain('var(--ink)')
  })

  test('moving, renaming and restyling a control changes neither its id nor what it is bound to', () => {
    const held = calculator()
    const field = findLayer(held.design, 'increment-layer')!.parent!
    const moved = shiftLayer(held.design, field.id, -1)
    const renamed = editLayer(moved, 'increment-label', { content: 'Schrittweite', name: 'anything' })
    const next = { ...held, design: renamed }
    expect(drawnControls(planOf(next).root)).toEqual(['increment', 'value', 'run', 'quickResult'])
    expect(bindingsOf(next, SOURCE).controls).toEqual(bindingsOf(held, SOURCE).controls)
  })

  test('a layer deleted in the editor leaves its control unresolved, not bound to another', () => {
    const held = calculator()
    const design = readDesign(designText(held.design))
    const field = findLayer(design, 'increment-field')!.layer
    field.children = field.children!.filter(({ id }) => id !== 'increment-layer')
    // Another layer with the same name is not a replacement for it.
    field.children.push({ type: 'slider', id: 'drawn-later', name: 'Increment' })
    const plan = planOf({ ...held, design })
    expect(undrawnControls(plan, held.controls)).toEqual(['increment'])
    expect(plan.limits).toEqual([
      { layerId: 'drawn-later', name: 'Increment', what: 'A page does not draw a slider layer.' },
    ])
  })

  test('S06: a copy of a component holds no control, and a layer inside it is never taken for the one it copies', () => {
    const held = calculator()
    const design = readDesign(designText(held.design))
    const field = findLayer(design, 'increment-field')!.layer
    const board = findLayer(design, held.artboard)!.layer
    // The editor made the field a component and put a copy beside it: the copy names it, and
    // its insides are only ever `copy__increment-layer`, as the editor draws them.
    Object.assign(field, { reusable: true })
    board.children!.push({ type: 'ref', id: 'copy', name: 'Increment', ref: field.id })
    const copied = { ...held, design }
    const plan = planOf(copied)
    expect(drawnControls(plan.root)).toEqual(drawnControls(planOf(held).root))
    expect(undrawnControls(plan, held.controls)).toEqual([])
    expect(plan.limits).toEqual([
      { layerId: 'copy', name: 'Increment', what: 'A page does not draw a copy of a component. Detach it in the canvas to use it here.' },
    ])
    for (const inner of ['copy__increment-layer', 'copy__increment-label']) {
      expect(findLayer(design, inner)).toBeUndefined()
      expect(() => editLayer(design, inner, { content: 'Changed' })).toThrow()
      expect(designText(shiftLayer(design, inner, 1))).toBe(designText(design))
    }
    // Reordered, the component's own layers keep their ids and what is bound to them.
    const moved = { ...copied, design: shiftLayer(design, 'copy', -1) }
    expect(bindingsOf(moved, SOURCE).controls).toEqual(bindingsOf(held, SOURCE).controls)
    // Detached, the copy is layers of its own under fresh ids. None of them is a control.
    const detached = readDesign(designText(design))
    const at = findLayer(detached, held.artboard)!.layer
    at.children = at.children!.map((one) =>
      one.id === 'copy' ? { type: 'frame', id: 'fresh-1', name: 'Increment', children: [{ type: 'text', id: 'fresh-2', content: 'Increment' }] } : one,
    )
    const after = planOf({ ...held, design: detached })
    expect(after.limits).toEqual([])
    expect(drawnControls(after.root)).toEqual(drawnControls(planOf(held).root))
  })

  test('what this app does not read of a design is kept as it was', () => {
    const text = JSON.stringify({
      version: '1.0.0',
      editorMeta: { zoom: 2 },
      children: [{ type: 'path', id: 'p', d: 'M0 0', animations: [{ a: 1 }] }],
    })
    expect(designText(readDesign(text))).toBe(text)
    expect(() => readDesign('{"version":"1","children":[{"type":"a","id":"x"},{"type":"b","id":"x"}]}')).toThrow('share the id')
  })

  test('removing a control takes the layers made for it and nothing else', () => {
    const held = removeControl(calculator(), 'increment')
    expect(findLayer(held.design, 'increment-field')).toBeUndefined()
    expect(drawnControls(planOf(held).root)).toEqual(['value', 'run', 'quickResult'])
  })
})

describe('running', () => {
  const answerOf = (runner: ReturnType<typeof createRunner>, held: StudioInterface) =>
    shownOutput(held.controls.at(-1)!, runner.store.getState().result)

  test('nothing runs until it is asked for, and each press is one run of its own', async () => {
    const held = calculator()
    const { port, asked, settle } = engine()
    const runner = createRunner(() => held.controls, port)
    // A drag through many values is a draft.
    for (const value of [3, 4, 5, 2]) runner.set('increment', value)
    expect(asked).toEqual([])

    void runner.start()
    void runner.start()
    await tick()
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ inputs: { quick: { value: 40 } }, tweaks: { quick: { increment: 2 } } })
    await settle(0)
    expect(answerOf(runner, held)).toEqual({ kind: 'value', value: 42 })

    runner.set('increment', 3)
    expect(isStale(runner.store.getState())).toBe(true)
    void runner.start()
    await tick()
    await settle(1)
    expect(answerOf(runner, held)).toEqual({ kind: 'value', value: 43 })
    expect(asked[1]!.invocation_id).not.toBe(asked[0]!.invocation_id)
    expect(runner.store.getState()).toMatchObject({ starts: 2 })
    expect(isStale(runner.store.getState())).toBe(false)
  })

  test('a value a control does not take starts nothing', async () => {
    const held = calculator()
    const { port, asked } = engine()
    const runner = createRunner(() => held.controls, port)
    runner.set('increment', 99)
    await runner.start()
    expect(asked).toEqual([])
  })

  test('a start whose answer was lost is sent again as the same request', async () => {
    const held = calculator()
    const { port, asked, settle } = engine()
    let lose = true
    const runner = createRunner(() => held.controls, {
      ...port,
      start: async (options) => {
        const id = await port.start(options)
        if (lose) {
          lose = false
          throw new TypeError('Failed to fetch')
        }
        return id
      },
    })
    await runner.start()
    expect(runner.store.getState()).toMatchObject({ status: 'idle', failure: 'Failed to fetch', starts: 1 })
    void runner.start()
    await tick()
    expect(asked[1]).toEqual(asked[0])
    await settle(1)
    expect(answerOf(runner, held)).toEqual({ kind: 'value', value: 42 })
    expect(runner.store.getState().starts).toBe(1)
  })

  test('a failure keeps the last good result and marks it out of date', async () => {
    const held = calculator()
    const { port, settle } = engine()
    const runner = createRunner(() => held.controls, port)
    void runner.start()
    await tick()
    await settle(0)
    const broken = createRunner(() => held.controls, { ...port, settled: async () => ({ failure: 'quick: it threw' }) })
    broken.store.setState({ result: runner.store.getState().result })
    await broken.start()
    expect(answerOf(broken, held)).toEqual({ kind: 'value', value: 42 })
    expect(isStale(broken.store.getState())).toBe(true)
  })

  test('S11: a run that is refused is not asked for again, and the next press is a request of its own', async () => {
    const held = calculator()
    const { port, asked } = engine()
    let refusal: unknown = Object.assign(new Error('This run needs your approval again: its price changed.'), { statusCode: 409 })
    const runner = createRunner(() => held.controls, {
      ...port,
      start: async (options) => {
        const answer = port.start(options)
        if (refusal) throw refusal
        return answer
      },
    })
    await runner.start()
    expect(runner.store.getState()).toEqual({ values: { value: 40, increment: 2 }, status: 'idle', starts: 1, failure: 'This run needs your approval again: its price changed.', uncertain: undefined })
    await tick()
    expect(asked).toHaveLength(1)
    refusal = undefined
    void runner.start()
    await tick()
    expect(new Set(asked.map(({ invocation_id }) => invocation_id)).size).toBe(2)
  })

  test('S12: when a run may no longer be seen, what was shown of it goes, and the run is left to its owner', async () => {
    const held = calculator()
    const { port, settle, asked } = engine()
    const runner = createRunner(() => held.controls, port)
    void runner.start()
    await tick()
    await settle(0)
    const shut = createRunner(() => held.controls, { ...port, settled: async () => ({}), receipt: () => Promise.reject(Object.assign(new Error('Not yours to see.'), { statusCode: 403 })) })
    shut.store.setState({ result: runner.store.getState().result })
    await shut.start()
    expect(shut.store.getState().failure).toBe('Not yours to see.')
    expect(shut.store.getState().result).toBeUndefined()
    // The graph itself could not be opened any more.
    runner.forget()
    expect(answerOf(runner, held)).toEqual({ kind: 'none' })
    expect(asked).toHaveLength(2)
  })

  test('S11: paid runs quote first, invalidate on changed inputs, requote on engine refusal, and block retry until uncertain outcomes reconcile', async () => {
    const held = calculator()
    const { port, asked, settle } = engine()
    const proposalFor = (id: string, increment: unknown): AgencyProposalRow => ({
      id,
      program_id: PROGRAM.content,
      what_changed: `Run with increment ${String(increment)}`,
      action_class: 'program.run',
      target_identity: 'program:Calculator',
      disclosures: [],
      risk_tier: 'low',
      reversibility: 'irreversible',
      expires_at_ms: Date.now() + 60_000,
      authoritative_state: 'awaiting_approval',
      trigger_refs: ['manual:1'],
      effects: [
        {
          nodeId: 'quick',
          operation: 'image_generate',
          modelId: 'google/gemini-2.5-flash-image',
          endpointHost: 'openrouter.ai',
          outputCount: 1,
          inputs: [],
          maxCostMicroUsd: 40_000,
          billable: true,
        },
      ],
    })

    const approvedProposals: Array<string> = []
    const declinedProposals: Array<string> = []
    let currentSettlement: MediaRunResult | undefined
    let preapproved = false
    let quoteSeq = 0

    const paidPort: RunPort = {
      ...port,
      authorize: async (options) => {
        if (preapproved) {
          preapproved = false
          return { kind: 'admitted', authorization: { approval_receipt_id: 'receipt-old' } }
        }
        return { kind: 'approval', proposal: proposalFor(`prop-${++quoteSeq}`, options.tweaks.quick?.increment) }
      },
      requestQuote: async (options) => ({
        kind: 'approval',
        proposal: proposalFor(`prop-${++quoteSeq}`, options.tweaks.quick?.increment),
      }),
      approve: async (proposal) => {
        approvedProposals.push(proposal.id)
        return { approval_receipt_id: `receipt-${proposal.id}`, agency_proposal_id: proposal.id }
      },
      decline: async (proposal) => {
        declinedProposals.push(proposal.id)
      },
      start: async (options, authorization) => {
        if (authorization?.approval_receipt_id === 'receipt-old') {
          throw Object.assign(new Error('approval_does_not_cover_request'), {
            statusCode: 400,
            code: 'approval_does_not_cover_request',
          })
        }
        return port.start(options, authorization)
      },
      settlement: async () => currentSettlement,
    }

    const runner = createRunner(() => held.controls, paidPort)

    // 1. First start requests a quote and does NOT dispatch.
    await runner.start()
    expect(asked).toHaveLength(0)
    expect(runner.store.getState().starts).toBe(0)
    expect(runner.store.getState().approval?.proposal.id).toBe('prop-1')
    expect(isApprovalStale(held.controls, runner.store.getState())).toBe(false)

    // 2. Editing a quoted input invalidates the quote; approve refuses without dispatching.
    runner.set('increment', 5)
    expect(isApprovalStale(held.controls, runner.store.getState())).toBe(true)
    await runner.approve()
    expect(approvedProposals).toEqual([])
    expect(asked).toHaveLength(0)
    expect(runner.store.getState().failure).toContain('inputs changed')

    // 3. Declining clears the stale quote; requesting again gets a fresh quote for increment=5.
    await runner.decline()
    expect(declinedProposals).toEqual(['prop-1'])
    expect(runner.store.getState().approval).toBeUndefined()
    await runner.start()
    expect(runner.store.getState().approval?.proposal.id).toBe('prop-2')

    // 4. Approving starts the run; editing during the in-flight run starts nothing extra.
    const approving = runner.approve()
    await tick()
    expect(approvedProposals).toEqual(['prop-2'])
    expect(asked).toHaveLength(1)
    expect(asked[0]!.tweaks.quick?.increment).toBe(5)
    runner.set('increment', 6)
    expect(asked).toHaveLength(1)
    await settle(0)
    await approving
    expect(answerOf(runner, held)).toEqual({ kind: 'value', value: 45 })
    expect(isStale(runner.store.getState())).toBe(true)

    // 5. Engine refusal (`approval_does_not_cover_request`) on a pre-approved receipt
    //    requotes cleanly instead of dispatching.
    preapproved = true
    await runner.start()
    expect(asked).toHaveLength(1)
    expect(runner.store.getState().approval?.proposal.id).toBe('prop-3')

    // 6. Uncertain outcome blocks retry (both direct start and openStudioView invoke) until reconciled.
    currentSettlement = {
      run_id: `run-uncertain`,
      program_id: PROGRAM.content,
      status: 'failed',
      outputs: [],
      effects: [
        {
          nodeId: 'quick',
          effectId: 'effect-1',
          state: 'effect_unknown',
          outcome: null,
          reservedMicroUsd: 40_000,
          actualCostMicroUsd: null,
          resolution: null,
        },
      ],
    }
    expect(hasUnsettledOutcome(currentSettlement)).toBe(true)
    const runUncertain = runner.approve()
    await tick()
    await settle(1)
    await runUncertain
    expect(asked).toHaveLength(2)
    expect(hasUnsettledOutcome(runner.store.getState().settlement)).toBe(true)

    // Direct start is refused while unsettled.
    await runner.start()
    expect(asked).toHaveLength(2)
    expect(runner.store.getState().failure).toContain('Settle the unfinished provider request')

    // Programmatic openStudioView invoke is also refused while unsettled.
    const tracked = openStudioView({
      id: 'calc',
      title: 'Calculator',
      controls: () => held.controls,
      labels: () => ({}),
      runner,
      held: () => undefined,
    })
    try {
      await tick()
      const resolved = resolveView({ viewId: tracked.viewId })
      expect(resolved.ok).toBe(true)
      if (!resolved.ok) throw new Error('expected open view')
      await expect(
        call<SandboxMethods, 'controls.act'>(resolved.rpc, 'controls.act', {
          name: 'run',
          action: 'invoke',
        }),
      ).rejects.toThrow('Settle the unfinished provider request')
      expect(asked).toHaveLength(2)

      // Once reconciled, start works again (and asks for fresh approval, never auto-approving via invoke).
      currentSettlement = {
        ...currentSettlement,
        effects: [
          {
            ...currentSettlement.effects[0]!,
            state: 'reconciled',
            reservedMicroUsd: 0,
            actualCostMicroUsd: 0,
            resolution: { resolution: 'not_carried_out' },
          },
        ],
        settlement: { status: 'failed', code: 'effect_resolved' },
      }
      await runner.refreshSettlement()
      expect(hasUnsettledOutcome(runner.store.getState().settlement)).toBe(false)

      await call<SandboxMethods, 'controls.act'>(resolved.rpc, 'controls.act', {
        name: 'run',
        action: 'invoke',
      })
      // Agent invoke stops at pending approval and NEVER calls approve/start!
      expect(asked).toHaveLength(2)
      expect(runner.store.getState().approval?.proposal.id).toBe('prop-4')
      expect(approvedProposals).toEqual(['prop-2', 'prop-3'])
    } finally {
      tracked.untrack()
    }
  })

  test('S07: adopt takes updated definition defaults for untouched controls while keeping local overrides and live edits', () => {
    const v1 = calculator()
    const v2: StudioInterface = {
      ...v1,
      controls: v1.controls.map((c) =>
        c.id === 'increment' ? { ...c, initial: 8 } : c,
      ),
    }
    let current = v1
    const { port } = engine()
    // Placement has an unrelated override on `value` (55) and no override on `increment`.
    const runner = createRunner(() => current.controls, port, { value: 55 })
    expect(runner.store.getState().values).toEqual({ value: 55, increment: 2 })

    // Upgrade definition from v1 -> v2: untouched `increment` adopts 8; unrelated `value` override stays 55.
    current = v2
    runner.adopt({ value: 55 })
    expect(runner.store.getState().values).toEqual({ value: 55, increment: 8 })

    // Live edit on `increment` (to 3) survives a subsequent definition change (to 9).
    runner.set('increment', 3)
    current = {
      ...v2,
      controls: v2.controls.map((c) =>
        c.id === 'increment' ? { ...c, initial: 9 } : c,
      ),
    }
    runner.adopt({ value: 55 })
    expect(runner.store.getState().values).toEqual({ value: 55, increment: 3 })
  })

  test('S12: 401/403 clears all private run state (values, result, approval, settlement, uncertain) and calls onShut, while 503 preserves state', async () => {
    const held = calculator()
    const { port, settle } = engine()
    const shutCalls: Array<unknown> = []
    const forbidden = Object.assign(new Error('Access revoked.'), { statusCode: 403 })
    const unavailable = Object.assign(new Error('Service unavailable.'), { statusCode: 503 })

    // 503 must NOT clear private state or call onShut.
    const resilient = createRunner(() => held.controls, {
      ...port,
      onShut: (err) => shutCalls.push(err),
      start: async (options) => {
        if (options.inputs.quick?.value === 99) throw unavailable
        return port.start(options)
      },
    })
    void resilient.start()
    await tick()
    await settle(0)
    resilient.set('value', 99)
    await resilient.start()
    expect(shutCalls).toHaveLength(0)
    expect(resilient.store.getState().result).toBeDefined()
    expect(resilient.store.getState().values.value).toBe(99)

    // 403 on approve / refreshSettlement / start clears values, result, approval, settlement, uncertain and fires onShut.
    const shutPort: RunPort = {
      ...port,
      onShut: (err) => shutCalls.push(err),
      approve: async () => {
        throw forbidden
      },
      settlement: async () => {
        throw forbidden
      },
      resume: async () => {
        throw forbidden
      },
    }
    const runner = createRunner(() => held.controls, shutPort)
    runner.set('value', 77)
    runner.store.setState({
      result: resilient.store.getState().result,
      settlement: {
        run_id: 'run-1',
        program_id: PROGRAM.content,
        status: 'failed',
        outputs: [],
        effects: [],
      },
    })
    await runner.refreshSettlement()
    expect(shutCalls).toHaveLength(1)
    expect(runner.store.getState()).toMatchObject({
      status: 'idle',
      failure: 'Access revoked.',
      result: undefined,
      approval: undefined,
      settlement: undefined,
      uncertain: undefined,
      values: { value: 40, increment: 2 },
    })

    // forget() also resets typed values and clears all private state.
    runner.set('value', 88)
    runner.store.setState({ result: resilient.store.getState().result })
    runner.forget()
    expect(runner.store.getState()).toMatchObject({
      status: 'idle',
      result: undefined,
      approval: undefined,
      settlement: undefined,
      uncertain: undefined,
      values: { value: 40, increment: 2 },
    })
  })
})
