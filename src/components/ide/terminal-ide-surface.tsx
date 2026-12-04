// SOURCING: none — native Theorem Terminal IDE surface replacing the retired Theia iframe (`IdeFrame`, SPEC-THEOREM-IDE-0.1 rev 0.3 Gate 2).
import { useActiveProject } from '@/components/shell/projects'
import { Workbench } from '@/components/workbench/workbench'
import type { IdeFileReference } from './ide-contract'

export interface TerminalIdeSurfaceProps {
  /** Whether the IDE is hosted inside a docked page beside a conversation or terminal. */
  docked?: boolean
  /** What Follow tracks when hosted beside another surface. */
  follows?: 'chat' | 'terminal'
  /** Callback when the user adds a selection from the IDE to chat. */
  onAddToChat?: (reference: IdeFileReference) => void
}

/**
 * Native Ratzilla/WASM Terminal IDE surface for the active project.
 * Replaces the retired browser-only Theia iframe (`/theia`).
 */
export function TerminalIdeSurface({
  docked = false,
}: TerminalIdeSurfaceProps) {
  const { project } = useActiveProject()
  if (!project?.projectId) {
    return (
      <div
        data-ide-surface="terminal-ide"
        data-ide-docked={docked ? 'true' : 'false'}
        role="status"
        className="flex h-full min-h-0 min-w-0 flex-1 items-center justify-center p-3 text-sm text-ink-muted"
      >
        Opening workspace…
      </div>
    )
  }

  return (
    <div
      data-ide-surface="terminal-ide"
      data-ide-docked={docked ? 'true' : 'false'}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <Workbench
        key={project.projectId}
        projectId={project.projectId}
        projectTitle={project.title}
        shown
        companion={docked}
        immersive={!docked}
      />
    </div>
  )
}
