// SOURCING: the module registry's `builtin`, as capability-modules.tsx uses it,
// around BlockPlacementView. The module keeps one setting, the block instance it
// shows; its placement on the server is named by the page and module path.
import { useEffect, useState } from 'react'
import { BlockPlacementView } from '@/components/blocks/block-placement-view'
import { Button } from '@/components/ui/button'
import { getBlockReuseClient } from '@/lib/blocks/reuse/client'
import {
  REUSABLE_BLOCK_MODULE,
  blockName,
  ensurePlacement,
  newBlockInstanceId,
} from '@/lib/blocks/reuse/placements'
import { useMyBlocks } from '@/lib/blocks/reuse/queries'
import { builtin } from '@/lib/modules/registry'
import type { ModuleViewProps } from '@/lib/modules/registry'
import { usePagePath } from './page-route'
import { useOwnSettings } from './page-settings'

const reasonOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

function Picker({ choose }: { choose: (instanceId: string) => void }) {
  const { definitions, instances } = useMyBlocks()
  const [problem, setProblem] = useState<string>()
  const failed = definitions.error ?? instances.error

  const create = async (definitionId: string) => {
    setProblem(undefined)
    try {
      const created = await getBlockReuseClient().createInstance({
        instanceId: newBlockInstanceId(definitionId),
        definitionId,
      })
      choose(created.instanceId)
    } catch (error) {
      setProblem(reasonOf(error))
    }
  }

  if (definitions.isPending || instances.isPending)
    return <p className="p-3 text-sm text-ink-muted">Reading your blocks…</p>
  return (
    <div data-slot="block-picker" className="flex flex-col gap-3 p-3 text-sm">
      {(failed || problem) && (
        <p role="alert" className="text-error-ink">
          {problem ?? reasonOf(failed)}
        </p>
      )}
      {!failed && !definitions.data?.length && (
        <p className="text-ink-muted">
          You have no blocks yet. Customize something, then choose Extract as
          block.
        </p>
      )}
      {!!definitions.data?.length && (
        <section className="flex flex-col gap-1">
          <h3 className="text-xs font-medium text-ink-muted">Your blocks</h3>
          {definitions.data.map((block) => (
            <div key={block.definitionId} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate capitalize">
                {blockName(block.definitionId)}
              </span>
              <Button
                size="sm"
                variant="outline"
                data-new-from={block.definitionId}
                onClick={() => void create(block.definitionId)}
              >
                New copy
              </Button>
            </div>
          ))}
        </section>
      )}
      {!!instances.data?.length && (
        <section className="flex flex-col gap-1">
          <h3 className="text-xs font-medium text-ink-muted">
            Show one you already have (it stays the same everywhere)
          </h3>
          {instances.data.map((instance) => (
            <div key={instance.instanceId} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate capitalize">
                {blockName(instance.definitionId)}
                <span className="text-ink-muted">
                  {' '}
                  {instance.instanceId.slice(-4)}
                </span>
              </span>
              <Button
                size="sm"
                variant="ghost"
                data-use-instance={instance.instanceId}
                onClick={() => choose(instance.instanceId)}
              >
                Show here
              </Button>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}

export function ReusableBlockModule(view: ModuleViewProps) {
  const instanceId = String(view.settings.blockInstance ?? '')
  const pagePath = usePagePath()
  const write = useOwnSettings(view)
  // What the server last answered, for the place it answered about.
  const place = JSON.stringify([instanceId, pagePath, view.path])
  const [answer, setAnswer] = useState<{
    place: string
    placementId?: string
    problem?: string
  }>()
  const { placementId, problem } = answer?.place === place ? answer : {}

  useEffect(() => {
    if (!instanceId || !pagePath || view.arranging) return
    let live = true
    void ensurePlacement(getBlockReuseClient(), instanceId, pagePath, view.path)
      .then((id) => live && setAnswer({ place, placementId: id }))
      .catch(
        (error: unknown) =>
          live && setAnswer({ place, problem: reasonOf(error) }),
      )
    return () => {
      live = false
    }
  }, [place, instanceId, pagePath, view.path, view.arranging])

  if (!instanceId)
    return write ? (
      <Picker choose={(next) => write({ blockInstance: next })} />
    ) : (
      <p className="p-3 text-sm text-ink-muted">
        {view.arranging
          ? 'Finish arranging, then pick a block here.'
          : 'No block is chosen for this place.'}
      </p>
    )

  return (
    <div>
      {problem && (
        <p role="alert" className="px-3 pt-3 text-sm text-error-ink">
          {problem}
        </p>
      )}
      <BlockPlacementView
        instanceId={instanceId}
        placementId={placementId}
        input={view.inputs.input}
        onResult={(result) => view.output('result', result)}
      />
      {write && (
        <div className="px-3 pb-3">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => write({ blockInstance: '' })}
          >
            Choose a different block
          </Button>
        </div>
      )}
    </div>
  )
}

export const REUSABLE_BLOCK = builtin({
  id: REUSABLE_BLOCK_MODULE,
  label: 'Reusable block',
  description:
    'A block you extracted or saved, with its controls, actions and result. Two places showing the same copy stay in step.',
  category: 'Theorem',
  settings: [
    {
      name: 'blockInstance',
      label: 'Block copy',
      kind: 'text',
      default: '',
      description:
        'Pick it on the page; the module remembers which copy it shows.',
    },
  ],
  inputs: [{ name: 'input', label: 'Input', type: 'json' }],
  outputs: [{ name: 'result', label: 'Result', type: 'json' }],
  Component: ReusableBlockModule,
})
