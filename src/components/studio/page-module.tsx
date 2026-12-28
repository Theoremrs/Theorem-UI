// SOURCING: a built-in page module (lib/modules/registry.ts), so Puck, bindings,
// history and the page's own operations treat it as any other. The page holds
// two settings: which interface, and which saved revision of it. The interface
// owns its layout; the page owns where it stands.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { pointAt } from '@/components/chat/composer-picks'
import { Button } from '@/components/ui/button'
import { useNothingToShow } from '@/components/pages/layout-parts'
import { usePagePath } from '@/components/pages/page-route'
import { useOwnSettings } from '@/components/pages/page-settings'
import { builtin } from '@/lib/modules/registry'
import type { ModuleDefinition, ModuleViewProps } from '@/lib/modules/registry'
import { valueProblem } from '@/lib/studio/contract'
import type { Control } from '@/lib/studio/contract'
import { patchControl } from '@/lib/studio/interface'
import { newPick, usePicks } from '@/lib/studio/picks'
import type { PickPlace } from '@/lib/studio/picks'
import { initialValues, isShut, shownOutput } from '@/lib/studio/runner'
import type { Values } from '@/lib/studio/runner'
import { useStudioPart } from '@/lib/studio/settings'
import type { StoredInterface } from '@/lib/studio/store'
import { openStudioView } from '@/lib/studio/view'
import { describeError } from '@/lib/theorem/client'
import { STUDIO_MODULE } from './add-to-page'
import { PointList, Pointing, pointable } from './pointing'
import { StudioRegion } from './region'
import { Version } from './review'
import {
  notifyStudioShut,
  sharedInstanceKey,
  studioInterfaces,
  studioKeys,
  useBoundProgram,
  useNatives,
  useRunner,
  useStanding,
  useStoredInterface,
  useStudioRevocation,
} from './use-studio'

const words = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined)

function parseDefaults(value: unknown): Values {
  if (typeof value !== 'string' || !value.trim()) return {}
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Values)
      : {}
  } catch {
    return {}
  }
}

export function StudioModule(view: ModuleViewProps) {
  const id = words(view.settings.interface)
  const digest = words(view.settings.revision)
  useNothingToShow(!digest)
  if (!id || !digest)
    return (
      <p className="p-4 text-sm text-ink-muted">
        No interface is chosen. Open a graph in Spaces, make its interface, then add it to this page.
      </p>
    )
  return <NamedInterface key={id} id={id} digest={digest} view={view} />
}

/** One interface at the version a page names. While another version of it opens, the one here stays unless access is revoked. */
function NamedInterface({ id, digest, view }: { id: string; digest: string; view: ModuleViewProps }) {
  const { revokedError, clearRevoked } = useStudioRevocation()
  if (revokedError !== undefined)
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-4 text-sm text-ink">
        <p>This interface could not be opened. {describeError(revokedError)}</p>
        <Button size="sm" variant="outline" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={clearRevoked}>
          Try again
        </Button>
      </div>
    )
  return <LoadedNamedInterface id={id} digest={digest} view={view} />
}

function LoadedNamedInterface({ id, digest, view }: { id: string; digest: string; view: ModuleViewProps }) {
  const stored = useStoredInterface(digest)
  const [held, setHeld] = useState(stored.data)
  if (stored.data && stored.data !== held) setHeld(stored.data)
  if (stored.isError)
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-4 text-sm text-ink">
        <p>This interface could not be opened. {describeError(stored.error)}</p>
        <Button size="sm" variant="outline" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => void stored.refetch()}>
          Try again
        </Button>
      </div>
    )
  const shown = stored.data ?? held
  if (!shown)
    return (
      <p role="status" className="p-4 text-sm text-ink-muted">
        Opening the interface…
      </p>
    )
  return <PlacedInterface id={id} stored={shown} view={view} />
}

function PlacedInterface({ id, stored, view }: { id: string; stored: StoredInterface; view: ModuleViewProps }) {
  const { bindings, plan, title, digest } = stored
  const { controls, program } = bindings
  const queryClient = useQueryClient()
  const instance = words(view.settings.instance)
  const heading = words(view.settings.heading)
  const shownTitle = heading ?? title
  const rawDefaults = typeof view.settings.defaults === 'string' ? view.settings.defaults : ''
  const localDefaults = useMemo(() => parseDefaults(rawDefaults), [rawDefaults])
  const sharedKey = sharedInstanceKey(id, instance)
  const loaded = useBoundProgram(program?.record)
  const runner = useRunner(controls, loaded.data, loaded.error, { sharedKey, defaults: localDefaults })
  const natives = useNatives(controls, sharedKey)
  const standing = useStanding(program, controls, loaded)
  const { result, values } = useStore(runner.store)
  const router = useRouter({ warn: false }) as ReturnType<typeof useRouter> | undefined
  const page = usePagePath()
  const canEdit = useStudioPart('graph')
  const box = useRef<HTMLDivElement>(null)
  const [pointing, setPointing] = useState(false)
  const [said, setSaid] = useState<string>()
  const [promoting, setPromoting] = useState<string>()

  // What this shows is a value of the page, for the modules beside it.
  const { output, emit, arranging } = view
  useEffect(() => {
    const first = controls.find(({ kind }) => kind === 'output')
    const shown = first && shownOutput(first, result)
    output('result', shown?.kind === 'value' ? shown.value : undefined)
  }, [output, controls, result])
  useEffect(() => output('values', values), [output, values])
  const told = useRef<string>(undefined)
  useEffect(() => {
    if (!result || told.current === result.runId) return
    told.current = result.runId
    emit('finished', result.runId)
  }, [emit, result])

  // A newer save elsewhere is offered, never taken: the page names one revision. It can be
  // seen in this place first, with the values and the result that are here.
  const write = useOwnSettings(view)
  const newer = useQuery({
    queryKey: studioKeys.newer(id, digest),
    queryFn: async () => {
      const store = studioInterfaces.current
      const head = await store.head(id)
      return head && head.digest !== digest ? { digest: head.digest, held: await store.edit(await store.read(head.digest)) } : null
    },
    enabled: canEdit && write !== undefined,
  }).data
  const [seen, setSeen] = useState<string>()
  const seeing = newer && write && seen === newer.digest ? newer : undefined
  const viewHeld = seeing
    ? 'Nothing runs in the preview until you use it on this page.'
    : arranging
      ? 'Finish arranging the page to run this interface.'
      : standing.held

  const labelsByControl = useMemo(
    () =>
      Object.fromEntries(
        pointable(plan).flatMap(({ control, label }) => (control ? [[control, label]] : [])),
      ),
    [plan],
  )
  const definitionDefaults = useMemo(() => initialValues(controls), [controls])
  const promotable = useMemo(
    () =>
      controls.flatMap((control) => {
        if (!Object.hasOwn(definitionDefaults, control.id)) return []
        const current = values[control.id]
        if (JSON.stringify(current) === JSON.stringify(definitionDefaults[control.id])) return []
        if (valueProblem(control, current) !== undefined) return []
        return [{ id: control.id, label: labelsByControl[control.id] ?? control.id, value: current }]
      }),
    [controls, definitionDefaults, values, labelsByControl],
  )

  const fork = () => {
    if (!write) return
    const merged = { ...localDefaults, ...runner.store.getState().values }
    write({ instance: '', defaults: JSON.stringify(merged) })
    setSaid('Forked into an independent copy.')
  }

  const promote = async (controlId: string, label: string, value: unknown) => {
    setPromoting(controlId)
    setSaid(undefined)
    try {
      const store = studioInterfaces.current
      const head = await store.head(id)
      const currentStored =
        head && head.digest !== stored.digest ? await store.read(head.digest) : stored
      const held = await store.edit(currentStored)
      const updated = patchControl(held, controlId, {
        initial: value as Control['initial'],
      })
      await store.save(id, updated, head)
      await queryClient.invalidateQueries({ queryKey: studioKeys.head(id) })
      if (program?.record) {
        await queryClient.invalidateQueries({ queryKey: studioKeys.head(program.record) })
      }
      setSaid(`Saved ${label} as the default for new versions.`)
    } catch (error) {
      if (isShut(error)) notifyStudioShut(error)
      setSaid(`Could not save default. ${describeError(error)}`)
    } finally {
      setPromoting(undefined)
    }
  }

  const now = useRef({ held: viewHeld, natives })
  useEffect(() => {
    now.current = { held: viewHeld, natives }
  })
  const [viewId, setViewId] = useState<string>()
  useEffect(() => {
    const open = openStudioView({
      id,
      title: shownTitle,
      digest,
      controls: () => controls,
      labels: () => labelsByControl,
      runner,
      natives: () => now.current.natives,
      held: () => now.current.held,
    })
    setViewId(open.viewId)
    return open.untrack
  }, [id, shownTitle, digest, controls, labelsByControl, runner])

  const byId = usePicks((s) => s.byId)
  const named = usePicks((s) => s.named)
  const picks = named.flatMap((one) => (byId[one]?.view === viewId ? [byId[one]!] : []))
  const pick = (place: PickPlace, label: string) => {
    if (!program || !viewId) return
    void pointAt(
      newPick({
        label,
        place,
        view: viewId,
        owner: {
          program,
          interface: { id, digest },
          ...(page && { placement: { page, component: view.instanceId } }),
        },
      }),
    ).then((put) => setSaid(put ? `${label} is in your message.` : 'Open a conversation to point at things in a message.'))
  }

  return (
    <div className="flex min-w-0 flex-col">
      {seeing && <Version key={seeing.digest} held={seeing.held} from={runner} natives={natives} />}
      <div ref={box} className="relative" hidden={seeing !== undefined}>
        <div inert={pointing}>
          {heading && (
            <p data-slot="placement-heading" className="px-4 pt-3 text-xs font-medium text-ink-muted">
              {heading}
            </p>
          )}
          <StudioRegion
            title={shownTitle}
            plan={plan}
            controls={controls}
            runner={runner}
            natives={natives}
            broken={standing.broken}
            held={standing.held}
            arranging={arranging}
          />
        </div>
        <Pointing view={box} plan={plan} active={pointing} picks={picks} onPick={pick} onDone={() => setPointing(false)} />
      </div>
      <div className="flex flex-wrap items-center gap-1 px-3 pb-2 text-xs text-ink-muted">
        {!arranging && canEdit && (
          <>
            {!seeing && (
              <Button size="sm" variant={pointing ? 'secondary' : 'ghost'} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" aria-pressed={pointing} onClick={() => setPointing((on) => !on)}>
                Point
              </Button>
            )}
            {program && (
              <Button
                size="sm"
                variant="ghost"
                className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                onClick={() => void router?.navigate({ to: '/spaces', search: { mediaGraph: program.record } as never })}
              >
                Show source
              </Button>
            )}
            {write && !seeing && !pointing && instance && (
              <>
                <span role="status" className="px-1 text-ink-muted">
                  Linked
                </span>
                <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={fork}>
                  Fork copy
                </Button>
              </>
            )}
            {write && !seeing && !pointing && promotable.length > 0 && (
              <div role="group" aria-label="Promote settings" className="flex flex-wrap items-center gap-1">
                {promotable.map((item) => (
                  <Button
                    key={item.id}
                    size="sm"
                    variant="ghost"
                    className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                    disabled={promoting !== undefined}
                    onClick={() => void promote(item.id, item.label, item.value)}
                  >
                    {promoting === item.id ? 'Saving default…' : `Save ${item.label} as default`}
                  </Button>
                ))}
              </div>
            )}
          </>
        )}
        {newer && write && !pointing && (
          <div role="group" aria-label="Versions of this interface" className="flex flex-wrap items-center gap-1">
            <span role="status">{seeing ? 'This is the newer version. Nothing runs in it until you use it.' : 'A newer version is saved.'}</span>
            <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" aria-pressed={seeing !== undefined} onClick={() => setSeen(seeing ? undefined : newer.digest)}>
              {seeing ? 'Back to this page’s' : 'See it here'}
            </Button>
            <Button size="sm" variant="outline" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => write({ revision: newer.digest })}>
              Use it on this page
            </Button>
          </div>
        )}
        {said && <span role="status">{said}</span>}
      </div>
      {pointing && (
        <div className="px-3 pb-3">
          <PointList plan={plan} onPick={pick} />
        </div>
      )}
    </div>
  )
}

export const STUDIO_MODULES: ReadonlyArray<ModuleDefinition> = [
  builtin({
    id: STUDIO_MODULE,
    label: 'Interface',
    description:
      'A panel for a graph: its inputs, an action that runs it, and its results. It is made beside the graph, in Spaces.',
    settings: [
      {
        name: 'interface',
        label: 'Interface',
        kind: 'text',
        default: '',
        description: 'The interface’s id. It is set when you add one from its graph.',
      },
      {
        name: 'revision',
        label: 'Saved version',
        kind: 'text',
        default: '',
        description: 'The version shown here. Saving the interface again does not change it.',
      },
      {
        name: 'instance',
        label: 'Shared instance',
        kind: 'text',
        default: '',
        description: 'Placements with the same instance id share live values and results.',
      },
      {
        name: 'heading',
        label: 'Heading override',
        kind: 'text',
        default: '',
        description: 'Optional heading shown for this placement without editing the interface.',
      },
      {
        name: 'defaults',
        label: 'Control overrides',
        kind: 'textarea',
        default: '',
        description: 'Optional JSON map of placement-local initial values by control id.',
      },
    ],
    outputs: [
      { name: 'result', label: 'Result', type: 'json', description: 'What the last run left in its first result.' },
      { name: 'values', label: 'Values', type: 'json', description: 'What its controls are set to.' },
    ],
    events: [{ name: 'finished', label: 'A run finished', type: 'text' }],
    Component: StudioModule,
  }),
]
