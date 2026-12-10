// SOURCING: none: what a Stage and its Dock do with the presentation the page
// sends them (plan D6). The presentation comes through the App's own bridge
// (`theorem.presentation`, sandbox/presentation.ts) and is stubbed here; sizes
// come from getBoundingClientRect, stubbed the way the host's own test stubs
// it, because a unit test has no layout.
import { afterEach, describe, expect, test, spyOn } from 'bun:test'
import { act } from 'react'
import { cleanup, click, render } from '../../../../test/blocks/render'
import { StageCanvas, fitPicture } from './canvas'
import { placeDock } from './dock'
import { keepClear } from './obstacles'
import type { FramePresentation } from './presentation'
import { Dock, Stage } from './stage'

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

/** The page sends another presentation, as `presentation.changed` does. */
async function send(presentation: FramePresentation) {
  shown = presentation
  await act(async () => {
    for (const listener of listeners) listener(presentation)
  })
}

const rects = new Map<string, DOMRect>()
let measured: ReturnType<typeof spyOn> | undefined

/** Where each `[data-slot]` element is on screen. */
function place(entries: Record<string, DOMRect>) {
  for (const [slot, box] of Object.entries(entries)) rects.set(slot, box)
  measured ??= spyOn(
    HTMLElement.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    return rects.get(this.dataset.slot ?? '') ?? new DOMRect(0, 0, 0, 0)
  })
}

/** The 2D context a canvas gets, holding what the drawing asked it to do. */
function drawing() {
  const transforms: Array<Array<number>> = []
  const context = {
    setTransform: (...values: Array<number>) => transforms.push(values),
  }
  const spy = spyOn(
    HTMLCanvasElement.prototype,
    'getContext',
  ).mockImplementation(
    (() => context) as unknown as HTMLCanvasElement['getContext'],
  )
  return { transforms, done: () => spy.mockRestore() }
}

const slot = (container: ParentNode, name: string) =>
  container.querySelector<HTMLElement>(`[data-slot="${name}"]`)

const stageAt = (width: number, height: number) => ({
  stage: new DOMRect(0, 0, width, height),
  'dock-bar': new DOMRect(0, height - 54, 200, 44),
  'dock-panel': new DOMRect(0, height - 254, 320, 190),
})

afterEach(async () => {
  await cleanup()
  delete (globalThis as { theorem?: unknown }).theorem
  listeners.clear()
  shown = undefined
  rects.clear()
  measured?.mockRestore()
  measured = undefined
})

describe('a stage', () => {
  test('fills the rectangle the page gives it in panel and expanded', async () => {
    frame({ mode: 'panel', width: 900, height: 620, dpr: 2 })
    const { container } = await render(<Stage />)
    const stage = slot(container, 'stage')!
    expect(stage.dataset.presentation).toBe('panel')
    expect(stage.style.getPropertyValue('width')).toBe(
      'var(--theorem-available-width, 100%)',
    )
    expect(stage.style.getPropertyValue('height')).toBe(
      'var(--theorem-available-height, 100%)',
    )
    // The focused workspace is the same rule with the workspace's rectangle.
    await send({ mode: 'expanded', width: 1280, height: 800, dpr: 2 })
    expect(stage.dataset.presentation).toBe('expanded')
    expect(stage.style.getPropertyValue('height')).toBe(
      'var(--theorem-available-height, 100%)',
    )
  })

  test('keeps the aspect it was given inline, where it is one figure in a reply', async () => {
    frame({ mode: 'inline', width: 640, height: 480, dpr: 1 })
    const { container } = await render(<Stage aspect="4 / 3" />)
    const stage = slot(container, 'stage')!
    expect(stage.dataset.presentation).toBe('inline')
    expect(stage.style.getPropertyValue('width')).toBe('')
    expect(stage.style.getPropertyValue('height')).toBe('')
    expect(stage.style.getPropertyValue('--tu-aspect')).toBe('4 / 3')
  })

  test('is a plain picture where the page has not said where it is', async () => {
    const { container } = await render(<Stage />)
    const stage = slot(container, 'stage')!
    expect(stage.dataset.presentation).toBeUndefined()
    expect(stage.style.getPropertyValue('width')).toBe('')
  })

  test('keeps the picture it is drawing across a change of the room', async () => {
    frame({ mode: 'inline', width: 640, height: 480 })
    const canvases: Array<HTMLElement> = []
    const picture = () => (
      <Stage>
        <canvas
          aria-label="A picture"
          ref={(node) => {
            if (node) canvases.push(node)
          }}
        />
      </Stage>
    )
    await render(picture())
    // Inline, panel, the focused workspace, and back: the same canvas each time.
    await send({ mode: 'panel', width: 900, height: 620, dpr: 2 })
    await send({ mode: 'expanded', width: 1280, height: 800, dpr: 2 })
    await send({ mode: 'inline', width: 640, height: 480, dpr: 1 })
    expect(canvases).toHaveLength(1)
  })

  test('holds its drawing still while nobody can see it', async () => {
    frame({ mode: 'panel', width: 900, height: 620, visible: true })
    const { container } = await render(<Stage />)
    const stage = slot(container, 'stage')!
    expect(stage.hasAttribute('data-paused')).toBe(false)
    await send({ mode: 'panel', width: 900, height: 620, visible: false })
    expect(stage.getAttribute('data-paused')).toBe('')
    await send({ mode: 'panel', width: 900, height: 620, visible: true })
    expect(stage.hasAttribute('data-paused')).toBe(false)
  })
})

describe('a dock', () => {
  const dock = (panel?: string, defaultOpen = false) => (
    <Stage>
      <Dock
        panel={panel ? <span>{panel}</span> : undefined}
        defaultOpen={defaultOpen}
      >
        <button type="button">Pause</button>
      </Dock>
    </Stage>
  )

  test('takes its preferred corner while nothing is in the way', async () => {
    frame({ mode: 'panel', width: 900, height: 620 })
    place(stageAt(900, 620))
    const { container } = await render(dock('Parameters'))
    expect(slot(container, 'dock')!.dataset.corner).toBe('bottom-start')
  })

  test('moves out of what the page lays over the stage', async () => {
    frame({ mode: 'panel', width: 900, height: 620 })
    place(stageAt(900, 620))
    const { container } = await render(dock('Parameters'))
    // The composer, over the bottom of the stage.
    await send({
      mode: 'panel',
      width: 900,
      height: 620,
      exclusions: [{ x: 0, y: 480, width: 900, height: 140 }],
    })
    expect(slot(container, 'dock')!.dataset.corner).toBe('top-start')
  })

  test('stays in the corner it took while that corner is clear', async () => {
    frame({ mode: 'panel', width: 900, height: 620 })
    place(stageAt(900, 620))
    const { container } = await render(dock('Parameters'))
    // The host's own menu, over the top corner: nothing the dock takes.
    await send({
      mode: 'panel',
      width: 900,
      height: 620,
      exclusions: [{ x: 0, y: 0, width: 900, height: 96 }],
    })
    expect(slot(container, 'dock')!.dataset.corner).toBe('bottom-start')
    // The stage changes shape without covering the dock: still there.
    place(stageAt(640, 620))
    await send({ mode: 'panel', width: 640, height: 620 })
    expect(slot(container, 'dock')!.dataset.corner).toBe('bottom-start')
  })

  test('keeps clear of an overlay the App floats over the picture', async () => {
    frame({ mode: 'panel', width: 900, height: 620 })
    place(stageAt(900, 620))
    const { container } = await render(dock('Parameters'))
    const legend = document.createElement('div')
    legend.dataset.slot = 'legend'
    document.body.append(legend)
    rects.set('legend', new DOMRect(0, 470, 400, 100))
    const forget = keepClear(legend)
    await act(async () => {})
    // Same side, the corner the legend leaves free.
    expect(slot(container, 'dock')!.dataset.corner).toBe('bottom-end')
    // The legend goes. The dock stays where it is: a corner it had to leave once
    // is not one to return to under an overlay that comes and goes (the host's
    // own menu opens on hover).
    forget()
    await act(async () => {})
    expect(slot(container, 'dock')!.dataset.corner).toBe('bottom-end')
    legend.remove()
  })

  test('keeps its corner under an overlay that is not showing', async () => {
    frame({ mode: 'panel', width: 900, height: 620 })
    place(stageAt(900, 620))
    const { container } = await render(dock('Parameters'))
    // A note the layer hid: still registered, but nothing is floating there.
    const note = document.createElement('div')
    note.dataset.slot = 'note'
    note.dataset.hidden = ''
    document.body.append(note)
    rects.set('note', new DOMRect(0, 470, 400, 100))
    const forget = keepClear(note)
    await act(async () => {})
    expect(slot(container, 'dock')!.dataset.corner).toBe('bottom-start')
    forget()
    note.remove()
  })

  test('opens its panel from one button that says what it does', async () => {
    frame({ mode: 'panel', width: 900, height: 620 })
    place(stageAt(900, 620))
    const { container } = await render(dock('Parameters'))
    const panel = () => slot(container, 'dock-panel')
    expect(panel()).toBeNull()
    // A real button, in the tab order, saying whether the panel is open and
    // which element it opens: the disclosure pattern, not a hover.
    const toggle = container.querySelector<HTMLButtonElement>(
      '[aria-label="Parameters"]',
    )!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.getAttribute('aria-controls')).toBe(panel()!.id)
  })

  test('opens its panel as a sheet where the stage is too short for one', async () => {
    frame({ mode: 'panel', width: 900, height: 180 })
    place(stageAt(900, 180))
    const short = await render(dock('Parameters', true))
    expect(slot(short.container, 'dock')!.hasAttribute('data-sheet')).toBe(true)
    await cleanup()
    frame({ mode: 'panel', width: 900, height: 620 })
    place(stageAt(900, 620))
    const tall = await render(dock('Parameters', true))
    expect(slot(tall.container, 'dock')!.hasAttribute('data-sheet')).toBe(false)
  })

  test('takes the least covered corner when every corner is covered', () => {
    const room = { x: 0, y: 0, width: 900, height: 620 }
    const bar = { width: 200, height: 44 }
    // A thin strip over the top, a deep panel over the bottom: a bar at the top
    // loses less of itself.
    const thin = { x: 0, y: 0, width: 900, height: 20 }
    const deep = { x: 0, y: 400, width: 900, height: 220 }
    expect(placeDock({ room, bar, obstacles: [thin, deep] }).corner).toBe(
      'top-start',
    )
    // A clear corner is taken, whichever corner the dock was in before.
    expect(
      placeDock({
        room,
        bar,
        obstacles: [deep],
        previous: 'bottom-end',
      }).corner,
    ).toBe('top-start')
  })

  test('N-07 / AC-26: offsets start corners clear of a full-height floating sidebar over a full-bleed stage', async () => {
    frame({
      mode: 'expanded',
      width: 1390,
      height: 894,
      exclusions: [
        // Floating glass sidebar over left 260px
        { x: 0, y: 0, width: 260, height: 894 },
        // Centered floating composer in right column (510..1140)
        { x: 510, y: 760, width: 630, height: 118 },
      ],
    })
    place(stageAt(1390, 894))
    const { container } = await render(dock('Parameters'))
    const dockEl = slot(container, 'dock')!
    expect(dockEl.dataset.corner).toBe('bottom-start')
    expect(dockEl.style.insetInlineStart).toBe('270px')
  })
})

describe('a canvas', () => {
  test('draws into a backing buffer of device pixels, with square pixels', async () => {
    frame({ mode: 'panel', width: 300, height: 200, dpr: 2 })
    place({ stage: new DOMRect(0, 0, 300, 200) })
    const ctx = drawing()
    try {
      const painted: Array<unknown> = []
      const { container } = await render(
        <Stage>
          <StageCanvas
            aria-label="A picture"
            paint={(_context, size) => painted.push(size)}
          />
        </Stage>,
      )
      const canvas = container.querySelector('canvas')!
      expect([canvas.width, canvas.height]).toEqual([600, 400])
      expect(painted.at(-1)).toEqual({
        width: 300,
        height: 200,
        dpr: 2,
        visible: true,
      })
      // One device pixel per CSS pixel on both axes, and nothing skewed.
      expect(ctx.transforms.at(-1)).toEqual([2, 0, 0, 2, 0, 0])
    } finally {
      ctx.done()
    }
  })

  test('does not draw while nobody can see it, and draws again after', async () => {
    frame({ mode: 'panel', width: 300, height: 200, dpr: 1, visible: false })
    place({ stage: new DOMRect(0, 0, 300, 200) })
    const ctx = drawing()
    try {
      let paints = 0
      await render(
        <Stage>
          <StageCanvas aria-label="A picture" paint={() => paints++} />
        </Stage>,
      )
      expect(paints).toBe(0)
      await send({
        mode: 'panel',
        width: 300,
        height: 200,
        dpr: 1,
        visible: true,
      })
      expect(paints).toBe(1)
    } finally {
      ctx.done()
    }
  })

  test('fits a picture in the room without stretching it', () => {
    const picture = { width: 400, height: 300 }
    const rooms = [
      // Exact, wide and square stages: the picture keeps its own shape in each.
      { room: { width: 800, height: 600 }, scale: 2, x: 0, y: 0 },
      { room: { width: 900, height: 300 }, scale: 1, x: 250, y: 0 },
      { room: { width: 400, height: 400 }, scale: 1, x: 0, y: 50 },
    ]
    for (const { room, scale, x, y } of rooms) {
      const fit = fitPicture(picture, room)
      // One scale for both axes: a circle of the picture stays a circle.
      expect(fit.scale).toBeCloseTo(scale, 5)
      expect(fit.scale * picture.width).toBeLessThanOrEqual(room.width + 0.0001)
      expect(fit.scale * picture.height).toBeLessThanOrEqual(
        room.height + 0.0001,
      )
      // Centred in what it is drawn into.
      expect(fit.x).toBeCloseTo(x, 5)
      expect(fit.y).toBeCloseTo(y, 5)
    }
  })
})
