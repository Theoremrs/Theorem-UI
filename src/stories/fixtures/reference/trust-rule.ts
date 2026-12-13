// SOURCING: the SDK's own object/operation surface (`construction.ts` for
// identity and the one dispatch path, `construction-ops.ts` for the create and
// delete acts this toy's chain is built with, `mass.ts`'s `Point` for where a
// participant is drawn) and the TH12 trust rule the toy exists to make
// editable: participants with a strategy, a chain of trust links where each
// participant is paid back by the one before it, and a seeded return rate. The
// rules are here, not in the engine: `adapters/phaser-execution.ts` steps them
// on Phaser's own clock and never knows what a strategy is.
import type {
  GameBinding,
  GameRules,
} from '@/lib/blocks/sdk/adapters/phaser-execution'
import type { StateCodec } from '@/lib/blocks/sdk/codec'
import { Construction } from '@/lib/blocks/sdk/construction'
import { defineConstructionOperations } from '@/lib/blocks/sdk/construction-ops'
import type { Point } from '@/lib/blocks/sdk/mass'
import type {
  SemanticCall,
  SemanticOperation,
} from '@/lib/blocks/sdk/operations'
import { refuse } from '@/lib/blocks/sdk/refusal'
import type {
  ComponentDefinition,
  ObjectRef,
  PortDescriptor,
} from '@/lib/blocks/sdk/types'

/** One participant of the trust chain. */
export const PARTICIPANT = 'theorem.example/participant'

/** Its second act: the strategy it plays by. A construction edit, one undo. */
export const PARTICIPANT_STRATEGY = 'participant.strategy'

/** Its third act: what a round made of it, as the run read it. */
export const PARTICIPANT_RECORD = 'participant.record'

/** How a participant decides what to hand out. */
export type Strategy = 'open' | 'guarded' | 'mirror'

/** The three strategies, in the order the toy offers them. */
export const STRATEGIES: ReadonlyArray<Strategy> = ['open', 'guarded', 'mirror']

/** What an open participant hands out, whatever came back. */
export const OPEN_GIVE = 0.8

/** The least a guarded participant hands out, so a broken chain still plays. */
export const GUARDED_FLOOR = 0.2

/** What a participant starts having received: the mirror strategy's first hand. */
export const MIRROR_START = 0.4

/** The rate band a return comes back in, from the seeded draw. */
export const RETURN_BAND = { least: 0.3, most: 1 } as const

/** The rate band the pool pays a participant nobody feeds. */
export const POOL_BAND = { least: 0.5, most: 1 } as const

/** How much of Phaser's own clock is one round, in milliseconds. */
export const TRUST_PERIOD_MS = 250

/** The seed the reference chain starts at: recorded, so two runs compare. */
export const TRUST_SEED = 20261130

/** How many participants the reference chain opens with. */
export const TRUST_PARTICIPANTS = 3

/** What one round did to a participant: the engine's reading of it. */
export interface TrustRound {
  /** What it handed out this round, in trust points. */
  entrusted: number
  /** What came back. */
  received: number
  /** What it has gained over the run: received minus entrusted, summed. */
  gain: number
}

/** What a participant is: where it sits, how it plays, and what a round made of it. */
export interface ParticipantState extends TrustRound {
  /** Its place in the chain: 0 is paid by the pool, and the rest by the one before. */
  seat: number
  strategy: Strategy
}

/** A trust amount as the toy keeps it: three places, and never a signed zero. */
export const lump = (value: number): number => {
  const rounded = Math.round(value * 1000) / 1000
  return rounded === 0 ? 0 : rounded
}

/** What a participant hands out, from the strategy it plays and what came back. */
export function giveFor(strategy: Strategy, received: number): number {
  if (strategy === 'open') return OPEN_GIVE
  if (strategy === 'mirror') return lump(Math.max(0, received))
  return lump(Math.max(GUARDED_FLOOR, received / 2))
}

export const participantCodec: StateCodec<ParticipantState> = {
  name: PARTICIPANT,
  version: '1',
  encode: (state) => ({
    seat: state.seat,
    strategy: state.strategy,
    entrusted: state.entrusted,
    received: state.received,
    gain: state.gain,
  }),
  decode: (encoded) => {
    const read = encoded as Partial<ParticipantState> | undefined
    if (
      !read ||
      typeof read.seat !== 'number' ||
      !STRATEGIES.some((one) => one === read.strategy) ||
      typeof read.entrusted !== 'number' ||
      typeof read.received !== 'number' ||
      typeof read.gain !== 'number'
    )
      throw new Error(
        'A participant state is a seat, a strategy and its round.',
      )
    return {
      seat: read.seat,
      strategy: read.strategy as Strategy,
      entrusted: read.entrusted,
      received: read.received,
      gain: read.gain,
    }
  },
}

/**
 * The two ports a trust link reads and writes: what a participant hands out and
 * what it is paid back. One shape, one unit, one clock and one frame, so a link
 * between two participants agrees by identity and nothing has to be converted.
 */
const TRUST = {
  shapeId: 'theorem.scalar@1',
  scalar: {
    valueType: 'number' as const,
    unit: 'trust',
    clock: 'settlement' as const,
    rate: { kind: 'event-driven' as const },
  },
  carries: 'value' as const,
  frame: 'workspace' as const,
  sampling: 'hold' as const,
}

export const participantPorts: ReadonlyArray<PortDescriptor> = [
  {
    id: 'hand',
    ...TRUST,
    direction: 'out',
    writer: { kind: 'owner' },
  },
  {
    id: 'trust',
    ...TRUST,
    direction: 'in',
    writer: { kind: 'connection' },
  },
]

/** A trust amount, as both acts take one: between nothing and everything. */
const amount = (name: string, value: unknown): number => {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1
  )
    throw refuse(
      'out-of-range',
      `${name} is a share of trust between 0 and 1; ${JSON.stringify(value)} is not.`,
      { [name]: value },
    )
  return lump(value)
}

/** Plays a participant by a strategy. One construction edit, one undo. */
export const participantStrategy: SemanticOperation<{ strategy: Strategy }> = {
  name: PARTICIPANT_STRATEGY,
  version: '1',
  summary: 'Sets the strategy a participant plays by.',
  effect: 'construction',
  target: PARTICIPANT,
  input: {
    type: 'object',
    required: ['strategy'],
    additionalProperties: false,
    properties: {
      strategy: {
        type: 'string',
        enum: [...STRATEGIES],
        description: 'how it decides what to hand out',
      },
    },
  },
  output: { type: 'object', description: 'The participant, playing by it.' },
  representation: { schema: 'theorem.example/participant-state', version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  preconditions: [],
  examples: [{ input: { strategy: 'open' }, note: 'trusts everyone the same' }],
  accepts: (input): input is SemanticCall<{ strategy: Strategy }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const strategy = call.args.strategy
    if (!STRATEGIES.some((one) => one === strategy))
      throw refuse(
        'invalid-argument',
        `A participant plays by ${STRATEGIES.join(', ')}; ${String(strategy)} is not one of them.`,
        { strategy },
      )
    const state = call.state as ParticipantState
    return { state: { ...state, strategy } }
  },
}

/**
 * Writes what a round made of a participant into its state. The run reads the
 * model, so its reading reaches the model on the same path a drag's does, and
 * the strategy the person chose is not overwritten by it.
 */
export const participantRecord: SemanticOperation<TrustRound> = {
  name: PARTICIPANT_RECORD,
  version: '1',
  summary: 'Records what a trust round made of a participant.',
  effect: 'construction',
  target: PARTICIPANT,
  units: { entrusted: 'trust', received: 'trust', gain: 'trust' },
  input: {
    type: 'object',
    required: ['entrusted', 'received', 'gain'],
    additionalProperties: false,
    properties: {
      entrusted: { type: 'number', description: 'what it handed out' },
      received: { type: 'number', description: 'what came back' },
      gain: { type: 'number', description: 'what it has gained so far' },
    },
  },
  output: {
    type: 'object',
    description: 'The participant, as the round left it.',
  },
  representation: { schema: 'theorem.example/participant-state', version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  preconditions: [
    { kind: 'in-range', argument: 'entrusted', min: 0, max: 1 },
    { kind: 'in-range', argument: 'received', min: 0, max: 1 },
  ],
  examples: [
    {
      input: { entrusted: 0.8, received: 0.5, gain: -0.3 },
      note: 'handed out more than came back',
    },
  ],
  accepts: (input): input is SemanticCall<TrustRound> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const state = call.state as ParticipantState
    const entrusted = amount('entrusted', call.args.entrusted)
    const received = amount('received', call.args.received)
    if (typeof call.args.gain !== 'number' || !Number.isFinite(call.args.gain))
      throw refuse(
        'invalid-argument',
        `A gain is a number; ${JSON.stringify(call.args.gain)} is not.`,
        { gain: call.args.gain },
      )
    return {
      state: {
        ...state,
        entrusted,
        received,
        gain: lump(call.args.gain),
      },
    }
  },
}

/** The participant definition: a seat, a strategy, and the last round it played. */
export const PARTICIPANT_DEFINITION: ComponentDefinition<ParticipantState> = {
  id: PARTICIPANT,
  version: '1',
  state: {
    schema: 'theorem.example/participant-state',
    codec: participantCodec,
  },
  operations: [PARTICIPANT_STRATEGY, PARTICIPANT_RECORD],
  ports: participantPorts,
  dependencies: { definitions: [] },
  initial: (args) => {
    const given = (args ?? {}) as Partial<
      TrustRound & { seat: number; strategy: Strategy }
    >
    return {
      seat: given.seat ?? 0,
      strategy: given.strategy ?? 'guarded',
      entrusted: given.entrusted ?? 0,
      received: given.received ?? MIRROR_START,
      gain: given.gain ?? 0,
    }
  },
  accessibility: {
    role: 'group',
    roleDescription: 'participant',
    label: 'Participant',
    summary:
      'A participant in a chain of trust. Its strategy decides what it hands out; what the one before it handed out is what can come back.',
    describe: (state) =>
      `${state.strategy}, handed out ${state.entrusted.toFixed(2)} and received ${state.received.toFixed(2)} trust, ${state.gain >= 0 ? 'up' : 'down'} ${Math.abs(state.gain).toFixed(2)}`,
    motion: 'meaningful',
    announce: 'polite',
  },
}

/** The participants the reference chain opens with, and how each one plays. */
export const TRUST_LAYOUT: ReadonlyArray<{ id: string; strategy: Strategy }> = [
  { id: 'participant/a', strategy: 'open' },
  { id: 'participant/b', strategy: 'guarded' },
  { id: 'participant/c', strategy: 'guarded' },
]

/** The chain as a toy: its construction, the seed its runs start at, and its cadence. */
export interface TrustChain {
  construction: Construction
  /** The seed a run of this chain starts at: recorded with the run. */
  seed: number
  /** How much of the engine's clock is one round, in milliseconds. */
  periodMs: number
}

export interface TrustChainOptions {
  /** The seed its runs start at. Default: `TRUST_SEED`. */
  seed?: number
  /** How much of the engine's clock is one round, in milliseconds. */
  periodMs?: number
  /** How many participants it opens with, at least one. Default: `TRUST_PARTICIPANTS`. */
  participants?: number
  source?: { documentId: string; position: string; contentDigest: string }
}

/** Where a seat is drawn: around a ring, in the workspace's own metres. */
export const seatPlace = (seat: number, seats = TRUST_PARTICIPANTS): Point => {
  const count = Math.max(1, seats)
  const angle = -Math.PI / 2 + (seat / count) * Math.PI * 2
  return { x: 3 * Math.cos(angle), y: 3 * Math.sin(angle) }
}

/** One link of the chain: who hands what to whom. */
export interface TrustLink {
  id: string
  from: string
  to: string
}

/** The links the reference chain is strung with: seat n is paid by seat n - 1. */
export const trustLinks = (count: number): Array<TrustLink> =>
  Array.from({ length: Math.max(0, count - 1) }, (_, index) => ({
    id: `link/${index + 1}`,
    from: `participant/${String.fromCharCode(97 + index)}`,
    to: `participant/${String.fromCharCode(98 + index)}`,
  }))

/** Starts the reference chain: participants in seat order, joined by trust links. */
export function startTrustChain(given: TrustChainOptions = {}): TrustChain {
  const count = given.participants ?? TRUST_PARTICIPANTS
  if (!Number.isInteger(count) || count < 1)
    throw refuse(
      'invalid-argument',
      `A chain is one participant or more; ${String(count)} is not.`,
      { participants: count },
    )
  const construction = new Construction({
    definitions: [PARTICIPANT_DEFINITION],
    source: {
      kind: 'document',
      documentId: given.source?.documentId ?? 'reference-trust-rule',
      position: given.source?.position ?? '1',
      contentDigest:
        given.source?.contentDigest ?? 'sha256:reference-trust-rule',
    },
  })
  defineConstructionOperations(construction)
  construction.define(participantStrategy)
  construction.define(participantRecord)
  const definition = {
    id: PARTICIPANT,
    version: PARTICIPANT_DEFINITION.version,
  }
  const layout = Array.from({ length: count }, (_, seat) => ({
    id: `participant/${String.fromCharCode(97 + seat)}`,
    strategy: TRUST_LAYOUT[seat]?.strategy ?? 'guarded',
    seat,
  }))
  for (const one of layout)
    construction.instantiate({
      id: one.id,
      definition,
      args: { seat: one.seat, strategy: one.strategy },
    })
  const links = trustLinks(count)
  for (const link of links)
    construction.relate({
      kind: 'signal-connection',
      id: link.id,
      from: { object: { id: link.from, definition }, port: 'hand' },
      to: { object: { id: link.to, definition }, port: 'trust' },
    })
  return {
    construction,
    seed: given.seed ?? TRUST_SEED,
    periodMs: given.periodMs ?? TRUST_PERIOD_MS,
  }
}

/** One participant as the chain reads it: where it sits, how it plays, who pays it. */
export interface ChainSeat {
  id: string
  seat: number
  strategy: Strategy
  /** The participant whose hand it is paid by, or `null` when the pool pays it. */
  from: string | null
}

/**
 * The chain as the rules read it, from the construction's own signal graph:
 * each participant's `trust` input has ONE writer, and that writer is who pays
 * it. A link the act removed leaves the seat with no writer, which is the
 * pool's to pay — never the link that used to be there.
 */
export function chainOf(
  construction: Construction,
  _seats = TRUST_PARTICIPANTS,
): Array<ChainSeat> {
  const wires = construction.connections()
  return construction
    .objects()
    .map((instance) => {
      const state = instance.state as ParticipantState
      const payers = wires.filter(
        (wire) => wire.to.object.id === instance.id && wire.to.port === 'trust',
      )
      return {
        id: instance.id,
        seat: state.seat,
        strategy: state.strategy,
        from: payers.length === 1 ? payers[0]!.from.object.id : null,
      }
    })
    .sort((a, b) => a.seat - b.seat || a.id.localeCompare(b.id))
}

/** What one entry of a round is, as the adapter hands it over: the model's own reads. */
export interface TrustEntry {
  id: string
  definition: { id: string; version: string }
  model: unknown
  reading: unknown
}

/** The rate a return comes back at, drawn from the run's seeded source. */
const rateBetween = (
  random: () => number,
  band: { least: number; most: number },
) => band.least + (band.most - band.least) * random()

/** The trust rule, as the engine runs it: one round over the seats it is given. */
export function participantRules(
  construction: Construction,
  seats = TRUST_PARTICIPANTS,
): GameRules {
  return {
    input: (input) => {
      const read = (input ?? {}) as { entrust?: unknown }
      if (typeof read.entrust !== 'number')
        throw refuse(
          'invalid-input',
          `A participant takes an amount to entrust; ${JSON.stringify(input)} is not one.`,
          { input },
        )
      return { entrust: amount('entrust', read.entrust) }
    },
    tick: ({ entries, input, random }): Record<string, unknown> => {
      const chain = chainOf(construction, seats)
      const byId = new Map(entries.map((entry) => [entry.id, entry]))
      const handed = new Map<string, number>()
      for (const seat of chain) {
        const entry = byId.get(seat.id)
        const reading = (entry?.reading ?? {}) as Partial<TrustRound>
        const strategy =
          (entry?.model as ParticipantState | undefined)?.strategy ??
          seat.strategy
        const override = input.get(seat.id) as { entrust?: number } | undefined
        handed.set(
          seat.id,
          override?.entrust !== undefined
            ? amount('entrust', override.entrust)
            : giveFor(strategy, reading.received ?? MIRROR_START),
        )
      }
      const after: Record<string, TrustRound> = {}
      for (const seat of chain) {
        const entry = byId.get(seat.id)
        const reading = (entry?.reading ?? {}) as Partial<TrustRound>
        const trusted = handed.get(seat.id) ?? 0
        const payer = seat.from ? handed.get(seat.from) : undefined
        const received =
          payer === undefined
            ? trusted * rateBetween(random, POOL_BAND)
            : payer * rateBetween(random, RETURN_BAND)
        after[seat.id] = {
          entrusted: lump(trusted),
          received: lump(received),
          gain: lump((reading.gain ?? 0) + (received - trusted)),
        }
      }
      return after
    },
  }
}

/** What a participant is in the engine: the last round it played. */
export const participantBinding: GameBinding = {
  open: (state) => {
    const held = state as ParticipantState
    return {
      entrusted: held.entrusted,
      received: held.received,
      gain: held.gain,
    } satisfies TrustRound
  },
  state: ({ model, reading }) => ({
    ...(model as ParticipantState),
    ...(reading as TrustRound),
  }),
  write: {
    operation: PARTICIPANT_RECORD,
    args: (reading) => reading,
  },
}

/** One participant's object reference, as the acts and the run name it. */
export const participantRef = (id: string): ObjectRef => ({
  id,
  definition: { id: PARTICIPANT, version: PARTICIPANT_DEFINITION.version },
})
