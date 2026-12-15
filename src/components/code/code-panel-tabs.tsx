// SOURCING: translated from pingdotgg/t3code@faa1e25734893046e25bd2838e74dbc9857e4075
// apps/web/src/components/RightPanelTabs.tsx and rightPanelStore.ts (MIT License,
// Copyright (c) 2026 T3 Tools Inc.; see docs/plans/theorem-code-1.0/LICENSE-T3CODE
// and LEDGER.md row C05). Re-expressed with Theorem tokens and Modern Web Guidance
// accessible tablist, roving keyboard navigation, non-color selected underline, and
// single-line overflow preservation (CODE-08, CODE-09, AC-03, AC-12).
import {
  Columns2,
  FileDiff,
  TerminalSquare,
  X,
} from 'lucide-react'
import { useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'

export type CodeTabId = 'review' | 'editor'
export type CodeLayoutMode = 'tabbed' | 'split'

export interface CodeTabDescriptor {
  readonly id: CodeTabId
  readonly label: string
  readonly badge?: string | number
  readonly dirty?: boolean
  readonly readOnly?: boolean
  readonly subtitle?: string
}

export function CodePanelTabs({
  tabs,
  activeTab,
  layoutMode,
  canSplit,
  onSelectTab,
  onToggleSplit,
  onDismissTab,
  trailing,
}: {
  tabs: readonly CodeTabDescriptor[]
  activeTab: CodeTabId
  layoutMode: CodeLayoutMode
  canSplit: boolean
  onSelectTab: (id: CodeTabId) => void
  onToggleSplit: () => void
  onDismissTab?: (id: CodeTabId) => void
  trailing?: React.ReactNode
}) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = tabs.findIndex((tab) => tab.id === activeTab)
    if (currentIndex < 0 || tabs.length === 0) return
    let nextIndex = -1
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % tabs.length
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = tabs.length - 1
    }
    if (nextIndex < 0) return
    event.preventDefault()
    const nextTab = tabs[nextIndex]
    if (!nextTab) return
    onSelectTab(nextTab.id)
    tabRefs.current[nextIndex]?.focus()
  }

  return (
    <div
      data-slot="code-panel-tabs"
      className="flex h-9 shrink-0 items-center gap-1 border-b border-separator bg-sheet px-2"
    >
      <div
        role="tablist"
        aria-label="Code workspace views"
        onKeyDown={onKeyDown}
        className="flex min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto [scrollbar-width:none]"
      >
        {tabs.map((tab, index) => {
          const selected = tab.id === activeTab
          const Icon = tab.id === 'review' ? FileDiff : TerminalSquare
          return (
            <div key={tab.id} className="flex shrink-0 items-stretch">
              <button
                ref={(node) => {
                  tabRefs.current[index] = node
                }}
                type="button"
                role="tab"
                id={`code-tab-${tab.id}`}
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => onSelectTab(tab.id)}
                className={cn(
                  'relative flex h-9 min-w-0 max-w-52 items-center gap-1.5 rounded-t-md px-2.5 text-xs outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                  selected
                    ? 'text-ink after:pointer-events-none after:absolute after:inset-x-1 after:bottom-0 after:border-b-2 after:border-focus'
                    : 'text-ink-muted',
                )}
              >
                <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate">{tab.label}</span>
                {tab.dirty && (
                  <span
                    aria-label="Unsaved changes"
                    className="size-1.5 shrink-0 rounded-full bg-attention"
                  />
                )}
                {tab.readOnly && (
                  <span className="shrink-0 rounded border border-separator px-1 text-[10px] text-ink-faint">
                    RO
                  </span>
                )}
                {tab.badge !== undefined && tab.badge !== 0 && (
                  <span className="shrink-0 rounded-full bg-raised px-1.5 py-px font-mono text-[10px] text-ink-muted tabular-nums">
                    {tab.badge}
                  </span>
                )}
              </button>
              {onDismissTab && tab.readOnly && (
                <button
                  type="button"
                  aria-label={`Close ${tab.label} view`}
                  onClick={() => onDismissTab(tab.id)}
                  className="my-auto flex size-5 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                >
                  <X aria-hidden="true" className="size-3" />
                </button>
              )}
            </div>
          )
        })}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {canSplit && (
          <button
            type="button"
            aria-pressed={layoutMode === 'split'}
            aria-label={
              layoutMode === 'split'
                ? 'Switch to tabbed view'
                : 'Show review beside editor'
            }
            title={
              layoutMode === 'split'
                ? 'Switch to tabbed view'
                : 'Show review beside editor'
            }
            onClick={onToggleSplit}
            className={cn(
              'flex h-6 items-center gap-1 rounded-md px-2 text-xs text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-focus',
              layoutMode === 'split' && 'bg-selected text-ink',
            )}
          >
            <Columns2 aria-hidden="true" className="size-3.5" />
            <span className="hidden md:inline">Split</span>
          </button>
        )}
        {trailing}
      </div>
    </div>
  )
}

export function CodeTerminalBadge({
  open,
  onClick,
}: {
  open: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={open}
      aria-label={open ? 'Hide terminal' : 'Show terminal'}
      title={open ? 'Hide terminal (ctrl+`)' : 'Show terminal (ctrl+`)'}
      onClick={onClick}
      className={cn(
        'flex h-6 items-center gap-1 rounded-md px-2 text-xs text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-focus',
        open && 'bg-selected text-ink',
      )}
    >
      <TerminalSquare aria-hidden="true" className="size-3.5" />
      <span className="hidden lg:inline">Terminal</span>
    </button>
  )
}
