// SOURCING: none — bun:test over ./workbench-presence, rendered into happy-dom through test/blocks/render; a stub stands in for the wasm workbench's layout geometry and occupancy, and lib/face/store's `mounted` is set as the page's FaceStage would set it
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render } from '../../../test/blocks/render'
import { useFaceStage } from '@/lib/face/store'
import { boxAt, restingPoint } from '@/lib/workbench/presence'
import { usePresencePreference } from '@/lib/workbench/presence-preference'
import { useChosenAgent } from '@/lib/theorem/organization-agents'
import type { LayoutGeometry } from './layout-geometry'
import { toBox } from './layout-geometry'
import {
  PRESENCE_INTERVAL_MS,
  PRESENCE_SIZE,
  THEO,
  WorkbenchPresence,
  presenceInput,
} from './workbench-presence'

const cell = { width: 9, height: 18 }

const pane = (
  group: number,
  x: number,
  kind: string | null,
  focused = false,
) => ({
  group,
  rect: { x, y: 0, width: 48, height: 40 },
  strip: { x, y: 0, width: 48, height: 1 },
  body: { x, y: 1, width: 48, height: 39 },
  focused,
  overlay: false,
  panel: kind ? { id: `p${group}`, kind, title: kind } : null,
})

/** A shell on the left, focused, and a Theo panel on the right. */
const geometry: LayoutGeometry = {
  area: { x: 1, y: 0, width: 98, height: 40 },
  presentation: 'tiled',
  immersive: true,
  gutterCols: 2,
  marginCols: 1,
  panes: [pane(1, 1, 'shell', true), pane(2, 51, 'theo')],
  splitters: [],
  caret: { x: 10, y: 30, width: 1, height: 1 },
}

describe('what the placement is given', () => {
  test('it works toward the Theo panel, not the focused pane', () => {
    const input = presenceInput(geometry, cell)
    expect(input.anchor).toEqual(toBox(geometry.panes[1]!.rect, cell))
  })

  test('with no Theo panel it works toward the focused pane', () => {
    const input = presenceInput(
      { ...geometry, panes: [pane(1, 1, 'shell', true), pane(2, 51, 'files')] },
      cell,
    )
    expect(input.anchor).toEqual(toBox(geometry.panes[0]!.rect, cell))
  })

  test('the caret and the characters typed after it are kept clear', () => {
    const [caret] = presenceInput(geometry, cell).avoid
    expect(caret!.left).toBeLessThan(10 * cell.width)
    expect(caret!.right).toBeGreaterThan(15 * cell.width)
    expect([caret!.top, caret!.bottom]).toEqual([30 * cell.height, 31 * cell.height])
  })

  test('occupancy is the fraction of a box’s cells that hold text', () => {
    const asked: number[][] = []
    const input = presenceInput(geometry, cell, {
      host: {
        occupied: (x, y, w, h) => {
          asked.push([x, y, w, h])
          return (w * h) / 2
        },
      },
    })
    expect(input.occupied!({ left: 90, top: 36, right: 180, bottom: 72 })).toBe(0.5)
    expect(asked).toEqual([[10, 2, 10, 2]])
  })
})

function stubHost(frame: LayoutGeometry) {
  const presence: boolean[] = []
  return {
    presence,
    host: {
      layout_geometry: (since: number) =>
        since === 1 ? undefined : JSON.stringify({ epoch: 1, geometry: frame }),
      cell_size: () => JSON.stringify(cell),
      set_presence: (on: boolean) => void presence.push(on),
      occupied: () => 0,
    },
  }
}

const frames = (n: number) =>
  act(async () => {
    for (let i = 0; i < n; i++)
      await new Promise((done) => requestAnimationFrame(() => done(null)))
  })

const perch = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-face-perch="workspace"]')

beforeEach(() => {
  useFaceStage.setState({ mounted: true })
  usePresencePreference.setState({ modes: {} })
})
afterEach(async () => {
  await cleanup()
  useFaceStage.setState({ mounted: false })
})

describe('WorkbenchPresence', () => {
  test('lays a pass-through perch over the workspace, sized for the face', async () => {
    const { host, presence } = stubHost(geometry)
    const { container } = await render(<WorkbenchPresence host={host} />)
    await frames(3)
    const at = perch(container)!
    expect(at).not.toBeNull()
    expect(at.hasAttribute('data-face-pass')).toBe(true)
    expect(at.hasAttribute('data-face-hide')).toBe(false)
    expect(at.getAttribute('data-face-cap')).toBe('2')
    expect(at.style.width).toBe(`${PRESENCE_SIZE.width}px`)
    // Nothing in the layer takes the pointer.
    expect(
      container.querySelector('[data-workbench-presence]')!.getAttribute('class'),
    ).toContain('pointer-events-none')
    // Free: the core is asked to keep its occupancy.
    expect(presence).toEqual([true])
  })

  test('still: it rests at the Theo panel’s corner and the core keeps no occupancy', async () => {
    usePresencePreference.getState().setMode(THEO, 'still')
    const { host, presence } = stubHost(geometry)
    const { container } = await render(<WorkbenchPresence host={host} />)
    await frames(3)
    const at = perch(container)!
    const rest = restingPoint(
      toBox(geometry.panes[1]!.rect, cell),
      toBox(geometry.area, cell),
      PRESENCE_SIZE,
      cell.height,
    )
    const box = boxAt(rest, PRESENCE_SIZE)
    expect(at.style.left).toBe(`${box.left}px`)
    expect(at.style.top).toBe(`${box.top}px`)
    expect(presence).toEqual([])
  })

  test('hidden: the perch tells the face not to be drawn in the workspace', async () => {
    usePresencePreference.getState().setMode(THEO, 'hidden')
    const { host } = stubHost(geometry)
    const { container } = await render(<WorkbenchPresence host={host} />)
    await frames(3)
    expect(perch(container)!.hasAttribute('data-face-hide')).toBe(true)
  })

  test('it moves out of the pointer’s way', async () => {
    const { host } = stubHost(geometry)
    const { container } = await render(<WorkbenchPresence host={host} />)
    await frames(3)
    const at = perch(container)!
    const before = `${at.style.left},${at.style.top}`
    const x = parseFloat(at.style.left) + PRESENCE_SIZE.width / 2
    const y = parseFloat(at.style.top) + PRESENCE_SIZE.height / 2
    await act(async () => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y }))
      await new Promise((done) => setTimeout(done, PRESENCE_INTERVAL_MS * 2))
    })
    const after = perch(container)!
    expect(`${after.style.left},${after.style.top}`).not.toBe(before)
  })

  test('nothing while the face is off or the workspace is not immersive', async () => {
    useFaceStage.setState({ mounted: false })
    const off = stubHost(geometry)
    const first = await render(<WorkbenchPresence host={off.host} />)
    await frames(3)
    expect(first.container.querySelector('[data-workbench-presence]')).toBeNull()
    useFaceStage.setState({ mounted: true })
    const flat = stubHost({ ...geometry, immersive: false })
    const second = await render(<WorkbenchPresence host={flat.host} />)
    await frames(3)
    expect(second.container.querySelector('[data-workbench-presence]')).toBeNull()
  })
})

describe('the other agents', () => {
  const agents = [
    { agentId: 'a-theo', name: 'Theo', primary: true, representation: { kind: 'theo' as const } },
    { agentId: 'a-ada', name: 'Ada', primary: false, representation: { kind: 'mark' as const } },
    { agentId: 'a-ops', name: 'Ops', primary: false, representation: { kind: 'terminal' as const } },
  ]
  const conversation = (group: number, x: number, thread: string) => ({
    ...pane(group, x, 'side-chat'),
    panel: {
      id: `p${group}`,
      kind: 'side-chat',
      title: 'Side chat',
      resource: { type: 'conversation', project: 'p', thread },
    },
  })
  /** Theo's panel, and two side chats the person addressed to Ada and Ops. */
  const many: LayoutGeometry = {
    ...geometry,
    area: { x: 1, y: 0, width: 148, height: 40 },
    panes: [pane(1, 1, 'theo', true), conversation(2, 51, 't-ada'), conversation(3, 101, 't-ops')],
  }
  const marks = (container: HTMLElement) => [
    ...container.querySelectorAll<HTMLElement>('[data-workbench-mark]'),
  ]

  beforeEach(() => {
    useChosenAgent.setState({
      recipients: {
        't-ada': { agentId: 'a-ada', organizationId: null },
        't-ops': { agentId: 'a-ops', organizationId: null },
      },
    })
  })
  afterEach(() => useChosenAgent.setState({ recipients: {} }))

  test('each agent a pane’s conversation addresses has a mark near that pane, apart from the face', async () => {
    const { host } = stubHost(many)
    const { container } = await render(<WorkbenchPresence host={host} agents={agents} />)
    await frames(3)
    const [ada, ops] = marks(container)
    expect([ada!.getAttribute('aria-label'), ops!.getAttribute('aria-label')]).toEqual(['Ada', 'Ops'])
    expect([ada!.dataset.workbenchMark, ops!.dataset.workbenchMark]).toEqual(['mark', 'terminal'])
    expect(ada!.textContent).toBe('A')
    expect(ops!.textContent).toBe('>_')
    // Near its own pane: Ada's side chat spans columns 51..99.
    const left = parseFloat(ada!.style.left)
    expect(left).toBeGreaterThan(51 * cell.width - 64)
    expect(left).toBeLessThan(99 * cell.width)
    // The face is still the one perch.
    expect(container.querySelectorAll('[data-face-perch]').length).toBe(1)
  })

  test('a state shows only as its owner reports it, in words as well as a glyph', async () => {
    const { host } = stubHost(many)
    const { container } = await render(
      <WorkbenchPresence
        host={host}
        agents={agents}
        executionOf={(thread) => (thread === 't-ada' ? 'waiting' : undefined)}
      />,
    )
    await frames(3)
    const [ada, ops] = marks(container)
    expect(ada!.getAttribute('aria-label')).toBe('Ada, waiting on you')
    expect(ada!.dataset.execution).toBe('waiting')
    expect(ops!.getAttribute('aria-label')).toBe('Ops')
    expect(ops!.dataset.execution).toBeUndefined()
  })

  test('each keeps its own mode, and marks stay while the face is off', async () => {
    usePresencePreference.getState().setMode('a-ops', 'hidden')
    useFaceStage.setState({ mounted: false })
    const { host } = stubHost(many)
    const { container } = await render(<WorkbenchPresence host={host} agents={agents} />)
    await frames(3)
    expect(marks(container).map((m) => m.getAttribute('aria-label'))).toEqual(['Ada'])
    expect(perch(container)).toBeNull()
  })

  test('a shell pane brings nobody, whatever it prints', async () => {
    const { host } = stubHost({ ...many, panes: [pane(1, 1, 'shell', true)] })
    const { container } = await render(<WorkbenchPresence host={host} agents={agents} />)
    await frames(3)
    expect(marks(container)).toEqual([])
  })
})

describe('an inactive workspace', () => {
  test('a hidden page does not reconsider where anyone is', async () => {
    const { host } = stubHost(geometry)
    const { container } = await render(<WorkbenchPresence host={host} />)
    await frames(3)
    const before = `${perch(container)!.style.left},${perch(container)!.style.top}`
    const hidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden')
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    try {
      const at = perch(container)!
      const x = parseFloat(at.style.left) + PRESENCE_SIZE.width / 2
      const y = parseFloat(at.style.top) + PRESENCE_SIZE.height / 2
      await act(async () => {
        window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y }))
        await new Promise((done) => setTimeout(done, PRESENCE_INTERVAL_MS * 2))
      })
      expect(`${perch(container)!.style.left},${perch(container)!.style.top}`).toBe(before)
    } finally {
      delete (document as { hidden?: boolean }).hidden
      if (hidden) Object.defineProperty(Document.prototype, 'hidden', hidden)
    }
  })
})
