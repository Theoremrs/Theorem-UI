// SOURCING: react-dom's createRoot. The Share action is a context-menu item with no host to render into, so the dialog mounts itself in the body and removes itself when it closes; nothing in the shell has to carry it.
import { createRoot } from 'react-dom/client'
import type { ShareObject } from '@/lib/theorem/notes-index/publish'
import { ShareDialog } from './share-dialog'

/** Opens the Share dialog for `objects` and returns a function that closes it. */
export function openShare(objects: readonly ShareObject[]) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const close = () => {
    root.unmount()
    host.remove()
  }
  root.render(
    <ShareDialog
      objects={objects}
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    />,
  )
  return close
}
