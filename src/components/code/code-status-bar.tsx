// SOURCING: native Theorem Code status, Base UI Toolbar (arrow keys between its
// controls; already used by notes-panel), @tanstack/react-router Link. Replaces the
// retired Penpal/Codicon IdeStatusBar (SPEC-THEOREM-CODE-1.0, CODE-02, CODE-09, D02);
// reads live status from the mounted native Workbench bridge (follow.ts). It sits
// at the foot of the Code sidebar, sized like the sidebar's own controls.
import { Toolbar } from '@base-ui/react/toolbar'
import { Link } from '@tanstack/react-router'
import { Icon } from '@/components/icons'
import { useFollow } from '@/components/ide/follow'
import { cn } from '@/lib/utils'

const CONTROL =
  'flex h-8 shrink-0 items-center gap-1.5 rounded-md text-xs whitespace-nowrap text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus'

export function CodeStatusBar() {
  const status = useFollow((s) => s.workbenchStatus)
  const following = useFollow((s) => s.following)
  const pausedReason = useFollow((s) => s.pausedReason)
  const followedRuns = useFollow((s) => s.followedRuns)
  const revealError = useFollow((s) => s.lastRevealError)

  return (
    <div className="flex shrink-0 flex-col gap-1 border-t border-separator px-2 py-1">
      <Toolbar.Root
        aria-label="Code status"
        data-slot="code-status-bar"
        className="flex min-w-0 items-center gap-1"
      >
        <Toolbar.Link
          render={<Link to="/settings" />}
          aria-label="Settings"
          title="Settings"
          className={cn(CONTROL, 'size-8 justify-center')}
        >
          <Icon.Settings className="size-4" />
        </Toolbar.Link>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-xs">
          {status?.branch !== undefined && status.branch !== null && (
            <span
              className="min-w-0 truncate font-mono text-ink"
              title={`Branch ${status.branch}${status.head ? ` (${status.head.slice(0, 7)})` : ''}`}
            >
              {status.branch}
            </span>
          )}
          {typeof status?.dirtyCount === 'number' && status.dirtyCount > 0 && (
            <span
              className="shrink-0 tabular-nums text-ochre-ink"
              aria-label={`${status.dirtyCount} uncommitted changes`}
            >
              {status.dirtyCount} changed
            </span>
          )}
        </div>
        <Toolbar.Button
          aria-pressed={following}
          onClick={() =>
            following
              ? useFollow.getState().pause('user')
              : useFollow.getState().resume()
          }
          title={
            following
              ? 'Following agent edits (click to pause)'
              : pausedReason === 'dirty-edit'
                ? 'Follow paused to protect unsaved edits (click to resume)'
                : 'Follow paused (click to resume)'
          }
          className={cn(
            CONTROL,
            'px-2',
            following && followedRuns.length > 0 && 'text-teal-ink',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'size-1.5 rounded-full',
              following
                ? followedRuns.length > 0
                  ? 'bg-teal'
                  : 'bg-ink-faint'
                : 'bg-attention',
            )}
          />
          <span>
            {following
              ? followedRuns.length > 0
                ? `Following (${followedRuns.length})`
                : 'Follow on'
              : 'Follow paused'}
          </span>
        </Toolbar.Button>
      </Toolbar.Root>
      {revealError && (
        <div
          role="alert"
          className="flex min-w-0 items-center gap-1.5 rounded-md bg-error-container px-2 py-1 text-xs text-error-ink"
        >
          <span className="truncate">
            {revealError.code}: {revealError.reason}
          </span>
          {revealError.retryable && (
            <button
              type="button"
              onClick={() => void useFollow.getState().retryLastReveal()}
              className="shrink-0 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus"
            >
              Retry
            </button>
          )}
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => useFollow.getState().dismissRevealError()}
            className="shrink-0 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-focus"
          >
            <Icon.X className="size-3" />
          </button>
        </div>
      )}
    </div>
  )
}
