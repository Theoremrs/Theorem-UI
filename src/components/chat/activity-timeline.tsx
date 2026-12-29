// SOURCING: projectTurnActivity's timeline (@theoremharness/sdk), the installed CodeFile element for a call's own output, ui/button, terminal/command-terminal's plain-text reading of what a command printed, lib/workbench/command-binding for opening a command in the workbench, and useCopyToClipboard. The native details/summary element opens a row.
//
// What one turn did, in the order it did it: one list for the commands, the
// calls and the lines the agent wrote between them. Nothing here decides what
// a call was; the projection does, and this draws it.
import { useEffect, useMemo, useState } from 'react'
import type { FC, ReactNode } from 'react'
import type {
  TurnActivityItem,
  TurnActivityStep,
  TurnTerminalTranscriptEntry,
  TurnTimelineEntry,
} from '@theoremharness/sdk'
import { CodeFile } from '@/components/assistant-ui/elements/code-file'
import { Icon } from '@/components/icons'
import { plainText } from '@/components/terminal/command-terminal'
import { Button } from '@/components/ui/button'
import { getToolCategoryIcon } from '@/components/ui/tool-calls-section-utils/tool-icons'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import {
  readHostCommandBinding,
  readToolCommandBinding,
  useWorkspaceOrigin,
} from '@/lib/workbench/command-binding'
import type { CommandWorkBinding } from '@/lib/workbench/command-binding'
import { cn } from '@/lib/utils'

/** Lines of output a command shows before the rest is asked for. */
const OUTPUT_LINES = 8
/** A command longer than this is cut to its first lines until it is opened. */
const LONG_COMMAND = 220
const FOCUS =
  'rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-focus'

/** Whose turn it is, for a command opened in the workbench. */
export interface TurnOrigin {
  runId?: string | undefined
  threadId?: string | undefined
  projectId?: string | undefined
}

/** A row's words, and what it opens to when the call says more than its item. */
export interface ItemWords {
  label: string
  category: string
  output?: string | undefined
}

/** The work a command is bound to, as the workbench names it. */
export function commandBinding(
  entry: TurnTerminalTranscriptEntry,
  turn: TurnOrigin,
): CommandWorkBinding | undefined {
  const state =
    entry.status === 'running'
      ? entry.approval?.outcome === 'awaiting'
        ? 'awaiting'
        : 'running'
      : entry.status === 'stopped'
        ? 'interrupted'
        : entry.status === 'complete'
          ? 'done'
          : 'failed'
  const raw = entry.binding
  const printed = {
    command: entry.command,
    stdout: entry.stdout,
    stderr: entry.stderr,
    exitCode: entry.exitCode,
    state,
    runId: raw?.runId ?? turn.runId,
    threadId: raw?.threadId ?? turn.threadId,
    projectId: raw?.projectId ?? turn.projectId,
  } as const
  if (raw?.terminal)
    return readHostCommandBinding(
      {
        partId: raw.hostCallId ?? entry.id,
        workspaceId: raw.workspaceId,
        sessionId: raw.sessionId,
        terminalSessionId: raw.terminalSessionId,
        agentSessionId: raw.agentSessionId,
        runId: raw.runId,
        terminal: raw.terminal,
      },
      printed,
    )
  return readToolCommandBinding({
    toolCallId: raw?.toolCallId ?? entry.id,
    args: raw?.args ?? { command: entry.command },
    result: raw?.result,
    ...printed,
  })
}

/**
 * Keeps a command opened in the workbench up to date while the turn runs,
 * whether or not the reader has the activity open.
 */
export function useWorkbenchSync(
  bindings: ReadonlyMap<string, CommandWorkBinding>,
) {
  useEffect(() => {
    const { originatingWork, syncOriginatingWork } =
      useWorkspaceOrigin.getState()
    if (!originatingWork) return
    for (const binding of bindings.values()) syncOriginatingWork(binding)
  }, [bindings])
}

type Group = 'lookup' | 'declaration'

/** What the list draws: an entry, or a run of like reads as one row. */
export type TimelineRow =
  | { kind: 'entry'; id: string; entry: TurnTimelineEntry }
  | { kind: 'group'; id: string; group: Group; items: TurnActivityItem[] }

/** Only a read that went well is folded with others; one that did not says so itself. */
function groupOf(entry: TurnTimelineEntry): Group | undefined {
  if (entry.kind !== 'item' || entry.item.status !== 'complete')
    return undefined
  if (entry.item.declarations) return 'declaration'
  return entry.item.role === 'discovery' ? 'lookup' : undefined
}

/** A program is the calls it made, so it has a row only when it made none or went wrong. */
const hasOwnRow = (entry: TurnTimelineEntry) =>
  entry.kind === 'note' ||
  entry.item.kind !== 'program' ||
  (entry.item.childIds?.length ?? 0) === 0 ||
  (entry.item.status !== 'complete' && entry.item.status !== 'running')

export function timelineRows(
  timeline: readonly TurnTimelineEntry[],
): TimelineRow[] {
  const rows: TimelineRow[] = []
  for (const entry of timeline) {
    if (!hasOwnRow(entry)) continue
    const group = groupOf(entry)
    const last = rows.at(-1)
    if (group && entry.kind === 'item') {
      if (last?.kind === 'group' && last.group === group) {
        last.items.push(entry.item)
        continue
      }
      // Its first call names it, so it stays the same row as it grows.
      rows.push({
        kind: 'group',
        id: `group-${entry.id}`,
        group,
        items: [entry.item],
      })
      continue
    }
    rows.push({ kind: 'entry', id: entry.id, entry })
  }
  return rows.map((row) =>
    row.kind === 'group' && row.items.length === 1
      ? {
          kind: 'entry',
          id: row.id,
          entry: { kind: 'item', id: row.items[0]!.id, item: row.items[0]! },
        }
      : row,
  )
}

function groupTitle(group: Group, items: readonly TurnActivityItem[]) {
  if (group === 'lookup') return `Looked up tools ${items.length} times`
  const libraries = [...new Set(items.map((i) => i.declarations!.library))]
  const files = new Set(
    items.flatMap(({ declarations }) =>
      declarations!.files.map((file) => `${declarations!.library}/${file}`),
    ),
  ).size
  return `Read ${files} ${files === 1 ? 'file' : 'files'} from ${libraries.join(', ')}`
}

const MARK = 'shrink-0 font-sans text-xs leading-5'

/** How a call ended, when it is not simply done. */
const Outcome: FC<{
  status: TurnActivityItem['status']
  exitCode?: number | undefined
  approval?: TurnActivityItem['approval']
}> = ({ status, exitCode, approval }) => {
  if (approval?.outcome === 'awaiting')
    return (
      <span className={cn(MARK, 'text-ink')}>
        {status === 'running' ? 'Waiting for your approval' : 'No answer yet'}
      </span>
    )
  if (status === 'running')
    return (
      <span className={cn(MARK, 'text-ink-muted')}>Running</span>
    )
  const wrong =
    status === 'refused'
      ? approval?.outcome === 'expired' || approval?.outcome === 'unanswered'
        ? 'Not answered'
        : 'Declined'
      : exitCode !== undefined && exitCode !== 0
        ? `Exit ${exitCode}`
        : status === 'failed'
          ? 'Failed'
          : status === 'stopped'
            ? 'Did not finish'
            : undefined
  return (
    <>
      {approval?.outcome === 'approved' && (
        <span className={cn(MARK, 'text-ink-muted')}>Approved</span>
      )}
      {wrong && (
        <span className={cn(MARK, 'font-medium text-error-ink')}>{wrong}</span>
      )}
    </>
  )
}

const Retry: FC<{ attempt: number }> = ({ attempt }) => (
  <span className={cn(MARK, 'text-ink-muted')}>Attempt {attempt}</span>
)

const CommandRow: FC<{
  entry: TurnTerminalTranscriptEntry
  cwd?: string | undefined
  binding?: CommandWorkBinding | undefined
}> = ({ entry, cwd, binding }) => {
  const [open, setOpen] = useState(false)
  const lines = useMemo(() => {
    const text = plainText(entry.output).split('\n')
    const blank = (line: string) => line.trim() === ''
    const first = text.findIndex((line) => !blank(line))
    return first < 0
      ? []
      : text.slice(first, text.findLastIndex((line) => !blank(line)) + 1)
  }, [entry.output])
  const hidden = Math.max(0, lines.length - OUTPUT_LINES)
  const longCommand =
    entry.command.length > LONG_COMMAND || entry.command.split('\n').length > 3
  // How a command ended is at the end of what it printed, so that is the part
  // kept: the box fills from its last line, and stays there as more arrives.
  const shown = open ? lines : lines.slice(-OUTPUT_LINES)
  return (
    <li data-slot="activity-command" className="py-2">
      {cwd && (
        <p className="mb-0.5 truncate font-mono text-xs text-ink-faint">
          {cwd}
        </p>
      )}
      <div className="flex items-start gap-x-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-0.5">
          <code
            className={cn(
              'max-w-full min-w-0 ps-4 -indent-4 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap text-ink',
              longCommand && !open && 'line-clamp-3',
            )}
          >
            <span aria-hidden className="text-ink-faint select-none">
              ${' '}
            </span>
            {entry.command}
          </code>
          {entry.isRetry && <Retry attempt={entry.attempt} />}
          <Outcome
            status={entry.status}
            exitCode={entry.exitCode}
            approval={entry.approval}
          />
        </div>
        {binding && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Open in workbench"
            title="Open in workbench"
            className="-my-0.5 shrink-0 text-ink-muted hover:text-ink pointer-coarse:-my-3 pointer-coarse:-me-3 pointer-coarse:size-11"
            onClick={(event) =>
              void useWorkspaceOrigin
                .getState()
                .openFromInline(binding, { origin: event.currentTarget })
            }
          >
            <Icon.Expand className="size-3" aria-hidden />
          </Button>
        )}
      </div>
      {(hidden > 0 || longCommand) && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={cn(
            FOCUS,
            'mt-0.5 ms-4 min-h-6 text-xs text-ink-muted hover:text-ink pointer-coarse:min-h-11',
          )}
        >
          {open
            ? 'Show less'
            : hidden > 0
              ? `Show ${hidden} earlier ${hidden === 1 ? 'line' : 'lines'}`
              : 'Show the whole command'}
        </button>
      )}
      {shown.length > 0 && (
        <div
          // Text that scrolls has to be reachable by keyboard.
          role="group"
          tabIndex={0}
          aria-label="Command output"
          className={cn(
            FOCUS,
            'mt-0.5 ms-4 flex flex-col-reverse overflow-y-auto',
            open ? 'max-h-96' : 'max-h-40',
          )}
        >
          <pre className="font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap text-ink-muted">
            {shown.join('\n')}
          </pre>
        </div>
      )}
    </li>
  )
}

function itemIcon(item: TurnActivityItem, category: string): ReactNode {
  if (item.kind === 'approval')
    return <Icon.Approval className="size-3.5 text-ink-muted" aria-hidden />
  return (
    getToolCategoryIcon(category, {
      showBackground: false,
      size: 14,
      width: 14,
      height: 14,
    }) ?? <Icon.ToolDone className="size-3.5 text-ink-muted" aria-hidden />
  )
}

const STEP_WORDS: Record<TurnActivityStep['kind'], string> = {
  wrapper: 'Called through',
  approval: 'Asked before',
  call: 'Ran',
  page_request: 'Asked this page for',
}

/** What the run recorded for one action, for a reader who wants every step. */
const Steps: FC<{ steps: readonly TurnActivityStep[] }> = ({ steps }) =>
  steps.length < 2 ? null : (
    <ol
      data-slot="activity-steps"
      className="flex flex-col gap-0.5 text-xs leading-5 text-ink-muted"
    >
      {steps.map((step, index) => (
        <li key={`${step.id}-${index}`} className="wrap-anywhere">
          {STEP_WORDS[step.kind]} <code className="font-mono">{step.name}</code>
          {step.status !== 'complete' && ` · ${step.status}`}
        </li>
      ))}
    </ol>
  )

const RowSummary: FC<{ children: ReactNode }> = ({ children }) => (
  <summary
    className={cn(
      FOCUS,
      'flex min-h-6 cursor-pointer list-none items-start gap-2 py-0.5 hover:text-ink pointer-coarse:min-h-11 pointer-coarse:items-center [&::-webkit-details-marker]:hidden',
    )}
  >
    {children}
    <Icon.ChevronDown
      className="my-1 size-3 shrink-0 text-ink-faint transition-transform duration-150 [details[open]>summary>&]:rotate-180 motion-reduce:transition-none"
      aria-hidden
    />
  </summary>
)

const ItemRow: FC<{
  item: TurnActivityItem
  words: ItemWords
}> = ({ item, words }) => {
  const output = words.output ?? item.output ?? item.error
  const subtitle =
    item.subtitle && !words.label.includes(item.subtitle)
      ? item.subtitle
      : undefined
  const header = (
    <span className="flex min-w-0 flex-1 items-start gap-2">
      <span className="my-1 shrink-0">{itemIcon(item, words.category)}</span>
      <span className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 text-xs leading-5">
        <span className="min-w-0 wrap-anywhere text-ink">{words.label}</span>
        {subtitle && (
          <span className="min-w-0 wrap-anywhere text-ink-muted">
            {subtitle}
          </span>
        )}
        {item.declarations?.reused && (
          <span className={cn(MARK, 'text-ink-muted')}>Already read</span>
        )}
        {item.isRetry && <Retry attempt={item.attempt} />}
        <Outcome status={item.status} approval={item.approval} />
      </span>
    </span>
  )
  if (!output && item.steps.length < 2)
    return (
      <li data-slot="activity-operation-row" className="py-1.5">
        <div className="flex min-h-6 items-start py-0.5">{header}</div>
      </li>
    )
  return (
    <li data-slot="activity-operation-row" className="py-1.5">
      <details>
        <RowSummary>{header}</RowSummary>
        <div className="mt-1 mb-0.5 flex flex-col gap-2 ps-5.5">
          {output && (
            <CodeFile
              code={output}
              title="output"
              lineNumbers={false}
              className="my-0"
              viewportClassName="max-h-60 overflow-y-auto"
            />
          )}
          <Steps steps={item.steps} />
        </div>
      </details>
    </li>
  )
}

/** Like reads in a row, as one line that opens to each of them. */
const GroupRow: FC<{
  group: Group
  items: readonly TurnActivityItem[]
  describe: (item: TurnActivityItem) => ItemWords
}> = ({ group, items, describe }) => {
  const repeated = items.filter((item) => item.declarations?.reused).length
  return (
    <li data-slot="activity-group-row" className="py-1.5">
      <details>
        <RowSummary>
          <span className="flex min-w-0 flex-1 items-start gap-2">
            <span className="my-1 shrink-0">
              {itemIcon(
                items[0]!,
                describe(items[0]!).category,
              )}
            </span>
            <span className="flex min-w-0 flex-1 flex-wrap gap-x-3 text-xs leading-5">
              <span className="min-w-0 wrap-anywhere text-ink">
                {groupTitle(group, items)}
              </span>
              {repeated > 0 && (
                <span className="text-ink-muted">
                  {repeated} already read
                </span>
              )}
            </span>
          </span>
        </RowSummary>
        <ol className="ps-5.5">
          {items.map((item) => (
            <ItemRow key={item.id} item={item} words={describe(item)} />
          ))}
        </ol>
      </details>
    </li>
  )
}

/** Copies every command and what it printed, as a terminal's own selection reads. */
const CopyCommands: FC<{ text: string; count: number }> = ({ text, count }) => {
  const { isCopied, copyToClipboard } = useCopyToClipboard({
    copiedDuration: 1500,
  })
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="-ms-2 self-start text-ink-muted hover:text-ink pointer-coarse:min-h-11"
      onClick={() => copyToClipboard(plainText(text))}
    >
      {isCopied ? (
        <Icon.Copied className="size-3" aria-hidden />
      ) : (
        <Icon.Copy className="size-3" aria-hidden />
      )}
      {isCopied ? 'Copied' : count === 1 ? 'Copy command' : 'Copy commands'}
    </Button>
  )
}

/** The turn as one list. */
export const ActivityTimeline: FC<{
  timeline: readonly TurnTimelineEntry[]
  transcript: readonly TurnTerminalTranscriptEntry[]
  transcriptText: string
  bindings: ReadonlyMap<string, CommandWorkBinding>
  describe: (item: TurnActivityItem) => ItemWords
}> = ({ timeline, transcript, transcriptText, bindings, describe }) => {
  const rows = useMemo(() => timelineRows(timeline), [timeline])
  // A folder is said where it changes, as a prompt says it.
  const commands = useMemo(
    () =>
      new Map(
        transcript.map((entry, index) => {
          const before = transcript
            .slice(0, index)
            .findLast((earlier) => earlier.cwd)?.cwd
          const cwd = entry.cwd !== before ? entry.cwd : undefined
          return [entry.id, { entry, cwd }] as const
        }),
      ),
    [transcript],
  )
  if (rows.length === 0) return null
  return (
    <div data-slot="activity-timeline" className="flex flex-col">
      <ol className="divide-y divide-separator/60">
        {rows.map((row) => {
          if (row.kind === 'group')
            return (
              <GroupRow
                key={row.id}
                group={row.group}
                items={row.items}
                describe={describe}
              />
            )
          const { entry } = row
          if (entry.kind === 'note')
            return (
              <li
                key={row.id}
                data-slot="activity-note"
                className="py-2 text-xs leading-5 wrap-anywhere text-ink-muted"
              >
                {entry.text}
              </li>
            )
          const command = commands.get(entry.item.id)
          if (!command)
            return (
              <ItemRow
                key={row.id}
                item={entry.item}
                words={describe(entry.item)}
              />
            )
          return (
            <CommandRow
              key={row.id}
              entry={command.entry}
              cwd={command.cwd}
              binding={bindings.get(command.entry.id)}
            />
          )
        })}
      </ol>
      {transcript.length > 0 && (
        <CopyCommands text={transcriptText} count={transcript.length} />
      )}
    </div>
  )
}
