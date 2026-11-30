// SOURCING: none upstream — the keyboard/semantic control model of SPEC-THEOREM-SIMULATION-STUDIO-0.1 §9 ("Keyboard users can enumerate nodes, inspect ports, select a compatible target, connect/disconnect, and open diagnostics through semantic controls. Pointer dragging is an alternative"). A pure controller: every pointer action (select, drag to connect, drag a node, pan, delete, click a diagnostic) has a command here, and a command yields either a definition transaction (operations for ./graph-session), a layout change (./graph), or only focus/selection and an announcement for assistive technology. It paints nothing. REAL OWNER REQUIRED: binding these commands to Rataflow's input events and the SDK accessibility checks (§9) needs the Rataflow adapter, which does not exist in this repository.

import type {
  Catalog,
  Diagnostic,
  GraphDefinition,
  GraphLayout,
  GraphNode,
  GraphOp,
  PortRef,
  PortSpec,
} from './graph'
import { cascadeOf, compatible, moveNodes, pan } from './graph'

export interface PortView {
  node: string
  port: string
  direction: 'in' | 'out'
  type: string
  /** Edges already on this port. */
  connected: readonly string[]
}

export interface ControllerState {
  /** Selected node ids, in selection order. Layout changes never alter it. */
  selection: readonly string[]
  /** The port being inspected, when one is. */
  inspected?: PortRef & { direction: 'in' | 'out' }
  /** A connection begun from an output port, waiting for a target. */
  connecting?: { from: PortRef; targets: readonly PortRef[]; chosen?: number }
  /** Index into the diagnostics being walked, and the elements it focuses. */
  diagnostic?: { index: number; focus: readonly string[] }
}

export const initialState = (): ControllerState => ({ selection: [] })

export type Command =
  | { do: 'select_next' }
  | { do: 'select_previous' }
  | { do: 'select'; id: string; extend?: boolean }
  | { do: 'inspect_ports' }
  | { do: 'begin_connect'; port: string }
  | { do: 'next_target' }
  | { do: 'previous_target' }
  | { do: 'confirm_connect'; edgeId: string }
  | { do: 'cancel' }
  | { do: 'disconnect'; edge: string }
  | { do: 'delete_selected' }
  | { do: 'nudge'; dx: number; dy: number }
  | { do: 'pan'; dx: number; dy: number }
  | { do: 'open_diagnostics' }
  | { do: 'next_diagnostic' }
  | { do: 'previous_diagnostic' }
  | { do: 'auto_arrange'; positions: GraphLayout['positions'] }

export interface Context {
  definition: GraphDefinition
  catalog: Catalog
  layout: GraphLayout
  diagnostics: readonly Diagnostic[]
}

/** What a command asks of the world. At most one of `ops` / `layout` is present: a transaction or presentation, never both. */
export interface Outcome {
  state: ControllerState
  /** A definition transaction to submit through the document owner. Not yet applied. */
  ops?: readonly GraphOp[]
  /** A new layout: presentation only, no transaction, no revision. */
  layout?: GraphLayout
  /** Text for a live region, so the result of every command is perceivable without sight. */
  announce: string
  /** Set when a destructive operation lists what it takes with it, before it is submitted. */
  preview?: readonly string[]
}

const ordered = (def: GraphDefinition): readonly GraphNode[] =>
  [...def.nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

/** The node's ports as a keyboard user enumerates them. */
export function portsOf(
  def: GraphDefinition,
  catalog: Catalog,
  nodeId: string,
): PortView[] {
  const node = def.nodes.find((n) => n.id === nodeId)
  const spec = node
    ? catalog.kinds.find(
        (k) => k.kind === node.kind && k.version === node.version,
      )
    : undefined
  if (!node || !spec) return []
  const view = (p: PortSpec, direction: 'in' | 'out'): PortView => ({
    node: nodeId,
    port: p.id,
    direction,
    type: p.type,
    connected: def.edges
      .filter((e) =>
        direction === 'out'
          ? e.from.node === nodeId && e.from.port === p.id
          : e.to.node === nodeId && e.to.port === p.id,
      )
      .map((e) => e.id),
  })
  return [
    ...spec.inputs.map((p) => view(p, 'in')),
    ...spec.outputs.map((p) => view(p, 'out')),
  ]
}

/**
 * The inputs an output port may be connected to: type-compatible, on another node, and free (or multi). Offering only
 * these is the keyboard counterpart of a drag refusing an incompatible drop. Cycles are not pre-filtered: the owner's
 * validation names them if a chosen target makes one (SIM-015).
 */
export function compatibleTargets(
  def: GraphDefinition,
  catalog: Catalog,
  from: PortRef,
): PortRef[] {
  const source = portsOf(def, catalog, from.node).find(
    (p) => p.direction === 'out' && p.port === from.port,
  )
  if (!source) return []
  const out: PortRef[] = []
  for (const node of ordered(def)) {
    if (node.id === from.node) continue
    const spec = catalog.kinds.find(
      (k) => k.kind === node.kind && k.version === node.version,
    )
    for (const input of spec?.inputs ?? []) {
      if (!compatible(catalog, source.type, input.type)) continue
      const taken = def.edges.some(
        (e) => e.to.node === node.id && e.to.port === input.id,
      )
      if (taken && !input.multi) continue
      out.push({ node: node.id, port: input.id })
    }
  }
  return out
}

const label = (r: PortRef) => `${r.node}.${r.port}`

export function step(
  state: ControllerState,
  command: Command,
  ctx: Context,
): Outcome {
  const nodes = ordered(ctx.definition)
  const stay = (announce: string, next: ControllerState = state): Outcome => ({
    state: next,
    announce,
  })
  const focused = state.selection[state.selection.length - 1]

  switch (command.do) {
    case 'select_next':
    case 'select_previous': {
      if (!nodes.length) return stay('the graph has no nodes')
      const at = nodes.findIndex((n) => n.id === focused)
      const delta = command.do === 'select_next' ? 1 : -1
      const to = nodes[(at + delta + nodes.length * 2) % nodes.length]
      if (!to) return stay('the graph has no nodes')
      return stay(`selected node ${to.id} (${to.kind})`, {
        selection: [to.id],
      })
    }
    case 'select': {
      if (!nodes.some((n) => n.id === command.id))
        return stay(`no node ${command.id}`)
      return stay(`selected node ${command.id}`, {
        selection: command.extend
          ? [...state.selection.filter((s) => s !== command.id), command.id]
          : [command.id],
      })
    }
    case 'inspect_ports': {
      if (!focused) return stay('select a node first')
      const ports = portsOf(ctx.definition, ctx.catalog, focused)
      const first = ports[0]
      return stay(
        ports
          .map(
            (p) =>
              `${p.direction === 'in' ? 'input' : 'output'} ${p.port}, type ${p.type}, ${p.connected.length} connected`,
          )
          .join('; ') || `node ${focused} declares no ports`,
        first
          ? {
              ...state,
              inspected: {
                node: first.node,
                port: first.port,
                direction: first.direction,
              },
            }
          : state,
      )
    }
    case 'begin_connect': {
      if (!focused) return stay('select a node first')
      const from = { node: focused, port: command.port }
      const targets = compatibleTargets(ctx.definition, ctx.catalog, from)
      if (!targets.length)
        return stay(`no compatible target for ${label(from)}`, {
          ...state,
          connecting: undefined,
        })
      return stay(
        `connecting from ${label(from)}; ${targets.length} compatible targets; first is ${targets[0] ? label(targets[0]) : ''}`,
        { ...state, connecting: { from, targets, chosen: 0 } },
      )
    }
    case 'next_target':
    case 'previous_target': {
      const c = state.connecting
      if (!c) return stay('no connection in progress')
      const n = c.targets.length
      const i =
        ((c.chosen ?? 0) + (command.do === 'next_target' ? 1 : -1) + n) % n
      const picked = c.targets[i]
      if (!picked) return stay('no compatible target')
      return stay(`target ${label(picked)}`, {
        ...state,
        connecting: { ...c, chosen: i },
      })
    }
    case 'confirm_connect': {
      const c = state.connecting
      if (!c || c.chosen === undefined) return stay('no connection in progress')
      const to = c.targets[c.chosen]
      if (!to) return stay('no connection in progress')
      return {
        state: { ...state, connecting: undefined },
        ops: [
          { op: 'connect', edge: { id: command.edgeId, from: c.from, to } },
        ],
        announce: `connect ${label(c.from)} to ${label(to)} submitted for validation`,
      }
    }
    case 'cancel':
      return stay('cancelled', {
        ...state,
        connecting: undefined,
        inspected: undefined,
      })
    case 'disconnect':
      return {
        state,
        ops: [{ op: 'disconnect', id: command.edge }],
        announce: `disconnect ${command.edge} submitted`,
      }
    case 'delete_selected': {
      if (!state.selection.length) return stay('nothing selected')
      const cascades = state.selection.map((id) =>
        cascadeOf(ctx.definition, id),
      )
      const preview = cascades.flatMap((c) => [
        ...c.edges.map((e) => `edge ${e}`),
        ...c.dependencies.map((d) => `dependency ${d}`),
      ])
      return {
        state: { ...state, selection: [] },
        ops: state.selection.map((id) => ({ op: 'remove_node', id })),
        preview,
        announce: `delete ${state.selection.join(', ')} submitted${preview.length ? `; also removes ${preview.join(', ')}` : ''}`,
      }
    }
    case 'nudge': {
      if (!state.selection.length) return stay('nothing selected')
      const moves = Object.fromEntries(
        state.selection.map((id) => {
          const at = ctx.layout.positions[id] ?? { x: 0, y: 0 }
          return [id, { x: at.x + command.dx, y: at.y + command.dy }]
        }),
      )
      return {
        state,
        layout: moveNodes(ctx.layout, moves),
        announce: `moved ${state.selection.join(', ')}; layout only, the definition is unchanged`,
      }
    }
    case 'pan':
      return {
        state,
        layout: pan(ctx.layout, command.dx, command.dy),
        announce: 'panned; layout only, the definition is unchanged',
      }
    case 'auto_arrange':
      // Explicit command; the selection is preserved, and it never runs on its own (§9).
      return {
        state,
        layout: { ...ctx.layout, positions: command.positions },
        announce: 'arranged; selection kept',
      }
    case 'open_diagnostics': {
      if (!ctx.diagnostics.length) return stay('no diagnostics')
      const d = ctx.diagnostics[0]
      if (!d) return stay('no diagnostics')
      return stay(`diagnostic 1 of ${ctx.diagnostics.length}: ${d.message}`, {
        ...state,
        selection: d.elements.filter((e) => nodes.some((n) => n.id === e)),
        diagnostic: { index: 0, focus: d.elements },
      })
    }
    case 'next_diagnostic':
    case 'previous_diagnostic': {
      if (!ctx.diagnostics.length) return stay('no diagnostics')
      const n = ctx.diagnostics.length
      const i =
        ((state.diagnostic?.index ?? 0) +
          (command.do === 'next_diagnostic' ? 1 : -1) +
          n) %
        n
      const d = ctx.diagnostics[i]
      if (!d) return stay('no diagnostics')
      return stay(`diagnostic ${i + 1} of ${n}: ${d.message}`, {
        ...state,
        selection: d.elements.filter((e) => nodes.some((x) => x.id === e)),
        diagnostic: { index: i, focus: d.elements },
      })
    }
  }
}

/** Every pointer action and the command that does the same thing, so coverage is checkable. */
export const POINTER_EQUIVALENTS: Readonly<Record<string, Command['do']>> = {
  'click node': 'select',
  'hover port': 'inspect_ports',
  'drag from output port': 'begin_connect',
  'hover drop target': 'next_target',
  'drop on input port': 'confirm_connect',
  'press escape / drop elsewhere': 'cancel',
  'click edge handle': 'disconnect',
  'press delete': 'delete_selected',
  'drag node': 'nudge',
  'drag canvas': 'pan',
  'click diagnostic badge': 'open_diagnostics',
  'click next diagnostic': 'next_diagnostic',
  'toolbar auto-arrange': 'auto_arrange',
}
