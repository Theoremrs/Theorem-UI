// SOURCING: the CADrs WebAssembly module (spatial/, `cadrs_run_featurescript_json`) and
// lib/patch/part-compute; a part opened in the CADrs app through lib/patch/part-cadrs. Parts
// run here, off the page's thread: a script is a program, and one that runs long or fails
// hard is stopped with its worker, not with the page.
import init, {
  cadrs_featurescript_step,
  cadrs_read_features_json,
  cadrs_read_step_json,
  cadrs_run_featurescript_json,
} from '@/spatial-wasm/theorem_spatial_cadrs'
import { solidWith } from './part-compute'
import { cadrsSolidWith } from './part-cadrs'
import type { Part } from './part'

const ready = init()

self.onmessage = async (event: MessageEvent<{ id: number; part: Part }>) => {
  const { id, part } = event.data
  try {
    await ready
    const solid = part.cadrs
      ? await cadrsSolidWith(
          { step: cadrs_featurescript_step, read: cadrs_read_step_json },
          { ...part, cadrs: part.cadrs },
          cadrs_read_features_json,
        )
      : solidWith(cadrs_run_featurescript_json, part, cadrs_read_features_json)
    self.postMessage({ id, solid })
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
