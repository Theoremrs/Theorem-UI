// SOURCING: the context-action registry (context-actions) for Present, lucide-react's Presentation icon, zustand for which note is presented (slides-state)
import { Presentation } from 'lucide-react'
import { registerContextAction } from '@/components/context-actions/context-actions'
import { SlideDeck } from './slide-deck'
import { useSlides } from './slides-state'

registerContextAction({
  id: 'notes.present',
  group: 'edit',
  label: 'Present',
  icon: Presentation,
  order: 90,
  applies: (target) => target.origin === 'page' && target.sources.length === 1,
  run: ({ target }) => {
    const source = target.sources[0]
    if (source) useSlides.getState().present(source.documentId)
  },
})

/** Where the note's section is, so leaving the deck lands the page on it. */
function showSection(heading: string | undefined) {
  if (!heading) return
  const found = [
    ...document.querySelectorAll<HTMLElement>(
      '[data-note-scroll] .note-page-holder :is(h1, h2, h3, h4, h5, h6)',
    ),
  ].find((element) => element.textContent.trim() === heading)
  found?.scrollIntoView({ block: 'start' })
}

/** The one mounted deck: the note `Present` named, over everything else. */
export function SlidesHost() {
  const documentId = useSlides((s) => s.documentId)
  const close = useSlides((s) => s.close)
  if (!documentId) return null
  return (
    <SlideDeck
      key={documentId}
      documentId={documentId}
      onExit={(_slide, heading) => {
        close()
        // The page is back once the deck is gone.
        requestAnimationFrame(() => showSection(heading))
      }}
    />
  )
}
