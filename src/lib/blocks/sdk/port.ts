// SOURCING: none: what a connection between two ports has to agree on (TR-15,
// SPEC 9.1, LC-AC-04). A `PortDescriptor` speaks `programmable-graph`'s terms —
// its shape id, dtype/shape, and its `ScalarContract` (value type, unit, clock,
// rate) — and adds what a connection needs: direction, value or event,
// coordinate frame, freshness, effects, sampling and who writes it. Agreement
// is by IDENTITY: nothing here infers an alias, a unit scaling or an implicit
// conversion. A pair that does not agree is refused with every reason at once,
// unless an explicit, registered `PortConverter` bridges the declared mismatch.
import { refuse } from './refusal'
import type { Reason } from './refusal'
import type { PortAddress, PortDescriptor, PortDtype } from './types'

/** Whether one port may feed another, and if not, everything that disagrees. */
export type PortVerdict = { ok: true } | { ok: false; refusals: Array<Reason> }

/** An explicit, named conversion between two port contracts (LC-AC-04). */
export interface PortConverter {
  readonly id: string
  readonly fromUnit?: string
  readonly toUnit?: string
  readonly fromFrame?: string
  readonly toFrame?: string
  readonly fromDtype?: PortDtype
  readonly toDtype?: PortDtype
  /** Pure deterministic conversion applied when the connection is evaluated. */
  readonly convert: (value: unknown) => unknown
}

const scaleNumeric = (value: unknown, factor: number): unknown => {
  if (typeof value === 'number') return value * factor
  if (Array.isArray(value)) return value.map((item) => scaleNumeric(item, factor))
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    const arr = Array.from(value as unknown as ArrayLike<number>)
    return arr.map((v) => v * factor)
  }
  return value
}

/** Standard explicit unit converters (LC-AC-04). */
export const BUILTIN_PORT_CONVERTERS: Readonly<Record<string, PortConverter>> = {
  'cm-to-m': {
    id: 'cm-to-m',
    fromUnit: 'cm',
    toUnit: 'm',
    convert: (value) => scaleNumeric(value, 0.01),
  },
  'm-to-cm': {
    id: 'm-to-cm',
    fromUnit: 'm',
    toUnit: 'cm',
    convert: (value) => scaleNumeric(value, 100),
  },
  'mm-to-m': {
    id: 'mm-to-m',
    fromUnit: 'mm',
    toUnit: 'm',
    convert: (value) => scaleNumeric(value, 0.001),
  },
  'm-to-mm': {
    id: 'm-to-mm',
    fromUnit: 'm',
    toUnit: 'mm',
    convert: (value) => scaleNumeric(value, 1000),
  },
  'deg-to-rad': {
    id: 'deg-to-rad',
    fromUnit: 'deg',
    toUnit: 'rad',
    convert: (value) => scaleNumeric(value, Math.PI / 180),
  },
  'rad-to-deg': {
    id: 'rad-to-deg',
    fromUnit: 'rad',
    toUnit: 'deg',
    convert: (value) => scaleNumeric(value, 180 / Math.PI),
  },
}

const sameShape = (
  a: ReadonlyArray<number> | undefined,
  b: ReadonlyArray<number> | undefined,
): boolean => {
  if (a === undefined && b === undefined) return true
  if (!a || !b || a.length !== b.length) return false
  return a.every((dim, index) => dim === b[index])
}

/**
 * Whether `from` may feed `to`: an output to an input, both of one kind of
 * thing (a value or an event), matching dtype, shape, unit, clock, freshness,
 * effect class, and coordinate frame. An explicit `converter` may bridge the
 * specific unit/frame/dtype transition it declares; all other mismatches remain
 * refused.
 */
export function connectionVerdict(
  from: PortDescriptor,
  to: PortDescriptor,
  options?: {
    converter?: PortConverter | string
    converters?: Readonly<Record<string, PortConverter>>
  },
): PortVerdict {
  const refusals: Array<Reason> = []
  let resolvedConverter: PortConverter | undefined
  if (options?.converter !== undefined) {
    if (typeof options.converter === 'string') {
      resolvedConverter =
        options.converters?.[options.converter] ??
        BUILTIN_PORT_CONVERTERS[options.converter]
      if (!resolvedConverter) {
        refusals.push({
          code: 'unknown-converter',
          message: `Converter "${options.converter}" is not registered.`,
        })
      }
    } else {
      resolvedConverter = options.converter
    }
  }

  if (from.direction !== 'out' || to.direction !== 'in')
    refusals.push({
      code: 'direction-mismatch',
      message: `A connection runs from an output to an input; ${from.id} is ${from.direction} and ${to.id} is ${to.direction}.`,
    })
  if (from.carries !== to.carries)
    refusals.push({
      code: 'kind-mismatch',
      message: `${from.id} carries a ${from.carries}; ${to.id} takes a ${to.carries}.`,
    })

  // Validate dtype & shape when declared on either side (LC-AC-04)
  if (from.dtype !== undefined || to.dtype !== undefined) {
    const convertedDtype =
      resolvedConverter?.fromDtype &&
      resolvedConverter.toDtype &&
      from.dtype === resolvedConverter.fromDtype &&
      to.dtype === resolvedConverter.toDtype
    if (!convertedDtype && from.dtype !== to.dtype) {
      refusals.push({
        code: 'dtype-mismatch',
        message: `${from.id} has dtype ${String(from.dtype)}; ${to.id} expects ${String(to.dtype)}.`,
      })
    }
  }
  if (from.shape !== undefined || to.shape !== undefined) {
    if (!sameShape(from.shape, to.shape)) {
      refusals.push({
        code: 'shape-mismatch',
        message: `${from.id} has shape [${(from.shape ?? []).join(',')}]; ${to.id} expects [${(to.shape ?? []).join(',')}].`,
      })
    }
  }

  // Validate scalar contract (existing TR-15 semantics)
  if (from.scalar || to.scalar) {
    const a = from.scalar
    const b = to.scalar
    if (!a || !b)
      refusals.push({
        code: 'contract-missing',
        message: `${a ? to.id : from.id} declares no scalar contract, so there is nothing to agree on.`,
      })
    else {
      if (a.valueType !== b.valueType)
        refusals.push({
          code: 'type-mismatch',
          message: `${from.id} is a ${a.valueType}; ${to.id} is a ${b.valueType}.`,
        })
      const unitConverted =
        resolvedConverter?.fromUnit === a.unit &&
        resolvedConverter?.toUnit === b.unit
      if (!unitConverted && a.unit !== b.unit)
        refusals.push({
          code: 'unit-mismatch',
          message: `${from.id} is in ${a.unit}; ${to.id} is in ${b.unit}. A conversion is an explicit component, not an assumption.`,
        })
      if (a.clock !== b.clock)
        refusals.push({
          code: 'clock-mismatch',
          message: `${from.id} counts in ${a.clock}; ${to.id} counts in ${b.clock}.`,
        })
    }
  }

  // Validate standalone unit / clock / freshness / effects (LC-AC-04)
  if (!from.scalar && !to.scalar) {
    if (from.unit !== undefined || to.unit !== undefined) {
      const unitConverted =
        resolvedConverter?.fromUnit === from.unit &&
        resolvedConverter?.toUnit === to.unit
      if (!unitConverted && from.unit !== to.unit) {
        refusals.push({
          code: 'unit-mismatch',
          message: `${from.id} is in ${String(from.unit)}; ${to.id} is in ${String(to.unit)}. A conversion is an explicit component, not an assumption.`,
        })
      }
    }
    if (from.clock !== undefined || to.clock !== undefined) {
      if (from.clock !== to.clock) {
        refusals.push({
          code: 'clock-mismatch',
          message: `${from.id} counts in ${String(from.clock)}; ${to.id} counts in ${String(to.clock)}.`,
        })
      }
    }
  }

  if (from.freshness !== undefined || to.freshness !== undefined) {
    if (from.freshness !== to.freshness) {
      refusals.push({
        code: 'freshness-mismatch',
        message: `${from.id} freshness is ${String(from.freshness)}; ${to.id} expects ${String(to.freshness)}.`,
      })
    }
  }

  if (from.effects !== undefined && to.effects !== undefined) {
    if (from.effects !== to.effects && !(from.effects === 'pure' && to.effects === 'read')) {
      refusals.push({
        code: 'effect-mismatch',
        message: `${from.id} has effect ${from.effects}; ${to.id} requires ${to.effects}.`,
      })
    }
  }

  const frameConverted =
    resolvedConverter?.fromFrame !== undefined &&
    resolvedConverter.toFrame !== undefined &&
    resolvedConverter.fromFrame === from.frame &&
    resolvedConverter.toFrame === to.frame
  if (!frameConverted && from.frame !== to.frame)
    refusals.push({
      code: 'frame-mismatch',
      message: `${from.id} is in the ${String(from.frame)} frame; ${to.id} is in the ${String(to.frame)} frame.`,
    })
  if (
    to.direction === 'in' &&
    to.sampling === 'event' &&
    from.carries !== 'event'
  )
    refusals.push({
      code: 'sampling-mismatch',
      message: `${to.id} is sampled per event; ${from.id} carries a value.`,
    })
  return refusals.length === 0 ? { ok: true } : { ok: false, refusals }
}

/** One port fed by more than one connection: two writers for one quantity. */
export interface WriterConflict {
  address: PortAddress
  writers: number
}

/**
 * The inputs written more than once. Each authoritative quantity has exactly one
 * writer (TR-15): a second connection into an input is a conflict to resolve,
 * never a last-writer-wins merge.
 */
export function writerConflicts(
  connections: ReadonlyArray<PortAddress>,
): Array<WriterConflict> {
  const counted = new Map<string, WriterConflict>()
  for (const address of connections) {
    const key = `${address.object.id}\u0000${address.port}`
    const held = counted.get(key)
    if (held) held.writers += 1
    else counted.set(key, { address, writers: 1 })
  }
  return [...counted.values()].filter((conflict) => conflict.writers > 1)
}

/**
 * Checks whether adding an instantaneous directed edge `from -> to` would
 * introduce an instantaneous cycle among existing zero-delay edges (LC-AC-04).
 * Edges with `delay.modelTicks >= 1` break instantaneous cycles.
 */
export function hasInstantaneousCycle(
  existingEdges: ReadonlyArray<{ from: string; to: string; delayTicks?: number }>,
  proposed: { from: string; to: string; delayTicks?: number },
): boolean {
  if ((proposed.delayTicks ?? 0) >= 1) return false
  if (proposed.from === proposed.to) return true
  const adjacency = new Map<string, Array<string>>()
  const addEdge = (u: string, v: string, delayTicks = 0) => {
    if (delayTicks >= 1) return
    const list = adjacency.get(u) ?? []
    list.push(v)
    adjacency.set(u, list)
  }
  for (const edge of existingEdges) {
    addEdge(edge.from, edge.to, edge.delayTicks ?? 0)
  }
  addEdge(proposed.from, proposed.to, 0)
  // Reachability from proposed.to back to proposed.from indicates a cycle
  const visited = new Set<string>()
  const stack: Array<string> = [proposed.to]
  while (stack.length > 0) {
    const node = stack.pop()!
    if (node === proposed.from) return true
    if (visited.has(node)) continue
    visited.add(node)
    for (const next of adjacency.get(node) ?? []) {
      if (!visited.has(next)) stack.push(next)
    }
  }
  return false
}

/** Refuses a connection outright, as an exception, when it does not hold. */
export function checkConnection(
  from: PortDescriptor,
  to: PortDescriptor,
  options?: {
    converter?: PortConverter | string
    converters?: Readonly<Record<string, PortConverter>>
  },
): void {
  const verdict = connectionVerdict(from, to, options)
  if (!verdict.ok)
    throw refuse(
      verdict.refusals[0]!.code,
      verdict.refusals.map((refusal) => refusal.message).join(' '),
      { refusals: verdict.refusals },
    )
}
