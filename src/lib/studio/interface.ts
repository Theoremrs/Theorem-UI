// SOURCING: none: an interface as it is edited, and the changes a person or an
// agent makes to one. Each change answers a new interface and leaves the given
// one alone, so a session keeps its history as plain values. Ids are assigned
// once and never read back from a label, a layer's name or its position.
import type {
  Control,
  ControlKind,
  ControlTarget,
  Limits,
  StudioBindings,
} from './contract'
import { BINDINGS_SCHEMA } from './contract'
import type { Design, Layer } from './design'
import { appendLayers, findLayer, layers, removeLayers } from './design'
import type { Exposable } from './expose'

export interface StudioInterface {
  title: string
  design: Design
  artboard: string
  program?: StudioBindings['program']
  controls: Array<Control>
}

const INK = { type: 'solid', color: '$ink' }
const MUTED = { type: 'solid', color: '$ink-muted' }

const text = (
  id: string,
  content: string,
  over: Record<string, unknown> = {},
): Layer => ({
  type: 'text',
  id,
  name: content,
  content,
  width: 'fill_container',
  height: 'fit_content',
  fontFamily: 'Inter',
  fontSize: 13,
  fontWeight: 500,
  lineHeight: 1.4,
  textGrowth: 'fixed-width',
  fill: [MUTED],
  ...over,
})

const column = (
  id: string,
  name: string,
  children: Array<Layer>,
  over: Record<string, unknown> = {},
): Layer => ({
  type: 'frame',
  id,
  name,
  width: 'fill_container',
  height: 'fit_content',
  layout: 'vertical',
  gap: 6,
  children,
  ...over,
})

/**
 * What the editor paints for the palette's roles: the first palette's own light
 * values, so a design looks there as it will here. A page follows the palette in use
 * instead (plan.ts ROLE_TOKENS).
 */
const VARIABLES: Design['variables'] = Object.fromEntries(
  Object.entries({
    ink: '#24292D',
    'ink-muted': '#586069',
    surface: '#F8F9FA',
    raised: '#FFFFFF',
    separator: '#E1E4E8',
    line: '#808892',
    accent: '#3379B3',
    'accent-ink': '#FFFFFF',
    danger: '#8F4549',
  }).map(([name, value]) => [name, { type: 'color', value }]),
)

/** The layer that stands for a control in the editor. A page draws its own control there. */
function standIn(control: Pick<Control, 'id' | 'kind' | 'limits'>, label: string): Layer {
  const base = {
    id: `${control.id}-layer`,
    name: label,
    width: 'fill_container',
    height: 36,
  }
  if (control.kind === 'number' && control.limits?.min !== undefined && control.limits.max !== undefined)
    return {
      ...base,
      type: 'slider',
      min: control.limits.min,
      max: control.limits.max,
      step: control.limits.step ?? null,
      value: control.limits.min,
    }
  if (control.kind === 'action')
    return {
      ...base,
      type: 'frame',
      layout: 'horizontal',
      justifyContent: 'center',
      alignItems: 'center',
      cornerRadius: 8,
      fill: [{ type: 'solid', color: '$accent' }],
      children: [
        text(`${control.id}-words`, label, {
          width: 'fit_content',
          textGrowth: 'auto',
          fill: [{ type: 'solid', color: '$accent-ink' }],
        }),
      ],
    }
  return {
    ...base,
    type: 'frame',
    layout: 'horizontal',
    alignItems: 'center',
    padding: [0, 10],
    cornerRadius: 8,
    ...(control.kind === 'output' || control.kind === 'artwork' || control.kind === 'region'
      ? { fill: [{ type: 'solid', color: control.kind === 'region' ? '$raised' : '$surface' }], height: control.kind === 'output' ? 36 : control.kind === 'artwork' ? 240 : 160 }
      : { stroke: { thickness: 1, fill: [{ type: 'solid', color: '$line' }] } }),
    children: [
      text(`${control.id}-words`, control.kind === 'output' ? '—' : control.kind === 'region' ? label : '', {
        width: 'fit_content',
        textGrowth: 'auto',
        fill: [INK],
      }),
    ],
  }
}

/** A public id for `label` no control or layer has: `increment`, then `increment2`. */
export function freeControlId(held: StudioInterface | undefined, label: string): string {
  const words = label
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(' ')
  const stem =
    words
      .map((word, at) =>
        at ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : word.toLowerCase(),
      )
      .join('')
      .replace(/^[^a-z]+/, '')
      .slice(0, 40) || 'control'
  const taken = new Set(held?.controls.map(({ id }) => id))
  const layerIds = new Set(held && [...layers(held.design)].map(({ layer }) => layer.id))
  for (let n = 1; ; n++) {
    const id = n === 1 ? stem : `${stem}${n}`
    if (!taken.has(id) && !layerIds.has(`${id}-layer`)) return id
  }
}

export interface NewControl {
  label: string
  kind: ControlKind
  target: ControlTarget
  limits?: Limits
  unit?: string
  initial?: Control['initial']
}

/** Adds a control with a layer of its own at the end of the frame. */
export function addControl(held: StudioInterface, wanted: NewControl): StudioInterface {
  const id = freeControlId(held, wanted.label)
  const { label, ...rest } = wanted
  // The app's own parts say what they are.
  const named = wanted.kind !== 'action' && wanted.kind !== 'region'
  const control: Control = {
    id,
    node: `${id}-layer`,
    ...(named && { labelledBy: `${id}-label` }),
    ...rest,
  }
  const layer = standIn(control, label)
  return {
    ...held,
    controls: [...held.controls, control],
    design: appendLayers(held.design, held.artboard, [
      named ? column(`${id}-field`, label, [text(`${id}-label`, label), layer]) : layer,
    ]),
  }
}

/** A first interface for a graph: its title, and what `add` puts in it. */
export function newInterface(
  title: string,
  program?: StudioBindings['program'],
): StudioInterface {
  const artboard = 'interface'
  return {
    title,
    artboard,
    program,
    controls: [],
    design: {
      version: '1.0.0',
      variables: VARIABLES,
      children: [
        {
          type: 'frame',
          id: artboard,
          name: title,
          x: 0,
          y: 0,
          width: 360,
          // As wide as a page lets it be, up to where a label and its value still read as one line.
          maxWidth: 560,
          height: 'fit_content',
          layout: 'vertical',
          gap: 16,
          padding: 16,
          children: [
            text('interface-title', title, {
              fontSize: 15,
              fontWeight: 600,
              fill: [INK],
            }),
          ],
        },
      ],
    },
  }
}

/** What a person chose for each thing they exposed. */
export type Chosen = Exposable & { kind: ControlKind; limits?: Limits; initial?: Control['initial'] }

/** The default control shape for an exposed graph field when making a first interface. */
export function defaultChoice(one: Exposable): Chosen {
  const first = one.kinds[0] ?? 'text'
  if (first === 'output') return { ...one, kind: 'output' }
  if (one.kinds.length === 1) {
    return {
      ...one,
      kind: first,
      ...(one.limits !== undefined && { limits: one.limits }),
      ...(one.initial !== undefined && { initial: one.initial }),
    }
  }
  return {
    ...one,
    kind: 'number',
    limits: one.limits ?? { min: 0, max: 100, step: 1 },
    initial: one.initial ?? 0,
  }
}

/**
 * A working panel for what was chosen: its inputs, one action that runs the
 * graph, and its results.
 */
export function makeInterface(
  title: string,
  program: NonNullable<StudioBindings['program']>,
  chosen: ReadonlyArray<Chosen>,
): StudioInterface {
  const isOutput = (one: Chosen) => one.kind === 'output'
  const add = (held: StudioInterface, one: Chosen) =>
    addControl(held, {
      label: one.label,
      kind: one.kind,
      target: one.target,
      limits: one.limits,
      initial: one.initial,
    })
  const inputs = chosen.filter((one) => !isOutput(one)).reduce(add, newInterface(title, program))
  const runnable = addControl(inputs, {
    label: 'Run',
    kind: 'action',
    target: { kind: 'startProgram', operation: 'run' },
  })
  return chosen.filter(isOutput).reduce(add, runnable)
}

/**
 * Takes a control away with the layers made for it. A layer a person drew
 * themselves stays.
 */
export function removeControl(held: StudioInterface, id: string): StudioInterface {
  const own = held.controls.find((one) => one.id === id)
  if (!own) throw new Error(`The interface has no control "${id}".`)
  const field = findLayer(held.design, own.node)?.parent
  const gone = new Set([own.node, own.labelledBy ?? own.node])
  // Its field goes too when nothing else is in it.
  if (field && field.id !== held.artboard && (field.children ?? []).every((one) => gone.has(one.id)))
    gone.add(field.id)
  return {
    ...held,
    controls: held.controls.filter((one) => one.id !== id),
    design: removeLayers(held.design, gone),
  }
}

export function patchControl(
  held: StudioInterface,
  id: string,
  patch: Partial<Pick<Control, 'kind' | 'limits' | 'unit' | 'initial' | 'node' | 'labelledBy' | 'target'>>,
): StudioInterface {
  if (!held.controls.some((one) => one.id === id))
    throw new Error(`The interface has no control "${id}".`)
  return {
    ...held,
    controls: held.controls.map((one) => (one.id === id ? { ...one, ...patch } : one)),
  }
}

/** The bindings record of `held`, for a design source stored as `source`. */
export const bindingsOf = (held: StudioInterface, source: string): StudioBindings => ({
  schema: BINDINGS_SCHEMA,
  design: { source, artboard: held.artboard },
  ...(held.program && { program: held.program }),
  controls: held.controls,
})
