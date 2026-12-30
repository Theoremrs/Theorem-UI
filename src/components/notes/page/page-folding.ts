// SOURCING: zustand (folded heading IDs per pane + document), page-headings (`headingsOf`, `headingAbove`,
// `sectionOf`), and HTML `hidden="until-found"` + `beforematch` (Modern Web Guidance `search-hidden-content`)
// so folded sections remain discoverable by native browser Find and auto-expand with synchronized ARIA state.
import { blockView } from '@theorem/automerge-editorjs'
import type { PageBinding, PageDocument } from '@theorem/automerge-editorjs'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { create } from 'zustand'
import type { EditorJsController } from 'editorjs-cn/controller'
import { foldsOfPane, keepFolds } from '../commands/pane-view-state'
import { buttonVariants } from '@/components/ui/button'
import { useBlockDecorations } from './page-decorations'
import { useFootnoteJumps } from './page-footnotes'
import { headingAbove, headingsOf, sectionOf } from './page-headings'

const EMPTY_SET: ReadonlySet<string> = new Set()

export const foldScopeKey = (scope: string, documentId: string) =>
  `${scope}::${documentId}`

export const usePageFolds = create<{
  folds: Readonly<Record<string, ReadonlySet<string>>>
  toggle: (key: string, headingId: string) => void
  setFolded: (key: string, headingId: string, folded: boolean) => void
  unfoldMany: (key: string, headingIds: readonly string[]) => void
  /** Sets the folded headings of `key` as a whole, as a pane's remembered folds are restored. */
  restore: (key: string, headingIds: readonly string[]) => void
}>()((set) => ({
  folds: {},
  toggle: (key, headingId) =>
    set((state) => {
      const next = new Set(state.folds[key] ?? EMPTY_SET)
      if (!next.delete(headingId)) next.add(headingId)
      return { folds: { ...state.folds, [key]: next } }
    }),
  setFolded: (key, headingId, folded) =>
    set((state) => {
      const current = state.folds[key] ?? EMPTY_SET
      if (current.has(headingId) === folded) return state
      const next = new Set(current)
      if (folded) next.add(headingId)
      else next.delete(headingId)
      return { folds: { ...state.folds, [key]: next } }
    }),
  restore: (key, headingIds) =>
    set((state) => ({
      folds: { ...state.folds, [key]: new Set(headingIds) },
    })),
  unfoldMany: (key, headingIds) =>
    set((state) => {
      const current = state.folds[key]
      if (!current || headingIds.every((id) => !current.has(id))) return state
      const next = new Set(current)
      for (const id of headingIds) next.delete(id)
      return { folds: { ...state.folds, [key]: next } }
    }),
}))

/** Computes the set of block IDs hidden by currently folded headings in `page`. */
export function hiddenSectionBlocks(
  page: PageDocument,
  foldedHeadings: ReadonlySet<string>,
): Set<string> {
  const hidden = new Set<string>()
  if (foldedHeadings.size === 0) return hidden
  for (const heading of headingsOf(page)) {
    if (!foldedHeadings.has(heading.id)) continue
    for (const id of sectionOf(page, heading).slice(1)) {
      hidden.add(id)
    }
  }
  return hidden
}

/** Returns all folded heading IDs whose section contains `blockId`. */
export function foldedHeadingsContaining(
  page: PageDocument,
  foldedHeadings: ReadonlySet<string>,
  blockId: string,
): string[] {
  if (foldedHeadings.size === 0) return []
  const enclosing: string[] = []
  for (const heading of headingsOf(page)) {
    if (!foldedHeadings.has(heading.id)) continue
    const body = sectionOf(page, heading).slice(1)
    if (body.includes(blockId)) enclosing.push(heading.id)
  }
  return enclosing
}

/** Walks up `parent` pointers of `blockId` and opens any ancestor `toggle` blocks on `binding`. */
export function openAncestorToggles(
  page: PageDocument,
  binding: PageBinding | null,
  blockId: string,
): void {
  if (!binding) return
  const togglesToOpen: string[] = []
  let cursor: string | null = blockId
  let hops = 0
  const max = Object.keys(page.blocks).length + 1
  while (cursor !== null && hops < max) {
    hops += 1
    const view: ReturnType<typeof blockView> | null = page.blocks[cursor]
      ? blockView(page, cursor)
      : null
    if (!view) break
    if (cursor !== blockId && view.kind === 'toggle') {
      togglesToOpen.unshift(cursor)
    }
    cursor = view.parent
  }
  for (const toggleId of togglesToOpen) {
    binding.setOpen(toggleId, true)
  }
}

export function usePageHeadingFolds({
  documentId,
  holderRef,
  bindingRef,
  controller,
  page,
}: {
  documentId: string
  holderRef: RefObject<HTMLDivElement | null>
  bindingRef: RefObject<PageBinding | null>
  controller: EditorJsController | undefined
  page: () => PageDocument | null
}) {
  const [scope, setScope] = useState('default')
  useEffect(() => {
    const pane =
      holderRef.current?.closest<HTMLElement>('[data-note-pane]')?.dataset
        .notePane ?? 'default'
    setScope(pane)
  }, [holderRef, controller])

  const key = foldScopeKey(scope, documentId)
  const folded = usePageFolds((state) => state.folds[key] ?? EMPTY_SET)

  // The pane remembers its folds with its layout: restored when the note first shows in it, kept as they change.
  const restoredFor = useRef<string | null>(null)
  useEffect(() => {
    if (scope === 'default') return
    if (restoredFor.current !== key) {
      restoredFor.current = key
      const saved = foldsOfPane(scope)
      if (saved?.document === documentId && saved.headings.length > 0 && folded.size === 0) {
        usePageFolds.getState().restore(key, saved.headings)
        return
      }
    }
    keepFolds(scope, { document: documentId, headings: [...folded] })
  }, [documentId, folded, key, scope])

  const revealBlock = useCallback(
    (blockId: string) => {
      const doc = page()
      if (!doc) return
      const currentFolded = usePageFolds.getState().folds[key] ?? EMPTY_SET
      const enclosing = foldedHeadingsContaining(doc, currentFolded, blockId)
      if (enclosing.length > 0) {
        usePageFolds.getState().unfoldMany(key, enclosing)
      }
      openAncestorToggles(doc, bindingRef.current, blockId)
    },
    [bindingRef, key, page],
  )

  useFootnoteJumps({ holderRef, controller, page, reveal: revealBlock })

  const toggleFoldAtCursor = useCallback((): boolean => {
    const doc = page()
    if (!doc || !controller) return false
    const focusedId = controller.getState().focusedBlockId
    if (focusedId && doc.blocks[focusedId]) {
      const focusedView = blockView(doc, focusedId)
      if (focusedView.kind === 'toggle' && bindingRef.current) {
        // Flip the toggle block itself.
        const isCurrentlyOpen =
          holderRef.current
            ?.querySelector(
              `.ce-block[data-id="${CSS.escape(focusedId)}"] [aria-expanded]`,
            )
            ?.getAttribute('aria-expanded') === 'true'
        bindingRef.current.setOpen(focusedId, !isCurrentlyOpen)
        return true
      }
    }
    const heading = headingAbove(doc, focusedId)
    if (!heading) return false
    usePageFolds.getState().toggle(key, heading.id)
    return true
  }, [bindingRef, controller, holderRef, key, page])

  // Sync disclosure buttons on headings and `hidden="until-found"` on folded section blocks.
  const drawFolds = useCallback(() => {
    const holder = holderRef.current
    const doc = page()
    if (!holder || !doc) return

    const headings = headingsOf(doc)
    const headingIds = new Set(headings.map((h) => h.id))
    const hidden = hiddenSectionBlocks(doc, folded)

    // Remove stale fold buttons from blocks that are no longer headings.
    for (const stale of Array.from(
      holder.querySelectorAll<HTMLElement>('button.note-fold-chevron'),
    )) {
      const ownerId = stale.dataset.noteFold
      if (!ownerId || !headingIds.has(ownerId)) stale.remove()
    }

    for (const heading of headings) {
      const blockEl = holder.querySelector<HTMLElement>(
        `.ce-block[data-id="${CSS.escape(heading.id)}"]`,
      )
      if (!blockEl) continue
      const contentEl =
        blockEl.querySelector<HTMLElement>('.ce-block__content') ?? blockEl
      const isFolded = folded.has(heading.id)
      blockEl.classList.toggle('note-folded', isFolded)
      blockEl.classList.toggle('note-foldable', !isFolded)

      let btn = contentEl.querySelector<HTMLButtonElement>(
        `button.note-fold-chevron[data-note-fold="${CSS.escape(heading.id)}"]`,
      )
      if (!btn) {
        btn = document.createElement('button')
        btn.type = 'button'
        btn.dataset.pageAside = ''
        btn.className = buttonVariants({ variant: 'ghost', size: 'icon-xs', className: 'note-fold-chevron' })
        btn.dataset.noteFold = heading.id
        contentEl.prepend(btn)
      }
      btn.setAttribute('aria-expanded', String(!isFolded))
      btn.setAttribute(
        'aria-label',
        isFolded ? 'Unfold section' : 'Fold section',
      )
      btn.textContent = isFolded ? '▸' : '▾'
    }

    for (const blockEl of Array.from(
      holder.querySelectorAll<HTMLElement>('.ce-block[data-id]'),
    )) {
      const id = blockEl.dataset.id
      if (!id) continue
      if (hidden.has(id)) {
        blockEl.setAttribute('hidden', 'until-found')
        blockEl.dataset.foldHidden = 'true'
      } else if (blockEl.dataset.foldHidden === 'true') {
        blockEl.removeAttribute('hidden')
        delete blockEl.dataset.foldHidden
      }
    }
  }, [folded, holderRef, page])
  useBlockDecorations(holderRef, drawFolds)

  // Delegate clicks on `.note-fold-chevron` and sync state on native browser Find `beforematch`.
  useEffect(() => {
    const holder = holderRef.current
    if (!holder) return

    const onClick = (event: MouseEvent) => {
      const btn = (event.target as Element | null)?.closest<HTMLElement>(
        'button.note-fold-chevron[data-note-fold]',
      )
      const headingId = btn?.dataset.noteFold
      if (!headingId) return
      event.preventDefault()
      event.stopPropagation()
      usePageFolds.getState().toggle(key, headingId)
    }

    const onBeforeMatch = (event: Event) => {
      const matchedBlock = (
        event.target as Element | null
      )?.closest<HTMLElement>('.ce-block[data-id]')
      const blockId = matchedBlock?.dataset.id
      const doc = page()
      if (!blockId || !doc) return
      const currentFolded = usePageFolds.getState().folds[key] ?? EMPTY_SET
      const enclosing = foldedHeadingsContaining(doc, currentFolded, blockId)
      if (enclosing.length > 0) {
        usePageFolds.getState().unfoldMany(key, enclosing)
      }
    }

    holder.addEventListener('click', onClick)
    holder.addEventListener('beforematch', onBeforeMatch)
    return () => {
      holder.removeEventListener('click', onClick)
      holder.removeEventListener('beforematch', onBeforeMatch)
    }
  }, [holderRef, key, page])

  return {
    revealBlock,
    toggleFoldAtCursor,
  }
}
