// SOURCING: Adapted from pingdotgg/t3code@67a7cd86c5edba31e6d7e3507f9392999fd11d9d (MIT License,
// apps/web/src/components/ThreadHoverCard.tsx, apps/web/src/components/sidebar/SidebarThreadRow.tsx
// SidebarThreadTooltip, apps/web/src/components/ui/tooltip.tsx TooltipScrollDismissArea, and
// apps/web/src/components/ui/shared-tooltip.tsx) over Theorem's Base UI detached TooltipCreateHandle
// (@base-ui/react/tooltip). A single shared floating popup serves the entire sidebar thread list so
// rows mount zero idle portals at rest, glide smoothly across adjacent rows, link via aria-describedby
// without aria-expanded on navigation anchors, and dismiss on Escape or sidebar scroll (WCAG 1.4.13).
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip'
import { GitBranch, Laptop } from 'lucide-react'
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

/** Model names their makers do not write as a plain capitalized word. */
const OWN_CASE: Readonly<Record<string, string | undefined>> = {
  deepseek: 'DeepSeek',
  glm: 'GLM',
  minimax: 'MiniMax',
}

function capitalizeWord(word: string): string {
  if (!word) return word
  if (/^\d/.test(word)) return word
  const own = OWN_CASE[word.toLowerCase()]
  if (own) return own
  return word.slice(0, 1).toUpperCase() + word.slice(1)
}

/**
 * The model's name where space is short, beside its maker's mark: without the
 * family name Claude, or the month and day a build carries.
 */
export const shortModelLabel = (modelRef: string) =>
  formatHoverModelLabel(modelRef)
    .label.replace(/^Claude /, '')
    .replace(/ (?:0[1-9]|1[0-2])[0-3]\d$/, '')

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

        {formattedModel ? (
          <div className="flex min-w-0 items-center gap-2">
            <ModelMark
              vendor={formattedModel.vendor}
              className="size-3.5 shrink-0 opacity-85"
            />
            <span className="text-ink/80 min-w-0 truncate">
              {formattedModel.label}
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
