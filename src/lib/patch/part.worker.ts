// SOURCING: the CADrs WebAssembly module (spatial/, `cadrs_run_featurescript_json`) and
// lib/patch/part-compute; CADrs's Part Studio (studio/, through lib/patch/studio) for a part
// with a CADrs document. Parts run here, off the page's thread: a script is a program, and one
// that runs long or fails hard is stopped with its worker, not with the page.
import init, {
  cadrs_featurescript_step,
  cadrs_read_features_json,
  cadrs_run_featurescript_json,
} from '@/spatial-wasm/theorem_spatial_cadrs'
import { solidWith } from './part-compute'
import type { PartSolid } from './part-compute'
import { importedPartWith, loadStudio, studioEditWith, studioSolidWith } from './studio'
import type { StudioEdit } from './studio'
import type { Part } from './part'

const ready = init()

export type PartRequest =
  | { id: number; part: Part }
  | { id: number; edit: { part: Part; edit: StudioEdit } }
  | { id: number; import: { fileName: string; bytes: Uint8Array } }
  | { id: number; addable: true }

/**
 * A part's solid: its script's, or its CADrs document's with the script's handles. A part
 * with neither is an empty Part Studio.
 */
export async function solve(part: Part): Promise<PartSolid> {
  if (!part.cadrs && part.script.trim())
    return solidWith(cadrs_run_featurescript_json, part, cadrs_read_features_json)
  const studio = await loadStudio()
  const solid: PartSolid = studioSolidWith(studio, cadrs_featurescript_step, part)
  if (part.script.trim()) {
    // Where a length is taken hold of is where the script's faces are: the features after it
    // round and cut them, they do not move them.
    const scripted = solidWith(cadrs_run_featurescript_json, part, cadrs_read_features_json)
    solid.handles = scripted.problem ? [] : scripted.handles
    solid.features = scripted.features
  }
  return solid
}

self.onmessage = async (event: MessageEvent<PartRequest>) => {
  const request = event.data
  const { id } = request
  try {
    await ready
    if ('part' in request) {
      self.postMessage({ id, solid: await solve(request.part) })
    } else if ('edit' in request) {
      const studio = await loadStudio()
      const { part, edit } = request.edit
      self.postMessage({ id, edited: studioEditWith(studio, cadrs_featurescript_step, part, edit) })
    } else if ('addable' in request) {
      const studio = await loadStudio()
      self.postMessage({ id, addable: JSON.parse(studio.addable()) })
    } else {
      const studio = await loadStudio()
      const { fileName, bytes } = request.import
      self.postMessage({ id, imported: importedPartWith(studio, fileName, bytes) })
    }
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
