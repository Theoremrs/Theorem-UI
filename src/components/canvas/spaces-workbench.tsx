// Unified Spaces workbench surface (absorbs legacy `/canvas` into `/spaces`).
// Routes cleanly between:
// - Computational workbench (`?program=...`) with Graph / Split / Output views
// - Session graphs (`?view=...` or `?sessions=...`)
// - Spatial boards (`?canvas=...` or the active Space's board)
// All share one React Flow host (`SharedCanvasHost`) and one floating Theorem composer.
import { useSearch } from '@tanstack/react-router'
import { useEffect } from 'react'
import { useShell } from '@/components/shell/shell-state'
import { ProgramSurface } from '@/components/program/program-surface'
import type { SpacesSearch } from '@/routes/_chat/spaces'
import { Canvas } from './canvas'

export function SpacesWorkbench() {
  const search = useSearch({ strict: false }) as SpacesSearch

  // Keep the shell's active Space (project) synchronized with the URL when specified.
  useEffect(() => {
    if (search.space) {
      useShell.getState().setProjectId(search.space)
    }
  }, [search.space])

  if (search.program || search.view || search.sessions) {
    return <ProgramSurface />
  }

  return <Canvas requestedSpaceId={search.canvas} />
}
