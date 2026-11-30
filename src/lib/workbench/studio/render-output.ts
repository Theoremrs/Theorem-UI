// SOURCING: none: Simulation Studio spec sections 10 and 14 and SIM-020, SIM-021, SIM-022. A pure
// read-model over theorem.artifact-runtime/1 records (ResultRef is the canonical artifact; its
// digest is the identity). Renderer views point at the canonical artifact and never replace it;
// an export is described by renderer version, settings, dimensions and its source run/result
// refs; a missing capability yields a qualified fallback or a precise explanation and takes no
// run at all, so it cannot change one. No renderer, GPU probe or export job lives here.
import { digestOf, isDigest } from '../../blocks/artifact-runtime'
import type { Digest, ResultRef } from '../../blocks/artifact-runtime'

// ---------------------------------------------------------------------------------------------
// SIM-020: one canonical artifact, many views

export interface RendererSpec {
  /** `sceneos`, `wireframe`, `cell-braille`, … */
  renderer: string
  version: string
  /** A derived projection (wireframe) rather than a direct reading of the artifact. */
  derivative: boolean
}

export interface RendererView {
  id: Digest
  renderer: string
  version: string
  role: 'canonical' | 'derivative'
  /** The canonical artifact's result id: what every view refers to. */
  artifact: Digest
  /** The canonical artifact's content digest, for a view that shows it as it is. */
  content?: Digest
  /** A derivative's own bytes, so it is never mistaken for the canonical content. */
  derivedContent?: Digest
}

export interface ArtifactViews {
  canonical: ResultRef
  views: ReadonlyArray<RendererView>
}

/** The views of one canonical artifact. The canonical result is carried through untouched. */
export async function openInRenderers(
  canonical: ResultRef,
  renderers: ReadonlyArray<RendererSpec>,
  derivedContent: (spec: RendererSpec) => Digest | undefined = () => undefined,
): Promise<ArtifactViews> {
  const views: Array<RendererView> = []
  for (const spec of renderers) {
    const base = {
      renderer: spec.renderer,
      version: spec.version,
      artifact: canonical.id,
    }
    if (spec.derivative) {
      const derived = derivedContent(spec)
      const body = {
        ...base,
        role: 'derivative' as const,
        ...(derived ? { derivedContent: derived } : {}),
      }
      views.push({ id: await digestOf(body), ...body })
    } else {
      const body = {
        ...base,
        role: 'canonical' as const,
        content: canonical.content,
      }
      views.push({ id: await digestOf(body), ...body })
    }
  }
  return { canonical, views }
}

/** What is wrong with a set of views of a canonical artifact; empty when none replaces it. */
export function viewProblems(set: ArtifactViews): Array<string> {
  const problems: Array<string> = []
  for (const view of set.views) {
    if (view.artifact !== set.canonical.id)
      problems.push(`${view.renderer} refers to a different artifact`)
    if (view.role === 'canonical' && view.content !== set.canonical.content)
      problems.push(
        `${view.renderer} claims the canonical artifact with other bytes`,
      )
    if (view.role === 'derivative') {
      if (view.content !== undefined)
        problems.push(
          `${view.renderer} is a derivative that claims the canonical content`,
        )
      if (view.derivedContent === set.canonical.content)
        problems.push(`${view.renderer} derivative is the canonical content`)
    }
  }
  return problems
}

// ---------------------------------------------------------------------------------------------
// SIM-021: export metadata

export const EXPORT_SCHEMA = 'theorem.studio.render-export/1'

export interface RenderExport {
  schema: typeof EXPORT_SCHEMA
  kind: 'image' | 'video'
  mediaType: string
  content: Digest
  bytes: string
  renderer: { name: string; version: string }
  settings: Record<string, string | number | boolean>
  dimensions: { width: number; height: number; frames?: number; fps?: number }
  source: { runId: string; results: Array<Digest> }
}

export function exportProblems(value: unknown): Array<string> {
  if (typeof value !== 'object' || value === null)
    return ['the export is not an object']
  const e = value as Partial<RenderExport>
  const problems: Array<string> = []
  if (e.schema !== EXPORT_SCHEMA) problems.push('schema is not a render export')
  if (e.kind !== 'image' && e.kind !== 'video')
    problems.push('kind is not image or video')
  if (!isDigest(e.content)) problems.push('content is not a digest')
  if (!e.renderer?.name || !e.renderer.version)
    problems.push('renderer name and version are missing')
  if (typeof e.settings !== 'object') problems.push('settings are missing')
  const d = e.dimensions
  const dim = (n: unknown) =>
    typeof n === 'number' && Number.isInteger(n) && n > 0
  if (!d || !dim(d.width) || !dim(d.height))
    problems.push('dimensions are missing')
  if (e.kind === 'video' && (!d || !dim(d.frames) || !dim(d.fps)))
    problems.push('a video needs frames and fps')
  if (!e.source?.runId) problems.push('the source run is missing')
  if (
    !Array.isArray(e.source?.results) ||
    e.source.results.length === 0 ||
    !e.source.results.every(isDigest)
  )
    problems.push('the source results are missing')
  return problems
}

// ---------------------------------------------------------------------------------------------
// SIM-022: capability fallback

export type RenderProfile =
  | 'terminal-graphics'
  | 'bevy-camera'
  | 'headless-image'
  | 'sceneos'
  | 'wireframe'
  | 'cell-braille'

export interface RenderCapabilities {
  gpu: boolean
  graphicsProtocol: boolean
}

const NEEDS: Record<RenderProfile, ReadonlyArray<keyof RenderCapabilities>> = {
  'terminal-graphics': ['graphicsProtocol'],
  'bevy-camera': ['gpu'],
  'headless-image': ['gpu'],
  sceneos: ['gpu'],
  wireframe: [],
  'cell-braille': [],
}

/** The qualified substitute for a profile, when there is one that loses no meaning (spec section 10). */
const FALLBACK: Partial<Record<RenderProfile, RenderProfile>> = {
  'terminal-graphics': 'cell-braille',
  sceneos: 'wireframe',
  'bevy-camera': 'wireframe',
}

export type RendererChoice =
  | { status: 'selected'; profile: RenderProfile }
  | {
      status: 'fallback'
      requested: RenderProfile
      profile: RenderProfile
      missing: Array<keyof RenderCapabilities>
      explanation: string
    }
  | {
      status: 'unavailable'
      requested: RenderProfile
      missing: Array<keyof RenderCapabilities>
      explanation: string
    }

const missingOf = (profile: RenderProfile, caps: RenderCapabilities) =>
  NEEDS[profile].filter((need) => !caps[need])

/**
 * Chooses a renderer. It takes capabilities and nothing of the run, so the run's logs, metrics and
 * artifacts are untouched whichever way this answers. The mode shown is always named.
 */
export function chooseRenderer(
  requested: RenderProfile,
  caps: RenderCapabilities,
): RendererChoice {
  const missing = missingOf(requested, caps)
  if (missing.length === 0) return { status: 'selected', profile: requested }
  const lacks = missing
    .map((m) => (m === 'gpu' ? 'a GPU' : 'a terminal graphics protocol'))
    .join(' and ')
  const substitute = FALLBACK[requested]
  if (substitute && missingOf(substitute, caps).length === 0)
    return {
      status: 'fallback',
      requested,
      profile: substitute,
      missing,
      explanation: `${requested} needs ${lacks}, which is not available; showing ${substitute}. The run is unchanged.`,
    }
  return {
    status: 'unavailable',
    requested,
    missing,
    explanation: `${requested} needs ${lacks}, which is not available, and no qualified substitute keeps its meaning. The run is unchanged and its logs, metrics and artifacts stay open.`,
  }
}
