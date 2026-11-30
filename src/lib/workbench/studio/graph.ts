// SOURCING: none upstream — the typed DAG-profile definition of SPEC-THEOREM-SIMULATION-STUDIO-0.1 §9 and §12. Pure model and validator only: stable element ids, node kind/version, typed ports, edge compatibility, explicit dependencies, diagnostics, and a canonical text form the document owner stores (../documents). Rataflow presents and edits this graph and a domain provider defines what it executes; neither is modelled here, and there is no graph store or journal in this file. Layout (positions, viewport) is a separate type that never enters the definition or its digest.

/** The profile the first executable graph uses (§9): directed, acyclic, explicit inputs and outputs. */
export const DAG_PROFILE = 'dag/1'

export type PortType = string

export interface PortSpec {
  id: string
  type: PortType
  /** An input that accepts several edges. Default: one. */
  multi?: boolean
}

/** What a provider declares for one node kind and version. */
export interface NodeKindSpec {
  kind: string
  version: number
  inputs: readonly PortSpec[]
  outputs: readonly PortSpec[]
}

export interface Catalog {
  kinds: readonly NodeKindSpec[]
  /** Port type widenings the provider declares: `from -> to[]`. Equal types are always compatible. */
  widenings?: Readonly<Record<PortType, readonly PortType[]>>
}

export type ParamValue = string | number | boolean | null

export interface GraphNode {
  id: string
  kind: string
  version: number
  params: Readonly<Record<string, ParamValue>>
}

export interface PortRef {
  node: string
  port: string
}

export interface GraphEdge {
  id: string
  from: PortRef
  to: PortRef
}

/** An explicit execution dependency: `before` must complete before `after`, with no data on it (§9). */
export interface GraphDependency {
  id: string
  before: string
  after: string
}

export interface GraphDefinition {
  profile: typeof DAG_PROFILE
  nodes: readonly GraphNode[]
  edges: readonly GraphEdge[]
  dependencies: readonly GraphDependency[]
}

export const emptyDefinition = (): GraphDefinition => ({
  profile: DAG_PROFILE,
  nodes: [],
  edges: [],
  dependencies: [],
})

// ---------------------------------------------------------------------------------------------
// Diagnostics

export type DiagnosticCode =
  | 'profile_unsupported'
  | 'duplicate_id'
  | 'unknown_node_kind'
  | 'kind_version_mismatch'
  | 'unknown_node'
  | 'unknown_port'
  | 'wrong_port_direction'
  | 'incompatible_ports'
  | 'input_already_connected'
  | 'self_connection'
  | 'cycle'
  | 'operation_failed'

export interface Diagnostic {
  code: DiagnosticCode
  severity: 'error'
  /** Every element id the diagnostic concerns, in the order a reader should visit them. */
  elements: readonly string[]
  message: string
  /** For a cycle: the node ids around it, first repeated at the end. */
  cycle?: readonly string[]
}

const diag = (
  code: DiagnosticCode,
  elements: readonly string[],
  message: string,
  extra: Partial<Diagnostic> = {},
): Diagnostic => ({ code, severity: 'error', elements, message, ...extra })

const specOf = (catalog: Catalog, node: GraphNode) =>
  catalog.kinds.find((k) => k.kind === node.kind && k.version === node.version)

export function compatible(
  catalog: Catalog,
  from: PortType,
  to: PortType,
): boolean {
  return from === to || (catalog.widenings?.[from]?.includes(to) ?? false)
}

/** Finds one cycle over the given arcs, or none. The path is closed (first node repeated last). Deterministic: ids are visited in sorted order. */
export function findCycle(
  nodeIds: readonly string[],
  arcs: readonly (readonly [string, string])[],
): string[] | undefined {
  const next = new Map<string, string[]>()
  for (const id of nodeIds) next.set(id, [])
  for (const [a, b] of arcs) next.get(a)?.push(b)
  for (const list of next.values()) list.sort()
  const state = new Map<string, 'open' | 'done'>()
  for (const root of [...nodeIds].sort()) {
    if (state.has(root)) continue
    const path: string[] = [root]
    const cursor: number[] = [0]
    state.set(root, 'open')
    while (path.length) {
      const here = path[path.length - 1] ?? root
      const i = cursor[cursor.length - 1] ?? 0
      const targets = next.get(here) ?? []
      if (i >= targets.length) {
        state.set(here, 'done')
        path.pop()
        cursor.pop()
        continue
      }
      cursor[cursor.length - 1] = i + 1
      const to = targets[i] ?? here
      const seen = state.get(to)
      if (seen === 'open') return [...path.slice(path.indexOf(to)), to]
      if (seen === undefined) {
        state.set(to, 'open')
        path.push(to)
        cursor.push(0)
      }
    }
  }
  return undefined
}

/** Validates a whole definition against the provider's catalog. No diagnostics: valid. */
export function validate(def: GraphDefinition, catalog: Catalog): Diagnostic[] {
  const out: Diagnostic[] = []
  if ((def.profile as string) !== DAG_PROFILE) {
    out.push(
      diag(
        'profile_unsupported',
        [],
        `profile ${String(def.profile)} is not supported; the executable profile is ${DAG_PROFILE}`,
      ),
    )
    return out
  }
  const seenIds = new Set<string>()
  for (const id of [
    ...def.nodes.map((n) => n.id),
    ...def.edges.map((e) => e.id),
    ...def.dependencies.map((d) => d.id),
  ]) {
    if (seenIds.has(id))
      out.push(diag('duplicate_id', [id], `element id ${id} is used twice`))
    seenIds.add(id)
  }
  const nodes = new Map(def.nodes.map((n) => [n.id, n]))
  for (const node of def.nodes) {
    if (!catalog.kinds.some((k) => k.kind === node.kind))
      out.push(
        diag(
          'unknown_node_kind',
          [node.id],
          `node ${node.id}: the provider declares no kind ${node.kind}`,
        ),
      )
    else if (!specOf(catalog, node))
      out.push(
        diag(
          'kind_version_mismatch',
          [node.id],
          `node ${node.id}: kind ${node.kind} has no version ${node.version}`,
        ),
      )
  }
  const inputUse = new Map<string, string[]>()
  const arcs: [string, string][] = []
  for (const edge of def.edges) {
    const a = nodes.get(edge.from.node)
    const b = nodes.get(edge.to.node)
    if (!a || !b) {
      out.push(
        diag(
          'unknown_node',
          [edge.id, a ? edge.to.node : edge.from.node],
          `edge ${edge.id} names a node that is not in the graph`,
        ),
      )
      continue
    }
    if (a.id === b.id)
      out.push(
        diag(
          'self_connection',
          [edge.id, a.id],
          `edge ${edge.id} connects ${a.id} to itself`,
        ),
      )
    const sa = specOf(catalog, a)
    const sb = specOf(catalog, b)
    if (!sa || !sb) continue
    const fromPort = sa.outputs.find((p) => p.id === edge.from.port)
    const toPort = sb.inputs.find((p) => p.id === edge.to.port)
    if (!fromPort || !toPort) {
      const otherDirection =
        (!fromPort && sa.inputs.some((p) => p.id === edge.from.port)) ||
        (!toPort && sb.outputs.some((p) => p.id === edge.to.port))
      out.push(
        diag(
          otherDirection ? 'wrong_port_direction' : 'unknown_port',
          [edge.id, !fromPort ? a.id : b.id],
          otherDirection
            ? `edge ${edge.id} runs from an input or into an output`
            : `edge ${edge.id} names a port its node does not declare`,
        ),
      )
      continue
    }
    if (!compatible(catalog, fromPort.type, toPort.type))
      out.push(
        diag(
          'incompatible_ports',
          [edge.id, `${a.id}.${fromPort.id}`, `${b.id}.${toPort.id}`],
          `edge ${edge.id}: ${a.id}.${fromPort.id} (${fromPort.type}) cannot feed ${b.id}.${toPort.id} (${toPort.type})`,
        ),
      )
    const key = `${b.id}.${toPort.id}`
    inputUse.set(key, [...(inputUse.get(key) ?? []), edge.id])
    arcs.push([a.id, b.id])
  }
  for (const [key, edges] of inputUse) {
    const dot = key.lastIndexOf('.')
    const node = nodes.get(key.slice(0, dot))
    const port = node
      ? specOf(catalog, node)?.inputs.find((p) => p.id === key.slice(dot + 1))
      : undefined
    if (edges.length > 1 && !port?.multi)
      out.push(
        diag(
          'input_already_connected',
          [key, ...edges],
          `input ${key} takes one edge and has ${edges.length}`,
        ),
      )
  }
  for (const dep of def.dependencies) {
    if (!nodes.has(dep.before) || !nodes.has(dep.after)) {
      out.push(
        diag(
          'unknown_node',
          [dep.id],
          `dependency ${dep.id} names a node that is not in the graph`,
        ),
      )
      continue
    }
    arcs.push([dep.before, dep.after])
  }
  const cycle = findCycle(
    def.nodes.map((n) => n.id),
    arcs,
  )
  if (cycle)
    out.push(
      diag(
        'cycle',
        cycle.slice(0, -1),
        `cycle in the DAG profile: ${cycle.join(' -> ')}`,
        { cycle },
      ),
    )
  return out
}

/** Execution of an invalid revision is prevented here: the run owner's admission asks this before it starts (§9). */
export type Admission =
  | { ok: true }
  | { ok: false; reason: string; diagnostics: readonly Diagnostic[] }

export function admitForRun(def: GraphDefinition, catalog: Catalog): Admission {
  const diagnostics = validate(def, catalog)
  return diagnostics.length
    ? {
        ok: false,
        reason: `the graph is invalid: ${diagnostics.map((d) => d.message).join('; ')}`,
        diagnostics,
      }
    : { ok: true }
}

// ---------------------------------------------------------------------------------------------
// Canonical text and digest

const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, sortKeys(v)]),
    )
  return value
}

/** The text the document owner stores: keys sorted, elements in id order, so equal definitions have equal text. */
export function serialize(def: GraphDefinition): string {
  const byId = <T extends { id: string }>(xs: readonly T[]) =>
    [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return JSON.stringify(
    sortKeys({
      profile: def.profile,
      nodes: byId(def.nodes),
      edges: byId(def.edges),
      dependencies: byId(def.dependencies),
    }),
  )
}

export type ParseResult =
  { ok: true; definition: GraphDefinition } | { ok: false; reason: string }

export function parse(text: string): ParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'the definition text is not valid JSON' }
  }
  if (!raw || typeof raw !== 'object')
    return { ok: false, reason: 'the definition is not an object' }
  const r = raw as Record<string, unknown>
  if (
    typeof r.profile !== 'string' ||
    !Array.isArray(r.nodes) ||
    !Array.isArray(r.edges) ||
    !Array.isArray(r.dependencies)
  )
    return { ok: false, reason: 'the definition lacks its required members' }
  if (r.profile !== DAG_PROFILE)
    return { ok: false, reason: `profile ${r.profile} is not supported` }
  return {
    ok: true,
    definition: {
      profile: DAG_PROFILE,
      nodes: r.nodes as GraphNode[],
      edges: r.edges as GraphEdge[],
      dependencies: r.dependencies as GraphDependency[],
    },
  }
}

/**
 * A content digest of the definition only (FNV-1a, 64-bit, hex). Layout is not an input. A non-cryptographic stand-in:
 * the durable, content-addressed digest is the document owner's / Apps owner's to issue (REAL OWNER REQUIRED).
 */
export function digest(def: GraphDefinition): string {
  let h = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(serialize(def))) {
    h ^= BigInt(byte)
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn
  }
  return h.toString(16).padStart(16, '0')
}

// ---------------------------------------------------------------------------------------------
// Operations: the body of a definition transaction

export type GraphOp =
  | { op: 'add_node'; node: GraphNode }
  | { op: 'remove_node'; id: string }
  | { op: 'set_param'; id: string; name: string; value: ParamValue }
  | { op: 'connect'; edge: GraphEdge }
  | { op: 'disconnect'; id: string }
  | { op: 'add_dependency'; dependency: GraphDependency }
  | { op: 'remove_dependency'; id: string }

export interface OpFailure {
  index: number
  reason: string
  elements: readonly string[]
}

/** What deleting a node takes with it, stated before it is applied (§9). */
export interface Cascade {
  node: string
  edges: readonly string[]
  dependencies: readonly string[]
}

export type ApplyResult =
  | { ok: true; definition: GraphDefinition; cascades: readonly Cascade[] }
  | { ok: false; failure: OpFailure }

export function cascadeOf(def: GraphDefinition, id: string): Cascade {
  return {
    node: id,
    edges: def.edges
      .filter((e) => e.from.node === id || e.to.node === id)
      .map((e) => e.id),
    dependencies: def.dependencies
      .filter((d) => d.before === id || d.after === id)
      .map((d) => d.id),
  }
}

/**
 * Applies operations structurally (existence, no duplicates). It does not decide validity of the result: an edge that
 * makes a cycle applies here and is refused by `validate` on the candidate, so the diagnostic names the cycle.
 */
export function applyOps(
  def: GraphDefinition,
  ops: readonly GraphOp[],
): ApplyResult {
  let cur = def
  const cascades: Cascade[] = []
  for (const [index, op] of ops.entries()) {
    const fail = (reason: string, elements: string[]): ApplyResult => ({
      ok: false,
      failure: { index, reason, elements },
    })
    const has = (id: string) =>
      [...cur.nodes, ...cur.edges, ...cur.dependencies].some((e) => e.id === id)
    switch (op.op) {
      case 'add_node':
        if (has(op.node.id))
          return fail(`element ${op.node.id} already exists`, [op.node.id])
        cur = { ...cur, nodes: [...cur.nodes, op.node] }
        break
      case 'remove_node': {
        if (!cur.nodes.some((n) => n.id === op.id))
          return fail(`node ${op.id} is not in the graph`, [op.id])
        const c = cascadeOf(cur, op.id)
        cascades.push(c)
        cur = {
          ...cur,
          nodes: cur.nodes.filter((n) => n.id !== op.id),
          edges: cur.edges.filter((e) => !c.edges.includes(e.id)),
          dependencies: cur.dependencies.filter(
            (d) => !c.dependencies.includes(d.id),
          ),
        }
        break
      }
      case 'set_param':
        if (!cur.nodes.some((n) => n.id === op.id))
          return fail(`node ${op.id} is not in the graph`, [op.id])
        cur = {
          ...cur,
          nodes: cur.nodes.map((n) =>
            n.id === op.id
              ? { ...n, params: { ...n.params, [op.name]: op.value } }
              : n,
          ),
        }
        break
      case 'connect':
        if (has(op.edge.id))
          return fail(`element ${op.edge.id} already exists`, [op.edge.id])
        cur = { ...cur, edges: [...cur.edges, op.edge] }
        break
      case 'disconnect':
        if (!cur.edges.some((e) => e.id === op.id))
          return fail(`edge ${op.id} is not in the graph`, [op.id])
        cur = { ...cur, edges: cur.edges.filter((e) => e.id !== op.id) }
        break
      case 'add_dependency':
        if (has(op.dependency.id))
          return fail(`element ${op.dependency.id} already exists`, [
            op.dependency.id,
          ])
        cur = { ...cur, dependencies: [...cur.dependencies, op.dependency] }
        break
      case 'remove_dependency':
        if (!cur.dependencies.some((d) => d.id === op.id))
          return fail(`dependency ${op.id} is not in the graph`, [op.id])
        cur = {
          ...cur,
          dependencies: cur.dependencies.filter((d) => d.id !== op.id),
        }
        break
    }
  }
  return { ok: true, definition: cur, cascades }
}

/** Candidate = ops applied, then validated: what a transaction needs before anything is sent. */
export type Candidate =
  | { ok: true; definition: GraphDefinition; cascades: readonly Cascade[] }
  | {
      ok: false
      diagnostics: readonly Diagnostic[]
      /** Present when an operation could not be applied at all. */
      failure?: OpFailure
    }

export function candidate(
  def: GraphDefinition,
  ops: readonly GraphOp[],
  catalog: Catalog,
): Candidate {
  const applied = applyOps(def, ops)
  if (!applied.ok)
    return {
      ok: false,
      failure: applied.failure,
      diagnostics: [
        diag(
          'operation_failed',
          applied.failure.elements,
          applied.failure.reason,
        ),
      ],
    }
  const diagnostics = validate(applied.definition, catalog)
  return diagnostics.length
    ? { ok: false, diagnostics }
    : { ok: true, definition: applied.definition, cascades: applied.cascades }
}

// ---------------------------------------------------------------------------------------------
// Layout is presentation (§9): a separate value keyed by element id, never part of the definition

export interface GraphLayout {
  positions: Readonly<Record<string, { x: number; y: number }>>
  viewport: { x: number; y: number; zoom: number }
}

export const emptyLayout = (): GraphLayout => ({
  positions: {},
  viewport: { x: 0, y: 0, zoom: 1 },
})

export const moveNodes = (
  layout: GraphLayout,
  moves: Readonly<Record<string, { x: number; y: number }>>,
): GraphLayout => ({
  ...layout,
  positions: { ...layout.positions, ...moves },
})

export const pan = (
  layout: GraphLayout,
  dx: number,
  dy: number,
): GraphLayout => ({
  ...layout,
  viewport: {
    ...layout.viewport,
    x: layout.viewport.x + dx,
    y: layout.viewport.y + dy,
  },
})
