// SOURCING: none: where the layer puts a note, given what the page says covers
// the frame (plan D6: annotations avoid the host's overlays as well as the App's
// own controls). The presentation comes through the App's bridge and geometry
// from getBoundingClientRect; a unit test has no layout, so both are stubbed.
import { afterEach, describe, expect, test, spyOn } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { anchorStore } from './anchors'
import { Annotation } from './annotation'
import { AnnotationLayer } from './layer'
import type { FramePresentation } from '@theorem/ui'

type Listener = (presentation: FramePresentation) => void
const listeners = new Set<Listener>()
let shown: FramePresentation | undefined

/** The bridge the page gives a frame's App: `theorem.presentation`. */
function frame(presentation?: FramePresentation) {
  shown = presentation
  ;(globalThis as { theorem?: unknown }).theorem = {
    presentation: {
      now: () => shown,
      onChange: (listener: Listener) => {
        listeners.add(listener)
        if (shown) listener(shown)
        return () => listeners.delete(listener)
      },
    },
  }
}

async function send(presentation: FramePresentation) {
  shown = presentation
  await act(async () => {
    for (const listener of listeners) listener(presentation)
  })
}

const layerBox = new DOMRect(0, 0, 400, 300)
const slotBox = { width: 160, height: 80 }
let measured: ReturnType<typeof spyOn> | undefined

/** The layer is its box; a note in it is the size one would be. */
function stubLayout() {
  measured ??= spyOn(
    HTMLElement.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('tn-layer')
      ? layerBox
      : this.classList.contains('tn-slot')
        ? new DOMRect(0, 0, slotBox.width, slotBox.height)
        : new DOMRect(0, 0, 0, 0)
  })
  // A note is measured as an element's size, which happy-dom leaves at zero.
  const size = (
    name: 'offsetWidth' | 'offsetHeight',
    of: 'width' | 'height',
  ) => {
    const was = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)!
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('tn-slot') ? slotBox[of] : 0
      },
    })
    return () => Object.defineProperty(HTMLElement.prototype, name, was)
  }
  const widths = size('offsetWidth', 'width')
  const heights = size('offsetHeight', 'height')
  return () => {
    widths()
    heights()
  }
}

const subject = {
  box: { x: 180, y: 130, width: 40, height: 40 },
  visible: true,
}

/** A note about a subject in the middle of the layer, placed where the layer decides. */
function scene() {
  const anchors = anchorStore()
  anchors.set('subject', subject)
  return (
    <AnnotationLayer anchors={anchors}>
      <Annotation anchor="subject">
        <em>A note</em>
      </Annotation>
    </AnnotationLayer>
  )
}

const slotOf = () => document.querySelector<HTMLElement>('.tn-slot')!

afterEach(async () => {
  await cleanup()
  delete (globalThis as { theorem?: unknown }).theorem
  listeners.clear()
  shown = undefined
  measured?.mockRestore()
  measured = undefined
})

describe('a note and the page’s overlays', () => {
  test('takes the side the page leaves free', async () => {
    frame({ mode: 'expanded', width: 400, height: 300 })
    const sizes = stubLayout()
    try {
      await render(scene())
      expect(await waitFor(() => slotOf().dataset.placement)).toBe('right')
      // The host's menu covers the right of the frame: the note moves left.
      await send({
        mode: 'expanded',
        width: 400,
        height: 300,
        exclusions: [{ x: 220, y: 0, width: 180, height: 300 }],
      })
      expect(await waitFor(() => slotOf().dataset.placement === 'left')).toBe(
        true,
      )
    } finally {
      sizes()
    }
  })
})
