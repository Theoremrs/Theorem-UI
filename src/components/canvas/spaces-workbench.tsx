// Unified Spaces workbench surface (absorbs legacy `/canvas` into `/spaces`):
//   Spaces (durable spatial organization) -> Unified computational canvas
//   (Objects · Documents · Programs · Artifacts)
// Defaults directly to the Unified computational canvas (`ProgramSurface`) while
// still opening any explicit legacy saved spatial board (`?canvas=...`) cleanly.
import { useSearch } from '@tanstack/react-router'
import { useEffect } from 'react'
import { useShell } from '@/components/shell/shell-state'
import { ProgramSurface } from '@/components/program/program-surface'
import { PatchHome, PatchSurface } from '@/components/patch/patch-surface'
import type { SpacesSearch } from '@/routes/_chat/spaces'
import { Canvas } from './canvas'
import { SpacesAssistantPanel } from './spaces-assistant-panel'

export function SpacesWorkbench() {
  const search = useSearch({ strict: false }) as SpacesSearch

  // Keep the shell's active Space (project) synchronized with the URL when specified.
  useEffect(() => {
    if (search.space) {
      useShell.getState().setProjectId(search.space)
    }
  }, [search.space])

  // A canvas (`?patch=`) opens on the creative engine, and so does Spaces with nothing
  // chosen. Earlier programs, session graphs and legacy boards keep their own surfaces,
  // so their deep links still open.
  const surface = search.patch ? (
    <PatchSurface key={search.patch} patchId={search.patch} />
  ) : search.program || search.view || search.sessions ? (
    <ProgramSurface />
  ) : search.canvas ? (
    <Canvas requestedSpaceId={search.canvas} />
  ) : (
    <PatchHome projectId={search.space} />
  )

  return (
    <div className="relative h-full w-full min-w-0">
      {surface}
      <SpacesAssistantPanel />
    </div>
  )
}
