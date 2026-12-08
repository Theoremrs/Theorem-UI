import { describe, expect, test } from 'bun:test'
import { deepFreeze } from './bounds'
import { parseEndingTable, selectEnding } from './ending'
import {
  EMPTY_OVERLAY,
  IDENTITY_CAMERA,
  applyControl,
  beatAt,
  cameraAt,
  composeLayers,
  layerStateAt,
  parseTimeline,
  stepFrom,
} from './narrative'
import type { NarrativeTimeline, SceneControl, SceneOverlay } from './narrative'
import { createRng } from './testing/prng'
import type { Rng } from './testing/prng'
import { EMPTY_VISITOR_WORK } from './work-projection'
import type { VisitorWorkProjection } from './work-projection'

const SCENE = {
  v: 1,
  chapters: [
    {
      id: 'arrival',
      beats: [
        { id: 'hello', span: [0, 0.25], layers: { title: { visible: true } } },
        {
          id: 'graph',
          span: [0.25, 0.5],
          layers: { graph: { visible: true }, title: { visible: false } },
          camera: { x: 10, y: 0, z: 0, zoom: 2 },
        },
      ],
    },
    {
      id: 'work',
      beats: [
        {
          id: 'surface',
          span: [0.625, 1],
          layers: {
            surface: { visible: true, pinned: true },
            detail: { expanded: true },
          },
          camera: { x: 10, y: 20, z: 0, zoom: 1 },
        },
      ],
    },
  ],
}

function timeline(raw: unknown = SCENE): NarrativeTimeline {
  const parsed = parseTimeline(raw)
  if (!parsed.ok) throw new Error(parsed.issues.join('\n'))
  return parsed.timeline
}

describe('timeline validation', () => {
  test('a valid timeline compiles to a frozen value', () => {
    const compiled = timeline()
    expect(compiled.beats.map((beat) => beat.id)).toEqual([
      'hello',
      'graph',
      'surface',
    ])
    expect(compiled.layerIds).toEqual(['title', 'graph', 'surface', 'detail'])
    expect(Object.isFrozen(compiled.beats[0]?.layers)).toBe(true)
  })

  const withBeats = (beats: Array<unknown>) => ({
    v: 1,
    chapters: [{ id: 'c', beats }],
  })
  test.each([
    [
      'overlapping spans',
      withBeats([
        { id: 'a', span: [0, 0.5], layers: {} },
        { id: 'b', span: [0.4, 1], layers: {} },
      ]),
    ],
    [
      'out of order spans',
      withBeats([
        { id: 'a', span: [0.5, 1], layers: {} },
        { id: 'b', span: [0, 0.5], layers: {} },
      ]),
    ],
    ['an empty span', withBeats([{ id: 'a', span: [0.5, 0.5], layers: {} }])],
    [
      'a span outside 0..1',
      withBeats([{ id: 'a', span: [0, 1.5], layers: {} }]),
    ],
    [
      'duplicate beat IDs',
      withBeats([
        { id: 'a', span: [0, 0.5], layers: {} },
        { id: 'a', span: [0.5, 1], layers: {} },
      ]),
    ],
    [
      'an unlisted key',
      withBeats([{ id: 'a', span: [0, 1], layers: {}, script: 'x()' }]),
    ],
    [
      'a bad layer directive',
      withBeats([{ id: 'a', span: [0, 1], layers: { l: { opacity: 1 } } }]),
    ],
    [
      'a zero zoom',
      withBeats([
        {
          id: 'a',
          span: [0, 1],
          layers: {},
          camera: { x: 0, y: 0, z: 0, zoom: 0 },
        },
      ]),
    ],
    ['no chapters', { v: 1, chapters: [] }],
  ])('%s are refused', (_label, raw) => {
    expect(parseTimeline(raw)).toMatchObject({ ok: false, reason: 'invalid' })
  })

  test('another version and an oversize timeline are refused by name', () => {
    expect(parseTimeline({ ...SCENE, v: 2 })).toMatchObject({
      ok: false,
      reason: 'unsupported_version',
    })
    const huge = withBeats([
      { id: 'a', span: [0, 1], layers: {}, pad: 'x'.repeat(70_000) },
    ])
    expect(parseTimeline(huge)).toMatchObject({
      ok: false,
      reason: 'too_large',
    })
  })
})

describe('beats over progress', () => {
  const compiled = timeline()

  test('the beat is the last one started; a gap holds the earlier beat', () => {
    expect(beatAt(compiled, 0)).toMatchObject({
      beat: 'hello',
      t: 0,
      within: true,
    })
    expect(beatAt(compiled, 0.125)).toMatchObject({ beat: 'hello', t: 0.5 })
    expect(beatAt(compiled, 0.25)).toMatchObject({ beat: 'graph', t: 0 })
    expect(beatAt(compiled, 0.55)).toMatchObject({
      beat: 'graph',
      t: 1,
      within: false,
    })
    expect(beatAt(compiled, 1)).toMatchObject({
      beat: 'surface',
      t: 1,
      within: true,
    })
    expect(beatAt(compiled, 7)).toMatchObject({ beat: 'surface' })
    expect(beatAt(compiled, Number.NaN)).toMatchObject({ beat: 'hello' })
  })

  test('before the first beat there is no beat and every layer is at rest', () => {
    const late = timeline({
      v: 1,
      chapters: [
        {
          id: 'c',
          beats: [
            { id: 'a', span: [0.5, 1], layers: { l: { visible: true } } },
          ],
        },
      ],
    })
    expect(beatAt(late, 0.2)).toBeNull()
    expect(layerStateAt(late, 0.2)).toEqual({
      l: { visible: false, pinned: false, expanded: false },
    })
    expect(cameraAt(late, 0.2)).toEqual(IDENTITY_CAMERA)
  })

  test('layer directives carry over until a later beat changes them', () => {
    expect(layerStateAt(compiled, 0.1)).toMatchObject({
      title: { visible: true },
      graph: { visible: false },
    })
    expect(layerStateAt(compiled, 0.3)).toMatchObject({
      title: { visible: false },
      graph: { visible: true },
    })
    expect(layerStateAt(compiled, 0.9)).toMatchObject({
      graph: { visible: true },
      surface: { visible: true, pinned: true },
      detail: { visible: false, expanded: true },
    })
  })

  test('the camera moves linearly across a beat; reduced motion gives its end', () => {
    expect(cameraAt(compiled, 0.25)).toEqual(IDENTITY_CAMERA)
    expect(cameraAt(compiled, 0.375)).toEqual({ x: 5, y: 0, z: 0, zoom: 1.5 })
    expect(cameraAt(compiled, 0.5)).toEqual({ x: 10, y: 0, z: 0, zoom: 2 })
    expect(cameraAt(compiled, 0.8125)).toEqual({
      x: 10,
      y: 10,
      z: 0,
      zoom: 1.5,
    })
    expect(cameraAt(compiled, 0.375, { reducedMotion: true })).toEqual({
      x: 10,
      y: 0,
      z: 0,
      zoom: 2,
    })
    expect(cameraAt(compiled, 0.8125, { reducedMotion: true })).toEqual({
      x: 10,
      y: 20,
      z: 0,
      zoom: 1,
    })
  })

  test('explicit steps move one beat and stop at the ends', () => {
    expect(stepFrom(compiled, 'hello', 1)).toEqual({
      beat: 'graph',
      chapter: 'arrival',
      index: 1,
      progress: 0.25,
    })
    expect(stepFrom(compiled, 'graph', 1)).toMatchObject({
      beat: 'surface',
      chapter: 'work',
      progress: 0.625,
    })
    expect(stepFrom(compiled, 'surface', 1)).toMatchObject({ beat: 'surface' })
    expect(stepFrom(compiled, 'hello', -1)).toMatchObject({ beat: 'hello' })
    expect(stepFrom(compiled, null, 1)).toMatchObject({ beat: 'hello' })
    expect(stepFrom(compiled, null, -1)).toBeNull()
    expect(stepFrom(compiled, 'missing', 1)).toBeNull()
  })
})

describe('reversible controls', () => {
  const compiled = timeline()

  test('pin, unpin, expand and collapse are overlay values with exact inverses', () => {
    const pinned = applyControl(compiled, EMPTY_OVERLAY, {
      kind: 'pin',
      layer: 'graph',
    })
    expect(pinned.overlay).toEqual({ layers: { graph: { pinned: true } } })
    expect(EMPTY_OVERLAY).toEqual({ layers: {} })
    const expanded = applyControl(compiled, pinned.overlay, {
      kind: 'expand',
      layer: 'graph',
    })
    expect(expanded.overlay).toEqual({
      layers: { graph: { pinned: true, expanded: true } },
    })
    expect(
      applyControl(compiled, expanded.overlay, expanded.inverse).overlay,
    ).toEqual(pinned.overlay)
    expect(
      applyControl(compiled, pinned.overlay, pinned.inverse).overlay,
    ).toEqual(EMPTY_OVERLAY)
  })

  test('a control for a layer the timeline does not name changes nothing', () => {
    const result = applyControl(compiled, EMPTY_OVERLAY, {
      kind: 'pin',
      layer: 'elsewhere',
    })
    expect(result).toMatchObject({ applied: false, overlay: EMPTY_OVERLAY })
  })

  test('the overlay composes over the authored state without changing it', () => {
    const base = layerStateAt(compiled, 0.1)
    const { overlay } = applyControl(compiled, EMPTY_OVERLAY, {
      kind: 'pin',
      layer: 'graph',
    })
    const composed = composeLayers(base, overlay)
    expect(composed.graph).toEqual({
      visible: true,
      pinned: true,
      expanded: false,
    })
    expect(base.graph).toEqual({
      visible: false,
      pinned: false,
      expanded: false,
    })
    const unpinned = applyControl(compiled, EMPTY_OVERLAY, {
      kind: 'unpin',
      layer: 'surface',
    }).overlay
    expect(
      composeLayers(layerStateAt(compiled, 0.9), unpinned).surface,
    ).toEqual({
      visible: true,
      pinned: false,
      expanded: false,
    })
  })
})

function randomScene(rng: Rng): unknown {
  const layerPool = ['sky', 'graph', 'surface', 'detail', 'ending', 'collage']
  const beatCount = rng.int(1, 12)
  const cuts = Array.from({ length: beatCount * 2 }, () => rng.next()).sort(
    (a, b) => a - b,
  )
  const beats = Array.from({ length: beatCount }, (_, i) => {
    const start = cuts[i * 2] as number
    const end = Math.max(cuts[i * 2 + 1] as number, start + 1e-6)
    const layers: Record<string, Record<string, boolean>> = {}
    for (const layer of layerPool) {
      if (!rng.chance(0.4)) continue
      const directive: Record<string, boolean> = {}
      for (const field of ['visible', 'pinned', 'expanded']) {
        if (rng.chance(0.5)) directive[field] = rng.chance(0.5)
      }
      layers[layer] = directive
    }
    const beat: Record<string, unknown> = {
      id: `beat-${i}`,
      span: [start, Math.min(1, end)],
      layers,
    }
    if (rng.chance(0.6)) {
      beat.camera = {
        x: rng.int(-50, 50),
        y: rng.int(-50, 50),
        z: rng.int(-5, 5),
        zoom: rng.int(1, 4),
      }
    }
    return beat
  })
  const chapters: Array<{ id: string; beats: Array<unknown> }> = []
  for (const beat of beats) {
    if (chapters.length === 0 || rng.chance(0.3))
      chapters.push({ id: `chapter-${chapters.length}`, beats: [] })
    chapters[chapters.length - 1]?.beats.push(beat)
  }
  return { v: 1, chapters }
}

function randomWork(rng: Rng): VisitorWorkProjection {
  const runs: Record<
    string,
    { status: 'running' | 'completed'; epoch: number; seq: number }
  > = {}
  for (let i = 0; i < rng.int(0, 3); i++)
    runs[`r-${i}`] = {
      status: rng.pick(['running', 'completed']),
      epoch: 0,
      seq: i + 1,
    }
  return {
    ...EMPTY_VISITOR_WORK,
    branches: Array.from({ length: rng.int(0, 3) }, (_, i) => `b-${i}`),
    messages: { 'm-1': { admitted: true, settled: rng.chance(0.5) } },
    runs,
    artifact: {
      changes: rng.int(0, 4),
      lastRevision: rng.chance(0.5) ? 'rev-1' : null,
    },
    selectedObject: rng.chance(0.5) ? 'o-1' : null,
  }
}

const ENDINGS = parseEndingTable({
  v: 1,
  default: 'quiet',
  rules: [
    {
      ending: 'builder',
      when: { atLeast: { branches: 2, artifactChanges: 1 } },
    },
  ],
})

describe('narrative properties', () => {
  test('200 random seek, step and pin sequences leave the work projection untouched and depend on progress alone', () => {
    if (!ENDINGS.ok) throw new Error('fixture')
    for (let seed = 1; seed <= 200; seed++) {
      const rng = createRng(seed)
      const raw = randomScene(rng)
      const compiled = timeline(raw)
      const fresh = timeline(structuredClone(raw))
      const work = deepFreeze(randomWork(rng))
      const workBefore = structuredClone(work)
      const progressPool = Array.from({ length: 12 }, () => rng.next()).concat([
        0, 1, 0.5,
      ])
      const seen = new Map<number, string>()
      let overlay: SceneOverlay = EMPTY_OVERLAY
      let progress = 0
      let reducedMotion = false

      for (let op = 0; op < 60; op++) {
        switch (rng.int(0, 4)) {
          case 0:
            progress = rng.pick(progressPool)
            break
          case 1: {
            const target = stepFrom(
              compiled,
              beatAt(compiled, progress)?.beat ?? null,
              rng.pick([1, -1] as const),
            )
            if (target) {
              progress = target.progress
              expect(beatAt(compiled, progress)?.beat).toBe(target.beat)
            }
            break
          }
          case 2: {
            const control: SceneControl = {
              kind: rng.pick(['pin', 'unpin', 'expand', 'collapse'] as const),
              layer: rng.pick([...compiled.layerIds, 'unknown']),
            }
            const result = applyControl(compiled, overlay, control)
            expect(
              applyControl(compiled, result.overlay, result.inverse).overlay,
            ).toEqual(overlay)
            overlay = result.overlay
            break
          }
          case 3:
            reducedMotion = !reducedMotion
            break
          default:
            selectEnding(work, ENDINGS.table)
        }
        const reading = JSON.stringify({
          beat: beatAt(compiled, progress),
          layers: layerStateAt(compiled, progress),
          camera: cameraAt(compiled, progress),
          still: cameraAt(compiled, progress, { reducedMotion: true }),
        })
        const fromFresh = JSON.stringify({
          beat: beatAt(fresh, progress),
          layers: layerStateAt(fresh, progress),
          camera: cameraAt(fresh, progress),
          still: cameraAt(fresh, progress, { reducedMotion: true }),
        })
        expect(reading).toBe(fromFresh)
        const earlier = seen.get(progress)
        if (earlier !== undefined) expect(reading).toBe(earlier)
        seen.set(progress, reading)
        composeLayers(layerStateAt(compiled, progress), overlay)
        cameraAt(compiled, progress, { reducedMotion })
      }
      expect(work).toEqual(workBefore)
      expect(
        Object.isFrozen(work) &&
          Object.isFrozen(work.branches) &&
          Object.isFrozen(work.artifact),
      ).toBe(true)
    }
  })
})
