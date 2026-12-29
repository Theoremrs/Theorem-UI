// SOURCING: CSS Custom Highlight API (`CSS.highlights` + `Highlight`, Modern Web Guidance
// `highlight-text-ranges`) for non-mutating search highlights over Editor.js contenteditable DOM,
// page-editors (`usePageEditor`) for page reads, ./page-find for what matches and what a replace writes,
// ui/input and ui/button.
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { usePageEditor } from './page-editors'
import { domRangeInBlock, paintHighlight } from './page-text-ranges'
import {
  findMatchesInPage,
  replaceAllMatches,
  replaceOneMatch,
} from './page-find'
import type { FindOptions, PageFindMatch } from './page-find'

/** Which pane's find bar is open, and whether replace controls are shown. */
export const useFindBar = create<{
  paneId?: string
  replace: boolean
  show: (paneId: string, replace: boolean) => void
  hide: () => void
}>()((set) => ({
  paneId: undefined,
  replace: false,
  show: (paneId, replace) => set({ paneId, replace }),
  hide: () => set({ paneId: undefined, replace: false }),
}))

function clearCssHighlights() {
  paintHighlight('note-find-matches', [])
  paintHighlight('note-find-active', [])
}

function applyCssHighlights(
  holder: HTMLElement | null,
  matches: readonly PageFindMatch[],
  activeIndex: number,
) {
  if (!holder || matches.length === 0) {
    clearCssHighlights()
    return
  }
  const drawn = matches.flatMap((match, index) => {
    const blockEl = holder.querySelector<HTMLElement>(
      `.ce-block[data-id="${CSS.escape(match.blockId)}"]`,
    )
    const range = blockEl
      ? domRangeInBlock(blockEl, match.start, match.end)
      : null
    return range ? [{ range, index }] : []
  })
  paintHighlight(
    'note-find-matches',
    drawn.filter((entry) => entry.index !== activeIndex).map((entry) => entry.range),
  )
  paintHighlight(
    'note-find-active',
    drawn.filter((entry) => entry.index === activeIndex).map((entry) => entry.range),
  )
}

/** Find & Replace bar for the page editor open in `paneId`. */
export function FindBar({ paneId }: { paneId: string }) {
  const shown = useFindBar((s) => s.paneId === paneId)
  const withReplace = useFindBar((s) => s.replace)
  const editor = usePageEditor(paneId)
  const [search, setSearch] = useState('')
  const [replace, setReplace] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [regexp, setRegexp] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)

  const revision = editor?.controller.getState().revision
  const editable = editor?.controller.getState().editable ?? false

  const options = useMemo<FindOptions>(
    () => ({ caseSensitive, regexp }),
    [caseSensitive, regexp],
  )

  const matches = useMemo(
    () =>
      shown && editor && search
        ? findMatchesInPage(editor.page(), search, options)
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, editor, search, options, revision],
  )

  const clampedIndex =
    matches.length === 0 ? 0 : Math.min(activeIndex, matches.length - 1)

  useEffect(() => {
    if (!shown || !editor) {
      clearCssHighlights()
      return
    }
    applyCssHighlights(editor.controller.root, matches, clampedIndex)
    return clearCssHighlights
  }, [shown, editor, matches, clampedIndex])

  const revealMatch = (index: number) => {
    if (!editor || matches.length === 0) return
    const target = matches[index]
    if (!target) return
    editor.revealBlock?.(target.blockId)
    editor.controller.root
      ?.querySelector<HTMLElement>(
        `.ce-block[data-id="${CSS.escape(target.blockId)}"]`,
      )
      ?.scrollIntoView({ block: 'center' })
  }

  // The first match of what is typed is brought into view as it is found, not only by Enter.
  useEffect(() => {
    if (shown && search !== '') revealMatch(0)
    // Only a new search or new options bring the first match back: an edit elsewhere does not move the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, search, options])

  const go = (delta: 1 | -1) => {
    if (matches.length === 0) return
    const next = (clampedIndex + delta + matches.length) % matches.length
    setActiveIndex(next)
    revealMatch(next)
  }

  if (!shown || !editor) return null

  const close = () => {
    clearCssHighlights()
    useFindBar.getState().hide()
    editor.controller.focus(null)
  }

  return (
    <div
      role="search"
      data-note-find-bar=""
      data-editorcn-chrome=""
      className="absolute end-3 top-2 z-20 flex max-w-[calc(100%-1.5rem)] flex-col gap-1 rounded-lg border border-separator bg-popover p-1.5 shadow-lg"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-1">
        <Input
          autoFocus
          aria-label="Find"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={(event) => {
            if (
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229
            ) {
              return
            }
            if (event.key === 'Enter') {
              event.preventDefault()
              go(event.shiftKey ? -1 : 1)
            }
          }}
          className="h-7 w-44 min-w-32 flex-1"
        />
        <span
          aria-live="polite"
          className="min-w-10 px-1 text-center text-xs text-ink-muted tabular-nums"
        >
          {search
            ? matches.length > 0
              ? `${clampedIndex + 1}/${matches.length}`
              : '0'
            : ''}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label="Previous match"
          disabled={matches.length === 0}
          onClick={() => go(-1)}
        >
          <ArrowUp className="size-3.5" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label="Next match"
          disabled={matches.length === 0}
          onClick={() => go(1)}
        >
          <ArrowDown className="size-3.5" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant={caseSensitive ? 'secondary' : 'ghost'}
          size="xs"
          aria-label="Match case"
          aria-pressed={caseSensitive}
          onClick={() => {
            setCaseSensitive(!caseSensitive)
            setActiveIndex(0)
          }}
        >
          Aa
        </Button>
        <Button
          type="button"
          variant={regexp ? 'secondary' : 'ghost'}
          size="xs"
          aria-label="Regular expression"
          aria-pressed={regexp}
          onClick={() => {
            setRegexp(!regexp)
            setActiveIndex(0)
          }}
        >
          .*
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label="Close find"
          onClick={close}
        >
          <X className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
      {withReplace && editable && (
        <div className="flex flex-wrap items-center gap-1">
          <Input
            aria-label="Replace with"
            value={replace}
            onChange={(event) => setReplace(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229
              ) {
                return
              }
              if (event.key === 'Enter') {
                event.preventDefault()
                const active = matches[clampedIndex]
                if (active) replaceOneMatch(editor, active, replace, options)
              }
            }}
            className="h-7 w-44 min-w-32 flex-1"
          />
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={matches.length === 0}
            onClick={() => {
              const active = matches[clampedIndex]
              if (active) replaceOneMatch(editor, active, replace, options)
            }}
          >
            Replace
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={matches.length === 0}
            onClick={() =>
              replaceAllMatches(editor, matches, replace, options)
            }
          >
            Replace all
          </Button>
        </div>
      )}
    </div>
  )
}
