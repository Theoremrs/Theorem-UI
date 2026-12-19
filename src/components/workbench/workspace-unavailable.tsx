import { Button, buttonVariants } from '@/components/ui/button'
import { signInHref } from '@/lib/theorem/sign-in'
import type { WorkspaceAccessError } from '@/lib/workbench/workspace-runtime'

function messageOf({ code, reason }: WorkspaceAccessError): string {
  switch (code) {
    case 'signed_out':
      return 'Sign in to access this workspace.'
    case 'forbidden':
      return reason
    case 'account_changed':
      return 'A different account is signed in now. Try again to open this workspace with that account.'
    case 'authority_changed':
      return 'Your workspace access was updated while this was open. Try again to reconnect.'
    case 'absent':
      return 'No workspace is set up here. Chat works without one. Trying again only helps if one was added since.'
    case 'starting':
      return 'The workspace is still starting. Try again in a moment.'
    case 'unreachable':
      return 'The workspace is not available right now. Try again in a moment.'
    case 'disconnected':
      return 'The connection to the workspace was lost, so this may be out of date. Try again to reconnect.'
    case 'terminal_disconnected':
      return 'Only the terminal lost its direct connection, so typing there may be slower. Everything else is up to date. Try again to reconnect it.'
    case 'reconnecting':
      return 'Reconnecting to the workspace…'
  }
}

/** A failure is said at once; a try the person asked for is said when nothing else is being read. */
const roleOf = ({ code }: WorkspaceAccessError) =>
  code === 'reconnecting' ? 'status' : 'alert'

interface Told {
  access?: WorkspaceAccessError
  retry: () => void
}

/**
 * The way back is gone once it has worked, with the message it stood in. Whoever was on it by keyboard
 * carries on in the panel around that message, not at the top of the page.
 */
function keepFocusInPanel(way: HTMLElement | null) {
  const panel = way?.parentElement?.parentElement
  return () => {
    if (!panel || document.activeElement !== way) return
    if (!panel.hasAttribute('tabindex')) panel.tabIndex = -1
    panel.focus({ preventScroll: true })
  }
}

/** What helps: signing in for a signed-out person, and asking again for everyone else. It stays while a try runs. */
function WayBack({ access: { code }, retry }: Required<Told>) {
  if (code === 'signed_out') {
    return (
      <a
        ref={keepFocusInPanel}
        href={signInHref()}
        className={buttonVariants({ size: 'sm', variant: 'outline' })}
      >
        Sign in
      </a>
    )
  }
  return (
    <Button
      ref={keepFocusInPanel}
      type="button"
      size="sm"
      variant="outline"
      onClick={retry}
    >
      Try again
    </Button>
  )
}

/** Over a panel that keeps what it holds: why its workspace is gone, and the way back. */
export function WorkspaceNotice({ access, retry }: Told) {
  if (!access) return null
  return (
    <div
      role={roleOf(access)}
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-separator bg-sheet px-3 py-2 text-sm text-ink-muted"
    >
      <span className="min-w-0 flex-1 basis-48">{messageOf(access)}</span>
      <WayBack access={access} retry={retry} />
    </div>
  )
}

/** A Code panel with no workspace to show: opening, none chosen, or why it stopped and the way back. */
export function WorkspaceUnavailable({
  access,
  loading,
  retry,
}: Told & { loading: boolean }) {
  if (access) {
    return (
      <div
        role={roleOf(access)}
        className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-ink-muted"
      >
        {messageOf(access)}
        <WayBack access={access} retry={retry} />
      </div>
    )
  }
  return (
    <div
      role="status"
      className="flex h-full items-center justify-center p-4 text-sm text-ink-muted"
    >
      {loading ? 'Opening workspace…' : 'Choose a project to open this panel.'}
    </div>
  )
}
