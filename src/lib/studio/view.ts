// SOURCING: lib/blocks/running-apps.ts, the page's one list of open views, and
// the App bridge's own `controls.list` and `controls.act` over a MessageChannel.
// An interface answers Theo as an App's frame does: by the exact view named, its
// controls read and set through the functions the person's own controls call.
import { trackRunningApp } from '@/lib/blocks/running-apps'
import type { TrackedView } from '@/lib/blocks/running-apps'
import { rpcOver, serve } from '@/lib/blocks/sandbox/protocol'
import type { ControlState, SandboxMethods } from '@/lib/blocks/sandbox/protocol'
import { z } from 'zod'
import type { Control } from './contract'
import { isNative, studioBindings, takesValue, valueProblem } from './contract'
import { editLayer, findLayer, layers, textOf } from './design'
import { nativeValue } from './native'
import type { Native } from './native'
import type { StudioInterface } from './interface'
import { bindingsOf, patchControl } from './interface'
import { clearPicksForView, usePicks } from './picks'
import type { Pick } from './picks'
import { compilePlan } from './plan'
import { hasUnsettledOutcome } from '@/lib/program/media-contracts'
import type { Runner } from './runner'
import { UNSETTLED_RUN_MESSAGE, shownOutput } from './runner'
import type { Session } from './session'

/** The properties of a layer an alternative may set. Everything else is the editor's. */
const layerChange = z.strictObject({
  content: z.string().max(4000).optional(),
  fontSize: z.number().min(6).max(200).optional(),
  fontWeight: z.number().min(100).max(900).optional(),
  lineHeight: z.number().min(0.5).max(4).optional(),
  textAlign: z.enum(['left', 'center', 'right']).optional(),
  gap: z.number().min(0).max(400).optional(),
  padding: z.union([z.number().min(0).max(400), z.array(z.number().min(0).max(400)).length(4)]).optional(),
  layout: z.enum(['vertical', 'horizontal']).optional(),
  alignItems: z.enum(['start', 'center', 'end', 'stretch']).optional(),
  justifyContent: z.enum(['start', 'center', 'end', 'space_between', 'space_around']).optional(),
  width: z.union([z.number().min(1).max(4000), z.enum(['fill_container', 'fit_content'])]).optional(),
  height: z.union([z.number().min(1).max(4000), z.enum(['fill_container', 'fit_content'])]).optional(),
  cornerRadius: z.number().min(0).max(400).optional(),
  /** A colour of the palette, as `$ink`, or one written in hex. */
  color: z.string().regex(/^(?:\$[a-z-]{1,40}|#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8}))$/).optional(),
})
const TEXT = ['content', 'fontSize', 'fontWeight', 'lineHeight', 'textAlign', 'width', 'color']
const BOX = ['gap', 'padding', 'layout', 'alignItems', 'justifyContent', 'width', 'height', 'cornerRadius', 'color']
const LEAF = ['width', 'height', 'cornerRadius', 'color']

const settable = (type: string) => (type === 'text' ? TEXT : type === 'frame' || type === 'group' ? BOX : LEAF)

const proposal = z.object({
  name: z.string().trim().min(1).max(60),
  picks: z.array(z.string()).min(1).max(16),
  changes: z
    .array(
      z.union([
        z.strictObject({ layer: z.string(), set: layerChange }),
        z.strictObject({
          control: z.string(),
          set: z.strictObject({
            limits: z.unknown().optional(),
            unit: z.string().max(24).optional(),
            initial: z.json().optional(),
          }),
        }),
      ]),
    )
    .min(1)
    .max(60),
})

/** What a change may touch: the layers and controls the picks name, and what is inside them. */
function reach(held: StudioInterface, picks: ReadonlyArray<Pick>) {
  const within = new Set<string>()
  const controls = new Set<string>()
  const include = (id: string) => {
    const layer = findLayer(held.design, id)?.layer
    if (!layer) throw new Error(`The layer "${id}" is no longer in the interface.`)
    const walk = (one: typeof layer) => {
      within.add(one.id)
      one.children?.forEach(walk)
    }
    walk(layer)
  }
  for (const { place, label } of picks) {
    if (place.kind === 'layer') include(place.layer)
    else if (place.kind === 'control') {
      const control = held.controls.find(({ id }) => id === place.control)
      if (!control) throw new Error(`"${label}" is no longer in the interface.`)
      controls.add(control.id)
      include(control.node)
      if (control.labelledBy) include(control.labelledBy)
    } else if (place.kind === 'area')
      throw new Error(`"${label}" is an area. Ask which of the things in it is meant: ${place.layers.join(', ')}.`)
    else throw new Error(`"${label}" is on the graph, not in this interface.`)
  }
  return { within, controls }
}

export interface OpenView {
  /** The interface, by its id. */
  id: string
  title: string
  digest?: string
  controls: () => ReadonlyArray<Control>
  /** What each control is called on screen, by its id. */
  labels: () => Readonly<Record<string, string>>
  runner: Runner
  /** The native documents its controls belong to, by id. */
  natives?: () => ReadonlyMap<string, Native>
  /** Absent where it is only used, such as on a page. */
  session?: Session
  /** Why nothing here runs, when it does not. */
  held: () => string | undefined
}

/** Lists an interface on screen as an open view until it is closed. */
export function openStudioView(view: OpenView): TrackedView {
  const channel = new MessageChannel()
  const page = rpcOver(channel.port1)
  const own = rpcOver(channel.port2)
  const { runner } = view
  const nativeOf = (control: Control) =>
    'documentId' in control.target ? view.natives?.().get(control.target.documentId) : undefined
  const valueOf = (control: Control) => {
    const native = nativeOf(control)
    return native ? nativeValue(native.store.getState(), control.id) : runner.store.getState().values[control.id]
  }

  const stateOf = (control: Control): ControlState => {
    const { kind, limits, id } = control
    const label = view.labels()[id] ?? id
    if (kind === 'action') return { name: id, label, kind: 'action' }
    if (takesValue(control))
      return {
        name: id,
        label,
        kind: kind === 'number' ? 'number' : kind === 'boolean' ? 'boolean' : kind === 'choice' ? 'choice' : 'text',
        value: valueOf(control),
        ...(limits?.min !== undefined && { min: limits.min }),
        ...(limits?.max !== undefined && { max: limits.max }),
        ...(limits?.step !== undefined && { step: limits.step }),
        ...(limits?.options && { options: limits.options }),
      }
    const shown = shownOutput(control, runner.store.getState().result)
    return { name: id, label, kind: 'text', value: shown.kind === 'value' ? shown.value : null }
  }
  serve<SandboxMethods, 'controls.list'>(own, 'controls.list', async () => view.controls().map(stateOf))
  serve<SandboxMethods, 'controls.act'>(own, 'controls.act', async ({ name, action, value }) => {
    const control = view.controls().find(({ id }) => id === name)
    if (!control)
      throw new Error(`There is no control "${name}"; there are ${JSON.stringify(view.controls().map(({ id }) => id))}.`)
    if (action === 'set') {
      if (!takesValue(control)) throw new Error(`"${name}" takes no value.`)
      const problem = valueProblem(control, value)
      if (problem) throw new Error(`"${name}": ${problem}`)
      // On a drawing it is a look: the person applies it, or does not.
      const native = nativeOf(control)
      if (isNative(control) && !native) throw new Error('Artwork controls are off here.')
      if (native) native.set(name, value)
      else runner.set(name, value)
    } else {
      if (control.kind !== 'action') throw new Error(`"${name}" is not something to press.`)
      const held = view.held()
      if (held) throw new Error(held)
      if (hasUnsettledOutcome(runner.store.getState().settlement))
        throw new Error(UNSETTLED_RUN_MESSAGE)
      await runner.start()
    }
    return stateOf(control)
  })

  const inspect = () => {
    const held = view.session?.store.getState().held
    const state = runner.store.getState()
    return {
      interface: view.id,
      title: view.title,
      digest: view.digest,
      editable: held !== undefined,
      controls: view.controls().map((one) => ({
        id: one.id,
        layer: one.node,
        kind: one.kind,
        limits: one.limits,
        unit: one.unit,
        value: takesValue(one) ? valueOf(one) : undefined,
        output: one.kind === 'output' ? shownOutput(one, state.result) : undefined,
      })),
      ...(held && {
        layers: [...layers(held.design)].slice(0, 200).map(({ layer, parent }) => ({
          id: layer.id,
          type: layer.type,
          name: layer.name,
          parent: parent?.id,
          ...(layer.type === 'text' && { content: textOf(layer).slice(0, 200) }),
          may: settable(layer.type),
        })),
      }),
      drawings: [...(view.natives?.() ?? [])].map(([documentId, native]) => {
        const { revision, look, stale, moved, problem } = native.store.getState()
        return { documentId, revision, trying: look?.changes, stale, moved, problem }
      }),
      ...(state.result && { run: state.result.runId }),
    }
  }

  const tracked = trackRunningApp(
    `studio.interface.${view.id}`,
    view.title,
    { connected: Promise.resolve(page) },
    {
      revision: view.digest,
      kind: 'interface',
      operate: async (action, args) => {
        if (action === 'studio.inspect') return inspect()
        if (action !== 'studio.propose') throw new Error(`An interface has no operation ${action}.`)
        if (!view.session)
          throw new Error('This interface is in use here, not being edited. The person opens it in Design to compare changes.')
        const parsed = proposal.safeParse(args)
        if (!parsed.success)
          throw new Error(parsed.error.issues.map((one) => `${one.path.join('.')}: ${one.message}`).join('; '))
        const { byId } = usePicks.getState()
        const picks = parsed.data.picks.map((id) => {
          const pick = Object.hasOwn(byId, id) ? byId[id]! : undefined
          if (!pick) throw new Error(`There is no pick ${id}.`)
          // A pick made in a view that has closed names nothing here, even the same interface.
          if (pick.view !== tracked.viewId)
            throw new Error(`"${pick.label}" was picked in a view that has closed or is another one. Nothing was changed.`)
          return pick
        })
        const candidate = view.session.propose(
          parsed.data.name,
          (held) => {
            const may = reach(held, picks)
            const next = parsed.data.changes.reduce((one, change): StudioInterface => {
              if ('control' in change) {
                if (!may.controls.has(change.control))
                  throw new Error(`"${change.control}" is not one of the picks.`)
                return patchControl(one, change.control, change.set as Partial<Control>)
              }
              if (!may.within.has(change.layer))
                throw new Error(`The layer "${change.layer}" is not in what was picked.`)
              const { layer } = findLayer(one.design, change.layer)!
              const wrong = Object.keys(change.set).filter((key) => !settable(layer.type).includes(key))
              if (wrong.length)
                throw new Error(`A ${layer.type} layer has no ${wrong.join(', ')} to set.`)
              const { color, ...set } = change.set
              return {
                ...one,
                design: editLayer(one.design, change.layer, {
                  ...set,
                  ...(color && { fill: [{ type: 'solid', color }] }),
                }),
              }
            }, held)
            // Shown only if a page could draw it and its record would be taken.
            const record = studioBindings.parse(bindingsOf(next, `sha256:${'0'.repeat(64)}`))
            compilePlan(next.design, record)
            return next
          },
          'theo',
        )
        return {
          shown: candidate.name,
          changes: candidate.changes.map(({ on, property }) => `${on.name}: ${property}`),
          note: 'It is shown beside the original. The person takes it, part of it, or none.',
        }
      },
    },
  )
  return {
    viewId: tracked.viewId,
    untrack: () => {
      tracked.untrack()
      clearPicksForView(tracked.viewId)
      channel.port1.close()
      channel.port2.close()
    },
  }
}
