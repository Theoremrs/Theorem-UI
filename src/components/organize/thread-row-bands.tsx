// SOURCING: Adapted from pingdotgg/t3code@3a40544ee3050019bbe0fb4b2be0c5e6321580fd (MIT License,
// apps/web/src/components/sidebar/SidebarThreadRow.tsx) for SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 §7.2–7.3
// (N-03, N-06). Renders the composable 3-band card layout (Top: faded smaller metadata; Middle: bolder
// primary identity; Bottom: icons, model mark, notifications, and live status/time) and the deduplicated
// folder sub-row layout, shared between live sidebar rows and the "Sidebar thread rows" Settings preview.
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
  Pin as PinIcon,
  ShieldAlert,
} from 'lucide-react'
import { OriginMark, originLabel } from '@/components/assistant-ui/elements/thread-list.aui'
import { ModelMark } from '@/components/chat/model-mark'
import {
  resolveSidebarRowLines,
  sidebarRowItemFlexClassName,
} from '@/lib/theorem/thread-row-layout'
import type {
  SidebarRowLayout,
  SidebarRowToken,
  SidebarVisibleRowLine,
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
    className: 'text-indigo-600 dark:text-indigo-300',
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

export function ComposableThreadRowContent({
  variant,
  layout,
  data,
}: {
  readonly variant: 'card' | 'folder'
  readonly layout: SidebarRowLayout
  readonly data: ThreadRowBandData
}) {
  const inFolder = variant === 'folder'
  const prominent = Boolean(
    data.isActive ||
      data.unread ||
      data.status?.kind === 'input' ||
      data.status?.kind === 'approval' ||
      data.status?.kind === 'done' ||
      data.status?.kind === 'failed',
  )
  const receded = Boolean(data.isReceded && !prominent)

  const titleLine: SidebarVisibleRowLine =
    (['top', 'middle', 'bottom'] as const).find((line) =>
      layout[line].some((t) => t.id === 'title'),
    ) ?? 'middle'

  const titleStretches =
    variant !== 'card' ||
    !layout[titleLine].some((token) => token.id === 'spacer')

  const titleWraps =
    variant === 'card' &&
    layout[titleLine].some(
      (token) => token.id === 'title' && token.form === 'wrap',
    )

  const statusNode = data.status ? (
    <ThreadRunStatusBadge status={data.status} />
  ) : null

  const ageNode = data.ageLabel ? (
    <span
      data-slot="thread-status-hint"
      className="text-ink-muted shrink-0 text-xs leading-4 tabular-nums"
    >
      {data.ageLabel}
    </span>
  ) : null

  const renderTitle = () => (
    <span
      data-slot="thread-row-title"
      className={cn(
        // Keep the absolute screen-reader labels inside the truncated title.
        'relative min-w-0 text-start text-[0.875rem] leading-5',
        sidebarRowItemFlexClassName(
          { id: 'title', form: titleWraps ? 'wrap' : 'truncate' },
          titleStretches,
        ),
        titleWraps
          ? 'line-clamp-2 break-words whitespace-normal'
          : 'truncate',
        prominent
          ? 'font-semibold text-ink'
          : receded
            ? 'font-normal text-ink-muted'
            : 'font-medium text-ink/90',
        data.status?.kind === 'working' &&
          !data.isActive &&
          'text-ink/80',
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

  const renderToken = (token: SidebarRowToken): ReactNode => {
    switch (token.id) {
      case 'spacer':
        return null
      case 'title':
        return renderTitle()
      case 'projectIcon':
        if (inFolder || !data.projectName) return null
        return (
          <ProjectMonogram
            name={data.projectName}
            className="size-3.5 shrink-0"
          />
        )
      case 'projectName':
        if (inFolder || !data.projectName) return null
        return (
          <span
            className={cn(
              'inline-flex min-w-0 items-center gap-1 truncate',
              sidebarRowItemFlexClassName(token),
            )}
          >
            {data.pinned &&
            !layout.top.some((t) => t.id === 'projectIcon') ? (
              <PinIcon
                aria-hidden="true"
                className="size-3 shrink-0 rotate-12 opacity-80"
                strokeWidth={1.9}
              />
            ) : null}
            <span className="min-w-0 truncate">{data.projectName}</span>
          </span>
        )
      case 'environment': {
        if (!data.environmentLabel) return null
        const compact = token.form === 'compact'
        return (
          <span
            title={compact ? data.environmentLabel : undefined}
            className={cn(
              'inline-flex min-w-0 items-center gap-1',
              sidebarRowItemFlexClassName(token),
            )}
          >
            <Laptop
              aria-hidden="true"
              className="size-3 shrink-0 opacity-80"
              strokeWidth={1.85}
            />
            {!compact ? (
              <span className="min-w-0 truncate">{data.environmentLabel}</span>
            ) : null}
          </span>
        )
      }
      case 'branch': {
        if (!data.branchLabel) return null
        const compact = token.form === 'compact'
        return (
          <span
            title={compact ? data.branchLabel : undefined}
            className={cn(
              'inline-flex min-w-0 items-center gap-1',
              sidebarRowItemFlexClassName(token),
            )}
          >
            <GitBranch
              aria-hidden="true"
              className="size-3 shrink-0 opacity-80"
              strokeWidth={1.85}
            />
            {!compact ? (
              <span className="min-w-0 truncate">{data.branchLabel}</span>
            ) : null}
          </span>
        )
      }
      case 'outputs': {
        if (!data.outputsLabel) return null
        return (
          <span className="text-teal-ink inline-flex shrink-0 items-center gap-1 font-medium tabular-nums">
            <Layers aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">{data.outputsLabel}</span>
          </span>
        )
      }
      case 'subagents': {
        if (!data.subagentsLabel) return null
        return (
          <span className="inline-flex min-w-0 shrink items-center gap-1 truncate">
            <Bot aria-hidden="true" className="size-3 shrink-0 opacity-80" />
            <span className="min-w-0 truncate">{data.subagentsLabel}</span>
          </span>
        )
      }
      case 'provider': {
        if (!data.providerVendor) return null
        return (
          <span className="inline-flex shrink-0 items-center opacity-80">
            <ModelMark vendor={data.providerVendor} className="size-3.5" />
          </span>
        )
      }
      case 'time':
        return statusNode ?? ageNode
    }
  }

  // Folder sub-row variant: Line 1 shows Title + right-aligned Status/Age; Line 2 shows
  // any non-project, non-title, non-time traits in the user's configured order, folding when empty.
  if (inFolder) {
    const timeHidden = layout.hidden.some((t) => t.id === 'time')
    const trailingTimeOrStatus = timeHidden ? statusNode : (statusNode ?? ageNode)

    const secondaryNodes: Array<{ key: string; node: ReactNode }> = []
    for (const line of ['top', 'middle', 'bottom'] as const) {
      for (const token of layout[line]) {
        if (
          token.id === 'spacer' ||
          token.id === 'title' ||
          token.id === 'projectIcon' ||
          token.id === 'projectName' ||
          token.id === 'time'
        ) {
          continue
        }
        const rendered = renderToken(token)
        if (rendered !== null && rendered !== undefined) {
          secondaryNodes.push({ key: token.key, node: rendered })
        }
      }
    }

    const showSecondaryLine =
      secondaryNodes.length > 0 || layout.keepLines.length > 0

    return (
      <span
        data-slot="thread-row-bands"
        data-row-variant="folder"
        className="flex min-w-0 flex-1 flex-col justify-center gap-0.5"
      >
        <span
          data-row-band="middle"
          className="flex min-h-5 min-w-0 items-center gap-2"
        >
          {renderTitle()}
          {trailingTimeOrStatus ? (
            <span
              data-slot="thread-trailing-slot"
              className="ml-auto flex shrink-0 items-center transition-opacity group-hover/thread:opacity-0 group-has-[[data-slot=thread-row-actions]:focus-visible]/thread:opacity-0 group-data-[actions-open]/thread:opacity-0"
            >
              {trailingTimeOrStatus}
            </span>
          ) : null}
        </span>
        {showSecondaryLine ? (
          <span
            data-row-band="bottom"
            className="text-ink-muted flex min-h-4 min-w-0 items-center gap-2 overflow-x-clip text-xs leading-4"
          >
            {secondaryNodes.map((item) => (
              <Fragment key={item.key}>{item.node}</Fragment>
            ))}
          </span>
        ) : null}
      </span>
    )
  }

  // Full 3-band composable card variant:
  // - Top: smaller, faded, low-chroma metadata
  // - Middle: bolder, higher-contrast primary identity
  // - Bottom: icons, notifications, provider mark, and status/time
  const lines = resolveSidebarRowLines<ReactNode>(layout, {
    render: renderToken,
    createSpacer: (key) => (
      <span key={key} aria-hidden="true" className="min-w-1 flex-1" />
    ),
    topStatus: statusNode,
  })

  // If pinned and projectName wasn't rendered on the top band, ensure the pin mark still shows cleanly.
  const hasTopProject =
    Boolean(data.projectName) &&
    layout.top.some((t) => t.id === 'projectName')

  return (
    <span
      data-slot="thread-row-bands"
      data-row-variant="card"
      className="flex min-w-0 flex-1 flex-col justify-center gap-1"
    >
      {lines.map(({ line, items }) => (
        <span
          key={line}
          data-row-band={line}
          className={cn(
            'flex min-w-0 items-center gap-1.5 overflow-x-clip',
            line === 'top' &&
              'text-ink-muted/80 min-h-4 text-xs leading-4',
            line === 'middle' && 'text-ink min-h-5 text-[0.875rem] leading-5',
            line === 'bottom' &&
              'text-ink-muted min-h-4 gap-2 text-xs leading-4',
          )}
        >
          {line === 'top' && data.pinned && !hasTopProject ? (
            <PinIcon
              aria-hidden="true"
              className="size-3 shrink-0 rotate-12 opacity-80"
              strokeWidth={1.9}
            />
          ) : null}
          {items.map((item) => (
            <Fragment key={item.key}>{item.node}</Fragment>
          ))}
        </span>
      ))}
    </span>
  )
}
