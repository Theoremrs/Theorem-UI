// SOURCING: Adapted from pingdotgg/t3code@67a7cd86c5edba31e6d7e3507f9392999fd11d9d (MIT License,
// apps/web/src/components/ThreadHoverCard.tsx, apps/web/src/components/sidebar/SidebarThreadRow.tsx
// SidebarThreadTooltip, apps/web/src/components/ui/tooltip.tsx TooltipScrollDismissArea, and
// apps/web/src/components/ui/shared-tooltip.tsx) over Theorem's Base UI detached TooltipCreateHandle
// (@base-ui/react/tooltip). A single shared floating popup serves the entire sidebar thread list so
// rows mount zero idle portals at rest, glide smoothly across adjacent rows, link via aria-describedby
// without aria-expanded on navigation anchors, and dismiss on Escape or sidebar scroll (WCAG 1.4.13).
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip'
import {
  CircleGauge,
  Gauge,
  GitBranch,
  Laptop,
  Monitor,
  Server,
  SquareTerminal,
} from 'lucide-react'
import { cloneElement, createContext, useContext, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { ModelMark } from '@/components/chat/model-mark'
import {
  Tooltip,
  TooltipCreateHandle,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/coss/tooltip'
import { Icon } from '@/components/icons'
import { appearancePair } from '@/lib/appearance-policy'
import { useProjectOutputs } from '@/lib/theorem/organization'
import { MODEL_TOKEN_CASE, vendorName } from '@/lib/theorem/thread-agent'
import { cn } from '@/lib/utils'
import { NoProjectMonogram, ProjectMonogram } from './project-monogram'
import { ThreadRunStatusBadge } from './thread-row-bands'
import type { ThreadRowStatusInfo } from './thread-row-bands'

export interface ThreadHoverCardData {
  readonly threadId: string
  readonly title: string
  readonly projectId?: string
  readonly projectTitle?: string
  readonly projectOutputCount?: number
  readonly workspaceLabel?: string
  readonly topicLabel?: string
  readonly originText?: string
  readonly modelRef?: string
  /** Authoritative catalog display name when known from `/api/chat/v1/models`. */
  readonly modelLabel?: string
  readonly effortLabel?: string
  readonly contextLabel?: string
  readonly programLabel?: string
  readonly machineLabel?: string
  readonly machineKind?: 'local' | 'hosted'
  readonly status?: ThreadRowStatusInfo | null
  readonly statusDetail?: string
  readonly summaryText?: string
}

const HOVER_OUTPUT_MARK = {
  app: Icon.Apps,
  artifact: Icon.Artifact,
  upload: Icon.Attachment,
  review: Icon.Approval,
} as const

function capitalizeWord(word: string): string {
  if (!word) return word
  if (/^\d/.test(word)) return word
  const own = MODEL_TOKEN_CASE[word.toLowerCase()]
  if (own) return own
  return word.slice(0, 1).toUpperCase() + word.slice(1)
}

/**
 * Strips a redundant leading maker/family prefix when a vendor mark already stands
 * beside the model name, plus any trailing build date stamp (`MMDD` or `YYYYMMDD`).
 */
export function shortCatalogModelLabel(
  modelRef: string,
  catalogName?: string,
): string {
  const formatted = formatHoverModelLabel(modelRef)
  const explicit =
    typeof catalogName === 'string' ? catalogName.trim() : ''
  let label = (explicit || formatted.label).replace(
    /[ -](?:\d{8}|(?:0[1-9]|1[0-2])[0-3]\d)$/,
    '',
  )
  // Strip an explicit OpenRouter-style `"Vendor: "` prefix.
  const maker = formatted.vendor ? vendorName(formatted.vendor) : ''
  if (maker) {
    const escaped = maker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    label = label.replace(new RegExp(`^${escaped}:\\s*`, 'i'), '')
  }
  // If a vendor's flagship family prefix precedes a named sub-family (e.g. "Claude Opus 4.6"),
  // omit the redundant umbrella prefix beside the vendor mark.
  const firstSlash = modelRef.indexOf('/')
  const slug = firstSlash >= 0 ? modelRef.slice(firstSlash + 1) : modelRef
  const slugParts = slug.split(/[-_]/).filter(Boolean)
  if (
    slugParts.length >= 3 &&
    /^[a-z]+$/i.test(slugParts[0]!) &&
    /^[a-z]+$/i.test(slugParts[1]!) &&
    slugParts[0]!.toLowerCase() !== formatted.vendor.toLowerCase()
  ) {
    const umbrella = slugParts[0]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const stripped = label.replace(new RegExp(`^${umbrella}\\s+`, 'i'), '')
    if (stripped.length > 0 && stripped !== label) label = stripped
  }
  return label.trim()
}

/** Single-argument wrapper safe to pass directly to `Array.prototype.map`. */
export const shortModelLabel = (modelRef: string): string =>
  shortCatalogModelLabel(modelRef)

/**
 * Formats a provider/model reference (e.g. `anthropic/claude-sonnet-4-5`,
 * `google/gemini-2.5-pro`, `openai/gpt-5`) into its vendor key and concise
 * human-readable display label for the hover details popup.
 */
export function formatHoverModelLabel(modelRef: string): {
  readonly vendor: string
  readonly label: string
} {
  const trimmed = modelRef.trim()
  const slashIndex = trimmed.indexOf('/')
  const vendor =
    slashIndex >= 0 ? trimmed.slice(0, slashIndex).trim() : trimmed
  const slug =
    slashIndex >= 0 ? trimmed.slice(slashIndex + 1).trim() : trimmed

  const claudeMatch =
    /^claude-([a-z]+)-(\d+)-(\d+)(?:-\d{8})?$/i.exec(slug) ??
    /^claude-(\d+)-(\d+)-([a-z]+)(?:-\d{8})?$/i.exec(slug)
  if (claudeMatch) {
    const [, first, second, third] = claudeMatch
    if (first && second && third) {
      const isFamilyFirst = /^[a-z]+$/i.test(first)
      const family = capitalizeWord(
        (isFamilyFirst ? first : third).toLowerCase(),
      )
      const major = isFamilyFirst ? second : first
      const minor = isFamilyFirst ? third : second
      return { vendor, label: `Claude ${family} ${major}.${minor}` }
    }
  }

  const gptMatch = /^gpt-(.+)$/i.exec(slug)
  if (gptMatch?.[1]) {
    return { vendor, label: `GPT-${gptMatch[1]}` }
  }

  if (/^o\d(?:-|$)/i.test(slug)) {
    return { vendor, label: slug }
  }

  const parts = slug
    .replace(/-\d{8}$/, '')
    .split('-')
    .filter(Boolean)
    .map((part) => capitalizeWord(part))

  return {
    vendor,
    label: parts.length > 0 ? parts.join(' ') : trimmed,
  }
}

type ThreadHoverHandle = ReturnType<
  typeof TooltipCreateHandle<ThreadHoverCardData>
>

const ThreadHoverContext = createContext<ThreadHoverHandle | null>(null)

function ThreadHoverOutputsFooter({
  projectId,
  projectOutputCount = 0,
  threadId,
  summaryText,
}: {
  readonly projectId?: string
  readonly projectOutputCount?: number
  readonly threadId: string
  readonly summaryText?: string
}) {
  const shouldReadOutputs = Boolean(projectId && projectOutputCount > 0)
  const outputs = useProjectOutputs(shouldReadOutputs ? projectId : undefined)
  const threadOutputs =
    outputs.data?.items.filter((item) => item.threadId === threadId) ?? []

  if (!summaryText && threadOutputs.length === 0) return null

  return (
    <div
      data-slot="thread-hover-footer"
      className="border-separator/60 text-ink-muted mt-2 flex flex-col gap-1.5 border-t pt-2 text-xs"
    >
      {summaryText ? (
        <p className="text-ink-muted line-clamp-2 leading-relaxed">
          {summaryText}
        </p>
      ) : null}
      {threadOutputs.slice(0, 4).map((output) => {
        const Mark = HOVER_OUTPUT_MARK[output.kind]
        return (
          <div
            key={output.outputId}
            data-slot="thread-hover-output"
            className="flex min-w-0 items-center gap-2"
          >
            <Mark aria-hidden className="text-teal-ink size-3.5 shrink-0" />
            <span className="text-ink-muted shrink-0 tabular-nums">
              v{output.revisionCount}
            </span>
            <span className="text-ink/85 min-w-0 flex-1 truncate">
              {output.title}
            </span>
          </div>
        )
      })}
    </div>
  )
}

export function ThreadHoverCardContent({
  data,
}: {
  readonly data: ThreadHoverCardData
}) {
  const topicAndOrigin = [data.topicLabel, data.originText]
    .filter(Boolean)
    .join(' · ')
  const formattedModel = data.modelRef
    ? formatHoverModelLabel(data.modelRef)
    : null
  const displayModelLabel = data.modelLabel ?? formattedModel?.label
  const MachineIcon = data.machineKind === 'hosted' ? Server : Monitor

  return (
    <div className="flex max-w-80 min-w-0 flex-col">
      <div
        data-slot="thread-hover-title"
        className="text-ink min-w-0 text-[0.8125rem] leading-snug font-semibold break-words"
      >
        {data.title}
      </div>

      <div className="text-ink-muted mt-2 grid gap-1.5 ps-0.5 text-xs leading-4">
        <div className="flex min-w-0 items-center gap-2">
          {data.projectTitle ? (
            <ProjectMonogram
              name={data.projectTitle}
              className="size-3.5 shrink-0"
            />
          ) : (
            <NoProjectMonogram className="size-3.5 shrink-0" />
          )}
          <span className="text-ink/85 min-w-0 truncate">
            {data.projectTitle ?? 'No project'}
          </span>
        </div>

        {data.workspaceLabel ? (
          <div className="flex min-w-0 items-center gap-2">
            <Laptop
              aria-hidden="true"
              className="text-ink-muted size-3.5 shrink-0"
              strokeWidth={1.85}
            />
            <span className="text-ink/80 min-w-0 truncate">
              {data.workspaceLabel}
            </span>
          </div>
        ) : null}

        {topicAndOrigin ? (
          <div className="flex min-w-0 items-center gap-2">
            <GitBranch
              aria-hidden="true"
              className="text-ink-muted size-3.5 shrink-0"
              strokeWidth={1.85}
            />
            <span className="text-ink/80 min-w-0 truncate">
              {topicAndOrigin}
            </span>
          </div>
        ) : null}

        {formattedModel && displayModelLabel ? (
          <div className="flex min-w-0 items-center gap-2">
            <ModelMark
              vendor={formattedModel.vendor}
              className="size-3.5 shrink-0 opacity-85"
            />
            <span className="text-ink/80 min-w-0 truncate">
              {displayModelLabel}
            </span>
          </div>
        ) : null}

        {data.effortLabel ? (
          <div className="flex min-w-0 items-center gap-2">
            <Gauge
              aria-hidden="true"
              className="text-ink-muted size-3.5 shrink-0"
              strokeWidth={1.85}
            />
            <span className="text-ink/80 min-w-0 truncate">
              Effort · {data.effortLabel}
            </span>
          </div>
        ) : null}

        {data.contextLabel ? (
          <div className="flex min-w-0 items-center gap-2">
            <CircleGauge
              aria-hidden="true"
              className="text-ink-muted size-3.5 shrink-0"
              strokeWidth={1.85}
            />
            <span className="text-ink/80 min-w-0 truncate tabular-nums">
              Context · {data.contextLabel}
            </span>
          </div>
        ) : null}

        {data.programLabel ? (
          <div className="flex min-w-0 items-center gap-2">
            <SquareTerminal
              aria-hidden="true"
              className="text-ink-muted size-3.5 shrink-0"
              strokeWidth={1.85}
            />
            <span className="text-ink/80 min-w-0 truncate">
              {data.programLabel}
            </span>
          </div>
        ) : null}

        {data.machineLabel ? (
          <div className="flex min-w-0 items-center gap-2">
            <MachineIcon
              aria-hidden="true"
              className="text-ink-muted size-3.5 shrink-0"
              strokeWidth={1.85}
            />
            <span className="text-ink/80 min-w-0 truncate">
              {data.machineLabel}
            </span>
          </div>
        ) : null}

        {data.status ? (
          <div className="flex min-w-0 items-center gap-2">
            <ThreadRunStatusBadge
              status={{
                kind: data.status.kind,
                label: data.statusDetail ?? data.status.label,
              }}
            />
          </div>
        ) : null}
      </div>

      <ThreadHoverOutputsFooter
        projectId={data.projectId}
        projectOutputCount={data.projectOutputCount}
        threadId={data.threadId}
        summaryText={data.summaryText}
      />
    </div>
  )
}

export function SharedThreadHoverProvider({
  children,
  openDelay = 420,
  closeDelay = 90,
}: {
  readonly children: ReactNode | ((dismissOnScroll: () => void) => ReactNode)
  readonly openDelay?: number
  readonly closeDelay?: number
}) {
  const [handle] = useState(() => TooltipCreateHandle<ThreadHoverCardData>())
  const dismissOnScroll = () => {
    handle.close()
  }

  return (
    <TooltipProvider delay={openDelay} closeDelay={closeDelay} timeout={400}>
      <ThreadHoverContext.Provider value={handle}>
        {typeof children === 'function' ? children(dismissOnScroll) : children}
        <Tooltip handle={handle}>
          {({ payload }) => (
            <TooltipPrimitive.Portal>
              <TooltipPrimitive.Positioner
                side="right"
                align="start"
                sideOffset={8}
                collisionPadding={8}
                data-slot="thread-hover-positioner"
                className="z-50 max-w-(--available-width) transition-[top,left,right,bottom,transform] duration-150 ease-out motion-reduce:transition-none data-instant:transition-none"
              >
                <TooltipPrimitive.Popup
                  data-slot="thread-hover-card"
                  data-appearance-part="tooltip"
                  data-appearance-radius-role="field"
                  data-appearance-recipe="metadata"
                  data-surface-role="popover"
                  {...appearancePair('primary', 'popover')}
                  className={cn(
                    'border-separator/80 bg-popover/95 text-popover-foreground relative flex w-max max-w-80 min-w-56 origin-(--transform-origin) flex-col rounded-lg border px-3.5 py-2.5 text-left text-xs whitespace-normal shadow-xl shadow-black/20 backdrop-blur-md transition-[scale,opacity] duration-150 motion-reduce:transition-none data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 data-instant:duration-0 dark:shadow-black/45',
                  )}
                >
                  {payload ? <ThreadHoverCardContent data={payload} /> : null}
                </TooltipPrimitive.Popup>
              </TooltipPrimitive.Positioner>
            </TooltipPrimitive.Portal>
          )}
        </Tooltip>
      </ThreadHoverContext.Provider>
    </TooltipProvider>
  )
}

/**
 * Wraps a sidebar row link in the shared detached hover card trigger when inside
 * `SharedThreadHoverProvider`; renders the element untouched if no provider is mounted.
 */
export function ThreadHoverCardTrigger({
  payload,
  render,
  children,
  disabled = false,
  openDelay = 420,
  closeDelay = 90,
}: {
  readonly payload: ThreadHoverCardData
  readonly render: ReactElement<Record<string, unknown>>
  readonly children?: ReactNode
  readonly disabled?: boolean
  readonly openDelay?: number
  readonly closeDelay?: number
}) {
  const handle = useContext(ThreadHoverContext)
  if (!handle) {
    return children !== undefined
      ? cloneElement(render, undefined, children)
      : render
  }
  return (
    <TooltipTrigger
      handle={handle}
      payload={payload}
      disabled={disabled}
      delay={openDelay}
      closeDelay={closeDelay}
      render={render}
    >
      {children}
    </TooltipTrigger>
  )
}
