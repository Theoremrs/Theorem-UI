// SOURCING: the CADrs WebAssembly module's `cadrs_resolve_face_json` (spatial/src/featurescript.rs,
// over `cadrs_kernel::naming::resolve`). This module only names what goes to it and comes back.
import { ensureCadrsWasm } from '@/lib/spatial-xanadu/cadrs-wasm'
import type { PartBody, PartFace } from './part-compute'

/**
 * How a stored face was found in a fresh run: by its exact name, by its name before a split
 * (the piece nearest where it was), by where it was only, or not at all.
 */
export type FaceMatch = 'exact' | 'renamed' | 'geometric' | 'lost'

/** A face as a reference keeps it: its persistent name and its centre (mm) when picked. */
export type StoredFace = Pick<PartFace, 'name' | 'center'>

export type ResolvedFace = {
  /** The face's `index` in the fresh body; null when lost. */
  index: number | null
  match: FaceMatch
}

type Resolver = (requestJson: string) => string

/** Finds `stored` among `body`'s faces with the kernel's `cadrs_resolve_face_json`. */
export function resolveFaceWith(
  resolver: Resolver,
  stored: StoredFace,
  body: PartBody,
): ResolvedFace {
  const request = {
    name: stored.name,
    center: stored.center,
    faces: body.faces.map(({ index, name, center }) => ({
      index,
      name,
      center,
    })),
    aliases: body.aliases,
  }
  return JSON.parse(resolver(JSON.stringify(request))) as ResolvedFace
}

/** Finds a face picked on a part in a body of a fresh run of it. */
export async function resolveFace(
  stored: StoredFace,
  body: PartBody,
): Promise<ResolvedFace> {
  if (!(await ensureCadrsWasm())) throw new Error('The CAD kernel did not load')
  const wasm = await import('@/spatial-wasm/theorem_spatial_cadrs')
  return resolveFaceWith(wasm.cadrs_resolve_face_json, stored, body)
}
