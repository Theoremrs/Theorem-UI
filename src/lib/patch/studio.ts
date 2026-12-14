// SOURCING: CADrs's Part Studio (`cadrs_core`), through studio/ (released by scripts/cad and
// served at /studio/v1/<release-id>/ by src/server/cad-studio.ts), and spatial/ for a part
// script's STEP. Hand-rolled: only the plumbing
// between them and the part on the canvas.
//
// A part can carry a CADrs document (part.ts, `PartCadrs`): a Part Studio whose features a
// person adds and edits in the dossier. When the part has a script, the document's first
// feature imports what the script makes; once the script's parameters change, the import takes
// the new output and the features rebuild on it, so a length set on the canvas carries through
// the fillets and holes added after it. A part made from a dropped CAD file imports that file;
// a new part's document starts empty. Its solid on the canvas is the document's parts,
// rebuilt by CADrs's own rebuild, with every face and edge named for picking.
import { base64Of, bytesOf } from '@/lib/theorem/artifact-store'
import { runRequest, scriptKey } from './part'
import type { Part, PartCadrs } from './part'
import type { PartBody, PartRun, PartSolid } from './part-compute'
import type { JsonValue } from './types'

/**
 * The Studio release this build selected (vite.config.ts, from what scripts/cad/stage.mjs
 * staged). The module's JS and WASM are one release: both come from its path, so an open tab
 * keeps its own pair across a deploy.
 */
export const STUDIO_RELEASE: string | undefined = import.meta.env
  .VITE_THEOREM_STUDIO_RELEASE

/** Where the selected release is served (src/server/cad-studio.ts). */
export const studioPath = (release: string) => `/studio/v1/${release}/`

/** Why the Part Studio could not load, by a stable code. */
export class StudioLoadError extends Error {
  constructor(
    readonly code:
      | 'studio_not_selected'
      | 'studio_unavailable'
      | 'studio_release_missing'
      | 'studio_file_missing'
      | 'studio_file_mismatch'
      | 'studio_load_failed',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'StudioLoadError'
  }
}

/** The handler's typed refusal, or `studio_unavailable` when it gave none. */
async function refusal(response: Response): Promise<StudioLoadError> {
  const code =
    response.headers.get('x-theorem-refusal') ??
    ((await response.json().catch(() => null)) as { error?: string } | null)
      ?.error
  const known =
    code === 'studio_release_missing' ||
    code === 'studio_file_missing' ||
    code === 'studio_file_mismatch'
  return new StudioLoadError(
    known ? code : 'studio_unavailable',
    `CADrs's Part Studio could not be fetched (${response.status}${code ? ` ${code}` : ''})`,
  )
}

/** The file name of the import holding what a part's script makes (studio/src/lib.rs). */
export const SCRIPT_FILE = 'Script.step'

/** A document as the module takes and gives it: CADrs's store files. */
export type StudioFiles = {
  id: string
  document: string
  blobs: Array<[string, Uint8Array]>
}

/** studio/'s functions (studio/src/lib.rs). */
export type StudioModule = {
  new_document: (name: string, step: Uint8Array) => StudioFiles
  blank_document: (name: string) => StudioFiles
  import_document: (
    name: string,
    fileName: string,
    bytes: Uint8Array,
  ) => StudioFiles
  rebase: (
    document: string,
    blobs: Array<[string, Uint8Array]>,
    step: Uint8Array,
  ) => StudioFiles
  export_step: (
    document: string,
    blobs: Array<[string, Uint8Array]>,
  ) => Uint8Array
  rebuild: (document: string, blobs: Array<[string, Uint8Array]>) => string
  edit: (
    document: string,
    blobs: Array<[string, Uint8Array]>,
    edit: string,
  ) => StudioFiles & { added: string | null }
  addable: () => string
}

/** An edge of a part, by CADrs's `EdgeName` (JSON text), and its polyline. */
export type StudioEdge = { name: string; points: Array<number> }

/** A part of a rebuilt Part Studio: a body, and what a reference to its faces needs. */
export type StudioBody = PartBody & {
  /** CADrs's `PartId`, JSON text. */
  part: string
  partName: string
  edgeList: Array<StudioEdge>
}

/** One step into a feature's parameters: a field or a list index. */
export type StudioStep = string | number

/** What a feature's parameter takes beyond its JSON (studio/src/formats.rs `Hint`). */
export type StudioHint =
  | {
      type: 'choice'
      path: Array<StudioStep>
      current: string
      options: Array<string>
    }
  | {
      type: 'pick'
      path: Array<StudioStep>
      single: boolean
      takes: Array<{ what: 'face' | 'edge' | 'part'; wrap: string | null }>
    }

/** A number of a feature as CADrs's dialog shows it: label, typed text, value. */
export type StudioNumber = {
  label: string
  expr: string
  value: number
  quantity: 'length' | 'angle' | 'count'
}

/** A feature the dossier can add: a `FeatureKind` variant, and what CADrs calls it. */
export type StudioAddable = { kind: string; label: string }

/** A feature of the Part Studio, as the dossier lists and edits it. */
export type StudioFeature = {
  id: string
  name: string
  /** CADrs's name of its type: "Fillet", "Linear pattern". */
  label: string
  /** The `FeatureKind` variant: "Fillet", "Pattern". */
  kind: string
  /** Its parameters as CADrs serializes them (for showing: 64-bit numbers in names round). */
  params: JsonValue
  error: string | null
  warning: string | null
  suppressed: boolean
  rolledBack: boolean
  hints: Array<StudioHint>
  numbers: Array<StudioNumber>
}

export type StudioRun = PartRun & {
  bodies: Array<StudioBody>
  features: Array<StudioFeature>
}

/**
 * An edit of a part's Part Studio (studio/src/lib.rs `Edit`). A `value` is JSON text, so that
 * a picked face's or edge's name goes back to CADrs exactly as it came.
 */
export type StudioEdit =
  | { op: 'add'; kind: string }
  | { op: 'set'; id: string; sets: Array<[Array<StudioStep>, string]> }
  | { op: 'number'; id: string; index: number; expr: string }
  | { op: 'push'; id: string; path: Array<StudioStep>; value: string }
  | { op: 'remove'; id: string; path: Array<StudioStep> }
  | { op: 'rename'; id: string; name: string }
  | { op: 'delete'; id: string }
  | { op: 'move'; id: string; to: number }
  | { op: 'suppress'; id: string; suppressed: boolean }
  | { op: 'rollback'; index: number | null }

/** The edit as the module reads it: its values spliced in as JSON, not as strings. */
export function editText(edit: StudioEdit): string {
  if (edit.op === 'set') {
    const sets = edit.sets.map(
      ([path, value]) => `[${JSON.stringify(path)},${value}]`,
    )
    return `{"op":"set","id":${JSON.stringify(edit.id)},"sets":[${sets.join(',')}]}`
  }
  if (edit.op !== 'push') return JSON.stringify(edit)
  const { value, ...rest } = edit
  const head = JSON.stringify(rest)
  return `${head.slice(0, -1)},"value":${value}}`
}

/** A face picked on a part, as a feature refers to it (CADrs's `FaceRef`), JSON text. */
export const faceRef = (
  body: StudioBody,
  face: number,
  seed: [number, number, number],
) =>
  `{"part":${body.part},"face":${body.faces[face]!.name},"seed":${JSON.stringify(seed)}}`

/** An edge picked on a part (CADrs's `EdgeRef`), JSON text. */
export const edgeRef = (
  body: StudioBody,
  edge: number,
  seed: [number, number, number],
) =>
  `{"part":${body.part},"edge":${body.edgeList[edge]!.name},"seed":${JSON.stringify(seed)}}`

let loaded: Promise<StudioModule> | undefined

/**
 * The module, loaded once from the selected release, decompressed as it arrives. The WASM is
 * served as raw gzip bytes (no Content-Encoding), so it is decompressed here exactly once.
 */
export function loadStudio(
  base: string = globalThis.location.href,
  release: string | undefined = STUDIO_RELEASE,
): Promise<StudioModule> {
  loaded ??= (async () => {
    if (!release)
      throw new StudioLoadError(
        'studio_not_selected',
        'This build selects no CADrs Part Studio release (vendor/cad/releases.lock.json)',
      )
    const at = (file: string) =>
      new URL(`${studioPath(release)}${file}`, base).href
    // Ask first, so a missing or mismatched release is a typed refusal rather than an import
    // error that cannot tell a 404 from a syntax error.
    const head = await fetch(at('theorem_studio.js'), { method: 'HEAD' }).catch(
      (error) => {
        throw new StudioLoadError(
          'studio_unavailable',
          "CADrs's Part Studio could not be fetched",
          {
            cause: error,
          },
        )
      },
    )
    if (!head.ok) throw await refusal(head)
    let module: StudioModule & {
      default: (input: { module_or_path: Response }) => Promise<unknown>
    }
    try {
      module = await import(/* @vite-ignore */ at('theorem_studio.js'))
    } catch (error) {
      throw new StudioLoadError(
        'studio_load_failed',
        "CADrs's Part Studio module did not load",
        {
          cause: error,
        },
      )
    }
    const response = await fetch(at('theorem_studio_bg.wasm.gz')).catch(
      (error) => {
        throw new StudioLoadError(
          'studio_unavailable',
          "CADrs's Part Studio could not be fetched",
          {
            cause: error,
          },
        )
      },
    )
    if (!response.ok || !response.body) throw await refusal(response)
    const wasm = response.body.pipeThrough(new DecompressionStream('gzip'))
    try {
      await module.default({
        module_or_path: new Response(wasm, {
          headers: { 'content-type': 'application/wasm' },
        }),
      })
    } catch (error) {
      // A truncated stream, a gzip or a WASM decode failure: the response had started.
      throw new StudioLoadError(
        'studio_load_failed',
        "CADrs's Part Studio did not instantiate",
        {
          cause: error,
        },
      )
    }
    return module
  })()
  loaded.catch(() => {
    loaded = undefined
  })
  return loaded
}

export const studioBlobs = (cadrs: PartCadrs): Array<[string, Uint8Array]> =>
  cadrs.blobs.map(({ name, data }) => [name, bytesOf(data)])

/** Files the module gave, as the part keeps them. */
export function cadrsOf(files: StudioFiles, base: string): PartCadrs {
  return {
    document: files.document,
    blobs: files.blobs.map(([name, data]) => ({ name, data: base64Of(data) })),
    base,
  }
}

/** The script's output as STEP. */
export type ScriptStep = (requestJson: string) => Uint8Array

/** The name a part's document is given. */
const DOCUMENT_NAME = 'Part'

/**
 * The part's document as its script now makes it: made the first time (the script's output
 * imported, or empty when it has no script), the import swapped for the current output once
 * the parameters change.
 */
export function currentDocument(
  studio: StudioModule,
  step: ScriptStep,
  part: Part,
): StudioFiles & { base: string } {
  const scripted = part.script.trim() !== ''
  const base = scripted ? scriptKey(part) : ''
  const cadrs = part.cadrs
  if (!cadrs) {
    const made = scripted
      ? studio.new_document(
          DOCUMENT_NAME,
          step(JSON.stringify(runRequest(part))),
        )
      : studio.blank_document(DOCUMENT_NAME)
    return { ...made, base }
  }
  const files = { id: '', document: cadrs.document, blobs: studioBlobs(cadrs) }
  if (!scripted || cadrs.base === base) return { ...files, base: cadrs.base }
  const moved = studio.rebase(
    cadrs.document,
    files.blobs,
    step(JSON.stringify(runRequest(part))),
  )
  return { ...moved, base }
}

const failed = (message: string): StudioRun => ({
  bodies: [],
  value: '',
  output: [],
  problem: { line: null, message },
  kernel: 'cadrs_core',
  features: [],
})

/** The solid of a part's CADrs document (an empty one when it has none): its parts and features. */
export function studioSolidWith(
  studio: StudioModule,
  step: ScriptStep,
  part: Part,
): PartSolid & { studio: Array<StudioFeature> } {
  let run: StudioRun
  try {
    const files = currentDocument(studio, step, part)
    run = JSON.parse(studio.rebuild(files.document, files.blobs)) as StudioRun
  } catch (error) {
    run = failed(error instanceof Error ? error.message : String(error))
  }
  const { features, ...rest } = run
  return { ...rest, handles: [], owners: {}, studio: features }
}

/** The part's document with `edit` applied, as the part keeps it, and the feature it added. */
export function studioEditWith(
  studio: StudioModule,
  step: ScriptStep,
  part: Part,
  edit: StudioEdit,
): { cadrs: PartCadrs; added: string | null } {
  const files = currentDocument(studio, step, part)
  const edited = studio.edit(files.document, files.blobs, editText(edit))
  return { cadrs: cadrsOf(edited, files.base), added: edited.added }
}

/** A part made from a CAD file: its document imports the file. */
export function importedPartWith(
  studio: StudioModule,
  fileName: string,
  bytes: Uint8Array,
): Part {
  const name = fileName.replace(/\.[^.]+$/, '') || DOCUMENT_NAME
  return {
    script: '',
    parameters: [],
    cadrs: cadrsOf(studio.import_document(name, fileName, bytes), ''),
  }
}
