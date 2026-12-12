// SOURCING: the CADrs WebAssembly module (spatial/, `cadrs_run_featurescript_json`)
// and lib/patch/part-compute, as lib/patch/part.worker.ts runs them, with one
// addition: a `quick` run is the solid alone. Finding a part's handles runs the
// script once more per parameter (about 0.8 s for the landing's flange), which
// is too slow to follow a drag, so a drag asks for quick runs and the handles
// are read again when it ends.
import init, {
  cadrs_read_features_json,
  cadrs_run_featurescript_json,
} from '@/spatial-wasm/theorem_spatial_cadrs'
import { runPartWith, solidWith } from '@/lib/patch/part-compute'
import type { PartSolid } from '@/lib/patch/part-compute'
import type { Part } from '@/lib/patch/part'

const ready = init()

self.onmessage = async (
  event: MessageEvent<{ id: number; part: Part; quick?: boolean }>,
) => {
  const { id, part, quick } = event.data
  try {
    await ready
    const solid: PartSolid = quick
      ? {
          ...runPartWith(cadrs_run_featurescript_json, part),
          handles: [],
          owners: {},
        }
      : solidWith(cadrs_run_featurescript_json, part, cadrs_read_features_json)
    self.postMessage({ id, solid })
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
