// SOURCING: reveal.js 6.0.2 (the deck: slides, arrow-key and touch navigation, fragments, progress), react-markdown with remark-gfm (a slide's Markdown as the page's own elements), @tanstack/react-query through useNote and editNote (an edit made on a slide is an edit of the note, saved like any other). Capacities' presentation mode, docs.capacities.io/reference/presentation-mode.
import Reveal from 'reveal.js'
import 'reveal.js/reveal.css'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { editNote, useNote } from '@/lib/theorem/notes'
import { replaceSlide, splitSlides } from './split-slides'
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
  const queryClient = useQueryClient()
  const note = useNote(documentId)
  const { editable, setEditable, leftAt } = useSlidesPrefs()
  const markdown = note.data?.markdown ?? ''
  const slides = splitSlides(markdown)
  const root = useRef<HTMLDivElement>(null)
  const deck = useRef<InstanceType<typeof Reveal> | undefined>(undefined)
  const [current, setCurrent] = useState(0)
  const here = useRef(0)
  const leave = useRef(() => {})
  useEffect(() => {
    leave.current = () => {
      leftAt(documentId, here.current)
      onExit(here.current, slides[here.current]?.heading)
    }
  })
  const ready = note.data !== undefined

  useEffect(() => {
    const element = root.current
    if (!element || !ready) return
    const instance = new Reveal(element, {
      embedded: true,
      hash: false,
      history: false,
      controls: true,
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
      setCurrent(here.current)
    })
    instance.on('slidechanged', (event) => {
      here.current = (event as unknown as { indexh: number }).indexh
      setCurrent(here.current)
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

  return (
    <div
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-label="Presentation"
      className="reveal fixed inset-0 z-50 bg-background text-foreground outline-none"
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
            {editable && index === current ? (
              <Textarea
                aria-label="Slide"
                className="h-full min-h-0 font-mono"
                value={slide.markdown}
                onChange={(event) =>
                  editNote(
                    queryClient,
                    documentId,
                    replaceSlide(markdown, index, event.target.value),
                  )
                }
              />
            ) : (
              <div className="slide-body text-left">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {slide.markdown}
                </ReactMarkdown>
              </div>
            )}
          </section>
        ))}
      </div>
      <Button
        variant="ghost"
        size="xs"
        aria-pressed={editable}
        className="absolute top-3 right-3 z-10"
        onClick={() => setEditable(!editable)}
      >
        Edit slides
      </Button>
    </div>
  )
}

const countSlides = (element: HTMLElement) =>
  element.querySelectorAll(':scope > .slides > section').length
