// SOURCING: the page's own module identity (the page file's vault path and the
// module instance path), digested into the placement id so a reload names the
// same placement.
import { digestOf } from '@/lib/blocks/artifact-runtime/digest'
import type { LayoutData } from '@/lib/modules/contract'
import { pageComponents } from '@/lib/modules/layout'
import type { BlockReuseClient } from './client'
import { ReuseRefusalError } from './types'

/** The module type that places a block on a page. */
export const REUSABLE_BLOCK_MODULE = 'theorem.block.reusable'

export const blockName = (definitionId: string) =>
  definitionId
    .replace(/^block\./, '')
    .replace(/^user\./, '')
    .replace(/[-_.]+/g, ' ')

export const newBlockInstanceId = (definitionId: string) =>
  `${definitionId}.${crypto.randomUUID().slice(0, 8)}`

export async function placementFor(pagePath: string, modulePath: string) {
  const page = (await digestOf(pagePath)).slice(7, 31)
  const module = (await digestOf(modulePath)).slice(7, 31)
  return {
    placementId: `page:${page}:${module}`,
    parentId: `page:${page}`,
    slotId: `module:${module}`,
  }
}

/** Creates the module's placement once; an existing one is kept. */
export async function ensurePlacement(
  client: BlockReuseClient,
  instanceId: string,
  pagePath: string,
  modulePath: string,
) {
  const at = await placementFor(pagePath, modulePath)
  const placed = await client.listPlacements(instanceId)
  if (!placed.some((placement) => placement.placementId === at.placementId)) {
    try {
      await client.createPlacement({ instanceId, ...at })
    } catch (error) {
      if (!(error instanceof ReuseRefusalError && error.details.status === 409))
        throw error
      // The module held another instance before: its placement makes way.
      await client.removePlacement(at.placementId)
      await client.createPlacement({ instanceId, ...at })
    }
  }
  return at.placementId
}

/** Removes the module's placement of this instance, never a later one's. */
export async function releasePlacement(
  client: BlockReuseClient,
  instanceId: string,
  pagePath: string,
  modulePath: string,
) {
  const { placementId } = await placementFor(pagePath, modulePath)
  try {
    const placed = await client.listPlacements(instanceId)
    if (placed.some((placement) => placement.placementId === placementId))
      await client.removePlacement(placementId)
  } catch (error) {
    if (!(error instanceof ReuseRefusalError && error.details.status === 404))
      throw error
  }
}

const placedBlocks = (layout: LayoutData) =>
  new Map(
    [...pageComponents(layout)]
      .filter((component) => component.type === REUSABLE_BLOCK_MODULE)
      .map((component) => {
        const props = component.props as {
          id: string
          blockInstance?: unknown
        }
        return [props.id, String(props.blockInstance ?? '')] as const
      }),
  )

/**
 * The block modules a saved layout no longer has, or left empty. One that now
 * shows another block is not here: ensurePlacement replaces its placement.
 */
export function removedBlockModules(before: LayoutData, after: LayoutData) {
  const kept = placedBlocks(after)
  return [...placedBlocks(before)]
    .filter(([id, instance]) => instance && !kept.get(id))
    .map(([module, instanceId]) => ({ module, instanceId }))
}
