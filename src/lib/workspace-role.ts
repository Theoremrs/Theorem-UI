// SOURCING: zustand (the role the focused workspace pane gives the sheet). Design amendment 1.2 §1: material follows the effective surface role, not a class name, so Notes writes its role here and the shell's sheet and navigation card read it.
import { create } from 'zustand'

/**
 * What the focused workspace is doing. `writing`: a prose document has
 * focus, so the rail, navigation and shelf sit on the ground and the page
 * alone rises. `library`: browsing objects, the panes stand as cards.
 */
export type WorkspaceRole = 'writing' | 'library'

export const useWorkspaceRole = create<{ role?: WorkspaceRole }>(() => ({}))

/** Names the role while a workspace is shown; the return clears it. */
export function setWorkspaceRole(role: WorkspaceRole | undefined) {
  if (useWorkspaceRole.getState().role !== role)
    useWorkspaceRole.setState({ role })
}
