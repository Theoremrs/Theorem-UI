// SOURCING: hand-roll over lib/workbench/command-binding (canonical inline-to-workspace handoff) and components/terminal/command-terminal (shared terminal tokens and typography); implements AGENT-PRESENCE-REDESIGN-BRIEF.md §§3–5 (PRES-02, PRES-03, PRES-04, PRES-06, PRES-10) without introducing a second theme or a permanent Activity shell.
import { Icon } from '@/components/icons'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { cn } from '@/lib/utils'
import {
  commandWorkModeLabel,
  useWorkspaceOrigin,
  workIdentityKey,
} from '@/lib/workbench/command-binding'
import type {
  CommandWorkBinding,
  RevealStatus,
} from '@/lib/workbench/command-binding'
import { copiedText } from '@/components/terminal/command-terminal'

// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g

const STATUS_DOT: Record<CommandWorkBinding['mode'], string> = {
  'interactive-terminal': 'bg-term-sage',
  'live-command': 'bg-term-gold',
  'completed-command': 'bg-term-muted',
  'agent-session': 'bg-term-sage',
  observation: 'bg-term-muted',
}

/**
 * Concise, single-row return and continuity strip shown when the immersive workspace
 * was entered directly from an inline command terminal. Uses one identity treatment
 * and shared terminal tokens; never adds a global Activity dashboard or composer.
 */
export function OriginatingWorkStrip({
  binding,
  revealStatus,
  onReturn,
  onOpenBeside,
  secondPaneOpen,
  secondPaneLabel,
  onOpenArtifact,
  artifactOpen,
  artifactLabel,
  onFindWork,
  finderOpen,
}: {
  binding: CommandWorkBinding
  revealStatus?: RevealStatus
  onReturn: () => void
  onOpenBeside?: () => void
  secondPaneOpen?: boolean
  secondPaneLabel?: string
  onOpenArtifact?: () => void
  artifactOpen?: boolean
  artifactLabel?: string
  onFindWork?: () => void
  finderOpen?: boolean
}) {
  const { isCopied, copyToClipboard } = useCopyToClipboard({
    copiedDuration: 1500,
  })
  const failed =
    binding.state === 'failed' ||
    (binding.exitCode !== undefined && binding.exitCode !== 0)
  const modeLabel =
    revealStatus === 'revealing' || revealStatus === 'waiting_for_host'
      ? 'Connecting to session…'
      : revealStatus === 'unavailable' && binding.mode === 'interactive-terminal'
        ? 'Session unavailable · retained output'
        : commandWorkModeLabel(binding)

  return (
    <div
      data-slot="originating-work-strip"
      data-terminal-type=""
      data-command-call-id={binding.commandCallId}
      data-work-identity={workIdentityKey(binding)}
      data-work-mode={binding.mode}
      data-design-id="originating-work-strip"
      className="flex min-h-9 shrink-0 items-center gap-2 border-b border-term-line bg-term px-2.5 text-term-ink"
    >
      <button
        type="button"
        data-return-conversation=""
        data-design-id="return-to-conversation"
        onClick={onReturn}
        className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
      >
        <Icon.ChevronLeft className="size-3.5 shrink-0" />
        <span>Conversation</span>
      </button>

      <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-term-line" />

      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span
          aria-hidden="true"
          className={cn(
            'size-2 shrink-0 rounded-full',
            failed ? 'bg-term-error' : STATUS_DOT[binding.mode],
          )}
        />
        <span className="truncate font-medium text-term-bright">
          ❯ {binding.command}
        </span>
        <span
          className={cn(
            'shrink-0 text-xs',
            failed ? 'text-term-error' : 'text-term-muted',
          )}
        >
          {modeLabel}
        </span>
      </span>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          aria-label={isCopied ? 'Copied' : 'Copy command and output'}
          onClick={() =>
            void copyToClipboard(
              copiedText({
                command: binding.command,
                stdout: binding.stdout,
                stderr: binding.stderr,
              }),
            )
          }
          className="inline-flex min-h-7 min-w-7 cursor-pointer items-center justify-center rounded-md px-1.5 text-xs text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
        >
          {isCopied ? (
            <Icon.Copied className="size-3.5" />
          ) : (
            <Icon.Copy className="size-3.5" />
          )}
        </button>
        {onOpenBeside && (
          <button
            type="button"
            data-open-beside=""
            data-design-id="open-beside-action"
            aria-pressed={secondPaneOpen}
            onClick={onOpenBeside}
            className="inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus aria-pressed:bg-term-raised motion-reduce:transition-none"
          >
            <Icon.Compare className="size-3.5 shrink-0" />
            <span>
              {secondPaneLabel ?? (secondPaneOpen ? 'Close split' : 'Open beside')}
            </span>
          </button>
        )}
        {onOpenArtifact && (
          <button
            type="button"
            data-open-artifact=""
            data-design-id="open-artifact-action"
            aria-pressed={artifactOpen}
            onClick={onOpenArtifact}
            className="inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus aria-pressed:bg-term-raised motion-reduce:transition-none"
          >
            <Icon.File className="size-3.5 shrink-0" />
            <span>{artifactLabel ?? (artifactOpen ? 'Hide file' : 'Open file')}</span>
          </button>
        )}
        {onFindWork && (
          <button
            type="button"
            data-find-work=""
            aria-expanded={finderOpen}
            onClick={onFindWork}
            className="inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
          >
            <span>Find work</span>
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * Honest retained command output panel for commands without an interactive PTY
 * (live non-PTY, completed, or saved observation). Preserves ordinary text selection
 * and copying while clearly distinguishing non-interactive records from live shells.
 */
export function RetainedCommandView({
  binding,
  className,
}: {
  binding: CommandWorkBinding
  className?: string
}) {
  const cleanStdout = binding.stdout.replace(ESCAPES, '').trimEnd()
  const cleanStderr = binding.stderr.replace(ESCAPES, '').trimEnd()
  const empty = !cleanStdout && !cleanStderr

  return (
    <section
      aria-label={`Command output for ${binding.command}`}
      data-slot="retained-command-view"
      data-terminal-type=""
      data-command-call-id={binding.commandCallId}
      data-work-identity={workIdentityKey(binding)}
      className={cn(
        'flex min-h-0 flex-col overflow-hidden bg-term-canvas text-term-ink',
        className,
      )}
    >
      <div className="min-h-0 flex-1 overflow-auto px-3 py-2.5">
        <pre className="m-0 font-mono whitespace-pre-wrap break-words text-term-ink select-text">
          <span className="text-term-muted">❯ </span>
          <span className="font-semibold text-term-bright">
            {binding.command}
          </span>
          {cleanStdout ? `\n${cleanStdout}` : ''}
          {cleanStderr ? (
            <span className="text-term-error">{`\n${cleanStderr}`}</span>
          ) : null}
          {empty ? (
            <span className="text-term-muted">
              {binding.state === 'running'
                ? '\nWaiting for output…'
                : '\nNo output printed.'}
            </span>
          ) : null}
        </pre>
      </div>
    </section>
  )
}

/**
 * Connected wrapper mounted inside DesktopShell's WorkbenchDock when the user
 * expanded directly from an inline CommandTerminal.
 */
export function WorkspaceOriginHeader() {
  const originatingWork = useWorkspaceOrigin((s) => s.originatingWork)
  const revealStatus = useWorkspaceOrigin((s) => s.revealStatus)
  const returnToConversation = useWorkspaceOrigin((s) => s.returnToConversation)
  const invokeWorkbenchAction = useWorkspaceOrigin(
    (s) => s.invokeWorkbenchAction,
  )

  if (!originatingWork) return null

  const needsRetainedOutput =
    originatingWork.mode === 'completed-command' ||
    originatingWork.mode === 'live-command' ||
    originatingWork.mode === 'observation' ||
    revealStatus === 'unavailable'

  return (
    <div className="flex shrink-0 flex-col">
      <OriginatingWorkStrip
        binding={originatingWork}
        revealStatus={revealStatus}
        onReturn={returnToConversation}
        onOpenBeside={() => {
          invokeWorkbenchAction('side-chat.choose')
        }}
        secondPaneLabel="Second agent"
        onOpenArtifact={() => {
          if (!invokeWorkbenchAction('changes.open')) {
            invokeWorkbenchAction('files.focus')
          }
        }}
        artifactLabel="Files & diff"
      />
      {needsRetainedOutput && (
        <RetainedCommandView
          binding={originatingWork}
          className="max-h-56 shrink-0 border-b border-term-line"
        />
      )}
    </div>
  )
}
