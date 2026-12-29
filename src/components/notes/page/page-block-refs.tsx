// SOURCING: @tanstack/react-query (the note's backlinks, from the link api), Editorcn's controller (its root is
// the editor's element), ./page-decorations (a button drawn again when the editor draws a block) and the
// chrome menu (the list's glass and rows).
//
// A block other notes link to shows how many do: a count at its end. Pressing the count lists the notes
// that link to it, each opening where it is. A page block is named by its own id, so the count sits on the
// block the link's `block` names.
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Menu, MenuItem, MenuPopup } from '@/components/coss/menu'
import { useEditorcn } from 'editorjs-cn/react'
import type { NoteLink } from '@/lib/theorem/notes-index/links'
import { buttonVariants } from '@/components/ui/button'
import { useBlockDecorations } from './page-decorations'
import { useNoteLinks } from './page-link-api'

/** Links to this note's blocks, grouped by the block they name. */
export function groupByBlock(
  links: readonly NoteLink[],
): Record<string, NoteLink[]> {
  const byBlock: Record<string, NoteLink[]> = {}
  for (const link of links) {
    if (link.block) (byBlock[link.block] ??= []).push(link)
  }
  return byBlock
}

const titleOf = (path: string) => path.replace(/^.*\//, '').replace(/\.md$/, '')

/** The count button at the end of each block that other notes link to; none left on a block that lost its links. */
function drawCounts(
  root: HTMLElement,
  byBlock: Readonly<Record<string, NoteLink[]>>,
): void {
  for (const stale of Array.from(
    root.querySelectorAll<HTMLElement>('button.note-block-count'),
  )) {
    if (stale.closest('.codex-editor') !== root.querySelector('.codex-editor'))
      continue
    const id = stale.dataset.blockRefs
    if (!id || !byBlock[id]) stale.remove()
  }
  for (const [id, links] of Object.entries(byBlock)) {
    const content = root.querySelector<HTMLElement>(
      `.ce-block[data-id="${CSS.escape(id)}"] .ce-block__content`,
    )
    if (
      !content ||
      content.closest('.codex-editor') !== root.querySelector('.codex-editor')
    )
      continue
    let button = content.querySelector<HTMLButtonElement>(
      ':scope > button.note-block-count',
    )
    if (!button) {
      button = document.createElement('button')
      button.type = 'button'
      button.className = buttonVariants({
        variant: 'outline',
        size: 'xs',
        className: 'note-block-count',
      })
      button.dataset.blockRefs = id
      button.dataset.pageAside = ''
      button.contentEditable = 'false'
      button.addEventListener('mousedown', (event) => event.preventDefault())
      content.append(button)
    }
    button.setAttribute(
      'aria-label',
      links.length === 1
        ? '1 note links here'
        : `${links.length} notes link here`,
    )
    button.textContent = String(links.length)
  }
}

/** The notes that link to the block whose count was pressed. */
function BlockRefsList({
  links,
  anchor,
  onClose,
}: {
  links: readonly NoteLink[]
  anchor: HTMLElement
  onClose: () => void
}) {
  const { api } = useNoteLinks()
  return (
    <Menu
      open
      modal={false}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <MenuPopup
        anchor={anchor}
        align="start"
        finalFocus={() => (anchor.isConnected ? anchor : false)}
        aria-label="Notes that link to this block"
        data-slot="note-block-refs"
        data-editorcn-chrome=""
        className="w-80 max-w-[min(100vw-1rem,var(--available-width))]"
      >
        {links.map((link, index) => (
          <MenuItem
            key={`${link.from}:${link.line}:${index}`}
            onClick={() => {
              void api
                .documentIdOf({ path: link.from, entryId: link.fromEntryId })
                .then((documentId) => {
                  if (documentId) api.open(documentId)
                })
            }}
          >
            <span className="min-w-0 flex-1 truncate">
              {titleOf(link.from)}
            </span>
            {link.context && (
              <span className="max-w-[55%] shrink-0 truncate text-xs text-ink-faint">
                {link.context.text}
              </span>
            )}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  )
}

/** The counts on the blocks of note `source` that other notes link to, and the list a count opens. */
export function PageBlockRefs({ source }: { source: string }) {
  const { api } = useNoteLinks()
  const { controller } = useEditorcn()
  const links = useQuery({
    queryKey: ['theorem', 'block-refs', source],
    queryFn: () => api.backlinks(source),
    staleTime: 15_000,
  })
  const byBlock = useMemo(() => groupByBlock(links.data ?? []), [links.data])
  const [opened, setOpened] = useState<{ id: string; anchor: HTMLElement }>()
  // The editor's element, for the decorations hook, which takes a ref; set before it runs.
  const root = useRef<HTMLElement | null>(null)
  useEffect(() => {
    root.current = controller.root
  }, [controller])
  const draw = useCallback(() => {
    if (root.current) drawCounts(root.current, byBlock)
  }, [byBlock])
  useBlockDecorations(root, draw)

  useEffect(() => {
    const element = controller.root
    if (!element) return
    const onClick = (event: MouseEvent) => {
      const button = (event.target as Element | null)?.closest<HTMLElement>(
        'button.note-block-count[data-block-refs]',
      )
      if (
        !button?.dataset.blockRefs ||
        button.closest('.codex-editor') !==
          element.querySelector('.codex-editor')
      )
        return
      event.preventDefault()
      setOpened({
        id: button.dataset.blockRefs,
        anchor: button,
      })
    }
    element.addEventListener('click', onClick)
    return () => element.removeEventListener('click', onClick)
  }, [controller])

  const list = opened ? byBlock[opened.id] : undefined
  return opened && list?.length ? (
    <BlockRefsList
      links={list}
      anchor={opened.anchor}
      onClose={() => setOpened(undefined)}
    />
  ) : null
}
