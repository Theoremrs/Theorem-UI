// SOURCING: an interface (lib/studio) whose controls are the app's own parts. The panel
// beside a graph (program-surface.tsx) or a canvas (patch-panel.tsx) hands those in as
// they are, and this gives them their places. The bar over it is not in the design: the
// way back to how the app comes is there whatever a design does.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Component, Suspense, lazy, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useStore } from 'zustand'
import { SidebarContent } from '@/components/coss/sidebar'
import { Section, UnderMessageBox } from '@/components/program/section'
import { Button } from '@/components/ui/button'
import { CHROMES, REGION_WORDS, newChrome, placeRegion, regionsIn, useChromeLayout } from '@/lib/studio/chrome'
import type { ChromeOf } from '@/lib/studio/chrome'
import { HOST_REGIONS } from '@/lib/studio/contract'
import type { HostRegion } from '@/lib/studio/contract'
import { bindingsOf } from '@/lib/studio/interface'
import type { StudioInterface } from '@/lib/studio/interface'
import { compilePlan } from '@/lib/studio/plan'
import { createSession } from '@/lib/studio/session'
import type { Session } from '@/lib/studio/session'
import { useStudioPart } from '@/lib/studio/settings'
import type { SavedAt } from '@/lib/studio/store'
import { describeError } from '@/lib/theorem/client'
import { DesignTools } from './design-tools'
import { StudioRegion } from './region'
import { studioInterfaces, studioKeys, useRunner } from './use-studio'

const DesignCanvas = lazy(() => import('./design-canvas'))
const NOWHERE = `sha256:${'0'.repeat(64)}`
const NOTHING_TO_RUN: [] = []

export type HostParts = Partial<Record<HostRegion, ReactNode>>

/** A part that throws takes its layout down, and never the way out of it. */
class Kept extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError = () => ({ failed: true })
  override render() {
    return this.state.failed ? (
      <p role="alert" className="p-4 text-sm text-ink">
        This panel could not be drawn. The way out of it is above, and your graph and its run are as they were.
      </p>
    ) : (
      this.props.children
    )
  }
}

/** What going back is called: a graph has a standard panel, and a canvas has none. */
const BACK: Record<ChromeOf, string> = { program: 'Standard panels', patch: 'Close panel' }

function Bar({ of, children }: { of: ChromeOf; children?: ReactNode }) {
  return (
    <div role="toolbar" aria-label="Panel layout" className="flex min-h-10 flex-wrap items-center gap-1 border-b border-separator px-2 py-1 pe-12">
      <Button size="sm" variant="ghost" onClick={() => useChromeLayout.setState({ [of]: false })}>
        {BACK[of]}
      </Button>
      <span className="flex-1" />
      {children}
    </div>
  )
}

/** The panel beside a graph or a canvas as the person arranged it. */
export default function GraphChrome({ of, parts }: { of: ChromeOf; parts: HostParts }) {
  const { id } = CHROMES[of]
  const opened = useQuery({
    queryKey: studioKeys.head(id),
    queryFn: async () => {
      const store = studioInterfaces.current
      const base = await store.head(id)
      return { base, held: base && (await store.edit(await store.read(base.digest))) }
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  })
  if (opened.isError)
    return (
      <>
        <Bar of={of} />
        <div role="alert" className="flex flex-col items-start gap-2 p-4 text-sm text-ink">
          <p>Your panel could not be opened. {describeError(opened.error)}</p>
          <Button size="sm" variant="outline" onClick={() => void opened.refetch()}>
            Try again
          </Button>
        </div>
      </>
    )
  if (!opened.data)
    return (
      <>
        <Bar of={of} />
        <p role="status" className="p-4 text-sm text-ink-muted">
          Opening your panel…
        </p>
      </>
    )
  return <OwnPanel key={id} of={of} parts={parts} {...opened.data} />
}

function OwnPanel({ of, parts, base, held }: { of: ChromeOf; parts: HostParts; base?: SavedAt; held?: StudioInterface }) {
  const [session] = useState(() => createSession(CHROMES[of].id, { held: held ?? newChrome(of), base }, studioInterfaces.current))
  const state = useStore(session.store)
  const [arranging, setArranging] = useState(!held)
  const drawn = useMemo(() => {
    try {
      return { plan: compilePlan(state.held.design, bindingsOf(state.held, NOWHERE)) }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }, [state.held])
  // What could be drawn last stands while the design cannot be.
  const [last, setLast] = useState(drawn.plan)
  if (drawn.plan && drawn.plan !== last) setLast(drawn.plan)
  const plan = drawn.plan ?? last
  const runner = useRunner(NOTHING_TO_RUN, undefined)
  return (
    <>
      <Bar of={of}>
        <Button size="sm" variant={arranging ? 'secondary' : 'ghost'} aria-pressed={arranging} onClick={() => setArranging((on) => !on)}>
          Arrange
        </Button>
      </Bar>
      <SidebarContent className="gap-0">
        <Kept>
          {plan && (
            <div inert={arranging} className="inert:opacity-70">
              <StudioRegion title={state.held.title} plan={plan} controls={state.held.controls} runner={runner} regions={parts} />
            </div>
          )}
          {drawn.error && (
            <p role="alert" className="p-3 text-xs text-destructive">
              {drawn.error} The last layout that could be drawn is shown.
            </p>
          )}
        </Kept>
        {arranging && <Arranging session={session} parts={parts} />}
        <UnderMessageBox />
      </SidebarContent>
    </>
  )
}

function Arranging({ session, parts }: { session: Session; parts: HostParts }) {
  const client = useQueryClient()
  const canvasOn = useStudioPart('canvas')
  const { held, past, future, dirty, saving, problem, conflict } = useStore(session.store)
  const [chosen, setChosen] = useState<string>()
  const [drawing, setDrawing] = useState(false)
  const placed = regionsIn(held)
  const missing = HOST_REGIONS.filter((region) => region in parts && !placed.has(region))
  return (
    <div className="flex flex-col border-t border-separator">
      <div className="flex flex-wrap items-center gap-1 px-3 py-2">
        <Button size="sm" variant="ghost" disabled={!past.length} onClick={session.undo}>
          Undo
        </Button>
        <Button size="sm" variant="ghost" disabled={!future.length} onClick={session.redo}>
          Redo
        </Button>
        <span className="flex-1" />
        {canvasOn && !drawing && (
          <Button size="sm" variant="outline" onClick={() => setDrawing(true)}>
            Open canvas
          </Button>
        )}
        <Button
          size="sm"
          disabled={saving || !dirty}
          onClick={() => void session.save().then((at) => at && client.invalidateQueries({ queryKey: studioKeys.record(at.digest) }))}
        >
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
      {problem && (
        <p role="alert" className="px-3 pb-2 text-xs text-destructive">
          {conflict ? 'This panel was changed somewhere else. Yours is kept here and nothing was written over.' : problem}{' '}
          {conflict && (
            <Button size="xs" variant="outline" className="pointer-coarse:min-h-11" onClick={() => void session.reload()}>
              Open what is saved
            </Button>
          )}
        </p>
      )}
      {drawing && (
        <Suspense fallback={null}>
          <DesignCanvas session={session} title={held.title} chosen={chosen} onChoose={setChosen} onClose={() => setDrawing(false)} />
        </Suspense>
      )}
      {missing.length > 0 && (
        <Section title="Add a part">
          <ul aria-label="Parts to add" className="flex flex-wrap gap-1.5">
            {missing.map((region) => (
              <li key={region}>
                <Button size="sm" variant="outline" onClick={() => session.apply((now) => placeRegion(now, region))}>
                  {REGION_WORDS[region]}
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <DesignTools held={held} session={session} chosen={chosen} onChoose={setChosen} />
    </div>
  )
}
