// SOURCING: a built-in page module (lib/modules/registry.ts), so Puck, bindings,
// history and the page's own operations treat it as any other. The page holds
// two settings: which interface, and which saved revision of it. The interface
// owns its layout; the page owns where it stands.
import { useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { pointAt } from '@/components/chat/composer-picks'
import { Button } from '@/components/ui/button'
import { useNothingToShow } from '@/components/pages/layout-parts'
import { usePagePath } from '@/components/pages/page-route'
import { useOwnSettings } from '@/components/pages/page-settings'
import { builtin } from '@/lib/modules/registry'
import type { ModuleDefinition, ModuleViewProps } from '@/lib/modules/registry'
import { newPick, usePicks } from '@/lib/studio/picks'
import type { PickPlace } from '@/lib/studio/picks'
import { shownOutput } from '@/lib/studio/runner'
import { useStudioPart } from '@/lib/studio/settings'
import type { StoredInterface } from '@/lib/studio/store'
import { openStudioView } from '@/lib/studio/view'
import { describeError } from '@/lib/theorem/client'
import { STUDIO_MODULE } from './add-to-page'
import { PointList, Pointing, pointable } from './pointing'
import { StudioRegion } from './region'
import { Version } from './review'
import { studioInterfaces, studioKeys, useBoundProgram, useNatives, useRunner, useStanding, useStoredInterface } from './use-studio'

const words = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined)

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

/** One interface at the version a page names. While another version of it opens, the one here stays. */
function NamedInterface({ id, digest, view }: { id: string; digest: string; view: ModuleViewProps }) {
  const stored = useStoredInterface(digest)
  const [held, setHeld] = useState(stored.data)
  if (stored.data && stored.data !== held) setHeld(stored.data)
  if (stored.isError)
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-4 text-sm text-ink">
        <p>This interface could not be opened. {describeError(stored.error)}</p>
        <Button size="sm" variant="outline" onClick={() => void stored.refetch()}>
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
  const loaded = useBoundProgram(program?.record)
  const runner = useRunner(controls, loaded.data, loaded.error)
  const natives = useNatives(controls)
  const standing = useStanding(program, controls, loaded)
  const { result, values } = useStore(runner.store)
  const router = useRouter({ warn: false }) as ReturnType<typeof useRouter> | undefined
  const page = usePagePath()
  const canEdit = useStudioPart('graph')
  const box = useRef<HTMLDivElement>(null)
  const [pointing, setPointing] = useState(false)
  const [said, setSaid] = useState<string>()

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

  const now = useRef({ held: viewHeld, natives })
  useEffect(() => {
    now.current = { held: viewHeld, natives }
  })
  const [viewId, setViewId] = useState<string>()
  useEffect(() => {
    const labels = Object.fromEntries(
      pointable(plan).flatMap(({ control, label }) => (control ? [[control, label]] : [])),
    )
    const open = openStudioView({
      id,
      title,
      digest,
      controls: () => controls,
      labels: () => labels,
      runner,
      natives: () => now.current.natives,
      held: () => now.current.held,
    })
    setViewId(open.viewId)
    return open.untrack
  }, [id, title, digest, controls, plan, runner])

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
          <StudioRegion
            title={title}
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
              <Button size="sm" variant={pointing ? 'secondary' : 'ghost'} aria-pressed={pointing} onClick={() => setPointing((on) => !on)}>
                Point
              </Button>
            )}
            {program && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void router?.navigate({ to: '/spaces', search: { mediaGraph: program.record } as never })}
              >
                Show source
              </Button>
            )}
          </>
        )}
        {newer && write && !pointing && (
          <div role="group" aria-label="Versions of this interface" className="flex flex-wrap items-center gap-1">
            <span role="status">{seeing ? 'This is the newer version. Nothing runs in it until you use it.' : 'A newer version is saved.'}</span>
            <Button size="sm" variant="ghost" aria-pressed={seeing !== undefined} onClick={() => setSeen(seeing ? undefined : newer.digest)}>
              {seeing ? 'Back to this page’s' : 'See it here'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => write({ revision: newer.digest })}>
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
    ],
    outputs: [
      { name: 'result', label: 'Result', type: 'json', description: 'What the last run left in its first result.' },
      { name: 'values', label: 'Values', type: 'json', description: 'What its controls are set to.' },
    ],
    events: [{ name: 'finished', label: 'A run finished', type: 'text' }],
    Component: StudioModule,
  }),
]
