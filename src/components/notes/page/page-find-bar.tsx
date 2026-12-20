// SOURCING: CSS Custom Highlight API (`CSS.highlights` + `Highlight`, Modern Web Guidance
// `highlight-text-ranges`) for non-mutating search highlights over Editor.js contenteditable DOM,
// page-editors (`usePageEditor`) for page reads and undoable batch replaces, ui/input and ui/button.
import { blockView, outline } from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { usePageEditor } from './page-editors'
import type { PageEditor } from './page-editors'

export interface FindOptions {
  readonly caseSensitive: boolean
  readonly regexp: boolean
}

export interface PageFindMatch {
  readonly blockId: string
  readonly start: number
  readonly end: number
  readonly text: string
}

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

export function buildFindRegex(
  search: string,
  options: FindOptions,
): RegExp | null {
  if (!search) return null
  const pattern = options.regexp
    ? search
    : search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const flags = options.caseSensitive ? 'g' : 'gi'
  try {
    return new RegExp(pattern, flags)
  } catch {
    return null
  }
}

/** Finds every match across all visible text-bearing blocks of `page` in reading order. */
export function findMatchesInPage(
  page: PageDocument,
  search: string,
  options: FindOptions,
): PageFindMatch[] {
  const regex = buildFindRegex(search, options)
  if (!regex) return []
  const matches: PageFindMatch[] = []
  for (const [blockId] of outline(page).ordered) {
    const view = blockView(page, blockId)
    if (!view.text) continue
    regex.lastIndex = 0
    for (;;) {
      const hit = regex.exec(view.text)
      if (!hit) break
      if (hit[0].length === 0) {
        regex.lastIndex += 1
        if (regex.lastIndex > view.text.length) break
        continue
      }
      matches.push({
        blockId,
        start: hit.index,
        end: hit.index + hit[0].length,
        text: hit[0],
      })
    }
  }
  return matches
}

function replacementFor(
  matchedText: string,
  search: string,
  replaceWith: string,
  options: FindOptions,
): string {
  if (!options.regexp) return replaceWith
  const single = buildFindRegex(search, options)
  if (!single) return replaceWith
  const nonGlobal = new RegExp(
    single.source,
    options.caseSensitive ? '' : 'i',
  )
  return matchedText.replace(nonGlobal, replaceWith)
}

/** Replaces a single match as one undo step on `editor`. */
export function replaceOneMatch(
  editor: PageEditor,
  match: PageFindMatch,
  search: string,
  replaceWith: string,
  options: FindOptions,
): void {
  editor.edit('replace', (session) => {
    const current = blockView(session.doc, match.blockId).text
    const slice = current.slice(match.start, match.end)
    if (slice !== match.text) return
    const next = replacementFor(slice, search, replaceWith, options)
    session.deleteText(match.blockId, match.start, match.end - match.start)
    if (next.length > 0) session.insertText(match.blockId, match.start, next)
  })
}

/** Replaces every match across the page in one atomic undo batch. */
export function replaceAllMatches(
  editor: PageEditor,
  matches: readonly PageFindMatch[],
  search: string,
  replaceWith: string,
  options: FindOptions,
): number {
  if (matches.length === 0) return 0
  const byBlock = new Map<string, PageFindMatch[]>()
  for (const match of matches) {
    const group = byBlock.get(match.blockId) ?? []
    group.push(match)
    byBlock.set(match.blockId, group)
  }
  let replaced = 0
  editor.edit('replace all', (session) => {
    for (const [blockId, group] of byBlock) {
      const sorted = [...group].sort((a, b) => b.start - a.start)
      for (const match of sorted) {
        const current = blockView(session.doc, blockId).text
        const slice = current.slice(match.start, match.end)
        if (slice !== match.text) continue
        const next = replacementFor(slice, search, replaceWith, options)
        session.deleteText(blockId, match.start, match.end - match.start)
        if (next.length > 0) session.insertText(blockId, match.start, next)
        replaced += 1
      }
    }
  })
  return replaced
}

function clearCssHighlights() {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return
  const registry = (
    CSS as unknown as { highlights: { delete: (k: string) => void } }
  ).highlights
  registry.delete('note-find-matches')
  registry.delete('note-find-active')
}

function buildDomRangeInBlock(
  blockEl: HTMLElement,
  startOffset: number,
  endOffset: number,
): Range | null {
  const input =
    blockEl.querySelector<HTMLElement>(
      '[contenteditable]:not([data-page-aside], [data-page-aside] *)',
    ) ?? blockEl
  // Map canonical block text offsets (which include `\n` between `<li>` items and `<br>`) to DOM text nodes.
  const segments: Array<{ node: Text; from: number; to: number }> = []
  let pos = 0

  const listItems = input.querySelectorAll(':scope > li')
  const walkContainer = (root: Node) => {
    const walk = (node: Node) => {
      if (node.nodeType === 3) {
        const t = node as Text
        const len = t.data.length
        if (len > 0) {
          segments.push({ node: t, from: pos, to: pos + len })
          pos += len
        }
        return
      }
      if (node.nodeType !== 1) return
      const el = node as HTMLElement
      if (
        el.getAttribute('contenteditable') === 'false' ||
        el.hasAttribute('data-page-aside')
      )
        return
      if (el.tagName === 'BR') {
        if (el.nextSibling !== null || el.parentNode !== root) pos += 1
        return
      }
      el.childNodes.forEach(walk)
    }
    root.childNodes.forEach(walk)
  }

  if (listItems.length > 0) {
    listItems.forEach((li, index) => {
      if (index > 0) pos += 1
      walkContainer(li)
    })
  } else {
    walkContainer(input)
  }

  const startSeg = segments.find(
    (s) => startOffset >= s.from && startOffset <= s.to,
  )
  const endSeg = segments.find((s) => endOffset >= s.from && endOffset <= s.to)
  if (!startSeg || !endSeg) return null

  const range = document.createRange()
  range.setStart(startSeg.node, startOffset - startSeg.from)
  range.setEnd(endSeg.node, endOffset - endSeg.from)
  return range
}

function applyCssHighlights(
  holder: HTMLElement | null,
  matches: readonly PageFindMatch[],
  activeIndex: number,
) {
  if (
    typeof CSS === 'undefined' ||
    !('highlights' in CSS) ||
    typeof globalThis.Highlight === 'undefined'
  ) {
    return
  }
  const registry = (
    CSS as unknown as {
      highlights: {
        set: (k: string, h: unknown) => void
        delete: (k: string) => void
      }
    }
  ).highlights
  if (!holder || matches.length === 0) {
    clearCssHighlights()
    return
  }

  const allRanges: Range[] = []
  let activeRange: Range | null = null
  matches.forEach((match, index) => {
    const blockEl = holder.querySelector<HTMLElement>(
      `.ce-block[data-id="${CSS.escape(match.blockId)}"]`,
    )
    if (!blockEl) return
    const range = buildDomRangeInBlock(blockEl, match.start, match.end)
    if (!range) return
    if (index === activeIndex) activeRange = range
    else allRanges.push(range)
  })

  if (allRanges.length > 0) {
    registry.set('note-find-matches', new globalThis.Highlight(...allRanges))
  } else {
    registry.delete('note-find-matches')
  }
  if (activeRange) {
    registry.set('note-find-active', new globalThis.Highlight(activeRange))
  } else {
    registry.delete('note-find-active')
  }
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
    setActiveIndex(0)
  }, [search, caseSensitive, regexp])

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
      className="absolute end-3 top-12 z-20 flex flex-col gap-1 rounded-lg border border-separator bg-popover p-1.5 shadow-lg"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
      }}
    >
      <div className="flex items-center gap-1">
        <Input
          autoFocus
          aria-label="Find"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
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
          className="h-7 w-44"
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
          onClick={() => setCaseSensitive(!caseSensitive)}
        >
          Aa
        </Button>
        <Button
          type="button"
          variant={regexp ? 'secondary' : 'ghost'}
          size="xs"
          aria-label="Regular expression"
          aria-pressed={regexp}
          onClick={() => setRegexp(!regexp)}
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
        <div className="flex items-center gap-1">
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
                if (active) replaceOneMatch(editor, active, search, replace, options)
              }
            }}
            className="h-7 w-44"
          />
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={matches.length === 0}
            onClick={() => {
              const active = matches[clampedIndex]
              if (active) replaceOneMatch(editor, active, search, replace, options)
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
              replaceAllMatches(editor, matches, search, replace, options)
            }
          >
            Replace all
          </Button>
        </div>
      )}
    </div>
  )
}
