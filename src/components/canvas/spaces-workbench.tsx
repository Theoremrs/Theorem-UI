// Unified Spaces workbench surface (absorbs legacy `/canvas` into `/spaces`).
// A canvas (`?patch=`) opens on the creative engine (`PatchSurface`), and Spaces with
// nothing chosen opens its start screen (`PatchHome`). Session graphs (`?view=`,
// `?sessions=`) and legacy saved spatial boards (`?canvas=`) keep their own surfaces.
// Earlier program canvases are retired: `?program=` is not read, so an old link lands
// on the start screen.
import { useSearch } from '@tanstack/react-router'
import { useEffect } from 'react'
import { useShell } from '@/components/shell/shell-state'
import { PatchHome, PatchSurface } from '@/components/patch/patch-surface'
import { SessionGraphSurface } from '@/components/sessions/session-graph-canvas'
import { parseScope, scopeParam } from '@/lib/theorem/sessions'
import type { SpacesSearch } from '@/routes/_chat/spaces'
import { Canvas } from './canvas'
import { CanvasAssistantSync } from './canvas-assistant-sync'
import { SpacesAssistantPanel } from './spaces-assistant-panel'

export function SpacesWorkbench() {
  const search = useSearch({ strict: false }) as SpacesSearch

  // Keep the shell's active Space (project) synchronized with the URL when specified.
  useEffect(() => {
    if (search.space) {
      useShell.getState().setProjectId(search.space)
    }
  }, [search.space])

  const scope = parseScope(search.sessions)
  const surface = search.patch ? (
    <PatchSurface key={search.patch} patchId={search.patch} />
  ) : search.view ? (
    <SessionGraphSurface key={`view:${search.view}`} viewId={search.view} />
  ) : scope ? (
    <SessionGraphSurface key={scopeParam(scope)} scope={scope} />
  ) : search.canvas ? (
    <Canvas requestedSpaceId={search.canvas} />
  ) : (
    <PatchHome projectId={search.space} />
  )

  return (
    <div className="relative h-full w-full min-w-0">
      {surface}
      <CanvasAssistantSync />
      <SpacesAssistantPanel />
    </div>
  )
}
