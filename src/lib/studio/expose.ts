// SOURCING: acorn (already here for the notebook cells) reads which fields a
// QuickJS cell takes; lib/program/parameters.ts says what a node's contract
// declares. The engine checks neither a tweak's field name nor its node
// (`ProgramRunOptions`), so an address offered here is the only guard it has.
import { parse } from 'acorn'
import type { Expression, Super } from 'acorn'
import { ancestor, simple } from 'acorn-walk'
import type { ProgramDefinition, ProgramNode } from '@/lib/program/contracts'
import {
  declaredParameters,
  formatDisplayLabel,
} from '@/lib/program/parameters'
import type { Parameter } from '@/lib/program/parameters'
import type { Control, ControlKind, ControlTarget, Limits } from './contract'

/** Something on a graph that an interface can hold a control for. */
export interface Exposable {
  /** `quick/tweak/increment`: the same while the graph's own ids are. */
  key: string
  nodeId: string
  label: string
  kinds: ReadonlyArray<ControlKind>
  target: ControlTarget
  limits?: Limits
  initial?: Control['initial']
}

/** Something a person may look for here, and why it cannot be a control of a run. */
export interface NotExposable {
  key: string
  nodeId: string
  label: string
  /** `wired`: a connection feeds it. `definition`: only the saved graph holds it. */
  reason: 'wired' | 'definition'
  /** The node to go to: what feeds it, or the node itself. */
  source: string
}

interface CodeNode {
  runtime?: string
  source?: string
}

const codeOf = (program: ProgramDefinition, nodeId: string) =>
  (program.metadata.code_nodes as Record<string, CodeNode> | undefined)?.[
    nodeId
  ]

/**
 * The fields a QuickJS cell reads off `input` and `tweak`, in the order it
 * reads them: `tweak.increment`, `tweak['increment']` and
 * `const { increment } = tweak`; and the ones it returns, which is how the
 * engine names a run's outputs, whatever its ports are called. A name it builds
 * as it runs cannot be known.
 */
export function readFields(source: string): {
  input: Array<string>
  tweak: Array<string>
  returned: Array<string>
} {
  const found = { input: new Set<string>(), tweak: new Set<string>() }
  const returned = new Set<string>()
  const read = (from: Expression | Super | null | undefined) =>
    from?.type === 'Identifier' && Object.hasOwn(found, from.name)
      ? found[from.name as keyof typeof found]
      : undefined
  try {
    const program = parse(source, {
      ecmaVersion: 'latest',
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
    })
    // The cell's own returns, not those of a function written inside it.
    ancestor(program, {
      ReturnStatement({ argument }, _state, above) {
        if (above.some(({ type }) => type.includes('Function'))) return
        if (argument?.type !== 'ObjectExpression') return
        for (const property of argument.properties)
          if (
            property.type === 'Property' &&
            !property.computed &&
            property.key.type === 'Identifier'
          )
            returned.add(property.key.name)
      },
    })
    simple(program, {
        MemberExpression({ object, property, computed }) {
          if (!computed && property.type === 'Identifier')
            read(object)?.add(property.name)
          else if (
            property.type === 'Literal' &&
            typeof property.value === 'string'
          )
            read(object)?.add(property.value)
        },
        VariableDeclarator({ id, init }) {
          if (id.type !== 'ObjectPattern') return
          for (const property of id.properties)
            if (
              property.type === 'Property' &&
              !property.computed &&
              property.key.type === 'Identifier'
            )
              read(init)?.add(property.key.name)
        },
      })
  } catch {
    // Code that does not parse does not run; it offers nothing until it does.
  }
  return {
    input: [...found.input],
    tweak: [...found.tweak],
    returned: [...returned],
  }
}

const VALUE_KINDS: ReadonlyArray<ControlKind> = [
  'number',
  'text',
  'boolean',
  'choice',
]

/**
 * External blocks whose engine adapters read `ctx.tweak` in both quoting (`plan_effect`)
 * and execution (`programmable_graph_artifacts.rs`). Other blocks keep their declared
 * parameters in the saved graph definition so Studio never offers a control that is ignored.
 */
const TWEAKABLE_PARAMETERS: Readonly<Record<string, ReadonlySet<string>>> = {
  'theorem.media.image_generate': new Set(['prompt', 'model_id', 'aspect_ratio']),
  'theorem.media.image_edit': new Set(['prompt', 'model_id']),
  'theorem.spatial.observe_subject': new Set(['labelPrefix']),
  'theorem.spatial.fuse_rig': new Set([
    'targetSituation',
    'cameraOrbitDeg',
    'focalLengthMm',
    'width',
    'height',
    'poseSourceIndex',
  ]),
  'theorem.spatial.condition_image': new Set([
    'prompt',
    'modelId',
    'conditioningMode',
    'depthAsReference',
    'depthConsentBasis',
    'controlChannel',
    'controlContextScale',
    'numInferenceSteps',
    'trueCfgScale',
    'seed',
  ]),
}

function exposableParameter(
  node: ProgramNode,
  parameter: Parameter,
): Pick<Exposable, 'kinds' | 'limits' | 'initial'> | undefined {
  const raw = node.parameters?.[parameter.name] ?? parameter.defaultValue
  if (parameter.control === 'combo' && parameter.options.length > 0)
    return {
      kinds: ['choice'],
      limits: { options: parameter.options },
      initial:
        typeof raw === 'string' && parameter.options.includes(raw)
          ? raw
          : parameter.options[0],
    }
  if (parameter.control === 'number') {
    const limits: Limits = {
      ...(parameter.minimum !== undefined && { min: parameter.minimum }),
      ...(parameter.maximum !== undefined && { max: parameter.maximum }),
      ...(parameter.step !== undefined && { step: parameter.step }),
    }
    return {
      kinds: ['number'],
      ...(Object.keys(limits).length > 0 && { limits }),
      initial:
        typeof raw === 'number' && Number.isFinite(raw)
          ? raw
          : (parameter.minimum ?? 0),
    }
  }
  if (parameter.control === 'toggle')
    return {
      kinds: ['boolean'],
      initial: typeof raw === 'boolean' ? raw : false,
    }
  if (parameter.control === 'text' || parameter.control === 'textarea')
    return {
      kinds: ['text'],
      initial: typeof raw === 'string' ? raw : '',
    }
  return undefined
}

/**
 * What a graph's nodes offer an interface. QuickJS cells read a run's `inputs` and
 * `tweaks` by field, and verified external adapters read their declared tweakable
 * parameters in both quoting and execution. Anything else stays in the saved graph
 * and says so instead of being offered and then ignored.
 */
export function exposables(program: ProgramDefinition): {
  offered: Array<Exposable>
  withheld: Array<NotExposable>
} {
  const offered: Array<Exposable> = []
  const withheld: Array<NotExposable> = []
  for (const node of program.nodes) {
    const code = codeOf(program, node.id)
    if (code?.runtime === 'quick_js' && code.source) {
      const fields = readFields(code.source)
      for (const field of fields.input) {
        const wire = program.edges.find(
          (edge) => edge.to_node === node.id && edge.to_port === field,
        )
        const at = {
          key: `${node.id}/input/${field}`,
          nodeId: node.id,
          label: formatDisplayLabel(field),
        }
        if (wire)
          withheld.push({ ...at, reason: 'wired', source: wire.from_node })
        else
          offered.push({
            ...at,
            kinds: VALUE_KINDS,
            target: { kind: 'runInput', nodeId: node.id, field },
          })
      }
      for (const field of fields.tweak)
        offered.push({
          key: `${node.id}/tweak/${field}`,
          nodeId: node.id,
          label: formatDisplayLabel(field),
          kinds: VALUE_KINDS,
          target: { kind: 'runTweak', nodeId: node.id, field },
        })
    }
    const tweakable = TWEAKABLE_PARAMETERS[node.block_id]
    for (const parameter of declaredParameters(node)) {
      const mapped = tweakable?.has(parameter.name)
        ? exposableParameter(node, parameter)
        : undefined
      if (mapped) {
        const wire = program.edges.find(
          (edge) => edge.to_node === node.id && edge.to_port === parameter.name,
        )
        const at = {
          key: `${node.id}/tweak/${parameter.name}`,
          nodeId: node.id,
          label: parameter.title,
        }
        if (wire)
          withheld.push({ ...at, reason: 'wired', source: wire.from_node })
        else
          offered.push({
            ...at,
            ...mapped,
            target: { kind: 'runTweak', nodeId: node.id, field: parameter.name },
          })
      } else {
        withheld.push({
          key: `${node.id}/parameter/${parameter.name}`,
          nodeId: node.id,
          label: parameter.title,
          reason: 'definition',
          source: node.id,
        })
      }
    }
    const returned =
      code?.runtime === 'quick_js' && code.source
        ? readFields(code.source).returned
        : []
    const outputs = returned.length ? returned : node.outputs.map(({ id }) => id)
    for (const port of outputs)
      offered.push({
        key: `${node.id}/output/${port}`,
        nodeId: node.id,
        label: outputLabel(node, port, outputs.length),
        kinds: ['output'],
        target: { kind: 'runOutput', nodeId: node.id, port },
      })
  }
  return { offered, withheld }
}

/** What a node is called where an interface names it. */
export const nodeLabel = ({ id }: Pick<ProgramNode, 'id'>) => formatDisplayLabel(id)

const outputLabel = (node: ProgramNode, port: string, of: number) =>
  of === 1
    ? `${formatDisplayLabel(node.id)} result`
    : `${formatDisplayLabel(node.id)} ${port}`

/** A control the graph no longer answers for, and what a person can do about it. */
export interface BindingProblem {
  controlId: string
  code: 'node_missing' | 'field_missing' | 'port_missing' | 'wired'
  message: string
}

/** The controls whose address on the graph is gone, moved or fed by a wire. */
export function bindingProblems(
  controls: ReadonlyArray<{ id: string; target: ControlTarget }>,
  program: ProgramDefinition,
): Array<BindingProblem> {
  const { offered, withheld } = exposables(program)
  const same = (a: ControlTarget, b: ControlTarget) =>
    a.kind === b.kind &&
    'nodeId' in a &&
    'nodeId' in b &&
    a.nodeId === b.nodeId &&
    ('field' in a && 'field' in b
      ? a.field === b.field
      : 'port' in a && 'port' in b && a.port === b.port)
  return controls.flatMap(({ id, target }): Array<BindingProblem> => {
    if (!target.kind.startsWith('run') || !('nodeId' in target)) return []
    if (offered.some((one) => same(one.target, target))) return []
    if (!program.nodes.some((node) => node.id === target.nodeId))
      return [
        {
          controlId: id,
          code: 'node_missing',
          message: `The graph no longer has the node "${target.nodeId}".`,
        },
      ]
    if (target.kind === 'runOutput')
      return [
        {
          controlId: id,
          code: 'port_missing',
          message: `"${target.nodeId}" no longer has the output "${target.port}".`,
        },
      ]
    const field = 'field' in target ? target.field : ''
    const wired = withheld.some(
      (one) =>
        one.reason === 'wired' &&
        (one.key === `${target.nodeId}/input/${field}` ||
          one.key === `${target.nodeId}/tweak/${field}`),
    )
    return [
      wired
        ? {
            controlId: id,
            code: 'wired',
            message: `A connection now feeds "${field}" on "${target.nodeId}".`,
          }
        : {
            controlId: id,
            code: 'field_missing',
            message: `"${target.nodeId}" no longer reads "${field}".`,
          },
    ]
  })
}

/** As much as is read as one panel. What else a graph offers is added by the person, by name. */
const FIRST_INPUTS = 12
const FIRST_RESULTS = 4

/**
 * What a new interface starts with: the first of the graph's inputs, and results. A result
 * nothing else on the graph uses is what the graph is for, so those come before the others.
 */
export function startingWith(program: Pick<ProgramDefinition, 'edges'>, offered: ReadonlyArray<Exposable>): Array<Exposable> {
  const isResult = ({ kinds }: Exposable) => kinds[0] === 'output'
  const feeds = new Set(program.edges.map(({ from_node }) => from_node))
  const results = offered.filter(isResult)
  const last = results.filter(({ nodeId }) => !feeds.has(nodeId))
  const shown = new Set([
    ...offered.filter((one) => !isResult(one)).slice(0, FIRST_INPUTS),
    ...[...last, ...results.filter((one) => !last.includes(one))].slice(0, FIRST_RESULTS),
  ])
  return offered.filter((one) => shown.has(one))
}
