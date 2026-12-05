// SOURCING: native Theorem Code status bar replacing the retired Penpal/Codicon
// IdeStatusBar (SPEC-THEOREM-CODE-1.0, CODE-02, CODE-09, D02). Reads live status
// from the mounted native Workbench bridge (follow.ts), zero @vscode/codicons or penpal.
import { Link } from '@tanstack/react-router'
import { Icon } from '@/components/icons'
import { useFollow } from '@/components/ide/follow'
import { cn } from '@/lib/utils'

const ENTRY =
  'flex h-4 shrink-0 items-center gap-1 rounded-sm px-1 text-[11px] leading-none whitespace-nowrap text-ink-muted outline-none focus-visible:outline-2 focus-visible:outline-focus'
const CLICKABLE = 'hover:bg-hover hover:text-ink'

export function CodeStatusBar() {
  const status = useFollow((s) => s.workbenchStatus)
  const following = useFollow((s) => s.following)
  const pausedReason = useFollow((s) => s.pausedReason)
  const followedRuns = useFollow((s) => s.followedRuns)
  const revealError = useFollow((s) => s.lastRevealError)

  return (
    <footer
      aria-label="Code status bar"
      data-slot="code-status-bar"
      className="flex h-[18px] shrink-0 items-center gap-1 border-t border-separator px-1.5 text-[11px] leading-none tracking-normal"
    >
      <Link
        to="/settings"
        aria-label="Settings"
        title="Settings"
        className={cn(ENTRY, CLICKABLE)}
      >
        <Icon.Settings className="size-3" />
      </Link>

      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden px-0.5">
        {status?.branch !== undefined && status.branch !== null && (
          <span
            className={cn(ENTRY, 'font-mono text-ink')}
            title={`Branch ${status.branch}${status.head ? ` (${status.head.slice(0, 7)})` : ''}`}
          >
            <span className="truncate">{status.branch}</span>
          </span>
        )}
        {typeof status?.dirtyCount === 'number' && status.dirtyCount > 0 && (
          <span
            className={cn(ENTRY, 'tabular-nums text-ochre-ink')}
            aria-label={`${status.dirtyCount} uncommitted changes`}
          >
            {status.dirtyCount} changed
          </span>
        )}
        {status?.activePath && (
          <span
            className="min-w-0 truncate font-mono text-[11px] leading-none text-ink-muted"
            title={status.activePath}
          >
            {status.activePath}
          </span>
        )}
        {revealError && (
          <div
            role="alert"
            className="flex h-4 min-w-0 items-center gap-1 rounded-sm bg-error-container px-1.5 text-[11px] leading-none text-error-ink"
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
              <Icon.X className="size-2.5" />
            </button>
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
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
            ENTRY,
            CLICKABLE,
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
        </button>
      </div>
    </footer>
  )
}
