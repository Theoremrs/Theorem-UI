// SOURCING: the graph's side panel (program-surface.tsx) holds this as a tab;
// its document store (lib/program/store.ts) stays the only owner of the graph.
// This reads the open graph, runs it through an interface and never edits it:
// "Edit definition" and "Go to source" select the node where the graph is edited.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { SegmentedControl, SegmentedControlItem } from '@/components/coss/segmented-control'
import { Section } from '@/components/program/section'
import { Button } from '@/components/ui/button'
import { pointAt } from '@/components/chat/composer-picks'
import { useProgramDoc } from '@/lib/program/store'
import { exposables, nodeLabel, startingWith } from '@/lib/studio/expose'
import { bindingsOf, defaultChoice, makeInterface } from '@/lib/studio/interface'
import type { StudioInterface } from '@/lib/studio/interface'
import { newPick, usePicks } from '@/lib/studio/picks'
import type { PickPlace } from '@/lib/studio/picks'
import { compilePlan, undrawnControls } from '@/lib/studio/plan'
import { isShut } from '@/lib/studio/runner'
import { createSession } from '@/lib/studio/session'
import type { Session } from '@/lib/studio/session'
import { useStudioPart } from '@/lib/studio/settings'
import { useCanvasSlot } from '@/lib/studio/slot'
import { interfaceDrafts } from '@/lib/studio/store'
import type { SavedAt } from '@/lib/studio/store'
import { openStudioView } from '@/lib/studio/view'
import { describeError } from '@/lib/theorem/client'
import { AddToPage } from './add-to-page'
import { DesignTools, ExposeList } from './design-tools'
import { PointList, Pointing, pointable } from './pointing'
import { StudioRegion } from './region'
import { ReviewBar, Version } from './review'
import { InlineWords } from './inline-words'
import { DrawingTools } from './native-tools'
import {
  notifyStudioShut,
  programInterfaceId,
  studioInterfaces,
  studioKeys,
  useNatives,
  useRunner,
  useStanding,
  useStudioRevocation,
} from './use-studio'

/** The editor's side of it is fetched when a canvas is opened, and not before. */
const DesignCanvas = lazy(() => import('./design-canvas'))

const NOWHERE = `sha256:${'0'.repeat(64)}`

/** The open graph's interface: made here, used here, and what a page shows of it. */
export function InterfacePanel() {
  const record = useProgramDoc((doc) => doc.nodeId)
  const { revokedError, clearRevoked } = useStudioRevocation()
  if (!record)
    return <p className="p-4 text-sm text-ink-muted">Save the graph once to give it an interface.</p>
  if (revokedError !== undefined)
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-4 text-sm text-ink">
        <p>The interface could not be opened. {describeError(revokedError)}</p>
        <Button size="sm" variant="outline" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={clearRevoked}>
          Try again
        </Button>
      </div>
    )
  return <LoadedInterfacePanel record={record} />
}

function LoadedInterfacePanel({ record }: { record: string }) {
  const opened = useQuery({
    queryKey: studioKeys.head(record),
    // The session owns it once it is open, and what was there then is no answer for the next
    // time this graph is opened: it has been saved since.
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async () => {
      const id = await programInterfaceId(record)
      const base = await studioInterfaces.current.head(id)
      if (!base) return { id }
      const stored = await studioInterfaces.current.read(base.digest)
      return { id, base, held: await studioInterfaces.current.edit(stored) }
    },
  })
  useEffect(() => {
    if (isShut(opened.error)) notifyStudioShut(opened.error)
  }, [opened.error])
  if (opened.isPending)
    return (
      <p role="status" className="p-4 text-sm text-ink-muted">
        Opening the interface…
      </p>
    )
  if (opened.isError)
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-4 text-sm text-ink">
        <p>The interface could not be opened. {describeError(opened.error)}</p>
        <Button size="sm" variant="outline" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => void opened.refetch()}>
          Try again
        </Button>
      </div>
    )
  return <OpenInterface key={opened.data.id} record={record} {...opened.data} />
}

function OpenInterface({ record, id, base, held }: { record: string; id: string; base?: SavedAt; held?: StudioInterface }) {
  const [session, setSession] = useState<Session | undefined>(() => {
    const draft = interfaceDrafts.read(id)
    const start = held ?? draft?.held
    return start && createSession(id, { held: start, base }, studioInterfaces.current)
  })
  const program = useProgramDoc((doc) => doc.program)
  const content = useProgramDoc((doc) => doc.contentId)
  const offered = useMemo(() => program && exposables(program).offered, [program])
  const others = useMemo(() => (session ? [] : interfaceDrafts.others(id)), [session, id])
  if (session) return <InterfaceEditor key={id} session={session} record={record} />
  const runnable = offered?.filter(({ kinds }) => kinds[0] !== 'output') ?? []
  const first = program && offered ? startingWith(program, offered) : []
  const more = (offered?.length ?? 0) - first.length
  const make = () => {
    if (!program || !content) return
    const made = makeInterface(
      program.name || 'Interface',
      { record, content },
      first.map(defaultChoice),
    )
    const next = createSession(id, { held: made }, studioInterfaces.current)
    // Kept from the start: closing the panel now would otherwise lose it.
    next.apply((one) => ({ ...one }))
    setSession(next)
  }
  return (
    <div className="flex flex-col items-start gap-3 p-4 text-sm">
      <p className="text-ink">Give this graph a panel with its inputs, a Run button and its results.</p>
      <p className="text-ink-muted">
        {runnable.length
          ? 'You can change what it holds and how it looks. The graph stays as it is.'
          : 'This graph has no value that can be set for one run. The panel will run it and show its results.'}
        {more > 0 && ` It starts with ${first.length} of the ${first.length + more} things this graph has. The others can be added in Design.`}
      </p>
      <Button className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={make} disabled={!content || !offered?.length}>
        Make interface
      </Button>
      {others.map((draft) => (
        <Button
          key={draft.owner}
          variant="outline"
          size="sm"
          className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          onClick={() => {
            const next = createSession(id, { held: draft.held, base: draft.base }, studioInterfaces.current)
            next.apply((one) => ({ ...one }))
            setSession(next)
          }}
        >
          Open unsaved work from {new Date(draft.at).toLocaleString()}
        </Button>
      ))}
    </div>
  )
}

function InterfaceEditor({ session, record }: { session: Session; record: string }) {
  const client = useQueryClient()
  const state = useStore(session.store)
  const { held, review } = state
  const program = useProgramDoc((doc) => doc.program)
  const content = useProgramDoc((doc) => doc.contentId)
  const settled = useProgramDoc((doc) => doc.savedDefinition === doc.definitionRevision)
  const select = useProgramDoc((doc) => doc.select)
  const canvasOn = useStudioPart('canvas')
  const pagesOn = useStudioPart('pages')
  const drawingsOn = useStudioPart('native')
  const [mode, setMode] = useState<'use' | 'design'>('use')
  const [chosen, setChosen] = useState<string>()
  const [pointing, setPointing] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [instead, setInstead] = useState<StudioInterface>()
  const [said, setSaid] = useState<string>()
  const view = useRef<HTMLDivElement>(null)
  const pointButton = useRef<HTMLButtonElement>(null)

  const saved = useMemo(
    () => (program && content ? { program, node_id: record, content_id: content } : undefined),
    [program, content, record],
  )
  const runner = useRunner(held.controls, saved)
  const natives = useNatives(held.controls)
  const standing = useStanding(held.program, held.controls, { data: saved, error: undefined, isPending: false })
  const blocked = settled ? standing.held : 'Saving the graph…'
  const design = mode === 'design'
  const viewHeld = instead
    ? 'Nothing runs while versions are compared.'
    : design
      ? 'Switch to Use to run this interface.'
      : blocked

  const drawn = useMemo(() => {
    try {
      const plan = compilePlan(held.design, bindingsOf(held, NOWHERE))
      return { plan, lost: undrawnControls(plan, held.controls) }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error), lost: [] }
    }
  }, [held])
  // What a page could draw last, for as long as the design cannot be.
  const [lastPlan, setLastPlan] = useState(drawn.plan)
  if (drawn.plan && drawn.plan !== lastPlan) setLastPlan(drawn.plan)
  const plan = drawn.plan ?? lastPlan

  const [viewId, setViewId] = useState<string>()
  const latest = useRef({ held, plan, viewHeld, natives })
  useEffect(() => {
    latest.current = { held, plan, viewHeld, natives }
  })
  const digest = state.base?.digest
  useEffect(() => {
    const open = openStudioView({
      id: session.id,
      title: session.store.getState().held.title,
      digest,
      controls: () => latest.current.held.controls,
      labels: () =>
        Object.fromEntries(
          latest.current.plan
            ? pointable(latest.current.plan).flatMap(({ control, label }) => (control ? [[control, label]] : []))
            : [],
        ),
      runner,
      natives: () => latest.current.natives,
      session,
      held: () => latest.current.viewHeld,
    })
    setViewId(open.viewId)
    return open.untrack
  }, [session, runner, digest])

  const byId = usePicks((s) => s.byId)
  const named = usePicks((s) => s.named)
  const picks = named.flatMap((id) => (byId[id]?.view === viewId ? [byId[id]!] : []))
  const pick = useCallback(
    (place: PickPlace, label: string) => {
      const bound = latest.current.held.program
      if (!bound || !viewId) return
      void pointAt(
        newPick({
          label,
          place,
          view: viewId,
          owner: { program: bound, ...(digest && { interface: { id: session.id, digest } }) },
        }),
      ).then((put) =>
        setSaid(put ? `${label} is in your message.` : 'Open a conversation beside this to point at things in a message.'),
      )
    },
    [viewId, digest, session],
  )
  // The graph beside it can be pointed at too, for as long as pointing is on.
  useEffect(() => {
    if (!pointing) return
    useCanvasSlot.setState({
      onNode: (node) => {
        const found = useProgramDoc.getState().program?.nodes.find(({ id }) => id === node)
        if (found) pick({ kind: 'node', node }, nodeLabel(found))
      },
    })
    return () => useCanvasSlot.setState({ onNode: undefined })
  }, [pointing, pick])
  const nodes = useMemo(() => (program?.nodes ?? []).map((node) => ({ id: node.id, label: nodeLabel(node) })), [program])
  const stopPointing = useCallback(() => {
    setPointing(false)
    pointButton.current?.focus()
  }, [])

  // What is saved from here on is what this graph opens with next, even at once: the panel is
  // taken down and put up again in one step when it is given another place.
  useEffect(
    () =>
      session.store.subscribe((now, before) => {
        if (now.base !== before.base) client.setQueryData(studioKeys.head(record), { id: session.id, base: now.base, held: now.held })
      }),
    [client, record, session],
  )

  const save = async () => {
    const at = await session.save()
    if (at) void client.invalidateQueries({ queryKey: studioKeys.head(session.id) })
  }
  const { offered, withheld } = useMemo(
    () => (program ? exposables(program) : { offered: [], withheld: [] }),
    [program],
  )
  const comesFrom = (layer: string) => {
    const own = held.controls.find(({ node }) => node === layer)
    if (!own || own.kind === 'action') return undefined
    return own.kind === 'output'
      ? 'This is what the graph answered, so there are no words here to change. Its label can be changed.'
      : 'This is a value, not words. Set it in Use, or change its label.'
  }
  // Chosen in the canvas: the fields for it are in Design.
  const chooseLayer = useCallback((layer: string | undefined) => {
    setChosen(layer)
    setMode('design')
  }, [])

  return (
    // The composer and the activity bar float over the foot of this panel, so its last control can scroll clear of them.
    <div data-slot="interface-panel" className="flex min-w-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b border-separator px-3 py-2">
        <SegmentedControl role="group" aria-label="What a press does" size="sm">
          {(['use', 'design'] as const).map((one) => (
            <SegmentedControlItem
              key={one}
              aria-pressed={mode === one}
              data-pressed={mode === one ? '' : undefined}
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
              onClick={() => {
                setMode(one)
                setPointing(false)
              }}
            >
              {one === 'use' ? 'Use' : 'Design'}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        <Button
          ref={pointButton}
          size="sm"
          variant={pointing ? 'secondary' : 'ghost'}
          className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          aria-pressed={pointing}
          onClick={() => {
            setSaid(undefined)
            setPointing((on) => !on)
          }}
        >
          Point
        </Button>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" disabled={!state.past.length} onClick={session.undo}>
          Undo
        </Button>
        <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" disabled={!state.future.length} onClick={session.redo}>
          Redo
        </Button>
        <Button size="sm" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" disabled={!state.dirty || state.saving} onClick={() => void save()}>
          {state.saving ? 'Saving…' : 'Save'}
        </Button>
      </div>

      {plan ? (
        <div ref={view} className="relative">
          <div inert={pointing}>
            {instead ? (
              <Version key={JSON.stringify(instead.design).length + instead.title} held={instead} from={runner} natives={natives} />
            ) : (
              <StudioRegion
                title={held.title}
                plan={plan}
                controls={held.controls}
                runner={runner}
                natives={natives}
                broken={standing.broken}
                held={blocked}
                arranging={design}
              />
            )}
          </div>
          {!instead && (
            <Pointing view={view} plan={plan} active={pointing} picks={picks} onPick={pick} onDone={stopPointing} />
          )}
          {design && !instead && !pointing && (
            <InlineWords view={view} session={session} shows={comesFrom} onSay={setSaid} />
          )}
        </div>
      ) : (
        <p className="p-4 text-sm text-ink-muted">There is nothing to draw yet.</p>
      )}

      <div className="flex flex-col gap-2 px-3 pb-3 empty:hidden">
        {pointing && plan && !instead && (
          <>
            <p className="text-xs text-ink-muted">
              Click something here or a node of the graph, or drag over a part of this. It goes in your message. Escape stops.
            </p>
            <PointList plan={plan} nodes={nodes} onPick={pick} />
          </>
        )}
        {said && (
          <p role="status" className="text-xs text-ink-muted">
            {said}
          </p>
        )}
        {drawn.error && (
          <p role="alert" className="text-xs text-destructive">
            {drawn.error} The last version that could be drawn is shown.
          </p>
        )}
        {drawn.lost.length > 0 && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-ink">
            <span className="min-w-0 flex-1">
              The design no longer draws {drawn.lost.join(', ')}. Undo that, or remove the control.
            </span>
          </div>
        )}
        {standing.changed && content && settled && (
          <Button
            size="sm"
            variant="outline"
            className="self-start pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            onClick={() => session.apply((one) => ({ ...one, program: { record, content } }))}
          >
            Use the changed graph
          </Button>
        )}
        {state.problem && !state.conflict && (
          <p role="alert" className="text-xs text-destructive">
            {state.problem}
          </p>
        )}
        {state.conflict && (
          <div role="alert" className="flex flex-col gap-2 text-xs text-ink">
            <p>This interface was changed somewhere else. Your work is kept here and nothing was overwritten.</p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                onClick={() =>
                  void session
                    .rebase()
                    .then((clashes) =>
                      setSaid(
                        clashes.length
                          ? `Both changed ${clashes.join(', ')}. Undo yours there, or open what is saved.`
                          : 'Both sets of changes are together now. Save to keep them.',
                      ),
                    )
                    .catch((error: unknown) => setSaid(describeError(error)))
                }
              >
                Put my changes on top
              </Button>
              <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => void session.reload().catch((error: unknown) => setSaid(describeError(error)))}>
                Open what is saved
              </Button>
            </div>
          </div>
        )}
        {state.accepted && (
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <span className="flex-1">The version you chose is in place.</span>
            <Button
              size="sm"
              variant="ghost"
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
              onClick={() => {
                const left = session.restore()
                setSaid(left.length ? `Restored, except ${left.join(', ')}, which you changed since.` : 'Restored.')
              }}
            >
              Restore
            </Button>
          </div>
        )}
        {!state.kept && (
          <p role="alert" className="text-xs text-destructive">
            This device could not keep a draft. Save before you close this.
          </p>
        )}
      </div>

      {review && <ReviewBar key={review.candidates.length} review={review} session={session} onShow={setInstead} />}

      {canvasOn && drawing && (
        <Suspense
          fallback={
            <p role="status" className="px-3 pb-3 text-xs text-ink-muted">
              Opening the canvas…
            </p>
          }
        >
          <DesignCanvas
            session={session}
            title={held.title}
            chosen={chosen}
            onChoose={chooseLayer}
            onClose={() => setDrawing(false)}
          />
        </Suspense>
      )}
      {design && !review && (
        <>
          {canvasOn && !drawing && (
            <Button size="sm" variant="outline" className="mx-3 mb-3 self-start pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => setDrawing(true)}>
              Open canvas
            </Button>
          )}
          <DesignTools held={held} session={session} chosen={chosen} onChoose={setChosen} />
          <ExposeList offered={offered} withheld={withheld} held={held} session={session} onSource={select} />
          {drawingsOn && <DrawingTools held={held} session={session} />}
          {drawn.plan && drawn.plan.limits.length > 0 && (
            <Section title="Drawn differently on a page">
              <ul className="flex flex-col gap-1 text-xs text-ink-muted">
                {drawn.plan.limits.map(({ layerId, name, what }) => (
                  <li key={`${layerId}/${what}`}>
                    {name}: {what}
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
      {!design && !review && pagesOn && state.base && !state.dirty && (
        <AddToPage id={session.id} digest={state.base.digest} title={held.title} />
      )}
    </div>
  )
}
