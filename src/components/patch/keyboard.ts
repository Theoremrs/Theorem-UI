// SOURCING: isEditableFocusTarget from the shared canvas host (C-02 editor handoff).
// Which canvas command a key press means. A key typed into a field is the field's.
import { isEditableFocusTarget } from '@/components/canvas-host/shared-canvas-host'

export type KeyAction =
  | 'delete'
  | 'run'
  | 'undo'
  | 'redo'
  | 'duplicate'
  | 'copy'
  | 'paste'
  | 'palette'
  | 'bypass'

export type KeyLike = {
  key: string
  metaKey?: boolean
  ctrlKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
  target: EventTarget | null
}

export function keyAction(event: KeyLike): KeyAction | null {
  const mod = Boolean(event.metaKey || event.ctrlKey)
  const key = event.key.toLowerCase()
  if (isEditableFocusTarget(event.target)) {
    // Inside a field only "run" passes through: Cmd/Ctrl+Enter runs the node.
    return mod && key === 'enter' ? 'run' : null
  }
  if (mod && key === 'enter') return 'run'
  if (mod && key === 'z') return event.shiftKey ? 'redo' : 'undo'
  if (mod && key === 'y') return 'redo'
  if (mod && key === 'd') return 'duplicate'
  if (mod && key === 'c') return 'copy'
  if (mod && key === 'v') return 'paste'
  if (!mod && !event.altKey && (key === 'delete' || key === 'backspace'))
    return 'delete'
  if (!mod && !event.altKey && key === '/') return 'palette'
  if (!mod && !event.altKey && key === 'b') return 'bypass'
  return null
}
