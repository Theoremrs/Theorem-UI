// SOURCING: zod, as every file people and agents both write is parsed here
// (lib/modules/contract.ts). What an interface binds is this app's own: the
// engine's run options and receipts (lib/program/contracts.ts) and Theorem's
// Graphene routes (`theorem.graphene/1`).
//
// An interface is a design, and a record of what its controls are connected to.
// The record names a public control, the layer that draws it and the owner's
// own address for what it reads or sets. It holds no account, grant, URL,
// callback or selection: those belong to the person using it, and are resolved
// each time it is used.
import { z } from 'zod'

export const BINDINGS_SCHEMA = 'theorem.studio-bindings/1'
export const INTERFACE_SCHEMA = 'theorem.studio-interface/1'

/** A control's public id: it stays when the label is translated or the layer moves. */
export const controlId = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9]*$/, 'a camelCase name')
  .max(48)

const owned = z.string().min(1).max(300)
const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/)

/**
 * A part of the app a design gives a place to and never owns: the app draws it, keeps
 * its state and decides what it may do.
 */
export const HOST_REGIONS = ['command.bar', 'selection.inspector', 'run.history', 'life', 'graph.interface'] as const
export type HostRegion = (typeof HOST_REGIONS)[number]

/** What a control sets, asks for or shows, by its owner's address. */
export const controlTarget = z.discriminatedUnion('kind', [
  /** A value of one run, laid over a node. The saved program keeps its own. */
  z.strictObject({ kind: z.literal('runTweak'), nodeId: owned, field: owned }),
  /** What one run is given at a node's input. */
  z.strictObject({ kind: z.literal('runInput'), nodeId: owned, field: owned }),
  /** Starts one run of the program with the values on screen. */
  z.strictObject({ kind: z.literal('startProgram'), operation: owned }),
  /** What a run left on a node's output port. */
  z.strictObject({
    kind: z.literal('runOutput'),
    nodeId: owned,
    port: owned,
    /** A dot path into the port's value, `rows.0.total`. */
    pick: z.string().min(1).max(200).optional(),
  }),
  /** One input of a native graphics document. Its revision is the use's, never the binding's. */
  z.strictObject({
    kind: z.literal('nativeInput'),
    engine: z.literal('graphene'),
    documentId: owned,
    nodeId: owned,
    inputIndex: z.number().int().nonnegative(),
    /** The input's shape when it was bound; another shape is repaired by hand. */
    schema: digest,
  }),
  /** The last accepted render of a native graphics document. */
  z.strictObject({
    kind: z.literal('nativeRender'),
    engine: z.literal('graphene'),
    documentId: owned,
  }),
  z.strictObject({ kind: z.literal('hostRegion'), region: z.enum(HOST_REGIONS) }),
])
export type ControlTarget = z.infer<typeof controlTarget>

export const CONTROL_KINDS = [
  'number',
  'text',
  'boolean',
  'choice',
  'point',
  'action',
  'output',
  'artwork',
  'region',
] as const
export type ControlKind = (typeof CONTROL_KINDS)[number]

const limits = z
  .strictObject({
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    step: z.number().finite().positive().optional(),
    options: z.array(z.string().max(200)).min(1).max(100).optional(),
  })
  .refine(
    ({ min, max }) => min === undefined || max === undefined || min < max,
    'the smallest value is below the largest',
  )
export type Limits = z.infer<typeof limits>

export const control = z.strictObject({
  id: controlId,
  /** The layer that draws it, by the design's own id. Never found by its name. */
  node: owned,
  /** The text layer that names it on screen. */
  labelledBy: owned.optional(),
  kind: z.enum(CONTROL_KINDS),
  unit: z.string().max(24).optional(),
  limits: limits.optional(),
  /** What it starts at. */
  initial: z.json().optional(),
  target: controlTarget,
})
export type Control = z.infer<typeof control>

/** Which kinds of control each target can be. */
const KINDS_OF: Record<ControlTarget['kind'], ReadonlyArray<ControlKind>> = {
  runTweak: ['number', 'text', 'boolean', 'choice'],
  runInput: ['number', 'text', 'boolean', 'choice'],
  startProgram: ['action'],
  runOutput: ['output'],
  nativeInput: ['number', 'boolean', 'point'],
  nativeRender: ['artwork'],
  hostRegion: ['region'],
}

export const studioBindings = z
  .strictObject({
    schema: z.literal(BINDINGS_SCHEMA),
    design: z.strictObject({
      /** The `.op` source, by its bytes. */
      source: digest,
      /** The frame drawn, by its layer id. */
      artboard: owned,
    }),
    program: z
      .strictObject({
        /** The saved program's record. */
        record: owned,
        /** The definition the controls were checked against. */
        content: owned,
      })
      .optional(),
    controls: z.array(control).max(200),
  })
  .superRefine(({ controls, program }, context) => {
    const refuse = (index: number, message: string) =>
      context.addIssue({ code: 'custom', path: ['controls', index], message })
    const ids = new Set<string>()
    const nodes = new Set<string>()
    controls.forEach((one, index) => {
      if (ids.has(one.id)) refuse(index, `two controls are named "${one.id}"`)
      if (nodes.has(one.node))
        refuse(index, `two controls are drawn by the layer "${one.node}"`)
      ids.add(one.id)
      nodes.add(one.node)
      if (!KINDS_OF[one.target.kind].includes(one.kind))
        refuse(index, `a ${one.kind} control cannot be a ${one.target.kind}`)
      if (one.target.kind.startsWith('run') || one.target.kind === 'startProgram')
        if (!program) refuse(index, 'the program it belongs to is not named')
      if (one.kind === 'choice' && !one.limits?.options)
        refuse(index, 'a choice names its options')
    })
  })
export type StudioBindings = z.infer<typeof studioBindings>

/** Why `value` cannot be given to a control, or undefined when it can. */
export function valueProblem(
  { kind, limits: held }: Pick<Control, 'kind' | 'limits'>,
  value: unknown,
): string | undefined {
  switch (kind) {
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value))
        return 'Enter a number.'
      if (held?.min !== undefined && value < held.min)
        return `The smallest value is ${held.min}.`
      if (held?.max !== undefined && value > held.max)
        return `The largest value is ${held.max}.`
      return undefined
    }
    case 'text':
      return typeof value === 'string' ? undefined : 'Enter text.'
    case 'boolean':
      return typeof value === 'boolean' ? undefined : 'Turn it on or off.'
    case 'choice':
      return typeof value === 'string' && held?.options?.includes(value)
        ? undefined
        : 'Choose one of the options.'
    case 'point':
      return Array.isArray(value) &&
        value.length === 2 &&
        value.every((one) => typeof one === 'number' && Number.isFinite(one))
        ? undefined
        : 'Enter two numbers.'
    default:
      return 'This control takes no value.'
  }
}

/** Whether a control is one the person gives a value to. */
export const takesValue = ({ kind }: Pick<Control, 'kind'>) =>
  kind !== 'action' && kind !== 'output' && kind !== 'artwork' && kind !== 'region'

/** Whether a control belongs to a native document, and so to none of the graph's runs. */
export const isNative = ({ target }: Pick<Control, 'target'>) =>
  target.kind === 'nativeInput' || target.kind === 'nativeRender'
