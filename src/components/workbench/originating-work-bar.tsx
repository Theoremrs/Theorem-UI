// SOURCING: hand-roll over lib/workbench/command-binding (canonical inline-to-workspace handoff) and components/terminal/command-terminal (shared terminal tokens and typography); implements AGENT-PRESENCE-REDESIGN-BRIEF.md §§3–5 (PRES-02, PRES-03, PRES-04, PRES-06, PRES-10) without introducing a second theme or a permanent Activity shell.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { CellProbe, loadWasm } from '@/components/terminal/terminal-screen'
import type { BarHandle } from '@/terminal-wasm/theorem_terminal'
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

/** The work's state as the bar marks it (terminal/src/activity.rs `mark`); the words stay in its accessible text. */
function barTone(binding: CommandWorkBinding, failed: boolean) {
  if (failed) return 'failed'
  switch (binding.mode) {
    case 'interactive-terminal':
    case 'agent-session':
    case 'live-command':
      return 'active'
    case 'completed-command':
      return 'done'
    case 'observation':
      return 'quiet'
  }
}

/** What kind of record the work is, quiet after its command: never its state, which the mark shows. */
function barDetail(binding: CommandWorkBinding, revealStatus?: RevealStatus) {
  if (revealStatus === 'revealing' || revealStatus === 'waiting_for_host')
    return 'connecting'
  if (revealStatus === 'unavailable' && binding.mode === 'interactive-terminal')
    return 'retained output'
  switch (binding.mode) {
    case 'interactive-terminal':
      return 'live session'
    case 'live-command':
      return 'no interactive PTY'
    case 'completed-command':
      return binding.exitCode !== undefined
        ? `exit ${binding.exitCode}`
        : 'retained output'
    case 'agent-session':
      return 'agent session'
    case 'observation':
      return 'read-only'
  }
}

type Bounds = { x: number; y: number; width: number; height: number }
type BarControl = {
  action: string
  label: string
  pressed?: boolean | null
  expanded?: boolean | null
  bounds?: Bounds
}
type BarTool = {
  action: string
  text: string
  label: string
  pressed?: boolean
  expanded?: boolean
  /** What the overlay button carries for the page's tests and design ids. */
  marks?: Record<string, string>
  run: () => void
}

/**
 * Concise, single-row return and continuity bar shown when the immersive workspace was entered
 * directly from an inline command terminal. The terminal draws it (terminal/src/bar.rs) as a row of
 * its own on its canvas, with no band or rule under it; the page lays a button over each control's
 * cells. Never adds a global Activity dashboard or composer.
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
  const id = `work-bar-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`
  const handle = useRef<BarHandle>(undefined)
  const [controls, setControls] = useState<BarControl[]>()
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

  const back: BarTool = {
    action: 'return',
    text: 'Conversation',
    label: 'Return to conversation',
    marks: {
      'data-return-conversation': '',
      'data-design-id': 'return-to-conversation',
    },
    run: onReturn,
  }
  const tools: BarTool[] = [
    {
      action: 'copy',
      text: isCopied ? 'Copied' : 'Copy',
      label: isCopied ? 'Copied' : 'Copy command and output',
      run: () =>
        void copyToClipboard(
          copiedText({
            command: binding.command,
            stdout: binding.stdout,
            stderr: binding.stderr,
          }),
        ),
    },
  ]
  if (onOpenBeside) {
    const text =
      secondPaneLabel ?? (secondPaneOpen ? 'Close split' : 'Open beside')
    tools.push({
      action: 'beside',
      text,
      label: text,
      pressed: secondPaneOpen,
      marks: { 'data-open-beside': '', 'data-design-id': 'open-beside-action' },
      run: onOpenBeside,
    })
  }
  if (onOpenArtifact) {
    const text = artifactLabel ?? (artifactOpen ? 'Hide file' : 'Open file')
    tools.push({
      action: 'artifact',
      text,
      label: text,
      pressed: artifactOpen,
      marks: {
        'data-open-artifact': '',
        'data-design-id': 'open-artifact-action',
      },
      run: onOpenArtifact,
    })
  }
  if (onFindWork)
    tools.push({
      action: 'find',
      text: 'Find work',
      label: 'Find work',
      expanded: finderOpen,
      marks: { 'data-find-work': '' },
      run: onFindWork,
    })
  const every = [back, ...tools]

  const spec = JSON.stringify({
    back: { action: back.action, text: back.text, label: back.label },
    tone: barTone(binding, failed),
    title: `❯ ${binding.command}`,
    detail: barDetail(binding, revealStatus),
    tools: tools.map(({ action, text, label, pressed, expanded }) => ({
      action,
      text,
      label,
      pressed,
      expanded,
    })),
  })
  const latest = useRef(spec)
  useLayoutEffect(() => {
    latest.current = spec
    handle.current?.set_bar(spec)
  }, [spec])
  useEffect(() => {
    let stopped = false
    void loadWasm()
      .then((wasm) => {
        if (stopped) return
        const mounted = wasm.mount_bar(id)
        handle.current = mounted
        mounted.on_layout((value: string) => {
          if (!stopped)
            setControls((JSON.parse(value) as { controls: BarControl[] }).controls)
        })
        mounted.set_bar(latest.current)
      })
      .catch((error: unknown) => {
        if (!stopped) console.error('Could not mount the workspace bar', error)
      })
    return () => {
      stopped = true
      handle.current?.free()
      handle.current = undefined
    }
  }, [id])

  return (
    <div
      data-slot="originating-work-strip"
      data-terminal-type=""
      data-command-call-id={binding.commandCallId}
      data-work-identity={workIdentityKey(binding)}
      data-work-mode={binding.mode}
      data-design-id="originating-work-strip"
      className="relative h-[1lh] shrink-0 bg-term"
    >
      <CellProbe />
      <div
        id={id}
        data-terminal-grid=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
      />
      <p className="sr-only">
        ❯ {binding.command}, {modeLabel}
      </p>
      {every.map((tool) => {
        const bounds = controls?.find((c) => c.action === tool.action)?.bounds
        return (
          <button
            key={tool.action}
            type="button"
            {...tool.marks}
            aria-label={tool.label}
            aria-pressed={tool.pressed}
            aria-expanded={tool.expanded}
            onClick={tool.run}
            style={
              bounds && {
                left: bounds.x,
                top: bounds.y,
                width: bounds.width,
                height: bounds.height,
              }
            }
            className={
              bounds
                ? 'absolute z-10 cursor-pointer overflow-hidden outline-none focus-visible:outline-1 focus-visible:outline-offset-[-1px] focus-visible:outline-term-sage'
                : 'sr-only'
            }
          />
        )
      })}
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
          className="max-h-56 shrink-0"
        />
      )}
    </div>
  )
}
