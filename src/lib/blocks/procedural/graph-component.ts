// SOURCING: none: cuts a subgraph out of a ProceduralWorld and recompiles it as
// that world's own reusable-component package; @theorem/runtime canonicalJson
// supplies the digest encoding. No upstream library models this package format.
import type { ProceduralWorld } from './world'
import type {
  AuthoredOperatorSpec,
  OperatorDefinition,
  ProceduralEdgeSpec,
  ProceduralNodeSpec,
  ReusableComponentPackage,
} from './types'
import { canonicalJson } from '@theorem/runtime'
import {
  materialSha256,
  spatialMaterial,
  validateMaterialInputs,
  validateMaterialOutputs,
} from './material-contract'

interface Endpoint {
  readonly node: string
  readonly port: string
}
type Exposures = Readonly<Record<string, Endpoint>>
export interface ComponentExtraction {
  readonly id: string
  readonly version: string
  readonly label: string
  readonly nodeIds: readonly string[]
  readonly inputs: Exposures
  readonly outputs: Exposures
  readonly parameters?: Exposures
}
interface ComponentSource {
  schema: 'theorem.procedural-graph/1'
  steps: {
    id: string
    opType: string
    version: string
    params: Record<string, unknown>
  }[]
  edges: ProceduralEdgeSpec[]
  inputs: Exposures
  outputs: Exposures
  parameters: Exposures
}

const safeName = (s: string) =>
  typeof s === 'string' &&
  /^[a-zA-Z0-9_.:-]{1,128}$/.test(s) &&
  !Object.hasOwn(Object.prototype, s) &&
  s !== 'prototype'

function prepare(
  source: ComponentSource,
  registry: ReadonlyMap<string, OperatorDefinition>,
) {
  if (
    (source as { schema?: unknown }).schema !== 'theorem.procedural-graph/1' ||
    !Array.isArray(source.steps) ||
    source.steps.length < 1 ||
    source.steps.length > 16 ||
    !Array.isArray(source.edges) ||
    source.edges.length > 64
  )
    throw new Error('invalid-component-budget')
  const definitions = new Map<string, OperatorDefinition>()
  const positions = new Map<string, number>()
  for (const [index, step] of source.steps.entries()) {
    const def = registry.get(step.opType)
    // Built-in, pure, deterministic and stateless primitives only. Authored operators and delays stay outside a component.
    if (
      !safeName(step.id) ||
      definitions.has(step.id) ||
      !def ||
      def.authored ||
      def.metadata?.pure !== true ||
      def.metadata.deterministic !== true ||
      (def.metadata.statePolicy ?? 'stateless') !== 'stateless' ||
      typeof def.metadata.version !== 'string' ||
      def.metadata.version !== step.version
    )
      throw new Error('incompatible-component-step')
    def.validateParams?.({ ...def.defaultParams, ...step.params })
    definitions.set(step.id, def)
    positions.set(step.id, index)
  }
  function port(endpoint: Endpoint, side: 'inputs' | 'outputs') {
    const p = definitions
      .get(endpoint.node)
      ?.[side].find((candidate) => candidate.name === endpoint.port)
    if (!p) throw new Error('unknown-component-port')
    return p
  }
  const connected = new Set<string>()
  function connect(endpoint: Endpoint) {
    const key = JSON.stringify([endpoint.node, endpoint.port])
    if (connected.has(key)) throw new Error('multiple-component-writers')
    connected.add(key)
  }
  for (const edge of source.edges) {
    const from = port({ node: edge.fromNode, port: edge.fromPort }, 'outputs')
    const dest = { node: edge.toNode, port: edge.toPort },
      to = port(dest, 'inputs')
    if (
      edge.converter ||
      from.kind !== to.kind ||
      (to.units && from.units !== to.units) ||
      positions.get(edge.fromNode)! >= positions.get(edge.toNode)!
    )
      throw new Error('incompatible-component-edge')
    connect(dest)
  }
  function exposes(group: Exposures, side: 'inputs' | 'outputs') {
    const entries = Object.entries(group)
    if (entries.length > 64) throw new Error('component-port-budget')
    return entries.map(([name, target]) => {
      if (!safeName(name)) throw new Error('invalid-component-port-name')
      if (side === 'inputs') connect(target)
      return { ...port(target, side), name }
    })
  }
  const inputs = exposes(source.inputs, 'inputs'),
    outputs = exposes(source.outputs, 'outputs')
  if (!outputs.length) throw new Error('missing-component-output')
  for (const [id, def] of definitions)
    for (const p of def.inputs) {
      if (!p.optional && !connected.has(JSON.stringify([id, p.name])))
        throw new Error('unbound-component-input: ' + id + '.' + p.name)
    }
  const entries = Object.entries(source.parameters)
  if (entries.length > 64) throw new Error('component-parameter-budget')
  const defaults = Object.fromEntries(
    entries.map(([name, e]) => {
      const step = source.steps.find((s) => s.id === e.node)
      const def = definitions.get(e.node)
      if (
        !safeName(name) ||
        !step ||
        !def ||
        !Object.hasOwn(def.defaultParams, e.port)
      )
        throw new Error('unknown-component-parameter')
      return [
        name,
        Object.hasOwn(step.params, e.port)
          ? step.params[e.port]
          : def.defaultParams[e.port],
      ]
    }),
  )
  return { definitions, inputs, outputs, defaults }
}

/** Store the selected, already-ordered public primitive graph in the existing versioned component package. */
export function extractGraphComponent(
  world: ProceduralWorld,
  request: ComponentExtraction,
): ReusableComponentPackage {
  if (!safeName(request.id) || !safeName(request.version) || !request.label)
    throw new Error('invalid-component-identity')
  const defs = new Map(
    world.listOperatorDefinitions().map((op) => [op.opType, op]),
  )
  const ids = new Set(request.nodeIds)
  const nodes = new Map(world.listNodes().map((n) => [n.id, n]))
  const order = world
    .getLatestEvaluation()
    .evaluationOrder.filter((id) => ids.has(id))
  if (order.length !== request.nodeIds.length)
    throw new Error('unknown-or-duplicate-component-node')
  const steps = order.map((id) => {
    const n = nodes.get(id) as ProceduralNodeSpec
    if (n.bypass) throw new Error('bypassed-component-step')
    return {
      id,
      opType: n.opType,
      version: defs.get(n.opType)?.metadata?.version ?? '',
      params: n.params,
    }
  })
  const source: ComponentSource = {
    schema: 'theorem.procedural-graph/1',
    steps,
    edges: world
      .listEdges()
      .filter((e) => ids.has(e.fromNode) && ids.has(e.toNode)),
    inputs: request.inputs,
    outputs: request.outputs,
    parameters: request.parameters ?? {},
  }
  const { inputs, outputs, defaults } = prepare(source, defs)
  const body = canonicalJson(source)
  if (body.length > 65536) throw new Error('component-source-budget')
  const opType = 'component.' + request.id + '@' + request.version
  const operator: AuthoredOperatorSpec = {
    language: 'theorem.procedural-graph/1',
    contractVersion: 1,
    id: opType,
    opType,
    family: defs.get(steps.at(-1)!.opType)!.family,
    label: request.label,
    description: request.label,
    inputs,
    outputs,
    defaultParams: defaults,
    source: body,
    sourceSha256: materialSha256(body),
  }
  const base = {
    schema: 'theorem.procedural-component/1' as const,
    id: opType,
    name: request.label,
    description: request.label,
    version: request.version,
    operator,
    extractedFrom: {
      packageId: world.id,
      nodeId: order[0]!,
      extractedAt: new Date().toISOString(),
    },
  }
  return { ...base, digest: 'sha256:' + materialSha256(canonicalJson(base)) }
}

/** Resolve each primitive against the containing world's admitted registry once at installation. */
export function compileGraphComponent(
  spec: AuthoredOperatorSpec,
  registry?: ReadonlyMap<string, OperatorDefinition>,
): OperatorDefinition {
  if (
    !registry ||
    spec.source.length > 65536 ||
    materialSha256(spec.source) !== spec.sourceSha256
  )
    throw new Error('invalid-component-source')
  const source = JSON.parse(spec.source) as ComponentSource
  const { definitions, inputs, outputs, defaults } = prepare(source, registry)
  if (
    canonicalJson([inputs, outputs, defaults]) !==
    canonicalJson([spec.inputs, spec.outputs, spec.defaultParams])
  )
    throw new Error('component-interface-mismatch')
  function stepParams(
    id: string,
    params: Record<string, unknown>,
    base: Record<string, unknown>,
  ) {
    const merged = { ...base }
    for (const [name, e] of Object.entries(source.parameters))
      if (e.node === id && Object.hasOwn(params, name))
        merged[e.port] = params[name]
    return merged
  }
  return {
    opType: spec.opType,
    label: spec.label,
    family: spec.family,
    description: spec.description,
    inputs,
    outputs,
    defaultParams: defaults,
    metadata: {
      ...spatialMaterial,
      timeDependent: [...definitions.values()].some(
        (d) => d.metadata?.timeDependent,
      ),
    },
    authored: true,
    source: spec.source,
    validateParams(params) {
      for (const k of Object.keys(params))
        if (!Object.hasOwn(defaults, k))
          throw new Error('unknown-component-parameter: ' + k)
      for (const step of source.steps) {
        const def = definitions.get(step.id)!
        def.validateParams?.(
          stepParams(step.id, params, { ...def.defaultParams, ...step.params }),
        )
      }
    },
    evaluate(values, params, ctx) {
      const evaluated = new Map<string, Record<string, unknown>>()
      for (const step of source.steps) {
        const def = definitions.get(step.id)!
        const args: Record<string, unknown> = Object.create(null)
        for (const [name, e] of Object.entries(source.inputs))
          if (e.node === step.id && Object.hasOwn(values, name))
            args[e.port] = values[name]
        for (const e of source.edges)
          if (e.toNode === step.id)
            args[e.toPort] = evaluated.get(e.fromNode)![e.fromPort]
        const config = stepParams(step.id, params, {
          ...def.defaultParams,
          ...step.params,
        })
        validateMaterialInputs(def, args, config)
        const result = def.evaluate(args, config, {
          ...ctx,
          nodeId: ctx.nodeId + '/' + step.id,
        })
        validateMaterialOutputs(def, result)
        evaluated.set(step.id, result)
      }
      return Object.fromEntries(
        Object.entries(source.outputs).map(([name, e]) => [
          name,
          evaluated.get(e.node)![e.port],
        ]),
      )
    },
  }
}

export function verifyGraphComponent(pkg: ReusableComponentPackage): void {
  if (pkg.operator.language !== 'theorem.procedural-graph/1') return
  const { digest, ...base } = pkg
  if (
    digest !== 'sha256:' + materialSha256(canonicalJson(base)) ||
    pkg.id !== pkg.operator.opType ||
    !pkg.id.endsWith('@' + pkg.version)
  )
    throw new Error('component-package-mismatch')
}
