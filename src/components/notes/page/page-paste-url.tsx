// SOURCING: ../engine/document (`NoteEngineDocument`: the owner's `edit` and `insert`), createWeblinkObject +
// embedPath (lib/theorem/notes-index/media) and ./page-link-api (`noteHrefForTarget`).
//
// A pasted address is a link at once; this is the small bar that offers to make it a bookmark block or a
// Weblink note instead. Typing or Escape dismisses it and keeps the link; a refused change is shown and the
// bar stays, so the person can try again or keep the link.
import { blockView } from '@theorem/automerge-editorjs'
import { useCallback, useEffect, useState } from 'react'
import type { RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { noteHrefForTarget } from '@/lib/pages/inline-syntax'
import { newBlockId } from '@/lib/pages/markdown-blocks'
import { describeError } from '@/lib/theorem/client'
import { embedPath } from '@/lib/theorem/notes-index/media'
import type { MediaObject } from '@/lib/theorem/notes-index/media'
import type { NoteEngineDocument as NotePageDocument } from '../engine/document'

export interface PastedUrlChoice {
  readonly blockId: string
  readonly url: string
  readonly from: number
  readonly to: number
  readonly rect: { left: number; bottom: number }
  /** Whether the page has a bookmark block to offer, read when the link was pasted. */
  readonly bookmarkable: boolean
}

/** The bar's state: `offer` shows it for a link just pasted, `element` is the bar or nothing. */
export function usePasteUrlChoice({
  holderRef,
  documentRef,
  createWeblink,
  report,
}: {
  holderRef: RefObject<HTMLDivElement | null>
  documentRef: RefObject<NotePageDocument | null>
  createWeblink: (url: string) => Promise<MediaObject>
  report: (message: string | undefined) => void
}) {
  const [urlChoice, setUrlChoice] = useState<PastedUrlChoice>()
  const [savingWeblink, setSavingWeblink] = useState(false)
  useEffect(() => {
    const holder = holderRef.current
    if (!urlChoice || !holder) return
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key === 'Shift' ||
        event.key === 'Meta' ||
        event.key === 'Control' ||
        event.key === 'Alt'
      )
        return
      setUrlChoice(undefined)
    }
    holder.addEventListener('keydown', onKey)
    return () => holder.removeEventListener('keydown', onKey)
  }, [holderRef, urlChoice])

  const convertUrlToBookmark = useCallback(() => {
    const doc = documentRef.current
    const current = urlChoice
    if (!doc || !current || !doc.capabilities.kinds.has('bookmark')) return
    const view = blockView(doc.session.doc, current.blockId)
    const refused =
      view.text.trim() === current.url
        ? doc.owner.insert(
            'bookmark',
            { url: current.url },
            { after: current.blockId, replace: current.blockId },
          )
        : doc.owner.edit('convert pasted link to bookmark', (session) => {
            const now = blockView(session.doc, current.blockId)
            if (now.text.slice(current.from, current.to) === current.url) {
              session.deleteText(
                current.blockId,
                current.from,
                current.to - current.from,
              )
            }
            session.createBlock(
              newBlockId(),
              { kind: 'bookmark', text: '', attrs: { url: current.url } },
              now.parent,
              { at: 'after', block: current.blockId },
            )
          })
    if (refused.status === 'refused') {
      report(refused.message)
      return
    }
    setUrlChoice(undefined)
  }, [documentRef, urlChoice])

  const convertUrlToWeblink = useCallback(async () => {
    const doc = documentRef.current
    const current = urlChoice
    if (!doc || !current) return
    setSavingWeblink(true)
    report(undefined)
    try {
      const created = await createWeblink(current.url)
      const targetPath =
        embedPath(created.embed)?.replace(/\.md$/, '') ??
        created.embed.replace(/^!\[\[|\]\]$/g, '')
      const display = targetPath.split('/').at(-1) || current.url
      const href = noteHrefForTarget(targetPath)
      const result = doc.owner.edit(
        'save pasted link as Weblink',
        (session) => {
          const now = blockView(session.doc, current.blockId)
          const stands =
            now.text.slice(current.from, current.to) === current.url
          const at = stands ? current.from : now.text.length
          if (stands) {
            session.deleteText(
              current.blockId,
              current.from,
              current.to - current.from,
            )
          }
          session.insertText(current.blockId, at, display)
          session.setMark(
            current.blockId,
            at,
            at + display.length,
            'link',
            href,
            'none',
          )
        },
      )
      if (result.status === 'refused') report(result.message)
      else setUrlChoice(undefined)
    } catch (cause) {
      report(describeError(cause))
    } finally {
      setSavingWeblink(false)
    }
  }, [createWeblink, documentRef, report, urlChoice])

  const element =
    urlChoice === undefined ? null : (
      <div
        role="group"
        aria-label="Pasted link"
        data-url-choice=""
        data-editorcn-chrome=""
        className="ec-popover fixed z-50 flex items-center gap-1 p-1 text-xs"
        style={{
          left: Math.max(8, urlChoice.rect.left),
          top: Math.max(8, urlChoice.rect.bottom + 6),
        }}
      >
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => setUrlChoice(undefined)}
        >
          Link
        </Button>
        {urlChoice.bookmarkable && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={convertUrlToBookmark}
          >
            Bookmark
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={savingWeblink}
          onClick={() => void convertUrlToWeblink()}
        >
          {savingWeblink ? 'Saving…' : 'Weblink'}
        </Button>
      </div>
    )

  return { offer: setUrlChoice, element }
}
