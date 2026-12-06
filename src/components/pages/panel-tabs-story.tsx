// SOURCING: none — a story harness over the real `theorem.tabs` render from pageConfig (./puck-config) on the
// shared reference sheet (src/stories/reference-sheet.tsx). Each slot holds a fixture panel that says it is placed
// and reports its tab through the same hooks a placed module uses (usePresentInSide, useReportPanelTab).
import type { PuckContext } from '@puckeditor/core'
import { useMemo } from 'react'
import { ReferenceSheet } from '@/stories/reference-sheet'
import { PagePresentationContext, usePresentInSide } from './layout-parts'
import { useReportPanelTab } from './panel-chrome'
import PANEL_TABS_FIXTURE from './panel-tabs-fixture.json'
import { TABS_TYPE, pageConfig } from './puck-config'

type PanelTabsCaseProps = {
  width: number
  height: number
  active: string
  tabs: readonly {
    id: string
    kind: string
    label: string
    modified?: boolean
  }[]
}

const KEYS = ['A', 'B', 'C', 'D'] as const
/** A page being viewed, not arranged: the tabs show as a tab bar. */
const VIEWING = { isEditing: false, metadata: {} } as unknown as PuckContext
/** As Code mode's page: it fills its frame, flush. */
const PRESENTATION = { fill: true, flush: true }

function FixturePanel({
  path,
  label,
  modified,
}: {
  path: string
  label: string
  modified?: boolean
}) {
  usePresentInSide(path)
  useReportPanelTab({ label, modified })
  return <div data-fixture-panel={path} />
}

function PanelTabsCase({ width, height, tabs }: PanelTabsCaseProps) {
  const render = useMemo(() => {
    const config = pageConfig([]).components[TABS_TYPE]
    if (!config) throw new Error(`${TABS_TYPE} is not in the page config`)
    return config.render
  }, [])
  const props: Record<string, unknown> = {
    id: 'story-panel-tabs',
    puck: VIEWING,
    editMode: false,
    height,
  }
  tabs.forEach((tab, i) => {
    const key = KEYS[i]
    props[`label${key}`] = tab.label
    props[`tab${key}`] = ({ className }: { className?: string } = {}) => (
      <div className={className}>
        <FixturePanel
          path={`story/${tab.id}`}
          label={tab.label}
          modified={tab.modified}
        />
      </div>
    )
  })
  return (
    <div data-panel-tabs-case="" style={{ width, height }}>
      <PagePresentationContext.Provider value={PRESENTATION}>
        {render(props as Parameters<typeof render>[0])}
      </PagePresentationContext.Provider>
    </div>
  )
}

/**
 * Ledger row C05: Theorem's framework tabs (`theorem.tabs`) on the shared reference sheet the upstream
 * RightPanelTabs strip at the pin was captured on (scripts/e2e/upstream-reference/): four closeable tabs, the first
 * active, in a strip that fits and in one too narrow for them. The interaction oracle selects a tab by click, moves
 * with ArrowRight and closes an inactive tab, on both pages.
 */
export function CodePanelTabsStory() {
  return (
    <ReferenceSheet fixture={PANEL_TABS_FIXTURE} component={PanelTabsCase} />
  )
}
