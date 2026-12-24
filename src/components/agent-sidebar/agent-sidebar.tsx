// SOURCING: translation of Over9k Sidebar (https://github.com/herunan/herdr-over9k, `over9k-sidebar`, MIT, commit 617c8cb): its row anatomy, sizes and states re-expressed as React parts on Theorem's type and colour tokens. No upstream runtime code; the subagent and GitHub glyphs are the only copied assets (THIRD_PARTY_NOTICES.md). lucide-react for the monitor, server, robot and chip glyphs; ModelMark for a model's maker; the project hues are thread-row-layout's.
import { createContext, useContext, useId, useMemo, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bot,
  Cpu,
  Monitor,
  Server,
} from 'lucide-react'
import GitHubMark from '@/assets/icons/tree/over9k-github.svg?react'
import SubagentMark from '@/assets/icons/tree/over9k-subagent.svg?react'
import { ModelMark } from '@/components/chat/model-mark'
import {
  deriveProjectIdentity,
  projectIconColorClassName,
} from '@/lib/theorem/thread-row-layout'
import type { ProjectIconColor } from '@/lib/theorem/thread-row-layout'
import { cn } from '@/lib/utils'

export type AgentStatus = 'working' | 'needs-you' | 'failed' | 'done' | 'idle'
export type StartedKind = 'subagent' | 'agent' | 'process'

/*
 * Links. Work one agent hands to another shows in two places: where it was
 * started and where it runs. Both rows carry the same link id, and pointing at
 * or focusing either lights the pair.
 */
type Links = { lit?: string; setLit: (id: string | undefined) => void }
const LinkContext = createContext<Links>({ setLit: () => {} })

function useLink(linkId?: string) {
  const { lit, setLit } = useContext(LinkContext)
  if (!linkId) return { lit: false, handlers: {} }
  return {
    lit: lit === linkId,
    handlers: {
      onPointerEnter: () => setLit(linkId),
      onPointerLeave: () => setLit(undefined),
      onFocus: () => setLit(linkId),
      onBlur: () => setLit(undefined),
    },
  }
}

/** The fill a chosen agent, or either end of a link being pointed at, sits on. */
const LIT = 'bg-redwood/15'

/** A row's own button, stretched over the row so badges can be controls beside it. */
const rowButton =
  'min-w-0 text-start outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus'

/** The panel: a title bar over the machines, which scroll. */
export function AgentSidebar({
  title,
  actions,
  children,
  className,
  ...props
}: Omit<ComponentProps<'nav'>, 'title'> & {
  title: string
  /** The title bar's own controls: AgentSidebarAction. */
  actions?: ReactNode
}) {
  const [lit, setLit] = useState<string>()
  const links = useMemo(() => ({ lit, setLit }), [lit])
  return (
    <LinkContext value={links}>
      <nav
        aria-label={title}
        data-slot="agent-sidebar"
        className={cn(
          'on-sheet flex h-full min-h-0 w-full flex-col font-sans text-ink',
          className,
        )}
        {...props}
      >
        <header className="flex min-h-11 shrink-0 items-center gap-1 ps-3.5 pe-2.5">
          <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
            {title}
          </h2>
          {actions}
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto pb-3">{children}</div>
      </nav>
    </LinkContext>
  )
}

export function AgentSidebarAction({
  label,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'aria-label'> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-md text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:size-11 [&>*]:size-3.5',
        className,
      )}
      {...props}
    />
  )
}

/** One computer and the projects on it. A line parts it from the one above. */
export function MachineSection({
  name,
  kind = 'local',
  online = true,
  trailing,
  children,
}: {
  name: string
  kind?: 'local' | 'remote'
  online?: boolean
  /** At the header's end, such as a LocalModelChip. */
  trailing?: ReactNode
  children?: ReactNode
}) {
  const id = useId()
  const Glyph = kind === 'local' ? Monitor : Server
  return (
    <section
      aria-labelledby={id}
      data-slot="machine-section"
      className="px-1.5 not-first:mt-2 not-first:border-t not-first:border-separator not-first:pt-0.5"
    >
      <div className="flex min-h-8 items-center gap-2.5 ps-1 pe-1.5">
        <Glyph
          aria-hidden="true"
          strokeWidth={1.75}
          className="size-4 shrink-0 p-px text-ink-faint"
        />
        <h3 id={id} className="min-w-0 truncate text-sm font-semibold">
          {name}
        </h3>
        <span
          title={online ? 'Connected' : 'Offline'}
          className={cn(
            'size-2 shrink-0 rounded-full',
            online ? 'bg-teal' : 'bg-ink-faint/60',
          )}
        >
          <span className="sr-only">{online ? 'Connected' : 'Offline'}</span>
        </span>
        {trailing && <div className="ms-auto shrink-0 ps-1">{trailing}</div>}
      </div>
      <div className={cn('flex flex-col', !online && 'opacity-60')}>
        {children}
      </div>
    </section>
  )
}

/** A model being served on that computer. */
export function LocalModelChip({
  name,
  vendor,
}: {
  name: string
  vendor: string
}) {
  return (
    <span className="inline-flex h-5 items-center gap-1 rounded-md border border-redwood/60 bg-redwood/12 px-1.5 text-xs text-redwood-ink">
      <ModelMark vendor={vendor} className="size-3" />
      <span className="font-medium">{name}</span>
      <span className="text-teal-ink">local</span>
    </span>
  )
}

/** A project's heading row, its git state after its name, and its agents. */
export function ProjectGroup({
  name,
  color,
  selected = false,
  repository,
  changed = 0,
  ahead = 0,
  behind = 0,
  onSelect,
  children,
}: {
  name: string
  /** Derived from the name when the project has none of its own. */
  color?: ProjectIconColor
  selected?: boolean
  /** The repository's GitHub page. */
  repository?: string
  changed?: number
  ahead?: number
  behind?: number
  onSelect?: () => void
  children?: ReactNode
}) {
  const id = useId()
  return (
    <div
      role="group"
      aria-labelledby={id}
      data-slot="project-group"
      className="not-first:mt-0.5"
    >
      <div
        data-slot="project-row"
        className={cn(
          'relative flex min-h-[30px] items-center gap-2 rounded-lg px-2.5 text-sm pointer-coarse:min-h-11',
          selected ? 'bg-ink/10' : 'hover:bg-hover',
        )}
      >
        <button
          type="button"
          onClick={onSelect}
          aria-current={selected || undefined}
          className={cn(
            rowButton,
            projectIconColorClassName(
              color ?? deriveProjectIdentity(name).color,
            ),
          )}
        >
          {/* In light the project hues are too pale for text, so ink deepens them. */}
          <span
            id={id}
            title={name}
            className="block truncate text-[color-mix(in_oklab,currentColor_62%,var(--ink))] dark:text-current"
          >
            {name}
          </span>
        </button>
        {repository && (
          <a
            href={repository}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${name} on GitHub`}
            title="Open on GitHub"
            className="relative z-1 -mx-1 flex size-6 shrink-0 items-center justify-center rounded-md text-ink-faint outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
          >
            <GitHubMark aria-hidden="true" className="size-3.5" />
          </a>
        )}
        {changed > 0 && (
          <GitCount
            label={`${changed} uncommitted ${changed === 1 ? 'file' : 'files'}`}
            className="text-ochre-ink"
          >
            {changed}
          </GitCount>
        )}
        {ahead > 0 && (
          <GitCount label={`${ahead} to push`} className="text-teal-ink">
            <ArrowUp className="size-3" />
            {ahead}
          </GitCount>
        )}
        {behind > 0 && (
          <GitCount label={`${behind} to pull`} className="text-error-ink">
            <ArrowDown className="size-3" />
            {behind}
          </GitCount>
        )}
      </div>
      {children && <ul className="flex flex-col">{children}</ul>}
    </div>
  )
}

function GitCount({
  label,
  className,
  children,
}: {
  label: string
  className: string
  children: ReactNode
}) {
  return (
    <span
      title={label}
      className={cn(
        'relative z-1 inline-flex shrink-0 items-center text-xs tabular-nums',
        className,
      )}
    >
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="inline-flex items-center">
        {children}
      </span>
    </span>
  )
}

const STATUS: Record<AgentStatus, { label: string; dot?: string }> = {
  working: { label: 'Working' },
  'needs-you': { label: 'Needs you', dot: 'bg-attention' },
  failed: { label: 'Failed', dot: 'bg-error-ink' },
  done: { label: 'Done', dot: 'bg-teal' },
  idle: { label: 'Idle' },
}

/** A ring while it works, a dot when it wants a look, nothing at rest. */
export function AgentStatusMark({ status }: { status: AgentStatus }) {
  const { label, dot } = STATUS[status]
  return (
    <span
      data-slot="agent-status"
      data-status={status}
      title={label}
      className="flex size-4 shrink-0 items-center justify-center"
    >
      {status === 'working' && (
        <span
          aria-hidden="true"
          className="size-3 animate-spin rounded-full border-[1.5px] border-link/25 border-t-link border-r-link motion-reduce:animate-none"
        />
      )}
      {dot && (
        <span aria-hidden="true" className={cn('size-2 rounded-full', dot)} />
      )}
      <span className="sr-only">{label}</span>
    </span>
  )
}

/** How full the context is: calm, then warm from 50, then hot from 80. */
export const contextTone = (percent: number) =>
  percent >= 80
    ? 'text-error-ink'
    : percent >= 50
      ? 'text-ochre-ink'
      : 'text-teal-ink'

/** One agent: its state, its model's maker, its title, and one line of facts. */
export function AgentRow({
  title,
  status,
  vendor,
  model,
  details = [],
  contextPercent,
  age,
  selected = false,
  linkId,
  onSelect,
  children,
}: {
  title: string
  status: AgentStatus
  /** The model's maker, as ModelMark names it. */
  vendor: string
  model: string
  /** Between the model and the context, such as the effort or `local`. */
  details?: readonly string[]
  contextPercent?: number
  /** Since its last reply, already formatted. */
  age?: string
  selected?: boolean
  /** Set when another agent started this one; matches that StartedRow's. */
  linkId?: string
  onSelect?: () => void
  /** What it started: StartedRow. */
  children?: ReactNode
}) {
  const link = useLink(linkId)
  const facts: Array<{ key: string; node: ReactNode }> = [
    { key: 'model', node: model },
    ...details.map((detail) => ({ key: detail, node: detail })),
  ]
  if (contextPercent !== undefined) {
    const percent = Math.round(contextPercent)
    facts.push({
      key: 'context',
      node: (
        <span title="Context used" className={contextTone(percent)}>
          {percent}%<span className="sr-only"> of context used</span>
        </span>
      ),
    })
  }
  if (age) facts.push({ key: 'age', node: age })
  return (
    <li>
      <div
        data-slot="agent-row"
        data-lit={link.lit || undefined}
        {...link.handlers}
        className={cn(
          'relative flex min-h-9 items-center rounded-lg ps-1 pe-2 pointer-coarse:min-h-11',
          selected || link.lit ? LIT : 'hover:bg-hover',
        )}
      >
        <AgentStatusMark status={status} />
        <ModelMark vendor={vendor} className="ms-[7px] me-[9px] size-3.5" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onSelect}
              aria-current={selected || undefined}
              className={cn(rowButton, 'flex-1 text-sm leading-[17px]')}
            >
              <span
                title={title}
                className={cn(
                  'block truncate',
                  status === 'idle' && !selected && 'text-ink-muted',
                )}
              >
                {title}
              </span>
            </button>
            {linkId && <LinkChip end="target" kind="agent" />}
          </div>
          <p
            className={cn(
              'truncate text-xs leading-[15px] tabular-nums',
              // The faint ink falls short of 4.5:1 on the tint.
              selected || link.lit ? 'text-ink-muted' : 'text-ink-faint',
            )}
          >
            {facts.map(({ key, node }, index) => (
              <span key={key}>
                {index > 0 && ' · '}
                {node}
              </span>
            ))}
          </p>
        </div>
      </div>
      {children && (
        <ul
          aria-label={`Started by ${title}`}
          className="relative before:absolute before:start-[19px] before:top-0 before:bottom-3 before:w-[1.5px] before:rounded-full before:bg-ink/20"
        >
          {children}
        </ul>
      )}
    </li>
  )
}

const STARTED = {
  subagent: { label: 'Subagent', Glyph: SubagentMark },
  agent: { label: 'Agent', Glyph: Bot },
  process: { label: 'Command', Glyph: Cpu },
} as const

/** Something an agent started, on the line under it. */
export function StartedRow({
  title,
  kind,
  age,
  linkId,
  onSelect,
}: {
  title: string
  kind: StartedKind
  age?: string
  /** Set when the work runs in another project; matches that AgentRow's. */
  linkId?: string
  onSelect?: () => void
}) {
  const link = useLink(linkId)
  const { label, Glyph } = STARTED[kind]
  return (
    <li
      data-slot="started-row"
      data-lit={link.lit || undefined}
      {...link.handlers}
      className={cn(
        'relative ms-6 flex min-h-6 items-center gap-1.5 rounded-lg ps-1.5 pe-2 text-sm pointer-coarse:min-h-11',
        link.lit ? LIT : 'hover:bg-hover',
      )}
    >
      <Glyph
        aria-hidden="true"
        strokeWidth={1.75}
        className="size-3.5 shrink-0 text-ink-faint"
      />
      <button
        type="button"
        onClick={onSelect}
        className={cn(rowButton, 'flex-1 text-ink-muted')}
      >
        <span className="sr-only">{label}: </span>
        <span title={title} className="block truncate">
          {title}
        </span>
      </button>
      {linkId && <LinkChip end="source" kind={kind} />}
      {age && (
        <span
          className={cn(
            'shrink-0 text-xs tabular-nums',
            link.lit ? 'text-ink-muted' : 'text-ink-faint',
          )}
        >
          {age}
        </span>
      )}
    </li>
  )
}

/** Which end of a link a row is: the glyph then an arrow where work started, an arrow then the glyph where it runs. */
export function LinkChip({
  end,
  kind,
}: {
  end: 'source' | 'target'
  kind: StartedKind
}) {
  const { Glyph } = STARTED[kind]
  const label =
    end === 'source'
      ? 'Runs in another project'
      : 'Started from another project'
  return (
    <span
      title={label}
      data-slot="link-chip"
      className="inline-flex h-4 shrink-0 items-center gap-1 rounded-sm bg-redwood/18 px-1 text-redwood-ink [&>svg]:size-2.5"
    >
      <span className="sr-only">{label}</span>
      {end === 'target' && <ArrowRight aria-hidden="true" />}
      <Glyph aria-hidden="true" />
      {end === 'source' && <ArrowRight aria-hidden="true" />}
    </span>
  )
}
