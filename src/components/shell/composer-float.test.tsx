// SOURCING: bun:test over composer-float.tsx — the composer's element moving
// between its slot in the conversation and the fixed layer above the runtime
// stage, the box the host reproduces from the track, the store the slot reads the
// layer from, and the frame's overlay list that keeps what floats over the same
// picture clear of it.
import { afterEach, expect, spyOn, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { observeSizes } from '../../../test/layout'
import { useArtifactComposerSlot } from '@/components/artifacts/artifact-composer-slot'
import { useAppearance } from '@/lib/appearance'
import { keepClearRegions, onKeepClearChange } from '@/lib/blocks/ui/obstacles'
import {
  ComposerFloatHost,
  followComposerBox,
  placeComposer,
  useComposerFloat,
} from './composer-float'
import type { ComposerFloat, ComposerPlacement } from './composer-float'

afterEach(cleanup)

/**
 * The shell's column: the conversation's track and composer footer, a slot for
 * the composer's element, and the float host the shell draws beside it.
 */
function Shell() {
  return (
    <div data-workspace-area="">
      <div className="appearance-conversation-track">
        <div
          className="aui-thread-viewport-footer appearance-composer-track"
          style={{ paddingBottom: '12px' }}
        >
          <div data-placeholder="" />
          <div data-slot="" />
        </div>
      </div>
      <ComposerFloatHost />
    </div>
  )
}

const sized = () =>
  spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      if (this.hasAttribute('data-workspace-area'))
        return new DOMRect(0, 0, 1000, 700)
      if (this.classList.contains('appearance-conversation-track'))
        return new DOMRect(100, 0, 800, 700)
      if (this.classList.contains('aui-thread-viewport-footer'))
        return new DOMRect(100, 560, 800, 140)
      return new DOMRect(0, 0, 0, 0)
    },
  )

/** The layer the composer renders into, once, for its whole life. */
const composerLayer = () => {
  const layer = document.createElement('div')
  layer.style.display = 'contents'
  return layer
}

/** The page's boxes, which a test moves and resizes the way a browser would. */
function laidOut(boxes: Map<string, DOMRect>) {
  const rect = spyOn(
    HTMLElement.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-workspace-area'))
      return boxes.get('area') ?? new DOMRect(0, 0, 0, 0)
    if (this.classList.contains('appearance-conversation-track'))
      return boxes.get('track') ?? new DOMRect(0, 0, 0, 0)
    if (this.classList.contains('aui-thread-viewport-footer'))
      return boxes.get('footer') ?? new DOMRect(0, 0, 0, 0)
    const part = this.getAttribute('data-appearance-part')
    if (part) return boxes.get(part) ?? new DOMRect(0, 0, 0, 0)
    return new DOMRect(0, 0, 0, 0)
  })
  return { rect, restore: () => rect.mockRestore() }
}

/** Lets the page's next animation frame run: a throttled re-measure lands there. */
const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))

/**
 * The shell with a composer in it: its card is the box the placeholder keeps
 * the height of, and the page's boxes are the test's to move.
 */
async function shellWithComposer(boxes: Map<string, DOMRect>) {
  const { restore } = laidOut(boxes)
  const seen: Array<ComposerFloat | null> = []
  function Probe() {
    seen.push(useComposerFloat())
    return null
  }
  const { container } = await render(
    <>
      <Probe />
      <Shell />
    </>,
  )
  const float = await waitFor(() => seen.at(-1))
  const slot = container.querySelector<HTMLElement>('[data-slot]')!
  const space = container.querySelector<HTMLElement>('[data-placeholder]')!
  const track = container.querySelector<HTMLElement>(
    '[data-workspace-area] .appearance-conversation-track',
  )!
  const layer = composerLayer()
  const card = document.createElement('div')
  card.setAttribute('data-appearance-part', 'composer')
  layer.append(card)
  slot.append(layer)
  return { float, card, layer, slot, space, track, restore }
}

test('the composer moves above the stage while a scene is open, and back', async () => {
  const rect = sized()
  try {
    const seen: Array<ComposerFloat | null> = []
    function Probe() {
      seen.push(useComposerFloat())
      return null
    }
    const { container } = await render(
      <>
        <Probe />
        <Shell />
      </>,
    )
    const float = await waitFor(() => seen.at(-1))
    const slot = container.querySelector<HTMLElement>('[data-slot]')!
    const space = container.querySelector<HTMLElement>('[data-placeholder]')!
    const layer = composerLayer()
    slot.append(layer)

    // Open: the element leaves the column for the float host, which takes the
    // track's box (left, width) and stands at the composer's foot.
    expect(placeComposer({ floating: true, layer, slot, space, float })).toBe(
      true,
    )
    expect(layer.parentElement).toBe(float.track)
    expect(float.host.style.left).toBe('100px')
    expect(float.host.style.width).toBe('800px')
    expect(float.host.style.bottom).toBe('80px')
    // The footer keeps the height the composer took away (its own padding
    // stands outside the box the composer had).
    expect(space.style.height).toBe('128px')

    // Back to the conversation: the same element, in its own place again.
    expect(placeComposer({ floating: false, layer, slot, space, float })).toBe(
      false,
    )
    expect(layer.parentElement).toBe(slot)
    expect(space.style.height).toBe('')
  } finally {
    rect.mockRestore()
  }
})

test('the float host is published for the composer slot to find (WP8)', async () => {
  const seen: Array<ComposerFloat | null> = []
  function Probe() {
    seen.push(useComposerFloat())
    return null
  }
  await render(
    <>
      <Probe />
      <Shell />
    </>,
  )
  const float = await waitFor(() => seen.at(-1))
  expect(float.host.hasAttribute('data-composer-float')).toBe(true)
  expect(float.host.contains(float.track)).toBe(true)
  expect(float.track.hasAttribute('data-composer-float-track')).toBe(true)
})

test('the box is measured again when the column changes or the composer grows (WP1)', async () => {
  const boxes = new Map<string, DOMRect>([
    ['area', new DOMRect(0, 0, 1000, 700)],
    ['track', new DOMRect(100, 0, 800, 700)],
    ['footer', new DOMRect(100, 560, 800, 140)],
    ['composer', new DOMRect(120, 572, 760, 116)],
  ])
  const sizes = observeSizes()
  const { float, card, layer, slot, space, track, restore } =
    await shellWithComposer(boxes)
  const placement: ComposerPlacement = {
    floating: true,
    layer,
    slot,
    space,
    float,
  }
  try {
    expect(placeComposer(placement)).toBe(true)
    // The placeholder keeps the height the composer took away — the composer's
    // own height, not the footer's: the footer is down to the placeholder now.
    expect(space.style.height).toBe('116px')
    const foot = `${window.innerHeight - (700 - 12)}px`
    expect(float.host.style.bottom).toBe(foot)

    const stop = followComposerBox(placement)
    // A sidebar drag narrows the column and a dock resize moves its foot: the
    // composer keeps the track's new box without the window changing size.
    boxes.set('track', new DOMRect(140, 0, 620, 700))
    boxes.set('footer', new DOMRect(140, 520, 620, 180))
    sizes.fire(track)
    await nextFrame()
    expect(float.host.style.left).toBe('140px')
    expect(float.host.style.width).toBe('620px')
    expect(float.host.style.bottom).toBe(foot)

    // The composer takes a wrapped line: it grows upwards, the host's foot does
    // not move, and the placeholder grows with it.
    boxes.set('composer', new DOMRect(160, 532, 580, 156))
    sizes.fire(card)
    await nextFrame()
    expect(space.style.height).toBe('156px')
    expect(float.host.style.bottom).toBe(foot)

    // A window resize is a re-measure too, whatever the observers said.
    boxes.set('track', new DOMRect(0, 0, 1000, 700))
    boxes.set('footer', new DOMRect(0, 540, 1000, 160))
    window.dispatchEvent(new Event('resize'))
    await nextFrame()
    expect(float.host.style.width).toBe('1000px')
    expect(float.host.style.left).toBe('0px')
    stop()
  } finally {
    sizes.stop()
    restore()
  }
})

test('the editor is the same element after the move: draft, caret and focus (TR-05)', async () => {
  const boxes = new Map<string, DOMRect>([
    ['area', new DOMRect(0, 0, 1000, 700)],
    ['track', new DOMRect(100, 0, 800, 700)],
    ['footer', new DOMRect(100, 560, 800, 140)],
  ])
  const { float, layer, slot, space, restore } = await shellWithComposer(boxes)
  try {
    // What the composer renders into the layer: an editor with a draft in it,
    // the caret three characters in, and the person's focus on it.
    const editor = document.createElement('textarea')
    editor.value = 'a draft'
    layer.append(editor)
    editor.focus()
    editor.setSelectionRange(3, 3)
    const placement: ComposerPlacement = {
      floating: true,
      layer,
      slot,
      space,
      float,
    }
    expect(placeComposer(placement)).toBe(true)
    // The element moved; it was not remounted. Moving a node takes focus with
    // it, so the composer holds the person where they were writing.
    expect(layer.contains(editor)).toBe(true)
    expect(layer.parentElement).toBe(float.track)
    expect(document.activeElement).toBe(editor)
    expect(editor.value).toBe('a draft')
    expect(editor.selectionStart).toBe(3)

    placeComposer({ ...placement, floating: false })
    expect(layer.parentElement).toBe(slot)
    expect(document.activeElement).toBe(editor)
    expect(editor.value).toBe('a draft')
  } finally {
    restore()
  }
})

test('the scene keeps its presses: the layer takes none, the composer’s box does (AC-05)', async () => {
  const seen: Array<ComposerFloat | null> = []
  function Probe() {
    seen.push(useComposerFloat())
    return null
  }
  const { container } = await render(
    <>
      <Probe />
      <Shell />
    </>,
  )
  const float = await waitFor(() => seen.at(-1))
  const slot = container.querySelector<HTMLElement>('[data-slot]')!
  const space = container.querySelector<HTMLElement>('[data-placeholder]')!
  const layer = composerLayer()
  const card = document.createElement('div')
  card.setAttribute('data-appearance-part', 'composer')
  layer.append(card)
  slot.append(layer)
  const rect = sized()
  try {
    // The layer spans the column — it has to, so the composer's own sizing
    // rules compute the box they compute in the thread — and nothing of it but
    // the composer's own track takes a press: a person pressing the scene
    // beside the composer presses the scene.
    expect(float.host.className).toContain('pointer-events-none')
    expect(float.track.className).toContain('pointer-events-auto')
    placeComposer({ floating: true, layer, slot, space, float })
    expect(float.host.style.left).toBe('100px')
    expect(float.host.style.width).toBe('800px')
    expect(float.host.style.bottom).toBe('80px')
    // And the layer is only as tall as what it carries: no height is written on
    // it, so the box that floats over the workspace is the composer's own.
    expect(float.host.style.height).toBe('')
    // The pressable box is the composer's: the card stands in the track, and the
    // track is the one element of the layer that takes a press.
    expect(float.track.contains(card)).toBe(true)
    expect(float.host.contains(float.track)).toBe(true)
  } finally {
    rect.mockRestore()
  }
})

test('the float is an overlay of the frame, so what floats beside it keeps clear (AC-05)', async () => {
  const boxes = new Map<string, DOMRect>([
    ['area', new DOMRect(0, 0, 1000, 700)],
    ['track', new DOMRect(100, 0, 800, 700)],
    ['footer', new DOMRect(100, 560, 800, 140)],
    ['composer', new DOMRect(120, 572, 760, 116)],
  ])
  const sizes = observeSizes()
  const heard: Array<number> = []
  const stop = onKeepClearChange(() => heard.push(heard.length))
  const { float, restore } = await shellWithComposer(boxes)
  try {
    // The dock that floats over the same picture reads this list: it is what
    // keeps a control out from under the composer instead of under it, where the
    // press would be the composer's.
    expect(keepClearRegions()).toContain(float.track)
    const told = heard.length
    sizes.fire(float.track)
    // Its box changed — it floated, or it grew a line — so the frame is told
    // where it is again, not only once at mount.
    expect(heard.length).toBeGreaterThan(told)
  } finally {
    stop()
    sizes.stop()
    restore()
    cleanup()
  }
  expect(keepClearRegions()).not.toContain(float.track)
})

test('artifact composer slot applies dark stage tone, bottom inset lift, drag offset, and clean reset', async () => {
  const seen: Array<ComposerFloat | null> = []
  function Probe() {
    seen.push(useComposerFloat())
    return null
  }
  await render(
    <>
      <Probe />
      <Shell />
    </>,
  )
  const float = await waitFor(() => seen.at(-1))
  expect(float).not.toBeNull()
  try {
    act(() => {
      useArtifactComposerSlot.getState().setArtifactSlot({
        active: true,
        draggable: true,
        stageTone: 'dark',
        bottomInsetPx: 240,
      })
    })
    expect(float!.host.getAttribute('data-stage-tone')).toBe('dark')
    expect(float!.host.classList.contains('dark')).toBe(true)
    // The tone picks one of the theme's own ink schemes and nothing else: the
    // host is a scope of the root's palette and preset, so the palette's dark
    // blocks match it as they match the page.
    const { palette, preset } = useAppearance.getState().appearance
    expect(float.host.getAttribute('data-theme-scope')).toBe('dark')
    expect(float.host.getAttribute('data-palette')).toBe(palette)
    expect(float.host.getAttribute('data-appearance-preset')).toBe(preset)
    expect(float!.track.style.transform).toBe('translate3d(0px, -240px, 0)')

    // A light stage on any page: the theme's light scheme, without the class.
    act(() => {
      useArtifactComposerSlot.getState().setArtifactSlot({ stageTone: 'light' })
    })
    expect(float.host.getAttribute('data-stage-tone')).toBe('light')
    expect(float.host.getAttribute('data-theme-scope')).toBe('light')
    expect(float.host.classList.contains('dark')).toBe(false)
    expect(float.host.getAttribute('data-palette')).toBe(palette)

    act(() => {
      useArtifactComposerSlot.getState().setDragOffset({ x: 32, y: -48 })
      useArtifactComposerSlot.getState().setDragging(true)
      useArtifactComposerSlot.getState().announce('Composer moved.')
    })
    expect(float!.host.getAttribute('data-composer-moved')).toBe('true')
    expect(float!.track.style.transform).toBe('translate3d(32px, -48px, 0)')
    expect(useArtifactComposerSlot.getState().announcement).toBe('Composer moved.')

    act(() => {
      useArtifactComposerSlot.getState().clearArtifactSlot()
    })
    expect(float!.host.getAttribute('data-stage-tone')).toBeNull()
    expect(float!.host.classList.contains('dark')).toBe(false)
    // With no stage the host carries no scope: the composer is the page's own.
    expect(float.host.getAttribute('data-theme-scope')).toBeNull()
    expect(float.host.getAttribute('data-palette')).toBeNull()
    expect(float.host.getAttribute('data-appearance-preset')).toBeNull()
    expect(float!.host.getAttribute('data-composer-moved')).toBeNull()
    expect(float!.track.style.transform).toBe('')
  } finally {
    useArtifactComposerSlot.getState().clearArtifactSlot()
  }
})

// The composer over a stage is the theme's glass: the stage gives it its
// colour and the theme its ink. A fixed palette for it (a navy slab over every
// stage, in every theme) is the mistake this guards against, so no rule that
// dresses a stage scope or a floated surface may write a colour of its own.
test('no stage-scope or floated-surface rule writes a literal colour', () => {
  const literal = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab)\(\s*[\d.]/
  // The check itself: it must see the literals it is there to refuse.
  expect(literal.test('--surface-composer: #0f1726;')).toBe(true)
  expect(literal.test('--liquid-fallback: rgb(15 23 38 / 0.88);')).toBe(true)
  expect(literal.test('--lg-tone: var(--composer-glass-tone);')).toBe(false)
  expect(literal.test('box-shadow: 0 1px 2px rgb(var(--shadow-tint) / 0.1);')).toBe(false)

  const css = ['src/styles.css', 'src/appearance.css']
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((match) => ({ selector: match[1]!.trim(), body: match[2]! }))
    .filter(
      ({ selector }) =>
        /data-theme-scope|data-composer-float|data-navigation-float|data-stage-tone|data-stage-pill/.test(
          selector,
        ) &&
        // The root's own blocks, which a scope shares, hold the theme's values.
        !selector.includes(':root'),
    )
  // The scope, the two floated surfaces and the stage inks are all found.
  expect(rules.length).toBeGreaterThanOrEqual(6)
  expect(rules.some(({ selector }) => selector.includes('data-composer-float'))).toBe(true)
  expect(rules.filter(({ body }) => literal.test(body)).map(({ selector }) => selector)).toEqual([])
})
