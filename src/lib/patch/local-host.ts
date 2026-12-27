// SOURCING: none. A REFERENCE HOST FOR TESTS AND STORIES ONLY: it answers the patch
// protocol (types.ts) in the browser with a handful of built-in operators, so the
// canvas can be exercised before the server's `patch` tool exists. It is not a second
// product engine. Its routing is deliberately small (explicit port, parameter, or the
// first input that takes the item; one json->text conversion) and its messages follow
// the crate's wording where the tests read them. The real rules live in the crate.
import { compareWires } from './wire-order'
import { applyEdits, EditError, freshId } from './edit'
import { accepts, itemsOf, kindLabel } from './kinds'
import {
  evaluatePinReading,
  normalizeReadingOrigin,
  serializeInvestigationOutput,
} from './spatial-discovery'
import {
  DEFAULT_MOTIF_MARGIN_MM,
  DEFAULT_MOTIF_SPACING_MM,
  predictMotifPositions,
  serializeMotifOutput,
  validateSupportConstraints,
} from './spatial-motif'
import type { MotifRuleKind } from './spatial-motif'
import type { PatchTransport } from './api'
import type {
  Conversion,
  Diagnostic,
  Force,
  Item,
  JsonObject,
  JsonValue,
  Need,
  Node,
  NodeRun,
  NodeStatus,
  OperatorSpec,
  Outputs,
  Patch,
  PatchRequest,
  PatchResponse,
  PatchSummary,
  PatchView,
  PortSpec,
  RunEvent,
  RunReport,
  RunView,
  Target,
  Unused,
} from './types'
import { produced } from './types'

type Call = {
  inputs: Record<string, Array<Item>>
  params: JsonObject
  signal: { cancelled: boolean }
}
export type LocalOperator = {
  spec: OperatorSpec
  run: (call: Call) => Outputs | Promise<Outputs>
}
type Operator = LocalOperator

class NeedsError extends Error {
  constructor(
    readonly port: string,
    message: string,
  ) {
    super(message)
  }
}

const text = (value: string): Item => ({
  kind: 'text/plain',
  body: { at: 'inline', value },
})
const port = (name: string, extra: Partial<PortSpec> = {}): PortSpec => ({
  name,
  kinds: [],
  required: false,
  many: false,
  ...extra,
})
const spec = (
  id: string,
  title: string,
  extra: Partial<OperatorSpec> & { properties?: Record<string, JsonObject> },
): OperatorSpec => {
  const { properties, ...rest } = extra
  return {
    id,
    title,
    version: '1',
    inputs: [],
    outputs: [],
    effect: 'pure',
    source: 'reference',
    params: { type: 'object', properties: properties ?? {} },
    ...rest,
  }
}
const itemText = (item: Item) =>
  item.body.at === 'ref'
    ? item.body.uri
    : typeof item.body.value === 'string'
      ? item.body.value
      : JSON.stringify(item.body.value)

function fill(template: string, call: Call): string {
  const texts = (call.inputs.in ?? []).map(itemText)
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (whole, name: string) => {
    if (name === 'in') return texts.join('\n\n')
    if (name.startsWith('in.')) return texts[Number(name.slice(3))] ?? whole
    const value = call.params[name]
    if (value === undefined) return whole
    return typeof value === 'string' ? value : JSON.stringify(value)
  })
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** A picture drawn from the prompt, as an SVG data URI: different every time. */
function picture(prompt: string, style: string, size: number): Item {
  const hue = Math.floor(Math.random() * 360)
  const light = style === 'mono' ? 0 : style === 'cool' ? 200 : 20
  const colour =
    style === 'mono'
      ? `hsl(0 0% ${30 + (hue % 40)}%)`
      : `hsl(${(hue + light) % 360} 70% 55%)`
  const words = prompt.slice(0, 40).replace(/[<>&"]/g, '')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100"><rect width="100" height="100" fill="${colour}"/><circle cx="${30 + (hue % 40)}" cy="45" r="22" fill="rgba(255,255,255,.35)"/><text x="50" y="88" font-size="7" text-anchor="middle" fill="white" font-family="sans-serif">${words}</text></svg>`
  return {
    kind: 'image/svg+xml',
    body: {
      at: 'ref',
      uri: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
    },
    meta: { name: 'picture', width: size, height: size },
  }
}

/** The built-in operators of the reference host. */
export function referenceOperators(delayMs: number): Array<Operator> {
  return [
    {
      spec: spec('input', 'Input', {
        summary:
          'Holds whatever you put in it: text, images, files, data, or a mix.',
        family: 'basics',
        outputs: [port('out', { many: true })],
        properties: {
          items: {
            type: 'array',
            title: 'Items',
            format: 'items',
            description: 'Whatever was added: text, images, files, data.',
          },
        },
      }),
      run: ({ params }) => ({ out: itemsOf(params.items) }),
    },
    {
      spec: spec('merge', 'Merge', {
        summary: 'Combines everything wired in into one list, in wire order.',
        family: 'basics',
        inputs: [port('in', { many: true })],
        outputs: [port('out', { many: true })],
      }),
      run: ({ inputs }) => ({ out: inputs.in ?? [] }),
    },
    {
      spec: spec('text.template', 'Text', {
        summary: 'Writes text, filling {{in}} with whatever is wired in.',
        family: 'basics',
        inputs: [port('in', { many: true })],
        outputs: [port('out', { kinds: ['text/plain'] })],
        properties: {
          template: {
            type: 'string',
            title: 'Text',
            format: 'multiline',
            default: '{{in}}',
          },
        },
      }),
      run: (call) => ({
        out: [
          text(
            fill(
              typeof call.params.template === 'string'
                ? call.params.template
                : '{{in}}',
              call,
            ),
          ),
        ],
      }),
    },
    {
      spec: spec('pick', 'Pick', {
        summary:
          'Takes one item from a list by position. Negative counts from the end.',
        family: 'basics',
        inputs: [port('in', { many: true, required: true })],
        outputs: [port('out')],
        properties: {
          index: { type: 'integer', title: 'Position', default: 0 },
        },
      }),
      run: ({ inputs, params }) => {
        const items = inputs.in ?? []
        const index = typeof params.index === 'number' ? params.index : 0
        const item = items[index < 0 ? items.length + index : index]
        if (!item)
          throw new NeedsError(
            'in',
            `There is no item at position ${index}; ${items.length} arrived`,
          )
        return { out: [item] }
      },
    },
    {
      spec: spec('filter', 'Filter', {
        summary:
          'Keeps the items of one kind and passes the rest on separately.',
        family: 'basics',
        inputs: [port('in', { many: true })],
        outputs: [
          port('out', { many: true, title: 'Matching' }),
          port('rest', { many: true, title: 'Everything else' }),
        ],
        properties: {
          kind: {
            type: 'string',
            title: 'Kind',
            default: '*',
            examples: ['image/*', 'text/*'],
          },
        },
      }),
      run: ({ inputs, params }) => {
        const pattern = typeof params.kind === 'string' ? params.kind : '*'
        const all = inputs.in ?? []
        return {
          out: all.filter((item) => accepts([pattern], item.kind)),
          rest: all.filter((item) => !accepts([pattern], item.kind)),
        }
      },
    },
    {
      spec: spec('json.get', 'Get field', {
        summary:
          'Pulls one value out of structured data by path, such as results.0.title.',
        family: 'basics',
        inputs: [
          port('in', {
            kinds: ['application/json'],
            many: true,
            required: true,
          }),
        ],
        outputs: [port('out', { many: true })],
        properties: { path: { type: 'string', title: 'Path', default: '' } },
      }),
      run: ({ inputs, params }) => {
        const path = typeof params.path === 'string' ? params.path : ''
        const found: Array<Item> = []
        for (const item of inputs.in ?? []) {
          if (item.body.at !== 'inline') continue
          let value: JsonValue | undefined = item.body.value
          for (const step of path.split('.').filter(Boolean)) {
            if (Array.isArray(value)) value = value[Number(step)]
            else if (value && typeof value === 'object') value = value[step]
            else value = undefined
          }
          if (value === undefined) continue
          found.push(
            typeof value === 'string'
              ? text(value)
              : { kind: 'application/json', body: { at: 'inline', value } },
          )
        }
        return { out: found }
      },
    },
    {
      spec: spec('demo.generate', 'Picture (demo)', {
        summary:
          'Makes a picture from a prompt. A slow stand-in for a real model.',
        family: 'make',
        effect: 'generates',
        inputs: [port('prompt', { kinds: ['text/*'], required: true })],
        outputs: [port('out', { kinds: ['image/*'] })],
        properties: {
          style: {
            type: 'string',
            title: 'Style',
            enum: ['warm', 'cool', 'mono'],
            default: 'warm',
          },
          size: {
            type: 'integer',
            title: 'Size',
            minimum: 64,
            maximum: 512,
            default: 256,
          },
          crisp: { type: 'boolean', title: 'Crisp edges', default: false },
        },
      }),
      run: async ({ inputs, params, signal }) => {
        await sleep(delayMs)
        if (signal.cancelled) throw new Error('Cancelled')
        const prompt = itemText(inputs.prompt![0]!)
        const style = typeof params.style === 'string' ? params.style : 'warm'
        const size = typeof params.size === 'number' ? params.size : 256
        return { out: [picture(prompt, style, size)] }
      },
    },
    {
      spec: spec('compare', 'Compare', {
        summary:
          'Compare two or more results and continue from the chosen one.',
        family: 'media',
        effect: 'pure',
        inputs: [
          port('items', {
            kinds: ['*/*'],
            many: true,
            title: 'Results',
          }),
        ],
        outputs: [port('out', { title: 'Selected' })],
        properties: {
          selected: {
            type: 'integer',
            title: 'Selected output',
            default: 0,
            minimum: 0,
          },
          view: {
            type: 'string',
            title: 'Comparison view',
            enum: ['slider', 'side_by_side', 'toggle'],
            default: 'slider',
          },
        },
      }),
      run: ({ inputs, params }) => {
        const all = inputs.items ?? []
        if (all.length === 0) return { out: [] }
        const raw =
          typeof params.selected === 'number' && Number.isFinite(params.selected)
            ? Math.max(0, Math.floor(params.selected))
            : 0
        const index = Math.min(raw, all.length - 1)
        return { out: [all[index]!] }
      },
    },
    {
      spec: spec('spatial.investigate', 'Spatial investigation', {
        summary:
          'Plan which camera move or observation settles competing hypotheses offline.',
        family: 'spatial',
        effect: 'pure',
        hints: { face: 'investigation' },
        inputs: [
          port('evidence', {
            kinds: ['*/*'],
            many: true,
            title: 'Evidence',
          }),
        ],
        outputs: [
          port('out', {
            kinds: ['application/json'],
            title: 'Investigation',
          }),
        ],
        properties: {
          baseline_mm: {
            type: 'number',
            title: 'Camera baseline (mm)',
            minimum: 0,
            maximum: 120,
            default: 0,
            'x-internal': true,
          },
          reading_px: {
            type: 'number',
            title: 'Reading pixel x',
            default: 640,
            'x-internal': true,
          },
          origin: {
            type: 'string',
            title: 'Reading origin',
            enum: ['independent', 'generated', 'duplicate'],
            default: 'independent',
            'x-internal': true,
          },
          visible: {
            type: 'boolean',
            title: 'Pin visible',
            default: true,
            'x-internal': true,
          },
        },
      }),
      run: ({ params }) => {
        const baselineMm =
          typeof params.baseline_mm === 'number' &&
          Number.isFinite(params.baseline_mm)
            ? Math.max(0, Math.min(120, params.baseline_mm))
            : 0
        const pixelX =
          typeof params.reading_px === 'number' &&
          Number.isFinite(params.reading_px)
            ? params.reading_px
            : 640
        const origin = normalizeReadingOrigin(params.origin)
        const visible = params.visible !== false
        const evaluation = evaluatePinReading({
          baselineMm,
          pixelX,
          origin,
          visible,
        })
        return {
          out: [
            {
              kind: 'application/json',
              body: {
                at: 'inline',
                value: serializeInvestigationOutput(evaluation),
              },
            },
          ],
        }
      },
    },
    {
      spec: spec('spatial.motif', 'Paired-support motif', {
        summary:
          'Derive, challenge, and pin reusable paired-support rules with zero inherited evidence.',
        family: 'spatial',
        effect: 'pure',
        hints: { face: 'motif' },
        inputs: [
          port('examples', {
            kinds: ['*/*'],
            many: true,
            title: 'Examples',
          }),
        ],
        outputs: [
          port('out', {
            kinds: ['application/json'],
            title: 'Motif evaluation',
          }),
        ],
        properties: {
          span_mm: {
            type: 'number',
            title: 'Rail span (mm)',
            minimum: 50,
            maximum: 4000,
            default: 800,
            'x-internal': true,
          },
          rule: {
            type: 'string',
            title: 'Rule',
            enum: ['ambiguous', 'fixed_margin', 'fixed_spacing_centred'],
            default: 'ambiguous',
            'x-internal': true,
          },
          settling: {
            type: 'string',
            title: 'Settling state',
            default: 'unsettled',
            'x-internal': true,
          },
          revision: {
            type: 'string',
            title: 'Pinned revision',
            default: 'rev1',
            'x-internal': true,
          },
        },
      }),
      run: ({ params }) => {
        const spanMm =
          typeof params.span_mm === 'number' && Number.isFinite(params.span_mm)
            ? params.span_mm
            : 800
        const ruleRaw = params.rule
        const rule: MotifRuleKind =
          ruleRaw === 'fixed_spacing_centred'
            ? 'fixed_spacing_centred'
            : 'fixed_margin'
        const parameterMm =
          rule === 'fixed_margin'
            ? DEFAULT_MOTIF_MARGIN_MM
            : DEFAULT_MOTIF_SPACING_MM
        const predicted = predictMotifPositions(rule, spanMm, parameterMm)
        const evaluation = validateSupportConstraints({
          spanMm,
          rule,
          parameterMm,
          placements: [
            { id: 'support_left', positionMm: predicted[0], bracketPresent: true },
            { id: 'support_right', positionMm: predicted[1], bracketPresent: true },
          ],
          singleExampleOnly: ruleRaw === 'ambiguous' || params.settling === 'unsettled',
        })
        const revision =
          typeof params.revision === 'string' && params.revision
            ? params.revision
            : 'rev1'
        return {
          out: [
            {
              kind: 'application/json',
              body: {
                at: 'inline',
                value: serializeMotifOutput(
                  evaluation,
                  `paired-supports@${revision}`,
                ),
              },
            },
          ],
        }
      },
    },
  ]
}

const PATCH_INPUT = 'patch.input'
const PATCH_OUTPUT = 'patch.output'

type Stored = {
  patch: Patch
  revision: number
  space_id?: string
  updated_at: string
  published: boolean
}

type RunJob = {
  patch_id: string
  events: Array<RunEvent>
  report?: RunReport
  cancel: { cancelled: boolean }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`,
      )
      .join(',')}}`
  return JSON.stringify(value)
}

const identity = (item: Item) =>
  canonical({
    kind: item.kind,
    body:
      item.body.at === 'ref'
        ? (item.body.digest ?? item.body.uri)
        : item.body.value,
  })

export type LocalHostOptions = {
  /** How long the demo generator takes. Tests pass 0. */
  delayMs?: number
  /** Extra operators registered alongside built-ins (for tests and stories). */
  operators?: Array<LocalOperator>
}

export type LocalHost = {
  send: PatchTransport
  /** Store a patch as given (keeping its id), for seeding stories and tests. */
  seed: (patch: Patch, extra?: { space_id?: string }) => void
  /** Every request received, in order. */
  requests: Array<PatchRequest>
  /** Make the next `edit` look stale, as if someone else changed the canvas. */
  bumpRevision: (patchId: string) => void
}

/** A reference host for tests and stories. See the note at the top of this file. */
export function createLocalHost(options: LocalHostOptions = {}): LocalHost {
  const builtins = [
    ...referenceOperators(options.delayMs ?? 1200),
    ...(options.operators ?? []),
  ]
  const patches = new Map<string, Stored>()
  const cache = new Map<string, Outputs>()
  const remembered = new Map<string, { key: string; outputs: Outputs }>()
  const runs = new Map<string, RunJob>()
  const requests: Array<PatchRequest> = []
  let clock = 0
  const now = () =>
    new Date(Date.UTC(2026, 11, 10, 12, 0, clock++)).toISOString()

  /** Shared canvases being described right now, so one that contains itself ends. */
  const describing = new Set<string>()

  function operators(): Map<string, Operator> {
    const found = new Map(builtins.map((op) => [op.spec.id, op]))
    found.set(PATCH_INPUT, {
      spec: spec(PATCH_INPUT, 'Canvas input', {
        family: 'patches',
        outputs: [port('out', { many: true })],
        properties: {
          name: { type: 'string', title: 'Name' },
          items: { type: 'array', title: 'Items', format: 'items' },
        },
      }),
      run: ({ params }) => ({ out: itemsOf(params.items) }),
    })
    found.set(PATCH_OUTPUT, {
      spec: spec(PATCH_OUTPUT, 'Canvas output', {
        family: 'patches',
        inputs: [port('in', { many: true })],
        outputs: [port('out', { many: true })],
        properties: { name: { type: 'string', title: 'Name' } },
      }),
      run: ({ inputs }) => ({ out: inputs.in ?? [] }),
    })
    for (const [id, stored] of patches) {
      if (!stored.published || describing.has(id)) continue
      found.set(`patch:${id}`, compound(stored.patch))
    }
    return found
  }

  function compound(inner: Patch): Operator {
    const name = (node: Node) =>
      typeof node.params?.name === 'string' && node.params.name
        ? node.params.name
        : node.id
    const ins = inner.nodes.filter((node) => node.op === PATCH_INPUT)
    const outs = inner.nodes.filter((node) => node.op === PATCH_OUTPUT)
    describing.add(inner.id)
    let effect: 'generates' | 'pure' = 'pure'
    try {
      const ops = operators()
      if (
        inner.nodes.some(
          (node) => ops.get(node.op)?.spec.effect === 'generates',
        )
      )
        effect = 'generates'
    } finally {
      describing.delete(inner.id)
    }
    return {
      spec: spec(`patch:${inner.id}`, inner.title || inner.id, {
        family: 'patches',
        effect,
        inputs: ins.map((node) => port(name(node), { many: true })),
        outputs: outs.map((node) => port(name(node), { many: true })),
      }),
      run: async ({ inputs }) => {
        const filled = applyEdits(
          inner,
          ins.map((node) => ({
            edit: 'set_param',
            node_id: node.id,
            name: 'items',
            value: inputs[name(node)] ?? [],
          })),
        )
        const job: RunJob = {
          patch_id: inner.id,
          events: [],
          cancel: { cancelled: false },
        }
        const report = await execute(
          filled,
          { target: 'all' },
          'none',
          job,
          new Map(),
          new Map(),
        )
        const outputs: Outputs = {}
        for (const node of outs)
          outputs[name(node)] = report.nodes[node.id]?.outputs?.out ?? []
        return outputs
      },
    }
  }

  /** Where arriving items land, what was converted or left unused, and what is missing. */
  function gather(
    patch: Patch,
    node: Node,
    nodeSpec: OperatorSpec,
    outputsOf: (id: string) => Outputs | undefined,
  ) {
    const inputs: Record<string, Array<Item>> = {}
    const params: JsonObject = { ...node.params }
    const conversions: Array<Conversion> = []
    const unused: Array<Unused> = []
    const wires = patch.wires
      .filter((wire) => wire.to.node === node.id)
      .sort(compareWires)
    const canConvert = (target: PortSpec, item: Item) =>
      item.kind === 'application/json' && accepts(target.kinds, 'text/plain')

    const land = (target: PortSpec, item: Item) => {
      if (accepts(target.kinds, item.kind)) {
        ;(inputs[target.name] ??= []).push(item)
        return true
      }
      if (canConvert(target, item)) {
        ;(inputs[target.name] ??= []).push(text(itemText(item)))
        conversions.push({
          port: target.name,
          from: item.kind,
          to: 'text/plain',
          via: 'json.to_text',
        })
        return true
      }
      return false
    }

    const choosePort = (
      item: Item,
      role: string | undefined,
    ): PortSpec | undefined => {
      const views = nodeSpec.inputs.map((candidate) => ({
        spec: candidate,
        filled: inputs[candidate.name]?.length ?? 0,
        native: accepts(candidate.kinds, item.kind),
        convertible: canConvert(candidate, item),
        hasRoom: candidate.many || (inputs[candidate.name]?.length ?? 0) === 0,
      }))
      if (role) {
        const byRole = views.find(
          (v) => v.spec.role === role && (v.native || v.convertible),
        )
        if (byRole) return byRole.spec
      }
      return (
        views.find((v) => v.native && v.hasRoom)?.spec ??
        views.find((v) => v.convertible && v.hasRoom)?.spec ??
        views.find((v) => v.native)?.spec ??
        views.find((v) => v.convertible)?.spec
      )
    }

    const sourcePort = nodeSpec.inputs.find(
      (candidate) => !candidate.many && candidate.role === 'source',
    )
    const refPort = nodeSpec.inputs.find(
      (candidate) =>
        candidate.many &&
        (candidate.role === 'reference' || candidate.name === 'references'),
    )
    let sourceAutoPlaced = false
    let sourceAutoRefPos = 0

    for (const wire of wires) {
      const sourceNode = patch.nodes.find(
        (candidate) => candidate.id === wire.from.node,
      )
      const delivered = outputsOf(wire.from.node) ?? {}
      const sourceSpec = sourceNode
        ? operators().get(sourceNode.op)?.spec
        : undefined
      const fromPort =
        wire.from.port ||
        sourceSpec?.outputs[0]?.name ||
        Object.keys(delivered)[0] ||
        'out'
      const items = delivered[fromPort] ?? []
      const toPort = wire.to.port ?? ''
      const explicit = nodeSpec.inputs.find((input) => input.name === toPort)
      if (
        !explicit &&
        toPort &&
        nodeSpec.params.properties &&
        toPort in nodeSpec.params.properties
      ) {
        if (items[0])
          params[toPort] =
            items[0].body.at === 'ref' ? items[0].body.uri : items[0].body.value
        continue
      }
      const isExplicitSource = Boolean(
        sourcePort &&
          (toPort === sourcePort.name || (!toPort && wire.role === 'source')),
      )
      const isAuto = !toPort && !wire.role
      for (const item of items) {
        let landed = false
        if (
          sourcePort &&
          refPort &&
          isExplicitSource &&
          (accepts(sourcePort.kinds, item.kind) || canConvert(sourcePort, item))
        ) {
          const heldSource = inputs[sourcePort.name]
          if (!heldSource || heldSource.length === 0) {
            landed = land(sourcePort, item)
            if (landed) sourceAutoPlaced = false
          } else if (sourceAutoPlaced) {
            const displaced = heldSource.splice(0, heldSource.length)
            const refList = (inputs[refPort.name] ??= [])
            let insertAt = Math.min(sourceAutoRefPos, refList.length)
            for (const prior of displaced) {
              if (accepts(refPort.kinds, prior.kind)) {
                refList.splice(insertAt, 0, prior)
                insertAt += 1
              } else if (canConvert(refPort, prior)) {
                refList.splice(insertAt, 0, text(itemText(prior)))
                conversions.push({
                  port: refPort.name,
                  from: prior.kind,
                  to: 'text/plain',
                  via: 'json.to_text',
                })
                insertAt += 1
              } else {
                unused.push({
                  wire_id: wire.id,
                  kind: prior.kind,
                  count: 1,
                  reason: 'only the first one is used',
                })
              }
            }
            landed = land(sourcePort, item)
            if (landed) sourceAutoPlaced = false
          } else {
            landed = land(refPort, item)
          }
        } else if (isAuto) {
          const chosen = choosePort(item, undefined)
          const placingIntoEmptySource = Boolean(
            sourcePort &&
              chosen?.name === sourcePort.name &&
              (inputs[sourcePort.name]?.length ?? 0) === 0,
          )
          landed = chosen ? land(chosen, item) : false
          if (landed && placingIntoEmptySource) {
            sourceAutoPlaced = true
            sourceAutoRefPos = refPort ? (inputs[refPort.name]?.length ?? 0) : 0
          }
        } else {
          const chosen = explicit ?? choosePort(item, wire.role)
          landed = chosen ? land(chosen, item) : false
        }
        if (!landed)
          unused.push({
            wire_id: wire.id,
            kind: item.kind,
            count: 1,
            reason:
              nodeSpec.inputs.length === 0
                ? `${nodeSpec.title} takes no inputs`
                : `nothing here takes ${kindLabel(item.kind)}`,
          })
      }
    }
    for (const input of nodeSpec.inputs) {
      const held = inputs[input.name]
      if (!input.many && held && held.length > 1) {
        const extra = held.slice(1)
        inputs[input.name] = held.slice(0, 1)
        if (
          input.role === 'source' &&
          refPort &&
          refPort.name !== input.name &&
          extra.every((item) => accepts(refPort.kinds, item.kind))
        ) {
          ;(inputs[refPort.name] ??= []).push(...extra)
        } else {
          unused.push({
            wire_id: '',
            kind: extra[0]!.kind,
            count: extra.length,
            reason: 'only the first one is used',
          })
        }
      }
    }
    const needs: Array<Need> = nodeSpec.inputs
      .filter((input) => input.required && !inputs[input.name]?.length)
      .map((input) => {
        const what = input.kinds.length
          ? [...new Set(input.kinds.map(kindLabel))].join(' or ')
          : 'anything'
        const article = /^[aeiou]/.test(what) ? 'an' : 'a'
        return {
          port: input.name,
          message: input.title
            ? `Needs ${input.title}`
            : input.many
              ? `Needs at least one ${what}`
              : `Needs ${article} ${what}`,
        }
      })
    const key = canonical({
      op: node.op,
      version: nodeSpec.version,
      params,
      inputs: Object.fromEntries(
        Object.entries(inputs).map(([name, items]) => [
          name,
          items.map(identity),
        ]),
      ),
    })
    return { inputs, params, conversions, unused, needs, key }
  }

  function order(patch: Patch, within: Set<string>): Array<Array<string>> {
    const remaining = new Set(within)
    const levels: Array<Array<string>> = []
    for (;;) {
      const ready = [...remaining].filter(
        (id) =>
          !patch.wires.some(
            (wire) => wire.to.node === id && remaining.has(wire.from.node),
          ),
      )
      if (ready.length === 0) return levels
      for (const id of ready) remaining.delete(id)
      levels.push(ready)
    }
  }

  function upstreamOf(patch: Patch, nodeId: string): Set<string> {
    const seen = new Set<string>()
    const stack = [nodeId]
    while (stack.length) {
      const current = stack.pop()!
      if (seen.has(current) || !patch.nodes.some((node) => node.id === current))
        continue
      seen.add(current)
      for (const wire of patch.wires)
        if (wire.to.node === current) stack.push(wire.from.node)
    }
    return seen
  }

  function status(patch: Patch): Record<string, NodeStatus> {
    const result: Record<string, NodeStatus> = {}
    const current = new Map<string, Outputs>()
    const ops = operators()
    for (const level of order(
      patch,
      new Set(patch.nodes.map((node) => node.id)),
    )) {
      for (const id of level) {
        const node = patch.nodes.find((candidate) => candidate.id === id)!
        const op = ops.get(node.op)
        const before = remembered.get(id)
        const upstream = patch.wires
          .filter((wire) => wire.to.node === id)
          .map((wire) => wire.from.node)
        if (!op || upstream.some((source) => !current.has(source))) {
          result[id] = before
            ? { freshness: 'stale', outputs: before.outputs, key: before.key }
            : { freshness: 'empty' }
          continue
        }
        const gathered = gather(patch, node, op.spec, (source) =>
          current.get(source),
        )
        const stored = cache.get(gathered.key)
        if (stored && gathered.needs.length === 0) {
          current.set(id, stored)
          result[id] = {
            freshness: 'current',
            outputs: stored,
            key: gathered.key,
          }
        } else if (before) {
          result[id] = {
            freshness: 'stale',
            outputs: before.outputs,
            key: before.key,
            ...(gathered.needs.length ? { needs: gathered.needs } : {}),
          }
        } else {
          result[id] = {
            freshness: 'empty',
            ...(gathered.needs.length ? { needs: gathered.needs } : {}),
          }
        }
      }
    }
    for (const node of patch.nodes) result[node.id] ??= { freshness: 'empty' }
    return result
  }

  function diagnostics(
    patch: Patch,
    nodeStatus: Record<string, NodeStatus>,
  ): Array<Diagnostic> {
    const ops = operators()
    const found: Array<Diagnostic> = []
    for (const node of patch.nodes) {
      if (!ops.has(node.op))
        found.push({
          level: 'problem',
          code: 'unknown_operator',
          node_id: node.id,
          message: 'This transformer is not available here',
        })
      for (const need of nodeStatus[node.id]?.needs ?? [])
        found.push({
          level: 'needs',
          code: 'needs_input',
          node_id: node.id,
          message: need.message,
          ...(need.port ? { port: need.port } : {}),
        })
    }
    return found
  }

  function view(stored: Stored): PatchView {
    const ops = operators()
    const specs: Record<string, OperatorSpec> = {}
    for (const node of stored.patch.nodes) {
      const op = ops.get(node.op)
      if (op) specs[node.op] = op.spec
    }
    const nodeStatus = status(stored.patch)
    return {
      patch: structuredClone(stored.patch),
      revision: stored.revision,
      ...(stored.space_id ? { space_id: stored.space_id } : {}),
      updated_at: stored.updated_at,
      ...(stored.published ? { published: true } : {}),
      specs,
      status: nodeStatus,
      diagnostics: diagnostics(stored.patch, nodeStatus),
    }
  }

  async function execute(
    patch: Patch,
    target: Target,
    force: Force,
    job: RunJob,
    runCache: Map<string, Outputs>,
    runRemember: Map<string, { key: string; outputs: Outputs }>,
  ): Promise<RunReport> {
    const ops = operators()
    const within =
      target.target === 'node'
        ? upstreamOf(patch, target.node_id)
        : new Set(patch.nodes.map((node) => node.id))
    const report: RunReport = { order: [], nodes: {}, executed: 0, reused: 0 }
    let seq = job.events.length
    const emit = (event: Omit<RunEvent, 'seq'>) =>
      job.events.push({ seq: ++seq, ...event })
    const settle = (run: NodeRun) => {
      report.nodes[run.node_id] = run
      report.order.push(run.node_id)
      emit({ node_id: run.node_id, phase: run.state, settled: run })
    }
    for (const level of order(patch, within)) {
      await Promise.all(
        level.map(async (id) => {
          const node = patch.nodes.find((candidate) => candidate.id === id)!
          if (job.cancel.cancelled)
            return settle({ node_id: id, state: 'cancelled', elapsed_ms: 0 })
          const upstream = [
            ...new Set(
              patch.wires
                .filter((wire) => wire.to.node === id)
                .map((wire) => wire.from.node),
            ),
          ]
          const blockedBy = upstream.filter(
            (source) => !produced(report.nodes[source]?.state ?? 'blocked'),
          )
          if (blockedBy.length)
            return settle({
              node_id: id,
              state: 'blocked',
              message: 'Waiting on a transformer before this one',
              blocked_by: blockedBy,
              elapsed_ms: 0,
            })
          const outputsOf = (source: string) => report.nodes[source]?.outputs
          const op = ops.get(node.op)
          if (node.disabled) {
            const arriving = patch.wires
              .filter((wire) => wire.to.node === id)
              .flatMap((wire) =>
                Object.values(outputsOf(wire.from.node) ?? {}).flat(),
              )
            const names = op?.spec.outputs.map((output) => output.name) ?? [
              'out',
            ]
            return settle({
              node_id: id,
              state: 'bypassed',
              outputs: Object.fromEntries(
                names.map((name) => [name, arriving]),
              ),
              elapsed_ms: 0,
            })
          }
          if (!op)
            return settle({
              node_id: id,
              state: 'failed',
              message: 'This transformer is not available here',
              elapsed_ms: 0,
            })
          const gathered = gather(patch, node, op.spec, outputsOf)
          const extra = {
            key: gathered.key,
            ...(gathered.conversions.length
              ? { conversions: gathered.conversions }
              : {}),
            ...(gathered.unused.length ? { unused: gathered.unused } : {}),
          }
          if (gathered.needs.length)
            return settle({
              node_id: id,
              state: 'waiting',
              message: gathered.needs[0]!.message,
              needs: gathered.needs,
              elapsed_ms: 0,
              ...extra,
            })
          const forced =
            force === 'all' ||
            (force === 'target' &&
              target.target === 'node' &&
              target.node_id === id)
          const stored = runCache.get(gathered.key)
          if (stored && !forced) {
            report.reused += 1
            runRemember.set(id, { key: gathered.key, outputs: stored })
            return settle({
              node_id: id,
              state: 'cached',
              outputs: stored,
              elapsed_ms: 0,
              ...extra,
            })
          }
          emit({ node_id: id, phase: 'started' })
          const started = Date.now()
          try {
            const outputs = await op.run({
              inputs: gathered.inputs,
              params: gathered.params,
              signal: job.cancel,
            })
            report.executed += 1
            runCache.set(gathered.key, outputs)
            runRemember.set(id, { key: gathered.key, outputs })
            settle({
              node_id: id,
              state: 'done',
              outputs,
              elapsed_ms: Date.now() - started,
              ...extra,
            })
          } catch (error) {
            // Cancellation may arrive while the operator awaits.
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
            if (job.cancel.cancelled)
              return settle({
                node_id: id,
                state: 'cancelled',
                elapsed_ms: Date.now() - started,
                ...extra,
              })
            if (error instanceof NeedsError)
              return settle({
                node_id: id,
                state: 'waiting',
                message: error.message,
                needs: [{ port: error.port, message: error.message }],
                elapsed_ms: 0,
                ...extra,
              })
            settle({
              node_id: id,
              state: 'failed',
              message: error instanceof Error ? error.message : String(error),
              elapsed_ms: Date.now() - started,
              ...extra,
            })
          }
        }),
      )
    }
    return report
  }

  function runView(runId: string, job: RunJob, afterSeq: number): RunView {
    const events = job.events.filter((event) => event.seq > afterSeq)
    return {
      run_id: runId,
      patch_id: job.patch_id,
      done: job.report !== undefined,
      events: structuredClone(events),
      last_seq: job.events.at(-1)?.seq ?? 0,
      ...(job.report ? { report: structuredClone(job.report) } : {}),
    }
  }

  const refused = (code: string, message: string): PatchResponse => ({
    result: 'refused',
    code,
    message,
  })
  const notFound = (id: string) =>
    refused('not_found', `There is no canvas \`${id}\``)

  function handle(request: PatchRequest): PatchResponse {
    switch (request.action) {
      case 'catalog': {
        const needle = request.query?.toLowerCase()
        const operators_ = [...operators().values()]
          .map((op) => op.spec)
          .filter((found) => !request.family || found.family === request.family)
          .filter(
            (found) =>
              !needle ||
              needle
                .split(/\s+/)
                .every((word) =>
                  [
                    found.id,
                    found.title,
                    found.summary ?? '',
                    found.family ?? '',
                  ].some((field) => field.toLowerCase().includes(word)),
                ),
          )
        return {
          result: 'catalog',
          operators: structuredClone(
            request.limit ? operators_.slice(0, request.limit) : operators_,
          ),
          total: operators_.length,
        }
      }
      case 'describe': {
        const op = operators().get(request.op)
        return op
          ? { result: 'operator', spec: structuredClone(op.spec) }
          : refused(
              'unknown_operator',
              `Nothing called \`${request.op}\` is available here`,
            )
      }
      case 'list': {
        const summaries: Array<PatchSummary> = [...patches.values()]
          .filter(
            (stored) =>
              request.space_id === undefined ||
              stored.space_id === request.space_id,
          )
          .map((stored) => ({
            id: stored.patch.id,
            title: stored.patch.title ?? '',
            ...(stored.space_id ? { space_id: stored.space_id } : {}),
            revision: stored.revision,
            updated_at: stored.updated_at,
            node_count: stored.patch.nodes.length,
            ...(stored.published ? { published: true } : {}),
          }))
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        return { result: 'patches', patches: summaries }
      }
      case 'create': {
        const patch: Patch = structuredClone(
          request.patch ?? { id: '', nodes: [], wires: [] },
        )
        patch.id = freshId('patch', (id) => patches.has(id))
        if (request.title !== undefined) patch.title = request.title
        const stored: Stored = {
          patch,
          revision: 1,
          space_id: request.space_id,
          updated_at: now(),
          published: false,
        }
        patches.set(patch.id, stored)
        return { result: 'patch', view: view(stored) }
      }
      case 'get': {
        const stored = patches.get(request.patch_id)
        return stored
          ? { result: 'patch', view: view(stored) }
          : notFound(request.patch_id)
      }
      case 'edit': {
        const stored = patches.get(request.patch_id)
        if (!stored) return notFound(request.patch_id)
        if (
          request.base_revision !== undefined &&
          request.base_revision !== stored.revision
        )
          return refused(
            'stale_revision',
            'This canvas changed since you loaded it. Reload it and try again',
          )
        try {
          stored.patch = applyEdits(stored.patch, request.edits)
        } catch (error) {
          if (error instanceof EditError)
            return refused('invalid_edit', error.message)
          throw error
        }
        stored.revision += 1
        stored.updated_at = now()
        return { result: 'patch', view: view(stored) }
      }
      case 'move': {
        const stored = patches.get(request.patch_id)
        if (!stored) return notFound(request.patch_id)
        stored.space_id = request.space_id ?? undefined
        stored.revision += 1
        stored.updated_at = now()
        return { result: 'patch', view: view(stored) }
      }
      case 'delete':
        return patches.delete(request.patch_id)
          ? { result: 'deleted', patch_id: request.patch_id }
          : notFound(request.patch_id)
      case 'publish':
      case 'unpublish': {
        const stored = patches.get(request.patch_id)
        if (!stored) return notFound(request.patch_id)
        stored.published = request.action === 'publish'
        stored.revision += 1
        stored.updated_at = now()
        return { result: 'patch', view: view(stored) }
      }
      case 'run': {
        const stored = patches.get(request.patch_id)
        if (!stored) return notFound(request.patch_id)
        const runId = freshId('run', (id) => runs.has(id))
        const job: RunJob = {
          patch_id: request.patch_id,
          events: [],
          cancel: { cancelled: false },
        }
        runs.set(runId, job)
        const snapshot = structuredClone(stored.patch)
        void execute(
          snapshot,
          request.target ?? { target: 'all' },
          request.force ?? 'none',
          job,
          cache,
          remembered,
        ).then((report) => {
          job.report = report
        })
        return { result: 'run', run: runView(runId, job, 0) }
      }
      case 'run_status': {
        const job = runs.get(request.run_id)
        return job
          ? {
              result: 'run',
              run: runView(request.run_id, job, request.after_seq ?? 0),
            }
          : refused(
              'unknown_run',
              'That run is no longer available. Run it again to see results',
            )
      }
      case 'cancel': {
        const job = runs.get(request.run_id)
        if (!job)
          return refused(
            'unknown_run',
            'That run is no longer available. Run it again to see results',
          )
        job.cancel.cancelled = true
        return { result: 'run', run: runView(request.run_id, job, 0) }
      }
      case 'adopt_program_run': {
        const stored = patches.get(request.patch_id)
        if (!stored) return notFound(request.patch_id)
        const node = stored.patch.nodes.find((n) => n.id === request.node_id)
        if (!node)
          return refused(
            'not_found',
            `No node \`${request.node_id}\` exists on canvas \`${request.patch_id}\``,
          )
        const ops = operators()
        const op = ops.get(node.op)
        if (!op)
          return refused(
            'unknown_operator',
            `Nothing called \`${node.op}\` is available here`,
          )
        // Resolve upstream current outputs so the computed input key matches status().
        const current = new Map<string, Outputs>()
        for (const level of order(
          stored.patch,
          upstreamOf(stored.patch, node.id),
        )) {
          for (const id of level) {
            if (id === node.id) continue
            const candidate = stored.patch.nodes.find((n) => n.id === id)
            const candidateOp = candidate ? ops.get(candidate.op) : undefined
            if (!candidate || !candidateOp) continue
            const g = gather(stored.patch, candidate, candidateOp.spec, (src) =>
              current.get(src),
            )
            const cached = cache.get(g.key)
            if (cached) {
              current.set(id, cached)
            } else if (candidate.op === 'input') {
              const out = { out: itemsOf(candidate.params?.items) }
              cache.set(g.key, out)
              remembered.set(id, { key: g.key, outputs: out })
              current.set(id, out)
            }
          }
        }
        const gathered = gather(stored.patch, node, op.spec, (src) =>
          current.get(src),
        )
        const portName = op.spec.outputs[0]?.name ?? 'out'
        const assetSuffix = request.program_node_id
          ? `${request.program_run_id}:${request.program_node_id}`
          : request.program_run_id
        const adoptedUri = `asset:sha256:${assetSuffix}`
        const adopted: Item = {
          kind: 'image/png',
          body: {
            at: 'ref',
            uri: adoptedUri,
            digest: `sha256:${assetSuffix}`,
            bytes: 1024,
          },
          meta: {
            contentUrl: `/api/media/v1/assets/${encodeURIComponent(adoptedUri)}`,
            mediaType: 'image/png',
            width: 512,
            height: 512,
            programRunId: request.program_run_id,
            ...(request.program_node_id
              ? { programNodeId: request.program_node_id }
              : {}),
          },
        }
        const outputs: Outputs = { [portName]: [adopted] }
        cache.set(gathered.key, outputs)
        remembered.set(node.id, { key: gathered.key, outputs })
        return { result: 'patch', view: view(stored) }
      }
    }
  }

  return {
    requests,
    send: async (request) => {
      requests.push(structuredClone(request))
      // Answer on a later tick, the way a network answer would arrive.
      await Promise.resolve()
      return structuredClone(handle(request))
    },
    seed: (patch, extra = {}) => {
      patches.set(patch.id, {
        patch: structuredClone(patch),
        revision: 1,
        space_id: extra.space_id,
        updated_at: now(),
        published: false,
      })
    },
    bumpRevision: (patchId) => {
      const stored = patches.get(patchId)
      if (stored) stored.revision += 1
    },
  }
}
