// SOURCING: zustand (a request one surface makes and another answers, as the anchors store carries a heading or block asked for) and the records register (readDataModel, findRecords) to find the object a media hit is. NP-SEARCH-05
import { create } from 'zustand'
import { findRecords, readDataModel } from '@/components/records/api'
import { recordItemId } from '@/components/records/model'
import { MEDIA_CLASSES } from '@/lib/theorem/notes-index/media'

/** The PDF page a media hit asked for, kept for the object's page to scroll to once it shows the file. */
export const useMediaPageRequest = create<{
  request?: { path: string; page: number }
  ask: (path: string, page: number) => void
}>()((set) => ({ ask: (path, page) => set({ request: { path, page } }) }))

/**
 * The record reference of the media object whose file is at `path`: the
 * record of whichever media class holds it. Undefined when no object does.
 */
export async function mediaObjectRef(path: string) {
  const model = await readDataModel(false)
  const types = model.objectTypes.filter((type) =>
    (MEDIA_CLASSES as readonly string[]).includes(type.label_singular),
  )
  for (const type of types) {
    const { rows } = await findRecords(type.object_type_id, {
      filters: [{ field_key: 'path', operator: 'eq', value: path }],
      limit: 5,
    })
    const row = rows.find((r) => r.values.path === path)
    if (row) return recordItemId(type, row.id)
  }
  return undefined
}
