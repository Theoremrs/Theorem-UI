// SOURCING: the platform's double click and text field, over the region a page draws
// (./region.tsx). Only words written in the design are changed here: what a graph or a
// drawing puts on screen is theirs, and says where it comes from instead.
import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { editLayer, findLayer, textOf } from '@/lib/studio/design'
import type { Design, Layer } from '@/lib/studio/design'
import type { Session } from '@/lib/studio/session'
import { LAYER_ATTRIBUTE } from './region'

interface Open {
  id: string
  /** The words when it was opened: other words there later are someone else's change. */
  read: string
  box: { left: number; top: number; width: number; height: number }
  size: string
}

/** The text layer whose words `layer` shows, when they are written in the design. */
function written(layer: Layer): Layer | undefined {
  if (layer.type === 'text') return layer
  const words = (layer.children ?? []).filter(({ type }) => type === 'text')
  return words.length === 1 ? words[0] : undefined
}

/** Double-click on words in Design to change them where they stand. */
export function InlineWords({
  view,
  session,
  shows,
  onSay,
}: {
  view: RefObject<HTMLElement | null>
  session: Session
  /** Why a control's words are not written here, by its layer's id. */
  shows: (layer: string) => string | undefined
  onSay: (words: string) => void
}) {
  const [open, setOpen] = useState<Open>()
  const field = useRef<HTMLTextAreaElement>(null)
  const now = useRef({ shows, onSay })
  useEffect(() => {
    now.current = { shows, onSay }
  })
  useEffect(() => {
    const element = view.current
    if (!element) return
    const start = (event: MouseEvent) => {
      const at = event.target instanceof Element ? event.target.closest(`[${LAYER_ATTRIBUTE}]`) : null
      const id = at?.getAttribute(LAYER_ATTRIBUTE)
      const design: Design = session.store.getState().held.design
      const layer = id ? findLayer(design, id)?.layer : undefined
      if (!at || !id || !layer) return
      const elsewhere = now.current.shows(id)
      if (elsewhere) return now.current.onSay(elsewhere)
      const words = written(layer)
      if (!words) return
      if (typeof words.content !== 'string')
        return now.current.onSay('These words have more than one style. Change them in the canvas.')
      event.preventDefault()
      const from = element.getBoundingClientRect()
      const scale = element.offsetWidth ? from.width / element.offsetWidth : 1
      const rect = at.getBoundingClientRect()
      setOpen({
        id: words.id,
        read: words.content,
        size: getComputedStyle(at).fontSize,
        box: {
          left: (rect.left - from.left) / scale,
          top: (rect.top - from.top) / scale,
          width: rect.width / scale,
          height: rect.height / scale,
        },
      })
    }
    element.addEventListener('dblclick', start)
    return () => element.removeEventListener('dblclick', start)
  }, [view, session])
  useEffect(() => {
    if (open) field.current?.select()
  }, [open])
  if (!open) return null

  const commit = (value: string) => {
    if (value === open.read) return setOpen(undefined)
    const put = session.apply((held) => {
      const layer = findLayer(held.design, open.id)?.layer
      if (!layer) throw new Error('Those words were removed while you were writing. Nothing was changed.')
      if (textOf(layer) !== open.read)
        throw new Error(`Those words were changed to “${textOf(layer)}” while you were writing. Yours were not put in.`)
      return { ...held, design: editLayer(held.design, open.id, { content: value }) }
    })
    session.settle()
    if (put) setOpen(undefined)
  }
  return (
    <textarea
      ref={field}
      aria-label="Words"
      defaultValue={open.read}
      rows={1}
      className="absolute z-20 resize-none rounded-sm bg-artifact px-1 text-ink outline-2 outline-focus"
      style={{ ...open.box, width: Math.max(open.box.width, 120), minHeight: open.box.height + 6, fontSize: open.size, lineHeight: 1.4 }}
      onBlur={(event) => commit(event.currentTarget.value)}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'Escape') {
          // Its blur would otherwise put the words in.
          event.currentTarget.value = open.read
          setOpen(undefined)
        } else if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault()
          commit(event.currentTarget.value)
        }
      }}
    />
  )
}
