// SOURCING: none: what a connection between two ports has to agree on (TR-15,
// SPEC 9.1). A `PortDescriptor` speaks `programmable-graph`'s terms — its shape
// id and its `ScalarContract` (value type, unit, clock, rate) — and adds what a
// connection needs: direction, value or event, coordinate frame, sampling and who
// writes it. Agreement is by IDENTITY: nothing here infers an alias, a unit
// scaling or an implicit conversion. A pair that does not agree is refused with
// every reason at once, so an author is told what to convert rather than that
// something is wrong.
import { refuse } from './refusal'
import type { Reason } from './refusal'
import type { PortAddress, PortDescriptor } from './types'

/** Whether one port may feed another, and if not, everything that disagrees. */
export type PortVerdict = { ok: true } | { ok: false; refusals: Array<Reason> }

/**
 * Whether `from` may feed `to`: an output to an input, both of one kind of
 * thing (a value or an event), of one value type, in one unit, in one clock,
 * in one coordinate frame. A difference is a conversion to add explicitly, not
 * something to smooth over.
 */
export function connectionVerdict(
  from: PortDescriptor,
  to: PortDescriptor,
): PortVerdict {
  const refusals: Array<Reason> = []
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
      if (a.unit !== b.unit)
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
  if (from.frame !== to.frame)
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

/** Refuses a connection outright, as an exception, when it does not hold. */
export function checkConnection(
  from: PortDescriptor,
  to: PortDescriptor,
): void {
  const verdict = connectionVerdict(from, to)
  if (!verdict.ok)
    throw refuse(
      verdict.refusals[0]!.code,
      verdict.refusals.map((refusal) => refusal.message).join(' '),
      { refusals: verdict.refusals },
    )
}
