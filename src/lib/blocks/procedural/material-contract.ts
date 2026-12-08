// SOURCING: @noble/hashes sha256 (bundled in material-hash.js) for digests; the
// port-material compatibility rules are this grammar's own port kinds, which no
// upstream library defines.
import type {
  OperatorDefinition,
  PortDataKind,
  ProceduralEdgeSpec,
  ProceduralNodeSpec,
  ProceduralPortDef,
} from './types'
import { sha256 } from './material-hash.js'

export function materialSha256(value: string | Uint8Array): string {
  const bytes =
    typeof value === 'string' ? new TextEncoder().encode(value) : value
  return Array.from(sha256(bytes), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

export const spatialMaterial = {
  version: '1',
  contractVersion: 1,
  supportedBackends: ['cpu'],
  domain: 'spatial',
  executionRate: 'on-change',
  statePolicy: 'stateless',
  deterministic: true,
  pure: true,
} as const

export function validateMaterialWiring(
  nodes: ReadonlyMap<string, ProceduralNodeSpec>,
  edges: ReadonlyMap<string, ProceduralEdgeSpec>,
  operators: ReadonlyMap<string, OperatorDefinition>,
  complete = true,
): void {
  const wired = new Map<string, Set<string>>()
  for (const edge of edges.values()) {
    const source = operators.get(nodes.get(edge.fromNode)?.opType ?? '')
    const target = operators.get(nodes.get(edge.toNode)?.opType ?? '')
    const from = source?.outputs.find((port) => port.name === edge.fromPort)
    const to = target?.inputs.find((port) => port.name === edge.toPort)
    if (!from || !to) throw new Error('unknown-port: ' + edge.id)
    if (edge.converter)
      throw new Error(
        'unsupported-converter: use an explicit converter operator',
      )
    if (from.units && to.units && from.units !== to.units)
      throw new Error('incompatible-units: ' + edge.id)
    const ports = wired.get(edge.toNode) ?? new Set<string>()
    if (ports.has(edge.toPort)) throw new Error('multiple-writers: ' + edge.id)
    ports.add(edge.toPort)
    wired.set(edge.toNode, ports)
  }
  for (const node of nodes.values()) {
    const def = operators.get(node.opType)
    def?.validateParams?.({ ...def.defaultParams, ...node.params })
    if (!complete || def?.metadata?.contractVersion !== 1) continue
    for (const port of def.inputs) {
      if (!port.optional && !wired.get(node.id)?.has(port.name))
        throw new Error('missing-input: ' + node.id + '.' + port.name)
    }
  }
}

function matches(kind: PortDataKind, value: unknown): boolean {
  if (kind === 'any') return value !== undefined
  if (kind === 'number')
    return typeof value === 'number' && Number.isFinite(value)
  if (kind === 'vec3')
    return (
      Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)
    )
  if (!value || typeof value !== 'object') return false
  const material = value as Record<string, unknown>
  if (kind === 'table') return Array.isArray(value) || material.kind === 'table'
  if (kind === 'field') {
    const { width, height, values } = material
    return (
      material.kind === 'field' &&
      typeof width === 'number' &&
      Number.isSafeInteger(width) &&
      width > 0 &&
      typeof height === 'number' &&
      Number.isSafeInteger(height) &&
      height > 0 &&
      (Array.isArray(values) || values instanceof Float64Array) &&
      values.length === width * height
    )
  }
  if (kind === 'timing') return Number.isFinite(material.time)
  return material.kind === kind
}

function validateValues(
  ports: readonly ProceduralPortDef[],
  values: Record<string, unknown>,
): void {
  for (const name of Object.keys(values)) {
    if (!ports.some((port) => port.name === name))
      throw new Error('unknown-port: ' + name)
  }
  for (const port of ports) {
    const value = values[port.name]
    if (value === undefined && port.optional) continue
    if (!matches(port.kind, value))
      throw new Error(
        'invalid-material: ' + port.name + ' requires ' + port.kind,
      )
    if (
      port.units &&
      typeof value === 'object' &&
      (value as { units?: string }).units !== port.units
    ) {
      throw new Error('incompatible-units: ' + port.name)
    }
  }
}

export function validateMaterialInputs(
  def: OperatorDefinition,
  inputs: Record<string, unknown>,
  params: Record<string, unknown>,
): void {
  if (def.metadata?.contractVersion !== 1) return
  def.validateParams?.(params)
  validateValues(def.inputs, inputs)
}

export function validateMaterialOutputs(
  def: OperatorDefinition,
  outputs: Record<string, unknown>,
): void {
  if (def.metadata?.contractVersion === 1) validateValues(def.outputs, outputs)
}
