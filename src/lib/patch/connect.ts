// SOURCING: none. How a drawn connection becomes a `Wire`, and how a wire is drawn
// back onto sockets. Wiring is never refused: any output to any socket, to a
// parameter, or to the node body (an empty `to.port`, "let the node sort it out").
import { itemsOf, patternsOverlap } from './kinds'
import type { OperatorSpec, Patch, Wire } from './types'

/** Socket ids on a drawn node. */
export const BODY_HANDLE = 'body'
export const outHandle = (port: string) => `out:${port}`
export const inHandle = (port: string) => `in:${port}`
export const paramHandle = (name: string) => `param:${name}`

export type DrawnConnection = {
  source: string
  sourceHandle?: string | null
  target: string
  /** Absent or the body socket when dropped on the node itself. */
  targetHandle?: string | null
}

/** The port or parameter name a target socket stands for; empty for the body. */
export function targetPortOf(handle: string | null | undefined): string {
  if (!handle || handle === BODY_HANDLE) return ''
  if (handle.startsWith('in:')) return handle.slice(3)
  if (handle.startsWith('param:')) return handle.slice(6)
  return ''
}

export function sourcePortOf(handle: string | null | undefined): string {
  if (!handle) return ''
  return handle.startsWith('out:') ? handle.slice(4) : ''
}

/**
 * The wire a drawn connection makes. A new wire lands after every wire already
 * into that node, so many wires into one socket keep the order they were drawn in.
 */
export function wireFor(
  patch: Patch,
  drawn: DrawnConnection,
  id: string,
): Wire {
  const into = patch.wires.filter((wire) => wire.to.node === drawn.target)
  const last = into.reduce((max, wire) => Math.max(max, wire.order ?? 0), 0)
  const fromPort = sourcePortOf(drawn.sourceHandle)
  const toPort = targetPortOf(drawn.targetHandle)
  return {
    id,
    from: fromPort
      ? { node: drawn.source, port: fromPort }
      : { node: drawn.source },
    to: toPort ? { node: drawn.target, port: toPort } : { node: drawn.target },
    ...(into.length > 0 ? { order: last + 1 } : {}),
  }
}

/** The socket a wire is drawn from: its named output, else the operator's first. */
export function sourceHandleOf(
  wire: Wire,
  spec: OperatorSpec | undefined,
): string {
  const port = wire.from.port || spec?.outputs[0]?.name || 'out'
  return outHandle(port)
}

/** The socket a wire is drawn into: an input port, a parameter, or the body. */
export function targetHandleOf(
  wire: Wire,
  spec: OperatorSpec | undefined,
): string {
  const port = wire.to.port ?? ''
  if (!port) return BODY_HANDLE
  if (spec?.inputs.some((input) => input.name === port)) return inHandle(port)
  if (spec?.params.properties && port in spec.params.properties)
    return paramHandle(port)
  // A port the operator does not declare still lands; the engine explains it.
  return BODY_HANDLE
}

/** Kinds an output is known to carry, from its spec or, for held items, its content. */
export function outputKinds(
  patch: Patch,
  nodeId: string,
  port: string,
  spec: OperatorSpec | undefined,
): Array<string> {
  const declared = (
    port ? spec?.outputs.find((o) => o.name === port) : spec?.outputs[0]
  )?.kinds
  if (declared && declared.length > 0) return declared
  const node = patch.nodes.find((candidate) => candidate.id === nodeId)
  const held = itemsOf(node?.params?.items)
  return [...new Set(held.map((item) => item.kind))]
}

/** Could an operator take something of these kinds on one of its inputs? */
export function couldTake(
  spec: OperatorSpec,
  kinds: ReadonlyArray<string>,
): boolean {
  if (spec.inputs.length === 0) return false
  if (kinds.length === 0) return true
  return spec.inputs.some(
    (port) =>
      port.kinds.length === 0 ||
      kinds.some((kind) =>
        port.kinds.some((accepted) => patternsOverlap(kind, accepted)),
      ),
  )
}
