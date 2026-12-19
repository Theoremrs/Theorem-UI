import { Button } from '@/components/ui/button'
import type { WorkspaceAccessError } from '@/lib/workbench/workspace-runtime'

function messageOf({ code, reason }: WorkspaceAccessError): string {
  switch (code) {
    case 'signed_out':
      return 'Sign in to access this workspace.'
    case 'forbidden':
      return reason || 'Workspace access forbidden.'
    case 'account_changed':
      return 'A different account is signed in now. Try again to open this workspace with that account.'
    case 'authority_changed':
      return 'Your workspace access was updated while this was open. Try again to reconnect.'
    case 'unreachable':
      return 'The workspace did not answer. Try again in a moment.'
  }
}

/** A Code panel with no workspace to show: opening, none chosen, or why it stopped and the way back. */
export function WorkspaceUnavailable({
  access,
  loading,
  retry,
}: {
  access?: WorkspaceAccessError
  loading: boolean
  retry: () => void
}) {
  if (access) {
    return (
      <div
        role="alert"
        className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-ink-muted"
      >
        {messageOf(access)}
        {access.code !== 'signed_out' && (
          <Button type="button" size="sm" variant="outline" onClick={retry}>
            Try again
          </Button>
        )}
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
