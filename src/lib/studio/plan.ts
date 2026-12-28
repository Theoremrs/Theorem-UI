// SOURCING: CSS flexbox, which holds OP's `layout`, `gap`, `padding`,
// `justifyContent` and `alignItems` one for one (jian-ops-schema). Nothing here
// draws: a plan says what each layer is, so a page can draw an interface with
// its own controls and without the editor.
//
// What the plan does not carry it names, layer by layer, and the design keeps.
import type { Design, Layer } from './design'
import { findLayer, textOf } from './design'
import type { StudioBindings } from './contract'

export const PLAN_SCHEMA = 'theorem.studio-plan/1'

/** `fill`: the room there is; `fit`: what it holds; or pixels. */
export type Size = 'fill' | 'fit' | number

export interface Paint {
  /** A CSS colour: one written as hex, or a role of the palette in use. */
  fill?: string
  stroke?: { color: string; width: number }
  radius?: number
  opacity?: number
}

export interface TextStyle {
  size?: number
  weight?: number
  /** Unitless, as OP writes it. */
  lineHeight?: number
  color?: string
  align?: 'left' | 'center' | 'right'
}

interface Drawn {
  id: string
  width: Size
  height: Size
  paint: Paint
  /** Where it is, in a frame that places its layers by hand. */
  at?: { x: number; y: number }
}

export type PlanNode =
  | (Drawn & {
      kind: 'stack'
      direction: 'row' | 'column' | 'placed'
      gap: number
      padding: [number, number, number, number]
      justify: 'start' | 'center' | 'end' | 'space-between' | 'space-around'
      align: 'start' | 'center' | 'end' | 'stretch'
      /** A row that becomes a column where there is no room for it. */
      reflows: boolean
      minWidth?: number
      maxWidth?: number
      children: Array<PlanNode>
    })
  | (Drawn & { kind: 'text'; text: string; style: TextStyle; labels?: string })
  | (Drawn & { kind: 'control'; control: string; text: string; style: TextStyle })
  | (Drawn & { kind: 'shape'; round: boolean })

/** Something in the design a page does not draw as it is drawn in the editor. */
export interface Limit {
  layerId: string
  name: string
  what: string
}

export interface RenderPlan {
  schema: typeof PLAN_SCHEMA
  root: PlanNode
  limits: Array<Limit>
}

/**
 * The palette roles a design may name, as `$ink`. A design that uses them
 * follows the person's palette on a page; the editor shows the value it holds.
 */
export const ROLE_TOKENS: Readonly<Record<string, string>> = {
  ink: '--ink',
  'ink-muted': '--ink-muted',
  surface: '--surface-artifact',
  raised: '--surface-raised',
  separator: '--line-separator',
  line: '--line-control',
  accent: '--primary',
  'accent-ink': '--primary-foreground',
  danger: '--error-ink',
}

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

function colorOf(design: Design, value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  if (HEX.test(value)) return value
  if (!value.startsWith('$')) return undefined
  const name = value.slice(1)
  if (Object.hasOwn(ROLE_TOKENS, name)) return `var(${ROLE_TOKENS[name]})`
  const held = design.variables?.[name]?.value
  return typeof held === 'string' && HEX.test(held) ? held : undefined
}

const numberOf = (design: Design, value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string' || !value.startsWith('$')) return undefined
  const held = design.variables?.[value.slice(1)]?.value
  return typeof held === 'number' ? held : undefined
}

const sizeOf = (value: unknown): Size =>
  typeof value === 'number' && Number.isFinite(value)
    ? value
    : value === 'fill_container'
      ? 'fill'
      : 'fit'

function paddingOf(value: unknown): [number, number, number, number] {
  if (typeof value === 'number') return [value, value, value, value]
  const each = Array.isArray(value)
    ? value.map((one) => (typeof one === 'number' ? one : 0))
    : []
  if (each.length === 2) return [each[0]!, each[1]!, each[0]!, each[1]!]
  if (each.length === 4) return [each[0]!, each[1]!, each[2]!, each[3]!]
  return [0, 0, 0, 0]
}

const JUSTIFY = {
  start: 'start',
  center: 'center',
  end: 'end',
  space_between: 'space-between',
  space_around: 'space-around',
} as const

const ALIGN = {
  start: 'start',
  center: 'center',
  end: 'end',
  stretch: 'stretch',
} as const

const pick = <T extends object, TOther>(
  from: T,
  key: unknown,
  otherwise: TOther,
) =>
  typeof key === 'string' && Object.hasOwn(from, key)
    ? from[key as keyof T]
    : otherwise

/** What a page draws for the artboard a binding names. Throws when it is gone. */
export function compilePlan(
  design: Design,
  bindings: Pick<StudioBindings, 'design' | 'controls'>,
): RenderPlan {
  const artboard = findLayer(design, bindings.design.artboard)
  if (!artboard)
    throw new Error('The frame this interface is drawn from is not in the design.')
  const limits: Array<Limit> = []
  const controls = new Map(bindings.controls.map((one) => [one.node, one]))
  const labels = new Map(
    bindings.controls.flatMap((one) =>
      one.labelledBy ? [[one.labelledBy, one.id] as const] : [],
    ),
  )
  const limit = (layer: Layer, what: string) =>
    limits.push({ layerId: layer.id, name: layer.name || layer.type, what })

  const paintOf = (layer: Layer): Paint => {
    const fills = Array.isArray(layer.fill) ? layer.fill : []
    const solid = fills.find((one) => one?.type === 'solid')
    if (fills.some((one) => one && one.type !== 'solid'))
      limit(layer, 'Only its solid colour is drawn.')
    if (Array.isArray(layer.effects) && layer.effects.length)
      limit(layer, 'Its shadows and blurs are not drawn.')
    const stroke = layer.stroke as
      | { thickness?: unknown; fill?: Array<{ color?: unknown }> }
      | null
      | undefined
    const line = colorOf(design, stroke?.fill?.[0]?.color)
    const opacity = numberOf(design, layer.opacity)
    const radius = numberOf(design, layer.cornerRadius)
    const fill = colorOf(design, solid?.color)
    return {
      ...(fill && { fill }),
      ...(line && {
        stroke: {
          color: line,
          width: typeof stroke?.thickness === 'number' ? stroke.thickness : 1,
        },
      }),
      ...(radius !== undefined && { radius }),
      ...(opacity !== undefined && opacity < 1 && { opacity }),
    }
  }

  const styleOf = (layer: Layer): TextStyle => {
    const fills = Array.isArray(layer.fill) ? layer.fill : []
    const size = numberOf(design, layer.fontSize)
    const weight = Number(layer.fontWeight)
    const lineHeight = numberOf(design, layer.lineHeight)
    const color = colorOf(design, fills[0]?.color)
    const align = pick(
      { left: 'left', center: 'center', right: 'right' } as const,
      layer.textAlign,
      undefined,
    )
    return {
      ...(size && { size }),
      ...(Number.isFinite(weight) && weight > 0 && { weight }),
      ...(lineHeight && { lineHeight }),
      ...(color && { color }),
      ...(align && { align }),
    }
  }

  /** The words on a control's own layer, such as a button's. */
  const wordsIn = (layer: Layer): Layer | undefined =>
    layer.type === 'text'
      ? layer
      : (layer.children ?? []).map(wordsIn).find(Boolean)

  const nodeOf = (layer: Layer, placed: boolean): Array<PlanNode> => {
    if (layer.visible === false) return []
    const drawn: Drawn = {
      id: layer.id,
      width: sizeOf(layer.width),
      height: sizeOf(layer.height),
      paint: paintOf(layer),
      ...(placed && {
        at: { x: Number(layer.x ?? 0) || 0, y: Number(layer.y ?? 0) || 0 },
      }),
    }
    const control = controls.get(layer.id)
    if (control) {
      const words = wordsIn(layer)
      return [
        {
          ...drawn,
          kind: 'control',
          control: control.id,
          text: words ? textOf(words) : '',
          style: words ? styleOf(words) : {},
        },
      ]
    }
    switch (layer.type) {
      case 'text':
        return [
          {
            ...drawn,
            // A text layer's fill is its words' colour, not a ground behind them.
            paint: drawn.paint.opacity ? { opacity: drawn.paint.opacity } : {},
            kind: 'text',
            text: textOf(layer),
            style: styleOf(layer),
            ...(labels.has(layer.id) && { labels: labels.get(layer.id) }),
          },
        ]
      case 'rectangle':
      case 'ellipse':
      case 'frame':
      case 'group': {
        // A shape that holds layers is laid out as a frame is.
        if (layer.type !== 'frame' && layer.type !== 'group' && !layer.children?.length)
          return [{ ...drawn, kind: 'shape', round: layer.type === 'ellipse' }]
        const direction =
          layer.layout === 'horizontal'
            ? 'row'
            : layer.layout === 'vertical'
              ? 'column'
              : 'placed'
        const children = layer.children ?? []
        if (direction === 'placed' && children.some((one) => controls.has(one.id)))
          limit(layer, 'Its layers are placed by hand, so they do not reflow on a narrow screen.')
        // The front layer comes first where layers are placed by hand, and
        // paints last on a page.
        const inOrder = direction === 'placed' ? children.toReversed() : children
        return [
          {
            ...drawn,
            kind: 'stack',
            direction,
            gap: numberOf(design, layer.gap) ?? 0,
            padding: paddingOf(layer.padding),
            justify: pick(JUSTIFY, layer.justifyContent, 'start'),
            align: pick(ALIGN, layer.alignItems, 'start'),
            reflows: direction === 'row' && children.length > 1,
            ...(typeof layer.minWidth === 'number' && { minWidth: layer.minWidth }),
            ...(typeof layer.maxWidth === 'number' && { maxWidth: layer.maxWidth }),
            children: inOrder.flatMap((one) => nodeOf(one, direction === 'placed')),
          },
        ]
      }
      default:
        limit(
          layer,
          layer.type === 'ref'
            ? 'A page does not draw a copy of a component. Detach it in the canvas to use it here.'
            : `A page does not draw a ${layer.type} layer.`,
        )
        return []
    }
  }

  const [root] = nodeOf(artboard.layer, false)
  if (!root) throw new Error('The frame this interface is drawn from is hidden.')
  return { schema: PLAN_SCHEMA, root, limits }
}

/** The controls a plan draws, in the order a person meets them. */
export function drawnControls(node: PlanNode): Array<string> {
  if (node.kind === 'control') return [node.control]
  return node.kind === 'stack' ? node.children.flatMap(drawnControls) : []
}

/** Controls whose layer the design no longer draws: kept, and repaired by hand. */
export const undrawnControls = (
  plan: RenderPlan,
  controls: ReadonlyArray<{ id: string }>,
): Array<string> => {
  const drawn = new Set(drawnControls(plan.root))
  return controls.filter(({ id }) => !drawn.has(id)).map(({ id }) => id)
}
