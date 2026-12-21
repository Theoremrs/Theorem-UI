// SOURCING: reveal.js 6.0.2 (the deck: slides, arrow-key and touch navigation, fragments, progress), react-markdown with remark-gfm (a slide's Markdown as the page's own elements), @tanstack/react-query through useNote and editNote (an edit made on a slide is an edit of the note, saved like any other). Capacities' presentation mode, docs.capacities.io/reference/presentation-mode.
import { checkedFlags, projectPage } from '@theorem/automerge-editorjs'
import type { PageDocument, ProjectedBlock } from '@theorem/automerge-editorjs'
import Reveal from 'reveal.js'
import 'reveal.js/reveal.css'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { editNote, isPageNote, useNote } from '@/lib/theorem/notes'
import { openEngineDocument } from '../engine/document'
import { NoteEditor } from '../note-editor'
import { pageSlides } from '../page/page-headings'
import { replaceSlide, splitSlides } from './split-slides'
import type { Slide } from './split-slides'
import { useSlidesPrefs } from './slides-state'

function slideBlockMarkdown({ view }: ProjectedBlock): string {
  if (view.kind === 'heading') {
    const level = Math.max(1, Math.min(6, Number(view.attrs.level) || 1))
    return `${'#'.repeat(level)} ${view.text}`
  }
  if (view.kind === 'list') {
    const ordered = view.attrs.style === 'ordered'
    return view.text
      .split('\n')
      .map((line, i) => (ordered ? `${i + 1}. ${line}` : `- ${line}`))
      .join('\n')
  }
  if (view.kind === 'checklist') {
    const flags = checkedFlags(view)
    return view.text
      .split('\n')
      .map((line, i) => `- [${flags[i] ? 'x' : ' '}] ${line}`)
      .join('\n')
  }
  if (view.kind === 'code') {
    const lang = typeof view.attrs.language === 'string' ? view.attrs.language : ''
    return `\`\`\`${lang}\n${view.text}\n\`\`\``
  }
  if (view.kind === 'divider') return '---'
  return view.text
}

function slidesFromLivePage(doc: PageDocument): Slide[] {
  const projected = new Map(
    projectPage(doc).blocks.map((b) => [b.view.id, slideBlockMarkdown(b).trimEnd()]),
  )
  return pageSlides(doc).map(({ heading, blockIds }) => ({
    heading,
    markdown: blockIds
      .map((id) => projected.get(id) ?? '')
      .filter((part) => part.length > 0)
      .join('\n\n'),
    ...(blockIds[0] !== undefined && { anchor: blockIds[0] }),
    from: 0,
    to: 0,
  }))
}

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
  const prefs = useSlidesPrefs()
  const { setEditable, leftAt } = prefs
  const markdown = note.data?.markdown ?? ''
  const pageNote =
    note.data !== undefined && isPageNote(note.data) ? note.data : null
  const page = pageNote !== null
  const editable = prefs.editable && Boolean(note.data?.editable ?? true)
  const ready = note.data !== undefined
  const liveKey = `${documentId}:${String(page)}:${String(ready)}`
  const [liveState, setLiveState] = useState<{
    key: string
    slides: Slide[]
  } | null>(null)
  const liveSlides = liveState?.key === liveKey ? liveState.slides : null

  useEffect(() => {
    if (!page || !ready) return
    let cancelled = false
    let stopChange: (() => void) | undefined
    let release: (() => Promise<void> | void) | undefined
    void openEngineDocument(documentId)
      .then((opened) => {
        if (cancelled) return
        release = opened.retain()
        setLiveState({
          key: liveKey,
          slides: slidesFromLivePage(opened.session.doc),
        })
        stopChange = opened.session.onChange(() => {
          if (!cancelled) {
            setLiveState({
              key: liveKey,
              slides: slidesFromLivePage(opened.session.doc),
            })
          }
        })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      stopChange?.()
      void release?.()
    }
  }, [documentId, liveKey, page, ready])

  const slides = useMemo(
    () => (page && liveSlides !== null ? liveSlides : splitSlides(markdown)),
    [liveSlides, markdown, page],
  )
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
              pageNote !== null ? (
                <div
                  aria-label="Slide editor"
                  className="h-full min-h-0 overflow-y-auto text-left"
                  onKeyDown={(event) => {
                    if (event.key !== 'Escape') event.stopPropagation()
                  }}
                >
                  <NoteEditor
                    note={pageNote}
                    slice={
                      slide.anchor === undefined
                        ? { slide: index }
                        : { slideBlock: slide.anchor }
                    }
                    autoFocus
                  />
                </div>
              ) : (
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
              )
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
      {(note.data?.editable ?? true) && (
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
