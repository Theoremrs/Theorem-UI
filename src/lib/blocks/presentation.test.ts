// SOURCING: bun:test over presentation.ts, with the frame's end of the bridge
// served as a real page serves it (rpcOver over a MessageChannel).
import { afterEach, expect, spyOn, test } from 'bun:test'
import type { FrameConnection } from './executor'
import {
  computePresentationSafeArea,
  followPresentation,
  frameVisible,
  hostExclusions,
  inlineFillHeight,
} from './presentation'
import {
  applyPresentation,
  onPresentation,
  presentationNow,
  whenPresentationRead,
} from './sandbox/presentation'
import { rpcOver, serve } from './sandbox/protocol'
import type { Presentation, SandboxMethods } from './sandbox/protocol'
import { observeSizes } from '../../../test/layout'

const open = new Set<() => void>()
afterEach(() => {
  for (const close of open) close()
  open.clear()
})

/** The frame's end of the bridge, keeping each presentation the page sends it. */
function frameEnd() {
  const sent: Array<Presentation> = []
  const { port1, port2 } = new MessageChannel()
  serve<SandboxMethods, 'presentation.changed'>(
    rpcOver(port1),
    'presentation.changed',
    (params) => {
      sent.push(params)
      return null
    },
  )
  open.add(() => {
    port1.close()
    port2.close()
  })
  const connection = {
    connected: Promise.resolve(rpcOver(port2)),
  } as unknown as FrameConnection
  return { sent, connection }
}

/** Lets the port deliver what was sent. */
const deliver = () => new Promise((resolve) => setTimeout(resolve, 10))

/** Lets the page's next animation frame run: a throttled re-measure lands there. */
const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))

/** An element of the page, with the size this test says the browser gave it. */
function sized(tag: string, size: { width?: number; height?: number }) {
  const element = document.createElement(tag)
  document.body.append(element)
  Object.defineProperty(element, 'clientWidth', {
    value: size.width ?? 0,
    configurable: true,
  })
  Object.defineProperty(element, 'clientHeight', {
    value: size.height ?? 0,
    configurable: true,
  })
  return element
}

/** The room a holder gives a frame: an element of the view, not an ancestor. */
function roomOfHeight(height: { value: number }) {
  const room = document.createElement('div')
  Object.defineProperty(room, 'clientHeight', {
    get: () => height.value,
    configurable: true,
  })
  return room
}

test('a frame in a panel is told the room its holder gives it, and again when the room changes (D2)', async () => {
  const { sent, connection } = frameEnd()
  const element = sized('div', { width: 800 })
  const height = { value: 540 }
  const presenting = followPresentation(connection, element, () => 'panel', {
    room: () => roomOfHeight(height),
  })
  await deliver()
  expect(sent.at(-1)).toMatchObject({ mode: 'panel', width: 800, height: 540 })
  // The same presentation is not sent twice.
  presenting.update()
  await deliver()
  expect(sent).toHaveLength(1)
  height.value = 500
  presenting.update()
  await deliver()
  expect(sent.map((one) => one.height)).toEqual([540, 500])
  presenting.stop()
})

test('an inline frame is told the height it may fill, whatever room it is drawn in (D2)', async () => {
  const { sent, connection } = frameEnd()
  const element = sized('div', { width: 700 })
  const height = { value: 900 }
  const presenting = followPresentation(connection, element, () => 'inline', {
    room: () => roomOfHeight(height),
  })
  await deliver()
  expect(inlineFillHeight()).toBeGreaterThanOrEqual(360)
  expect(inlineFillHeight()).toBeLessThanOrEqual(720)
  expect(sent.at(-1)).toMatchObject({
    mode: 'inline',
    width: 700,
    height: inlineFillHeight(),
  })
  presenting.stop()
})

test('a frame in a panel with no published holder finds the room it is drawn in (D1)', async () => {
  const { sent, connection } = frameEnd()
  const room = sized('div', { height: 480 })
  room.setAttribute('data-presentation-room', '')
  const element = sized('div', { width: 600 })
  room.append(element)
  const presenting = followPresentation(connection, element, () => 'panel')
  await deliver()
  expect(sent.at(-1)).toMatchObject({ mode: 'panel', width: 600, height: 480 })
  presenting.stop()
})

test('the frame is told the device pixel ratio, the host overlays to keep clear of, and whether it is on screen (D5)', async () => {
  const { sent, connection } = frameEnd()
  const held = document.createElement('div')
  held.dataset.visible = 'true'
  document.body.append(held)
  const element = sized('div', { width: 800 })
  held.append(element)
  const exclusions = [{ x: 10, y: 20, width: 300, height: 60 }]
  const presenting = followPresentation(connection, element, () => 'expanded', {
    room: () => roomOfHeight({ value: 620 }),
    exclusions: () => exclusions,
    visible: () => frameVisible(element),
  })
  await deliver()
  expect(sent.at(-1)).toMatchObject({
    mode: 'expanded',
    height: 620,
    dpr: window.devicePixelRatio,
    exclusions,
    visible: true,
  })
  // The host takes the runtime off screen: the frame is told at once.
  held.dataset.visible = 'false'
  await deliver()
  expect(sent.at(-1)?.visible).toBe(false)
  presenting.stop()
})

test('a frame the host does not mark is on screen, and carries no fields the host did not send', async () => {
  const element = document.createElement('div')
  expect(frameVisible(element)).toBe(true)
  const { sent, connection } = frameEnd()
  const presenting = followPresentation(connection, element, () => 'panel', {
    room: () => roomOfHeight({ value: 400 }),
  })
  await deliver()
  const presentation = sent.at(-1)!
  expect(Object.keys(presentation).sort()).toEqual([
    'dpr',
    'height',
    'mode',
    'width',
  ])
  presenting.stop()
})

test('the host’s own overlays are given to a frame from its top left (D3, D5)', () => {
  // The frame sits in the workspace, under a composer and the App's menu, and
  // a zero-sized thing is not an overlay at all.
  const scroller = document.createElement('div')
  const frame = document.createElement('div')
  const composer = document.createElement('div')
  composer.dataset.runtimeExclusion = ''
  const menu = document.createElement('div')
  menu.dataset.runtimeExclusion = ''
  const spacer = document.createElement('div')
  spacer.dataset.runtimeExclusion = ''
  scroller.append(frame, composer, menu, spacer)
  document.body.append(scroller)
  const boxes = new Map<Element, DOMRect>([
    [frame, new DOMRect(40, 100, 800, 500)],
    [composer, new DOMRect(240, 560, 400, 140)],
    [menu, new DOMRect(760, 108, 40, 40)],
    [spacer, new DOMRect(0, 0, 0, 0)],
  ])
  const rect = spyOn(
    Element.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    return boxes.get(this) ?? new DOMRect(0, 0, 0, 0)
  })
  try {
    // Both are published, measured from the frame's own top left: the composer
    // is past the frame's foot here, and still where the host says it is.
    expect(hostExclusions(frame)).toEqual([
      { x: 200, y: 460, width: 400, height: 140 },
      { x: 720, y: 8, width: 40, height: 40 },
    ])
    // A frame with nothing over it is told nothing.
    boxes.set(composer, new DOMRect(0, 0, 0, 0))
    boxes.set(menu, new DOMRect(0, 0, 0, 0))
    expect(hostExclusions(frame)).toBeUndefined()
  } finally {
    rect.mockRestore()
    scroller.remove()
  }
})

test('a frame is told only about its own overlays, not another runtime’s (AP-08)', () => {
  // Two Apps run in the page at once. Each marks its own actions menu as an
  // overlay; a hidden runtime keeps its last transform, so its menu is still
  // where it was when it was taken off screen. Frame A must not be told to
  // keep clear of B's menu, which is nowhere near it — but the composer and
  // the host's own control belong to no runtime and stand over every frame.
  const mine = document.createElement('div')
  mine.dataset.slot = 'artifact-runtime'
  mine.dataset.visible = 'true'
  const frame = document.createElement('div')
  const menu = document.createElement('div')
  menu.dataset.runtimeExclusion = ''
  mine.append(frame, menu)
  const other = document.createElement('div')
  other.dataset.slot = 'artifact-runtime'
  other.dataset.visible = 'false'
  other.inert = true
  const stale = document.createElement('div')
  stale.dataset.runtimeExclusion = ''
  other.append(stale)
  const composer = document.createElement('div')
  composer.dataset.runtimeExclusion = ''
  const chrome = document.createElement('div')
  chrome.dataset.runtimeExclusion = ''
  document.body.append(mine, other, composer, chrome)
  const boxes = new Map<Element, DOMRect>([
    [frame, new DOMRect(0, 0, 800, 500)],
    [menu, new DOMRect(300, 200, 32, 32)],
    [stale, new DOMRect(950, 8, 32, 32)],
    [composer, new DOMRect(0, 460, 800, 120)],
    [chrome, new DOMRect(8, 8, 120, 36)],
  ])
  const rect = spyOn(
    Element.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    return boxes.get(this) ?? new DOMRect(0, 0, 0, 0)
  })
  try {
    expect(hostExclusions(frame)).toEqual([
      { x: 300, y: 200, width: 32, height: 32 },
      { x: 0, y: 460, width: 800, height: 120 },
      { x: 8, y: 8, width: 120, height: 36 },
    ])
  } finally {
    rect.mockRestore()
    mine.remove()
    other.remove()
    composer.remove()
    chrome.remove()
  }
})

test('an overlay the page has hidden or made inert is not one to keep clear of', () => {
  const frame = document.createElement('div')
  const shown = document.createElement('div')
  shown.dataset.runtimeExclusion = ''
  const behind = document.createElement('div')
  behind.inert = true
  const hidden = document.createElement('div')
  hidden.dataset.runtimeExclusion = ''
  behind.append(hidden)
  document.body.append(frame, shown, behind)
  const boxes = new Map<Element, DOMRect>([
    [frame, new DOMRect(0, 0, 800, 500)],
    [shown, new DOMRect(300, 200, 32, 32)],
    [hidden, new DOMRect(8, 8, 32, 32)],
  ])
  const rect = spyOn(
    Element.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    return boxes.get(this) ?? new DOMRect(0, 0, 0, 0)
  })
  try {
    expect(hostExclusions(frame)).toEqual([
      { x: 300, y: 200, width: 32, height: 32 },
    ])
  } finally {
    rect.mockRestore()
    frame.remove()
    shown.remove()
    behind.remove()
  }
})

test('a scroll moves the page’s overlays over the frame, so the frame is told again', async () => {
  // The composer sits in the transcript's scroll flow: scrolling moves it over
  // the frame without resizing either, and the frame must not keep sizing its
  // picture to where the composer was.
  const { sent, connection } = frameEnd()
  const scroller = document.createElement('div')
  const frame = document.createElement('div')
  const composer = document.createElement('div')
  composer.dataset.runtimeExclusion = ''
  scroller.append(frame, composer)
  document.body.append(scroller)
  const boxes = new Map<Element, DOMRect>([
    [frame, new DOMRect(0, 0, 800, 500)],
    [composer, new DOMRect(0, 400, 800, 120)],
  ])
  const rect = spyOn(
    Element.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    return boxes.get(this) ?? new DOMRect(0, 0, 0, 0)
  })
  const presenting = followPresentation(connection, frame, () => 'inline', {
    exclusions: () => hostExclusions(frame),
  })
  try {
    await deliver()
    expect(sent.at(-1)?.exclusions).toEqual([
      { x: 0, y: 400, width: 800, height: 120 },
    ])
    // The transcript scrolls by 200px: the composer now stands 200px higher.
    boxes.set(composer, new DOMRect(0, 200, 800, 120))
    window.dispatchEvent(new Event('scroll'))
    await nextFrame()
    await deliver()
    expect(sent.at(-1)?.exclusions).toEqual([
      { x: 0, y: 200, width: 800, height: 120 },
    ])
  } finally {
    presenting.stop()
    rect.mockRestore()
    scroller.remove()
  }
})

test('an overlay that grows over the frame tells it again, with nothing scrolled or resized (WP1)', async () => {
  // The composer floats over the scene's foot and grows where it is: a wrapped
  // line, an attachment, the slash menu. Nothing in the page scrolls or
  // resizes, so neither the frame's own size, the room's, nor the window says
  // so — the overlay's own box has to.
  const sizes = observeSizes()
  const { sent, connection } = frameEnd()
  const frame = document.createElement('div')
  const composer = document.createElement('div')
  composer.dataset.runtimeExclusion = ''
  document.body.append(frame, composer)
  const boxes = new Map<Element, DOMRect>([
    [frame, new DOMRect(0, 0, 1000, 700)],
    [composer, new DOMRect(100, 560, 800, 116)],
  ])
  const rect = spyOn(
    Element.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    return boxes.get(this) ?? new DOMRect(0, 0, 0, 0)
  })
  const presenting = followPresentation(connection, frame, () => 'expanded', {
    room: () => roomOfHeight({ value: 700 }),
    exclusions: () => hostExclusions(frame),
  })
  try {
    await deliver()
    expect(sent.at(-1)?.exclusions).toEqual([
      { x: 100, y: 560, width: 800, height: 116 },
    ])
    expect(sizes.watching(composer)).toBe(true)
    // It takes two more lines of the draft: 40px taller, its foot where it was.
    boxes.set(composer, new DOMRect(100, 520, 800, 156))
    sizes.fire(composer)
    await deliver()
    expect(sent.at(-1)?.exclusions).toEqual([
      { x: 100, y: 520, width: 800, height: 156 },
    ])
    expect(sent.at(-1)?.safeArea).toEqual({
      top: 0,
      right: 0,
      bottom: 180,
      left: 0,
    })
  } finally {
    presenting.stop()
    rect.mockRestore()
    sizes.stop()
    frame.remove()
    composer.remove()
  }
})

test('N-07 / AC-26: computePresentationSafeArea and applyPresentation derive safeArea, clearBounds, and CSS custom properties across floating sidebar, Show conversation, and composer', () => {
  const derived = computePresentationSafeArea(1390, 894, [
    // Floating glass sidebar over left 260px of full-bleed stage
    { x: 0, y: 0, width: 260, height: 894 },
    // "Show conversation" host pill shifted clear of sidebar
    { x: 268, y: 8, width: 148, height: 34 },
    // Floating glass composer centered in right column
    { x: 510, y: 760, width: 630, height: 118 },
  ])
  expect(derived.safeArea).toEqual({
    top: 42,
    right: 0,
    bottom: 134,
    left: 260,
  })
  expect(derived.clearBounds).toEqual({
    x: 260,
    y: 42,
    width: 1130,
    height: 718,
  })

  applyPresentation({
    mode: 'expanded',
    width: 1390,
    height: 894,
    safeArea: derived.safeArea,
    clearBounds: derived.clearBounds,
  })
  const rootStyle = document.documentElement.style
  expect(rootStyle.getPropertyValue('--theorem-safe-area-left')).toBe('260px')
  expect(rootStyle.getPropertyValue('--theorem-safe-area-top')).toBe('42px')
  expect(rootStyle.getPropertyValue('--theorem-safe-area-bottom')).toBe('134px')
  expect(rootStyle.getPropertyValue('--theorem-safe-area-right')).toBe('0px')
  expect(rootStyle.getPropertyValue('--theorem-clear-x')).toBe('260px')
  expect(rootStyle.getPropertyValue('--theorem-clear-width')).toBe('1130px')
})

test('an App that asks where it is shown is reported to the page once', () => {
  let told = 0
  whenPresentationRead(() => told++)
  presentationNow()
  presentationNow()
  onPresentation(() => {})()
  expect(told).toBe(1)
})
