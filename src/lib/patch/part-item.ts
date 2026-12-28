// SOURCING: none. The items a part starts as on the canvas: an empty one, made from the node
// list, and one made from a CAD file dropped or pasted on the canvas, whose CADrs document
// imports the file (lib/patch/part-run `partFromFile`, CADrs's own import).
import { PART_KIND, withPart } from './part'
import type { Part } from './part'
import { partFromFile } from './part-run'
import type { Item } from './types'

/**
 * The files CADrs's Part Studio imports as solids to build on. Meshes (STL, glTF, 3MF) stay
 * models: they have no faces or edges to pick.
 */
const CAD_EXTENSIONS = new Set(['step', 'stp', 'iges', 'igs', 'brep', 'brp', 'x_t', 'x_b', 'sldprt'])

export const isCadFile = (name: string) =>
  name.includes('.') && CAD_EXTENSIONS.has(name.split('.').pop()!.toLowerCase())

const partItem = (part: Part, name: string): Item =>
  withPart({ kind: PART_KIND, body: { at: 'inline', value: '' }, meta: { name } }, part)

/** An empty part: no script and no features yet. */
export const newPartItem = (): Item => partItem({ script: '', parameters: [] }, 'Object')

/** A part whose CADrs document imports `file`. */
export async function partItemFrom(file: File): Promise<Item> {
  const part = await partFromFile(file.name, new Uint8Array(await file.arrayBuffer()))
  return partItem(part, file.name.replace(/\.[^.]+$/, '') || file.name)
}
