// SOURCING: the composable lanes are adapted from pingdotgg/t3code@3a40544ee3050019bbe0fb4b2be0c5e6321580fd (MIT License,
// apps/web/src/components/sidebar/SidebarThreadRow.tsx) for SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 §7.2–7.3
// (N-03, N-06); the row's anatomy (the marks beside a title over one line of facts, its sizes, the status
// ring and dot, the context tones) is Over9k Sidebar's agent row (over9k-sidebar@617c8cb, MIT). One content
// for every thread row: the live sidebar's, the agent sidebar's, and the "Sidebar thread rows" preview.
import { Fragment } from 'react'
import type { ReactNode } from 'react'
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  CircleDashed,
  Clock,
  GitBranch,
  HelpCircle,
  Laptop,
  Layers,
  Monitor,
  Pin as PinIcon,
  Server,
  ShieldAlert,
} from 'lucide-react'
import { OriginMark, originLabel } from '@/components/assistant-ui/elements/thread-list.aui'
import { ModelMark } from '@/components/chat/model-mark'
import {
  DEFAULT_CONTEXT_THRESHOLDS,
} from '@/lib/theorem/sidebar-prefs'
import type {
  ContextThresholds,
  SidebarDensity,
  SidebarLetterSpacing,
  SidebarTitleWeight,
} from '@/lib/theorem/sidebar-prefs'
import {
  formatContextTokens,
  machineName,
  vendorName,
} from '@/lib/theorem/thread-agent'
import type { MachineLabels, RunMachine } from '@/lib/theorem/thread-agent'
import {
  resolveSidebarRowLines,
  sidebarRowItemFlexClassName,
  sidebarRowShows,
} from '@/lib/theorem/thread-row-layout'
import type {
  SidebarRowItemForm,
  SidebarRowLayout,
  SidebarRowToken,
} from '@/lib/theorem/thread-row-layout'
import { cn } from '@/lib/utils'
import { ProjectMonogram } from './project-monogram'

export type ThreadRowStatusKind =
  | 'working'
  | 'done'
  | 'input'
  | 'approval'
  | 'failed'
  | 'scheduled'

export interface ThreadRowStatusInfo {
  readonly kind: ThreadRowStatusKind
  readonly label: string
}

export interface ThreadRowBandData {
  readonly title: string
  readonly projectName?: string
  readonly environmentLabel?: string
  readonly originKind?: 'forked' | 'continued'
  readonly showOriginMark?: boolean
  readonly branchLabel?: string
  readonly outputsLabel?: string
  readonly subagentsLabel?: string
  readonly providerVendor?: string
  readonly modelLabel?: string
  readonly effortLabel?: string
  readonly contextPercent?: number
  readonly contextTokens?: number
  readonly contextWindow?: number
  readonly programLabel?: string
  readonly machine?: RunMachine
  readonly summary?: string
  readonly status?: ThreadRowStatusInfo | null
  readonly ageLabel?: string | null
  readonly pinned?: boolean
  readonly unread?: boolean
  readonly isActive?: boolean
  readonly isReceded?: boolean
}

const STATUS_STYLE: Record<
  ThreadRowStatusKind,
  {
    readonly className: string
    readonly IconComponent: typeof CircleDashed
    readonly spin?: boolean
  }
> = {
  working: {
    className: 'text-link',
    IconComponent: CircleDashed,
    spin: true,
  },
  done: {
    className: 'text-teal-ink',
    IconComponent: CheckCircle2,
  },
  input: {
    className: 'text-ochre-ink',
    IconComponent: HelpCircle,
  },
  approval: {
    className: 'text-ochre-ink',
    IconComponent: ShieldAlert,
  },
  failed: {
    className: 'text-error-ink',
    IconComponent: AlertCircle,
  },
  scheduled: {
    className: 'text-ink-muted',
    IconComponent: Clock,
  },
}

export function ThreadRunStatusBadge({
  status,
  className,
}: {
  readonly status: ThreadRowStatusInfo
  readonly className?: string
}) {
  const spec = STATUS_STYLE[status.kind]
  const Mark = spec.IconComponent
  return (
    <span
      data-slot="thread-status-mark"
      data-status-kind={status.kind === 'working' ? 'running' : status.kind}
      className={cn(
        'inline-flex min-w-0 shrink-0 items-center gap-1 text-xs leading-4 font-medium tabular-nums',
        spec.className,
        className,
      )}
    >
      <Mark
        aria-hidden="true"
        className={cn(
          'size-3.5 shrink-0',
          spec.spin && 'animate-spin motion-reduce:animate-none',
        )}
        strokeWidth={2}
      />
      <span className="truncate">{status.label}</span>
    </span>
  )
}

const STATUS_DOT: Partial<Record<ThreadRowStatusKind, string>> = {
  input: 'bg-attention',
  approval: 'bg-attention',
  failed: 'bg-error-ink',
  done: 'bg-teal',
}

/**
 * A ring while it works, a dot when it wants a look, a clock while it waits
 * for its time, and nothing at rest. The space stays, so titles line up.
 */
export function ThreadStatusMark({
  status,
}: {
  readonly status?: ThreadRowStatusInfo | null
}) {
  const dot = status && STATUS_DOT[status.kind]
  return (
    <span
      data-slot="thread-status"
      data-status={status?.kind ?? 'idle'}
      title={status?.label}
      className="flex size-4 shrink-0 items-center justify-center"
    >
      {status?.kind === 'working' && (
        <span
          aria-hidden="true"
          className="size-3 animate-spin rounded-full border-[1.5px] border-link/25 border-t-link border-r-link motion-reduce:animate-none"
        />
      )}
      {status?.kind === 'scheduled' && (
        <Clock aria-hidden="true" className="text-ink-faint size-3" />
      )}
      {dot && (
        <span aria-hidden="true" className={cn('size-2 rounded-full', dot)} />
      )}
      {status && <span className="sr-only">{status.label}</span>}
    </span>
  )
}

/** How full the context is: calm below `warn`, warm from `warn`, hot from `critical`. */
export function contextToneFor(
  percent: number,
  thresholds: ContextThresholds = DEFAULT_CONTEXT_THRESHOLDS,
): string {
  return percent >= thresholds.critical
    ? 'text-error-ink'
    : percent >= thresholds.warn
      ? 'text-ochre-ink'
      : 'text-teal-ink'
}

/** Single-argument default threshold tone safe to pass directly to `Array.prototype.map`. */
export const contextTone = (percent: number): string =>
  contextToneFor(percent, DEFAULT_CONTEXT_THRESHOLDS)

function ContextUsed({
  percent,
  tokens,
  window,
  form,
  beside,
  thresholds,
}: {
  readonly percent?: number
  readonly tokens?: number
  readonly window?: number
  readonly form: SidebarRowItemForm | null
  readonly beside: boolean
  readonly thresholds: ContextThresholds
}) {
  const tokenText =
    tokens !== undefined
      ? formatContextTokens({ tokens, window })
      : undefined
  const tone =
    percent !== undefined
      ? contextToneFor(percent, thresholds)
      : 'text-ink-muted'

  // Explicit `tokens` form (or fallback when `window` is unknown so no percent exists).
  if ((form === 'tokens' || percent === undefined) && tokenText) {
    return (
      <span
        title={
          percent !== undefined
            ? `${percent}% of context used (${tokenText})`
            : `${tokenText} context used`
        }
        className={cn('shrink-0 tabular-nums', tone)}
      >
        {tokenText}
        <span className="sr-only"> context used</span>
      </span>
    )
  }

  if (percent === undefined) return null

  const ring = beside || form === 'compact'
  if (!ring)
    return (
      <span
        title={
          tokenText
            ? `${percent}% of context used (${tokenText})`
            : 'Context used'
        }
        className={cn('shrink-0 tabular-nums', tone)}
      >
        {percent}%<span className="sr-only"> of context used</span>
      </span>
    )
  return (
    <span
      title={
        tokenText
          ? `${percent}% of context used (${tokenText})`
          : `${percent}% of context used`
      }
      className={cn('inline-flex shrink-0', tone)}
    >
      <svg aria-hidden="true" viewBox="0 0 12 12" className="size-3 -rotate-90">
        <circle
          cx="6"
          cy="6"
          r="4.75"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.28"
          strokeWidth="2"
        />
        <circle
          cx="6"
          cy="6"
          r="4.75"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          pathLength="100"
          strokeDasharray={`${percent} 100`}
        />
      </svg>
      <span className="sr-only">{percent}% of context used</span>
    </span>
  )
}

/** A small mark with its name, or the mark alone with its name in a tooltip. */
function Named({
  Mark,
  name,
  alone,
  className,
}: {
  readonly Mark: typeof Laptop
  readonly name: string
  readonly alone: boolean
  readonly className: string
}) {
  return (
    <span
      title={alone ? name : undefined}
      className={cn('inline-flex min-w-0 items-center gap-1', className)}
    >
      <Mark
        aria-hidden="true"
        className="size-3 shrink-0 opacity-80"
        strokeWidth={1.85}
      />
      <span className={alone ? 'sr-only' : 'min-w-0 truncate'}>{name}</span>
    </span>
  )
}

/** States that want words, since a dot's colour alone does not say which. */
const SPOKEN: ReadonlySet<ThreadRowStatusKind> = new Set([
  'input',
  'approval',
  'failed',
  'scheduled',
])

const TITLE_WEIGHT_CLASS: Record<SidebarTitleWeight, string> = {
  semibold: 'font-semibold',
  medium: 'font-medium',
  normal: 'font-normal',
}

/**
 * A thread row's content, as the layout arranges it. `folder` is a row listed
 * directly beneath its own project heading, which deduplicates `projectName`
 * unless the user set `projectName` to `Always` (`wide`). `Workspace`
 * (`environment`) is never suppressed in folder rows.
 */
export function ComposableThreadRowContent({
  variant,
  layout,
  data,
  titleWeight = 'semibold',
  density,
  letterSpacing,
  contextThresholds = DEFAULT_CONTEXT_THRESHOLDS,
  machineLabels,
}: {
  readonly variant: 'card' | 'folder'
  readonly layout: SidebarRowLayout
  readonly data: ThreadRowBandData
  readonly titleWeight?: SidebarTitleWeight
  readonly density?: SidebarDensity
  readonly letterSpacing?: SidebarLetterSpacing
  readonly contextThresholds?: ContextThresholds
  readonly machineLabels?: MachineLabels
}) {
  const inFolder = variant === 'folder'
  const { status } = data
  const prominent = Boolean(
    data.isActive || data.unread || (status && status.kind !== 'scheduled'),
  )
  const receded = Boolean(data.isReceded && !prominent)

  const titleLine =
    (['top', 'middle', 'bottom'] as const).find((line) =>
      layout[line].some((token) => token.id === 'title'),
    ) ?? 'middle'
  const titleStretches = !layout[titleLine].some(
    (token) => token.id === 'spacer',
  )
  const titleWraps = layout[titleLine].some(
    (token) => token.id === 'title' && token.form === 'wrap',
  )

  // The status is said in words once: by its own item when that has them, else
  // in the time's place when it wants them or its mark is hidden.
  const statusToken = [
    ...layout.top,
    ...layout.middle,
    ...layout.bottom,
    ...layout.end,
  ].find((token) => token.id === 'status')
  const statusSpeaks = statusToken?.form === 'wide'
  const inTimesPlace =
    status &&
    !statusSpeaks &&
    (SPOKEN.has(status.kind) || !sidebarRowShows(layout, 'status'))
  const projectNameToken = [
    ...layout.start,
    ...layout.top,
    ...layout.middle,
    ...layout.bottom,
    ...layout.end,
  ].find((token) => token.id === 'projectName')
  const alwaysShowProject = projectNameToken?.form === 'wide'

  const renderToken = (
    token: SidebarRowToken,
    side?: 'start' | 'end',
  ): ReactNode => {
    const beside = side === 'start'
    const compact = beside || token.form === 'compact'
    const flex = side ? 'shrink-0' : sidebarRowItemFlexClassName(token)
    switch (token.id) {
      case 'spacer':
        return null
      case 'title':
        return (
          <span
            data-slot="thread-row-title"
            title={data.title}
            className={cn(
              // Keep the absolute screen-reader labels inside the truncated title.
              'relative min-w-0 text-start',
              sidebarRowItemFlexClassName(token, titleStretches),
              titleWraps
                ? 'line-clamp-2 break-words whitespace-normal'
                : 'truncate',
              receded
                ? 'font-medium text-ink-muted'
                : cn(TITLE_WEIGHT_CLASS[titleWeight], 'text-ink'),
            )}
          >
            {data.originKind && data.showOriginMark ? (
              <OriginMark kind={data.originKind} />
            ) : null}
            {data.title}
            {data.originKind ? (
              <span className="sr-only">, {originLabel[data.originKind]}</span>
            ) : null}
            {data.unread ? <span className="sr-only">, unread reply</span> : null}
          </span>
        )
      case 'status':
        if (compact) return <ThreadStatusMark status={status} />
        return status ? <ThreadRunStatusBadge status={status} /> : null
      case 'provider': {
        const { providerVendor: vendor } = data
        // Beside the lines its space stays, so titles line up.
        if (!vendor) return beside ? <span className="size-3.5 shrink-0" /> : null
        const name = vendorName(vendor)
        return (
          <span
            title={compact ? name : undefined}
            className={cn('inline-flex min-w-0 items-center gap-1', flex)}
          >
            <ModelMark vendor={vendor} className="size-3.5" />
            <span className={compact ? 'sr-only' : 'truncate'}>{name}</span>
          </span>
        )
      }
      case 'projectIcon':
        if ((inFolder && !alwaysShowProject) || !data.projectName) return null
        return (
          <ProjectMonogram
            name={data.projectName}
            className="size-3.5 shrink-0"
          />
        )
      case 'projectName':
        if (!data.projectName) return null
        if (inFolder && token.form !== 'wide') return null
        return <span className={cn('truncate', flex)}>{data.projectName}</span>
      case 'model':
        if (!data.modelLabel) return null
        return <span className={cn('truncate', flex)}>{data.modelLabel}</span>
      case 'effort':
        if (!data.effortLabel) return null
        return (
          <span title="Reasoning effort" className={flex}>
            {data.effortLabel}
          </span>
        )
      case 'context':
        if (
          data.contextPercent === undefined &&
          data.contextTokens === undefined
        )
          return null
        return (
          <ContextUsed
            percent={data.contextPercent}
            tokens={data.contextTokens}
            window={data.contextWindow}
            form={token.form}
            beside={beside}
            thresholds={contextThresholds}
          />
        )
      case 'program':
        if (!data.programLabel) return null
        return <span className={cn('truncate', flex)}>{data.programLabel}</span>
      case 'machine':
        if (!data.machine) return null
        return (
          <Named
            Mark={data.machine.kind === 'local' ? Monitor : Server}
            name={machineName(data.machine, machineLabels)}
            alone={compact}
            className={flex}
          />
        )
      case 'environment':
        if (!data.environmentLabel) return null
        return (
          <Named
            Mark={Laptop}
            name={data.environmentLabel}
            alone={compact}
            className={flex}
          />
        )
      case 'branch':
        if (!data.branchLabel) return null
        return (
          <Named
            Mark={GitBranch}
            name={data.branchLabel}
            alone={compact}
            className={flex}
          />
        )
      case 'outputs':
        if (!data.outputsLabel) return null
        return (
          <span className="text-teal-ink inline-flex shrink-0 items-center gap-1 font-medium tabular-nums">
            <Layers aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">{data.outputsLabel}</span>
          </span>
        )
      case 'subagents':
        if (!data.subagentsLabel) return null
        return (
          <Named
            Mark={Bot}
            name={data.subagentsLabel}
            alone={false}
            className={flex}
          />
        )
      case 'summary':
        if (!data.summary) return null
        return (
          <span title={data.summary} className={cn('truncate', flex)}>
            {data.summary}
          </span>
        )
      case 'time':
        if (inTimesPlace) return <ThreadRunStatusBadge status={status} />
        return data.ageLabel ? (
          <span
            data-slot="thread-status-hint"
            className="shrink-0 tabular-nums"
          >
            {data.ageLabel}
          </span>
        ) : null
    }
  }

  const besideStart = layout.start.flatMap((token) => {
    const node = renderToken(token, 'start')
    return node ? [<Fragment key={token.key}>{node}</Fragment>] : []
  })
  const besideEnd = layout.end.flatMap((token) => {
    const node = renderToken(token, 'end')
    return node ? [<Fragment key={token.key}>{node}</Fragment>] : []
  })
  const lines = resolveSidebarRowLines<ReactNode>(layout, {
    render: (token) => renderToken(token),
    createSpacer: () => (
      <span aria-hidden="true" className="min-w-1 flex-1" data-row-spacer="" />
    ),
    topStatus: status ? <ThreadRunStatusBadge status={status} /> : null,
  })

  return (
    <span
      data-slot="thread-row-bands"
      data-row-variant={variant}
      data-sidebar-density={density}
      data-sidebar-tracking={letterSpacing}
      className="flex min-w-0 flex-1 items-center gap-1.5"
    >
      {besideStart.length > 0 && (
        <span
          data-row-band="start"
          className="flex shrink-0 items-center gap-1.5"
        >
          {besideStart}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col justify-center">
        {lines.map(({ line, items }) => {
          const named = line === titleLine
          return (
            <span
              key={line}
              data-row-band={line}
              className={cn(
                'flex min-w-0 items-center overflow-x-clip',
                // The faint ink falls short of 4.5:1 on a selected row's fill.
                data.isActive ? 'text-ink-muted' : 'text-ink-faint',
                named
                  ? 'min-h-(--sidebar-row-title-h,17px) gap-1.5 text-sm leading-(--sidebar-row-title-h,17px) [&>:not([data-slot=thread-row-title])]:text-xs'
                  : 'min-h-(--sidebar-row-meta-h,15px) text-xs leading-(--sidebar-row-meta-h,15px)',
              )}
            >
              {items.map((item, index) => (
                <Fragment key={item.key}>
                  {!named && index > 0 && (
                    <Between
                      apart={
                        item.key.startsWith('spacer') ||
                        items[index - 1]!.key.startsWith('spacer')
                      }
                    />
                  )}
                  {item.node}
                </Fragment>
              ))}
              {named && data.pinned && (
                <PinIcon
                  aria-hidden="true"
                  className="text-ink-faint size-3 shrink-0 rotate-12"
                  strokeWidth={1.9}
                />
              )}
            </span>
          )
        })}
      </span>
      {besideEnd.length > 0 && (
        <span
          data-row-band="end"
          className={cn(
            'flex shrink-0 items-center gap-1.5 text-xs',
            data.isActive ? 'text-ink-muted' : 'text-ink-faint',
          )}
        >
          {besideEnd}
        </span>
      )}
    </span>
  )
}

/** The dot between two facts; two that a gap holds apart need none. */
function Between({ apart }: { readonly apart: boolean }) {
  if (apart) return null
  return (
    <span aria-hidden="true" className="shrink-0 px-1">
      ·
    </span>
  )
}
