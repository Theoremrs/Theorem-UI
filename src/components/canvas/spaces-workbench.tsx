// Unified Spaces workbench surface (absorbs legacy `/canvas` into `/spaces`).
// A canvas (`?patch=`) opens on the creative engine (`PatchSurface`), and Spaces with
// nothing chosen opens its start screen (`PatchHome`). Session graphs (`?view=`,
// `?sessions=`) and legacy saved spatial boards (`?canvas=`) keep their own surfaces.
// A media graph (?mediaGraph=<saved program id>, or `new` for the starter chooser) opens in
// the editor; an existing ?program= link keeps the read-only graph viewer.
import { useSearch } from '@tanstack/react-router'
import { useEffect } from 'react'
import { MediaEditor } from '@/components/program/media-editor'
import { SavedProgram } from '@/components/program/saved-program'
import { useShell } from '@/components/shell/shell-state'
import { PatchHome, PatchSurface } from '@/components/patch/patch-surface'
import { SessionGraphSurface } from '@/components/sessions/session-graph-canvas'
import { parseScope, scopeParam } from '@/lib/theorem/sessions'
import { Canvas } from './canvas'
import { CanvasAssistantSync } from './canvas-assistant-sync'
import { SpacesAssistantPanel } from './spaces-assistant-panel'

export function SpacesWorkbench() {
  const search = useSearch({ strict: false })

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
  ) : search.mediaGraph ? (
    <MediaEditor
      key={search.mediaGraph}
      graphId={search.mediaGraph}
      projectId={search.space}
    />
  ) : search.program ? (
    <SavedProgram nodeId={search.program} />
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
