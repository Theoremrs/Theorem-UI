// SOURCING: zod (an authored timeline is parsed and checked before use).
// CONTRACTS.md C5, `theorem.immersive-scene/1`: chapters of beats over
// normalized progress, where the beat, its layers and its camera are pure
// functions of progress, so any sequence of seeks is reversible. There are
// no timers, no frame loop and no operation calls here: scrolling, stepping
// and seeking are local reads, and pinning or expanding is a new overlay value.
//
// Additions to the contract's minimal shape, all optional and data only:
// a layer directive is `{ visible?, pinned?, expanded? }` (a region is a
// layer with an `expanded` flag), and a beat may name the `camera` it ends on.
import { z } from 'zod'
import { deepFreeze, isRecord, issueLines, jsonBytes } from './bounds'

export const IMMERSIVE_SCENE_SCHEMA = 'theorem.immersive-scene/1'
export const IMMERSIVE_SCENE_VERSION = 1
export const MAX_CHAPTERS = 32
export const MAX_BEATS = 256
export const MAX_LAYERS = 64
export const MAX_SCENE_BYTES = 64 * 1024

/** A chapter, beat or layer ID. */
export const SCENE_ID = /^[a-z][a-z0-9-]{0,63}$/
const id = z.string().regex(SCENE_ID)
const unit = z.number().min(0).max(1)

/** What a beat changes about a layer from its start. A field left out carries over from the beat before. */
export const LayerDirectiveSchema = z.strictObject({
  visible: z.boolean().optional(),
  pinned: z.boolean().optional(),
  expanded: z.boolean().optional(),
})

export const CameraSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  z: z.number(),
  zoom: z.number().positive(),
})
export type Camera = Readonly<z.infer<typeof CameraSchema>>
export const IDENTITY_CAMERA: Camera = Object.freeze({
  x: 0,
  y: 0,
  z: 0,
  zoom: 1,
})

const BeatSchema = z.strictObject({
  id,
  /** `[start, end)` of normalized progress, `0 <= start < end <= 1`. */
  span: z.tuple([unit, unit]),
  layers: z.record(id, LayerDirectiveSchema),
  /** The camera at the beat's end; the beat moves to it from the previous beat's. */
  camera: CameraSchema.optional(),
})

const ChapterSchema = z.strictObject({
  id,
  beats: z.array(BeatSchema).min(1).max(MAX_BEATS),
})

export const SceneTimelineSchema = z
  .strictObject({
    v: z.literal(IMMERSIVE_SCENE_VERSION),
    chapters: z.array(ChapterSchema).min(1).max(MAX_CHAPTERS),
  })
  .superRefine((scene, ctx) => {
    const chapters = new Set<string>()
    const beats = new Set<string>()
    const layers = new Set<string>()
    let previousEnd = 0
    let total = 0
    scene.chapters.forEach((chapter, c) => {
      if (chapters.has(chapter.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['chapters', c, 'id'],
          message: 'chapter IDs are unique',
        })
      }
      chapters.add(chapter.id)
      chapter.beats.forEach((beat, b) => {
        const path = ['chapters', c, 'beats', b]
        total += 1
        if (beats.has(beat.id)) {
          ctx.addIssue({
            code: 'custom',
            path: [...path, 'id'],
            message: 'beat IDs are unique',
          })
        }
        beats.add(beat.id)
        const [start, end] = beat.span
        if (!(start < end)) {
          ctx.addIssue({
            code: 'custom',
            path: [...path, 'span'],
            message: 'a span starts before it ends',
          })
        }
        if (start < previousEnd) {
          ctx.addIssue({
            code: 'custom',
            path: [...path, 'span'],
            message: 'spans are ordered and do not overlap',
          })
        }
        previousEnd = Math.max(previousEnd, end)
        for (const layer of Object.keys(beat.layers)) layers.add(layer)
      })
    })
    if (total > MAX_BEATS) {
      ctx.addIssue({
        code: 'custom',
        path: ['chapters'],
        message: `at most ${MAX_BEATS} beats`,
      })
    }
    if (layers.size > MAX_LAYERS) {
      ctx.addIssue({
        code: 'custom',
        path: ['chapters'],
        message: `at most ${MAX_LAYERS} layers`,
      })
    }
  })

export type SceneTimeline = Readonly<z.infer<typeof SceneTimelineSchema>>

export interface LayerState {
  visible: boolean
  pinned: boolean
  expanded: boolean
}
export type LayerStates = Readonly<Record<string, Readonly<LayerState>>>

interface CompiledBeat {
  id: string
  chapter: string
  index: number
  span: readonly [number, number]
  /** Every layer's state from this beat's start: the directives of this beat and all before it. */
  layers: LayerStates
  cameraFrom: Camera
  cameraTo: Camera
}

/** A parsed, checked and precomputed timeline. Frozen: nothing that reads it can change it. */
export interface NarrativeTimeline {
  scene: SceneTimeline
  beats: ReadonlyArray<Readonly<CompiledBeat>>
  /** Every layer any beat names, in first-named order. */
  layerIds: ReadonlyArray<string>
  /** Every layer before the first beat: hidden, unpinned, collapsed. */
  initialLayers: LayerStates
}

const own = <T>(
  record: Readonly<Record<string, T>>,
  key: string,
): T | undefined => (Object.hasOwn(record, key) ? record[key] : undefined)

function compile(scene: SceneTimeline): NarrativeTimeline {
  const layerIds: Array<string> = []
  for (const chapter of scene.chapters) {
    for (const beat of chapter.beats) {
      for (const layer of Object.keys(beat.layers)) {
        if (!layerIds.includes(layer)) layerIds.push(layer)
      }
    }
  }
  const initialLayers: Record<string, LayerState> = {}
  for (const layer of layerIds)
    initialLayers[layer] = { visible: false, pinned: false, expanded: false }

  const beats: Array<CompiledBeat> = []
  let layers: LayerStates = initialLayers
  let camera = IDENTITY_CAMERA
  for (const chapter of scene.chapters) {
    for (const beat of chapter.beats) {
      const next: Record<string, LayerState> = { ...layers }
      for (const [layer, directive] of Object.entries(beat.layers)) {
        const previous = own(layers, layer) ?? {
          visible: false,
          pinned: false,
          expanded: false,
        }
        next[layer] = {
          visible: directive.visible ?? previous.visible,
          pinned: directive.pinned ?? previous.pinned,
          expanded: directive.expanded ?? previous.expanded,
        }
      }
      const cameraTo = beat.camera ?? camera
      beats.push({
        id: beat.id,
        chapter: chapter.id,
        index: beats.length,
        span: beat.span,
        layers: next,
        cameraFrom: camera,
        cameraTo,
      })
      layers = next
      camera = cameraTo
    }
  }
  return deepFreeze({ scene, beats, layerIds, initialLayers })
}

export type ParsedTimeline =
  | { ok: true; timeline: NarrativeTimeline }
  | {
      ok: false
      reason: 'too_large' | 'unsupported_version' | 'invalid'
      issues: ReadonlyArray<string>
    }

/** Parses and compiles an authored timeline; never throws. */
export function parseTimeline(raw: unknown): ParsedTimeline {
  const bytes = jsonBytes(raw)
  if (bytes === null || bytes > MAX_SCENE_BYTES) {
    return {
      ok: false,
      reason: 'too_large',
      issues: [`a timeline is JSON of at most ${MAX_SCENE_BYTES} bytes`],
    }
  }
  if (isRecord(raw) && 'v' in raw && raw.v !== IMMERSIVE_SCENE_VERSION) {
    return {
      ok: false,
      reason: 'unsupported_version',
      issues: [`v: ${JSON.stringify(raw.v)} is not 1`],
    }
  }
  const parsed = SceneTimelineSchema.safeParse(raw)
  if (!parsed.success)
    return {
      ok: false,
      reason: 'invalid',
      issues: issueLines(parsed.error.issues),
    }
  return { ok: true, timeline: compile(deepFreeze(parsed.data)) }
}

/** Progress as the timeline reads it: clamped to [0, 1], anything not a number is 0. */
export function normalizeProgress(progress: number): number {
  if (Number.isNaN(progress)) return 0
  return Math.min(1, Math.max(0, progress))
}

export interface BeatPosition {
  beat: string
  chapter: string
  index: number
  /** How far through the beat's span, 0..1; 1 in the gap after a beat. */
  t: number
  /** False in a gap after the beat's span, where the beat holds its end state. */
  within: boolean
}

/** The index of the last beat starting at or before `progress`, or -1. */
function indexAt(timeline: NarrativeTimeline, progress: number): number {
  let low = 0
  let high = timeline.beats.length - 1
  let found = -1
  while (low <= high) {
    const middle = (low + high) >> 1
    const beat = timeline.beats[middle]
    if (beat && beat.span[0] <= progress) {
      found = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  return found
}

/**
 * The beat at a progress: the last beat that has started. Before the first
 * beat starts, null. In a gap between spans the earlier beat holds (`t` 1).
 */
export function beatAt(
  timeline: NarrativeTimeline,
  progress: number,
): BeatPosition | null {
  const p = normalizeProgress(progress)
  const beat = timeline.beats[indexAt(timeline, p)]
  if (!beat) return null
  const [start, end] = beat.span
  return Object.freeze({
    beat: beat.id,
    chapter: beat.chapter,
    index: beat.index,
    t: Math.min(1, (p - start) / (end - start)),
    within: p < end || (p === end && end === 1),
  })
}

/** Every layer's authored state at a progress. A function of progress alone. */
export function layerStateAt(
  timeline: NarrativeTimeline,
  progress: number,
): LayerStates {
  const beat = timeline.beats[indexAt(timeline, normalizeProgress(progress))]
  return beat ? beat.layers : timeline.initialLayers
}

const mix = (from: number, to: number, t: number) => from * (1 - t) + to * t

/**
 * The camera at a progress: linear from the previous beat's camera to this
 * beat's across its span. Reduced motion skips the movement and gives the
 * active beat's end camera.
 */
export function cameraAt(
  timeline: NarrativeTimeline,
  progress: number,
  options: { reducedMotion?: boolean } = {},
): Camera {
  const p = normalizeProgress(progress)
  const beat = timeline.beats[indexAt(timeline, p)]
  if (!beat) return IDENTITY_CAMERA
  if (options.reducedMotion) return beat.cameraTo
  const [start, end] = beat.span
  const t = Math.min(1, (p - start) / (end - start))
  const { cameraFrom: from, cameraTo: to } = beat
  return Object.freeze({
    x: mix(from.x, to.x, t),
    y: mix(from.y, to.y, t),
    z: mix(from.z, to.z, t),
    zoom: mix(from.zoom, to.zoom, t),
  })
}

export interface StepTarget {
  beat: string
  chapter: string
  index: number
  /** Where to seek: the target beat's start. */
  progress: number
}

/**
 * The beat one step before or after another, for explicit step controls.
 * Steps stop at the first and last beat. From `null` (before the first beat)
 * a forward step reaches the first beat. An unknown beat is null.
 */
export function stepFrom(
  timeline: NarrativeTimeline,
  beatId: string | null,
  direction: 1 | -1,
): StepTarget | null {
  const from =
    beatId === null
      ? -1
      : timeline.beats.findIndex((beat) => beat.id === beatId)
  if (beatId !== null && from === -1) return null
  if (from === -1 && direction === -1) return null
  const target =
    timeline.beats[
      Math.min(timeline.beats.length - 1, Math.max(0, from + direction))
    ]
  if (!target) return null
  return Object.freeze({
    beat: target.id,
    chapter: target.chapter,
    index: target.index,
    progress: target.span[0],
  })
}

/** A visitor's own change to a layer, over the authored state. A field left out follows the author. */
export interface LayerOverride {
  pinned?: boolean
  expanded?: boolean
}

/** The visitor's overlay: separable from the authored timeline, kept in personal scene state. */
export interface SceneOverlay {
  layers: Readonly<Record<string, Readonly<LayerOverride>>>
}

export const EMPTY_OVERLAY: SceneOverlay = deepFreeze({ layers: {} })

/** A reversible control, as data. `restore` puts one layer's override back exactly. */
export type SceneControl =
  | { kind: 'pin' | 'unpin' | 'expand' | 'collapse'; layer: string }
  | { kind: 'restore'; layer: string; override: LayerOverride | null }

export interface ControlResult {
  overlay: SceneOverlay
  /** The control that undoes this one. */
  inverse: SceneControl
  /** False when the layer is not one the timeline names; the overlay is unchanged. */
  applied: boolean
}

function nextOverride(
  previous: LayerOverride | undefined,
  control: SceneControl,
): LayerOverride | null {
  switch (control.kind) {
    case 'pin':
      return { ...previous, pinned: true }
    case 'unpin':
      return { ...previous, pinned: false }
    case 'expand':
      return { ...previous, expanded: true }
    case 'collapse':
      return { ...previous, expanded: false }
    case 'restore':
      return control.override
  }
}

/** Applies a control to an overlay, returning a new overlay and the control's inverse. Pure. */
export function applyControl(
  timeline: NarrativeTimeline,
  overlay: SceneOverlay,
  control: SceneControl,
): ControlResult {
  const previous = own(overlay.layers, control.layer)
  const inverse: SceneControl = Object.freeze({
    kind: 'restore',
    layer: control.layer,
    override: previous ?? null,
  })
  if (!timeline.layerIds.includes(control.layer))
    return { overlay, inverse, applied: false }
  const override = nextOverride(previous, control)
  const layers: Record<string, Readonly<LayerOverride>> = { ...overlay.layers }
  if (
    override === null ||
    (override.pinned === undefined && override.expanded === undefined)
  ) {
    delete layers[control.layer]
  } else {
    const clean: LayerOverride = {}
    if (override.pinned !== undefined) clean.pinned = override.pinned
    if (override.expanded !== undefined) clean.expanded = override.expanded
    layers[control.layer] = clean
  }
  return { overlay: deepFreeze({ layers }), inverse, applied: true }
}

/**
 * The authored layer state with the visitor's overlay on it. A layer the
 * visitor pinned stays visible; overrides for layers the base lacks are ignored.
 */
export function composeLayers(
  base: LayerStates,
  overlay: SceneOverlay,
): LayerStates {
  const result: Record<string, LayerState> = {}
  for (const [layer, state] of Object.entries(base)) {
    const override = own(overlay.layers, layer)
    result[layer] = {
      visible: state.visible || override?.pinned === true,
      pinned: override?.pinned ?? state.pinned,
      expanded: override?.expanded ?? state.expanded,
    }
  }
  return deepFreeze(result)
}
