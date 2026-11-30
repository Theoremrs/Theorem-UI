// SOURCING: none — bun:test over ./presence-target and ./presence (IDE-035, IDE-038, SDK-015)
import { describe, expect, test } from 'bun:test'
import { boxAt, presenceTarget } from './presence'
import type { Box, PresenceInput } from './presence'
import { overlayOf, protectedBoxes, resolveTarget } from './presence-target'
import type { Locator, PresenceTarget, PresenceView } from './presence-target'

const LINE = 16
const CELL = 8
const FILE = { type: 'document', id: 'src/a.ts' }

/** An editor pane: lines of fixed height, scrolled by an offset, at a revision, with some lines folded away. */
function editor(
  over: {
    revision?: number
    scrollLines?: number
    shown?: boolean
    viewport?: Box
    folded?: ReadonlySet<number>
    held?: boolean
  } = {},
): PresenceView {
  const folded = over.folded ?? new Set<number>()
  return {
    id: 'ide.editor',
    shown: over.shown ?? true,
    viewport: over.viewport ?? { left: 0, top: 0, right: 640, bottom: 320 },
    transform: { scale: 1, x: 0, y: -(over.scrollLines ?? 0) * LINE },
    revisionOf: (resource) =>
      over.held === false || resource.id !== FILE.id
        ? undefined
        : (over.revision ?? 4),
    locate: (_resource, locator: Locator) => {
      if (locator.kind !== 'range' || folded.has(locator.start.line))
        return undefined
      return {
        left: locator.start.character * CELL,
        top: locator.start.line * LINE,
        right: locator.end.character * CELL,
        bottom: (locator.end.line + 1) * LINE,
      }
    },
  }
}

const target = (over: Partial<PresenceTarget> = {}): PresenceTarget => ({
  agentId: 'theo',
  session: 's1',
  view: 'ide.editor',
  resource: FILE,
  revision: 4,
  locator: {
    kind: 'range',
    start: { line: 5, character: 2 },
    end: { line: 5, character: 12 },
  },
  ...over,
})

const lookup = (view: PresenceView | undefined) => (id: string) =>
  view && view.id === id ? view : undefined

describe('IDE-035 and SDK-015: a target is semantic and resolved when drawn', () => {
  test('a range resolves to the geometry the view has now, and follows a scroll', () => {
    const top = resolveTarget(target(), lookup(editor()))
    expect(top).toMatchObject({
      status: 'placed',
      box: { left: 16, top: 80, right: 96, bottom: 96 },
      revision: 4,
    })
    const scrolled = resolveTarget(target(), lookup(editor({ scrollLines: 3 })))
    expect(scrolled).toMatchObject({
      status: 'placed',
      box: { left: 16, top: 32, right: 96, bottom: 48 },
    })
  })

  test('scrolled out of the view it is offscreen: the reference stays, no position is invented', () => {
    const away = resolveTarget(target(), lookup(editor({ scrollLines: 30 })))
    expect(away.status).toBe('offscreen')
    expect(away).not.toHaveProperty('box')
    expect(away).toMatchObject({ contentBox: { top: 80 }, revision: 4 })
  })

  test('the source changed: the highlight is withdrawn, not drawn at its old lines', () => {
    const edited = resolveTarget(target(), lookup(editor({ revision: 5 })))
    expect(edited).toEqual({ status: 'withdrawn', reason: 'stale_revision' })
  })

  test('the same revision is the only one that resolves', () => {
    for (const revision of [3, 5, 100])
      expect(resolveTarget(target(), lookup(editor({ revision }))).status).toBe(
        'withdrawn',
      )
    expect(
      resolveTarget(target(), lookup(editor({ revision: 4 }))).status,
    ).toBe('placed')
  })

  test('a pane that is hidden, missing, closed on the file, or folded over the range withdraws it', () => {
    expect(
      resolveTarget(target(), lookup(editor({ shown: false }))),
    ).toMatchObject({ status: 'withdrawn', reason: 'view_hidden' })
    expect(resolveTarget(target(), lookup(undefined))).toMatchObject({
      status: 'withdrawn',
      reason: 'view_missing',
    })
    expect(
      resolveTarget(target(), lookup(editor({ held: false }))),
    ).toMatchObject({ status: 'withdrawn', reason: 'resource_gone' })
    expect(
      resolveTarget(target(), lookup(editor({ folded: new Set([5]) }))),
    ).toMatchObject({ status: 'withdrawn', reason: 'unplaceable' })
  })

  test('the pane is resized: the highlight is clipped to the new viewport, and gone when the range is outside it', () => {
    const narrow = editor({
      viewport: { left: 0, top: 0, right: 60, bottom: 320 },
    })
    expect(resolveTarget(target(), lookup(narrow))).toMatchObject({
      status: 'placed',
      box: { left: 16, right: 60 },
    })
    const short = editor({
      viewport: { left: 0, top: 0, right: 640, bottom: 64 },
    })
    expect(resolveTarget(target(), lookup(short)).status).toBe('offscreen')
  })

  test('there is never a placed result at coordinates the view does not give now', () => {
    // Every frame of a scroll and a resize, then an edit: whatever is placed lies inside the viewport and at the line the view reports.
    for (let scrollLines = 0; scrollLines < 40; scrollLines++) {
      const view = editor({ scrollLines })
      const r = resolveTarget(target(), lookup(view))
      if (r.status === 'placed') {
        expect(r.box.top).toBe(5 * LINE - scrollLines * LINE)
        expect(r.box.top).toBeGreaterThanOrEqual(view.viewport.top)
        expect(r.box.bottom).toBeLessThanOrEqual(view.viewport.bottom)
      } else {
        expect(r).not.toHaveProperty('box')
      }
    }
  })

  test('task and criterion references ride every outcome, withdrawn included', () => {
    const refs = { goal: 'g1', task: 't7', criteria: ['c1', 'c2'] }
    expect(resolveTarget(target({ refs }), lookup(editor()))).toMatchObject({
      refs,
    })
    expect(
      resolveTarget(target({ refs }), lookup(editor({ revision: 9 }))),
    ).toMatchObject({ status: 'withdrawn', refs })
  })
})

describe('IDE-038: presence protects input and owns nothing', () => {
  const caret: Box = { left: 100, top: 80, right: 102, bottom: 96 }
  const popup: Box = { left: 100, top: 100, right: 260, bottom: 200 }
  const preedit: Box = { left: 100, top: 80, right: 140, bottom: 96 }

  test('a highlight that would cover the caret, a popup or an IME preedit is not drawn', () => {
    const view = lookup(editor())
    const over = target({
      locator: {
        kind: 'range',
        start: { line: 5, character: 10 },
        end: { line: 5, character: 14 },
      },
    })
    expect(resolveTarget(over, view, { caret }).status).toBe('protected')
    expect(resolveTarget(over, view, { preedit }).status).toBe('protected')
    const below = target({
      locator: {
        kind: 'range',
        start: { line: 7, character: 12 },
        end: { line: 7, character: 20 },
      },
    })
    expect(resolveTarget(below, view, { popups: [popup] }).status).toBe(
      'protected',
    )
    // Away from every protected region the same highlight is drawn.
    expect(resolveTarget(below, view, { caret }).status).toBe('placed')
  })

  test('what is drawn is inert: no pointer events, no focus, no layout, no authority', () => {
    const placed = resolveTarget(target(), lookup(editor()))
    expect(overlayOf(placed, editor())).toEqual({
      box: { left: 16, top: 80, right: 96, bottom: 96 },
      pointerEvents: 'none',
      focusable: false,
      reservesLayout: false,
      authority: 'unchanged',
    })
    expect(
      overlayOf({ status: 'withdrawn', reason: 'stale_revision' }),
    ).toBeUndefined()
    expect(overlayOf({ status: 'protected', revision: 4 })).toBeUndefined()
  })

  test('resolving reads the view and changes nothing of it', () => {
    const view = editor()
    const reads: string[] = []
    const watched: PresenceView = {
      ...view,
      revisionOf: (r) => (reads.push('revision'), view.revisionOf(r)),
      locate: (r, l) => (reads.push('locate'), view.locate(r, l)),
    }
    const before = JSON.stringify({ ...view, locate: 0, revisionOf: 0 })
    resolveTarget(target(), lookup(watched))
    expect(reads).toEqual(['revision', 'locate'])
    expect(JSON.stringify({ ...watched, locate: 0, revisionOf: 0 })).toBe(
      before,
    )
  })

  test('the face crosses the pane with the caret, popup and handles as the existing placement avoid set, and never lands on them', () => {
    const bounds: Box = { left: 0, top: 0, right: 640, bottom: 320 }
    const handle: Box = { left: 318, top: 0, right: 322, bottom: 320 }
    const regions = protectedBoxes({
      caret,
      preedit,
      popups: [popup],
      handles: [handle],
    })
    expect(regions).toHaveLength(4)
    const size = { width: 64, height: 41 }
    const input = (previous?: { x: number; y: number }): PresenceInput => ({
      bounds,
      panes: [{ box: bounds, strip: { ...bounds, bottom: 18 } }],
      anchor: bounds,
      size,
      avoid: regions,
      others: [],
      ...(previous ? { previous } : {}),
    })
    // Started right on top of the caret, then at the popup, then astride the handle: it ends clear of all of them.
    for (const previous of [
      { x: 101, y: 88 },
      { x: 180, y: 150 },
      { x: 320, y: 160 },
    ]) {
      const at = presenceTarget(input(previous))
      const box = boxAt(at, size)
      for (const region of regions)
        expect(
          box.left < region.right &&
            region.left < box.right &&
            box.top < region.bottom &&
            region.top < box.bottom,
        ).toBe(false)
    }
  })
})
