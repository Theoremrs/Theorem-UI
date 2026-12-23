// SOURCING: @tanstack/react-query and @tanstack/react-router over the store's own insertNode
// and Theorem's blank and save actions. A stored image goes into a graph as its image input
// node, by asset id: nothing is uploaded or generated again.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { blankProgram, loadCatalog, programKeys, saveProgram } from './api'
import { insertNode, nodeFromEntry, useProgramDoc } from './store'

export const IMAGE_INPUT = 'theorem.media.image_input'

/** Where a node added beside the graph's others goes. */
const beside = (positions: Record<string, { x: number; y: number }>) => {
  const placed = Object.values(positions)
  return placed.length
    ? { x: Math.max(...placed.map((at) => at.x)) + 320, y: placed[0]!.y }
    : { x: 0, y: 0 }
}

/** Uses the image in the open graph, or in a new one when no graph is open. */
export function useReuseImage() {
  const client = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: async (assetId: string) => {
      const catalog = await client.ensureQueryData({
        queryKey: programKeys.catalog(),
        queryFn: loadCatalog,
      })
      const entry = catalog.find((candidate) => candidate.id === IMAGE_INPUT)
      if (!entry) throw new Error('Theorem offers no image input operation.')
      if (useProgramDoc.getState().program) {
        const { positions } = useProgramDoc.getState()
        await insertNode(entry, beside(positions))
        const { selected, setParameter } = useProgramDoc.getState()
        if (selected) setParameter(selected, 'assetId', assetId)
        return
      }
      const blank = await blankProgram()
      const node = nodeFromEntry(blank, entry)
      const saved = await saveProgram(
        {
          ...blank,
          name: 'Image study',
          nodes: [{ ...node, parameters: { assetId } }],
          metadata: { ...blank.metadata, created_at_ms: Date.now() },
        },
        { nodes: { [node.id]: { x: 0, y: 0 } } },
      )
      void client.invalidateQueries({ queryKey: programKeys.list() })
      await navigate({ to: '/spaces', search: { mediaGraph: saved.node_id } })
    },
  })
}
