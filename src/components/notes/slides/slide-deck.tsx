// SOURCING: reveal.js 6.0.2 (the deck: slides, arrow-key and touch navigation, fragments, progress), react-markdown with remark-gfm (a slide's Markdown as the page's own elements), @tanstack/react-query through useNote, and the page editor on the slide in view (an edit made on a slide is an edit of the note's page). Capacities' presentation mode, docs.capacities.io/reference/presentation-mode.
import Reveal from 'reveal.js'
import 'reveal.js/reveal.css'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Button } from '@/components/ui/button'
import { isPageNote, useNote } from '@/lib/theorem/notes'
import { heldPage } from '@/components/canvas/slice-markdown'
import { NoteEditor } from '../note-editor'
import { pageSlides } from '../page/page-headings'
import { splitSlides } from './split-slides'
import { useSlidesPrefs } from './slides-state'

/**
 * A note presented as slides, one per H2 section or divider-separated part.
 * The arrow keys move between slides; Escape calls `onExit` with the slide it
 * was on, so the note can go back to that section. With editing on (the
 * person's setting, off by default) the slide in view is its Markdown in a
 * field, and typing there edits the note.
 */
export function SlideDeck({
  documentId,
  onExit,
}: {
  documentId: string
  onExit: (slide: number, heading: string | undefined) => void
}) {
  const note = useNote(documentId)
  const prefs = useSlidesPrefs()
  const { setEditable, leftAt } = prefs
  const markdown = note.data?.markdown ?? ''
  const pageNote =
    note.data !== undefined && isPageNote(note.data) ? note.data : null
  // Only a page can be edited in its slides; another note is shown as it was last saved.
  const editable =
    prefs.editable && pageNote !== null && Boolean(note.data?.editable ?? true)
  const ready = note.data !== undefined
  // Slides at rest are the note's own Markdown (the server's projection: marks, tables, images, embeds).
  const slides = useMemo(() => splitSlides(markdown), [markdown])
  // Each slide's first block in the page the note holds, when the page and the Markdown agree on the slides:
  // what an editor on a slide holds it by, so it stays that slide as the slides around it change.
  const anchors = useMemo(() => {
    const held = pageNote === null ? null : heldPage(pageNote)
    const blocks = held === null ? [] : pageSlides(held)
    return blocks.length === slides.length ? blocks.map((slide) => slide.blockIds[0]) : []
  }, [pageNote, slides.length])
  const anchorsRef = useRef(anchors)
  useEffect(() => {
    anchorsRef.current = anchors
  })
  // The slide being edited: by position when the person arrived at it, and by its block from then on.
  const [editAt, setEditAt] = useState<{ index: number; anchor: string | undefined }>({
    index: 0,
    anchor: undefined,
  })
  const hold = (index: number) => ({ index, anchor: anchorsRef.current[index] })
  const root = useRef<HTMLDivElement>(null)
  const deck = useRef<InstanceType<typeof Reveal> | undefined>(undefined)
  const here = useRef(0)
  const leave = useRef(() => {})
  useEffect(() => {
    leave.current = () => {
      leftAt(documentId, here.current)
      onExit(here.current, slides[here.current]?.heading)
    }
  })

  // Presenting stays read-only by default every time a deck opens or closes.
  useLayoutEffect(() => {
    useSlidesPrefs.getState().setEditable(false)
    return () => useSlidesPrefs.getState().setEditable(false)
  }, [documentId])

  useEffect(() => {
    const element = root.current
    if (!element || !ready) return
    const instance = new Reveal(element, {
      embedded: true,
      hash: false,
      history: false,
      controls: true,
      // Reveal's default 'faded' dims enabled back arrows to opacity 0.3 (< 3:1 contrast); keep them visible.
      controlsBackArrows: 'visible',
      progress: true,
      transition: 'slide',
      // Escape leaves the presentation rather than opening reveal's overview.
      keyboard: { 27: () => undefined },
    })
    const started = instance.initialize().then(() => {
      // Only a deck that has started can be synced.
      deck.current = instance
      const start = useSlidesPrefs.getState().last[documentId] ?? 0
      instance.slide(Math.min(start, Math.max(0, countSlides(element) - 1)))
      here.current = instance.getIndices().h
      setEditAt(hold(here.current))
    })
    instance.on('slidechanged', (event) => {
      here.current = (event as unknown as { indexh: number }).indexh
      setEditAt(hold(here.current))
      leftAt(documentId, here.current)
    })
    element.focus()
    return () => {
      deck.current = undefined
      // reveal.js cannot be taken down before it has finished starting.
      void started.then(() => instance.destroy())
    }
    // The deck is made once per note; its slides are kept in step by sync below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId, ready])

  // Slides added or removed by an edit are picked up without a restart.
  const count = slides.length
  useEffect(() => {
    deck.current?.sync()
  }, [count])

  // The slide in the editor is the one held by its block: where the Markdown now puts it, not where it was.
  const heldAt = editAt.anchor === undefined ? -1 : anchors.indexOf(editAt.anchor)
  const hostIndex = !editable ? -1 : heldAt >= 0 ? heldAt : editAt.index
  useEffect(() => {
    if (hostIndex >= 0 && hostIndex !== here.current) deck.current?.slide(hostIndex)
  }, [hostIndex])

  return (
    <div
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-label="Presentation"
      className="reveal fixed inset-0 z-50 bg-background text-foreground outline-none"
      // reveal.js's own sheet, which is not in a layer, sets its root `position: relative` over the class.
      style={{ position: 'fixed' }}
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        leave.current()
      }}
    >
      <div className="slides">
        {slides.map((slide, index) => (
          <section key={index} data-slide={index}>
            <div className="slide-body text-left">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {slide.markdown}
              </ReactMarkdown>
            </div>
          </section>
        ))}
      </div>
      {hostIndex >= 0 && pageNote !== null && (
        // Over the deck, not in its slide: reveal.js scales the slides to the screen, and an editor inside
        // that scale puts its block handle (placed from screen measures) on the text it belongs to.
        <div
          key={hostIndex}
          aria-label="Slide editor"
          className="absolute inset-0 z-[1] overflow-y-auto bg-inherit py-8 text-left"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') event.stopPropagation()
          }}
        >
          <NoteEditor
            note={pageNote}
            slice={
              anchors[hostIndex] === undefined
                ? { slide: hostIndex }
                : { slideBlock: anchors[hostIndex] }
            }
            autoFocus
            // A gutter for the block handle: it never goes left of the editor, so with none it sat on the text.
            className="pr-6 pl-16"
          />
        </div>
      )}
      {pageNote !== null && (note.data?.editable ?? true) && (
        <Button
          variant="ghost"
          size="xs"
          aria-pressed={editable}
          className="absolute top-3 right-3 z-10"
          onClick={() => setEditable(!editable)}
        >
          Edit slides
        </Button>
      )}
    </div>
  )
}

const countSlides = (element: HTMLElement) =>
  element.querySelectorAll(':scope > .slides > section').length
