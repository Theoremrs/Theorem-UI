// SOURCING: the CADrs app's own document code, through cadrs-app/bridge (built with the app by
// cadrs-app/build.sh and served beside it at /cadrs), and spatial/ for the part's STEP and its
// meshes. Hand-rolled: only the plumbing between them.
//
// A part a person has opened in the CADrs app carries the app's document (part.ts,
// `PartCadrs`): a Part Studio importing what the script makes, then whatever they added there.
// Its solid on the canvas is that document's parts. While the script's parameters are those
// the document was made from, those are the parts the app saved; once they change, the
// script runs again, the document's import takes the new output, and the document rebuilds on
// it, so a length set on the canvas carries through the holes and fillets added in CADrs.
import { base64Of, bytesOf } from '@/lib/theorem/artifact-store'
import { runRequest, scriptKey } from './part'
import type { Part, PartCadrs } from './part'
import type { PartRun, PartSolid } from './part-compute'
import { readFeaturesWith } from './part-features'
import type { FeatureReader } from './part-features'

/** Where the CADrs app and its bridge are served (vite.config.ts mounts .cadrs-app/public). */
export const CADRS_PATH = '/cadrs/'

/** A document as the bridge takes and gives it: the store's files. */
export type CadrsFiles = {
  id: string
  document: string
  blobs: Array<[string, Uint8Array]>
}

/** cadrs-app/bridge's functions. */
export type CadrsBridge = {
  new_document: (name: string, step: Uint8Array) => CadrsFiles
  rebase: (document: string, blobs: Array<[string, Uint8Array]>, step: Uint8Array) => CadrsFiles
  export_step: (document: string, blobs: Array<[string, Uint8Array]>) => Uint8Array
}

/** The spatial module's two STEP entries. */
export type StepKernel = {
  /** The part's script run, its bodies as STEP. */
  step: (requestJson: string) => Uint8Array
  /** A STEP file's bodies, meshed as a script's are. */
  read: (bytes: Uint8Array) => string
}

let bridge: Promise<CadrsBridge> | undefined

/** The bridge, loaded once from where the app is served. */
export function loadCadrsBridge(base: string = globalThis.location.href): Promise<CadrsBridge> {
  bridge ??= (async () => {
    const at = (file: string) => new URL(`${CADRS_PATH}${file}`, base).href
    const module = (await import(/* @vite-ignore */ at('theorem_cadrs_bridge.js'))) as CadrsBridge & {
      default: (input: { module_or_path: Response }) => Promise<unknown>
    }
    const response = await fetch(at('theorem_cadrs_bridge_bg.wasm.gz'))
    if (!response.ok || !response.body)
      throw new Error(`CADrs is not built here (${response.status}): sh cadrs-app/build.sh`)
    const wasm = response.body.pipeThrough(new DecompressionStream('gzip'))
    await module.default({
      module_or_path: new Response(wasm, { headers: { 'content-type': 'application/wasm' } }),
    })
    return module
  })()
  bridge.catch(() => {
    bridge = undefined
  })
  return bridge
}

export const cadrsBlobs = (cadrs: PartCadrs): Array<[string, Uint8Array]> =>
  cadrs.blobs.map(({ name, data }) => [name, bytesOf(data)])

/** What the CADrs page hands back on a save, as the part keeps it. */
export function cadrsOf(
  saved: { document: string; blobs: Array<[string, Uint8Array]>; step?: Uint8Array | null; problem?: string | null },
  base: string,
): PartCadrs {
  return {
    document: saved.document,
    blobs: saved.blobs.map(([name, data]) => ({ name, data: base64Of(data) })),
    ...(saved.step?.length ? { step: base64Of(saved.step) } : {}),
    ...(saved.problem ? { problem: saved.problem } : {}),
    base,
  }
}

const failed = (message: string): PartRun => ({
  bodies: [],
  value: '',
  output: [],
  problem: { line: null, message },
  kernel: '',
})

/** The STEP of a CADrs part's document as the part's parameters now make it. */
async function currentStep(
  kernel: StepKernel,
  part: Part & { cadrs: PartCadrs },
  load: () => Promise<CadrsBridge>,
): Promise<Uint8Array> {
  const { cadrs } = part
  if (cadrs.base === scriptKey(part)) {
    if (cadrs.step) return bytesOf(cadrs.step)
    throw new Error(cadrs.problem ?? 'The CADrs document has no parts')
  }
  const output = kernel.step(JSON.stringify(runRequest(part)))
  const ready = await load()
  const moved = ready.rebase(cadrs.document, cadrsBlobs(cadrs), output)
  return ready.export_step(moved.document, moved.blobs)
}

/**
 * The solid of a part that has a CADrs document. It has no handles: a face of it may be one
 * the script never made. The script's features are read as ever, for the dossier.
 */
export async function cadrsSolidWith(
  kernel: StepKernel,
  part: Part & { cadrs: PartCadrs },
  read?: FeatureReader,
  load: () => Promise<CadrsBridge> = loadCadrsBridge,
): Promise<PartSolid> {
  let run: PartRun
  try {
    run = JSON.parse(kernel.read(await currentStep(kernel, part, load))) as PartRun
  } catch (error) {
    run = failed(error instanceof Error ? error.message : String(error))
  }
  const solid: PartSolid = { ...run, handles: [], owners: {} }
  if (read) solid.features = readFeaturesWith(read, part.script)
  return solid
}
