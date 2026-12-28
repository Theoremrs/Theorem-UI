// SOURCING: useCreatePage (lib/modules/store), the call the New page dialog
// makes, with a one-module template. Shown after an extraction, wherever in the
// app it happened, so the path from a customized view to a placed block is one
// click and needs no model.
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { getBlockReuseClient } from '@/lib/blocks/reuse/client'
import {
  REUSABLE_BLOCK_MODULE,
  blockName,
  newBlockInstanceId,
} from '@/lib/blocks/reuse/placements'
import { useBlockReuseStore } from '@/lib/blocks/reuse/store'
import type { BlockRevision } from '@/lib/blocks/reuse/types'
import { newInstanceId } from '@/lib/modules/layout'
import { useCreatePage, useVaultClient } from '@/lib/modules/store'
import type { WorkspaceClient } from '@/lib/workspace/types'

function PlaceButton({
  client,
  revision,
}: {
  client: WorkspaceClient
  revision: BlockRevision
}) {
  const navigate = useNavigate()
  const create = useCreatePage(client)
  const dismiss = useBlockReuseStore((state) => state.dismissExtracted)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()

  const place = async () => {
    setBusy(true)
    setProblem(undefined)
    try {
      const instance = await getBlockReuseClient().createInstance({
        instanceId: newBlockInstanceId(revision.definitionId),
        definitionId: revision.definitionId,
      })
      const page = await create.mutateAsync({
        title: blockName(revision.definitionId),
        template: {
          layout: {
            root: { props: {} },
            content: [
              {
                type: REUSABLE_BLOCK_MODULE,
                props: {
                  id: newInstanceId(REUSABLE_BLOCK_MODULE),
                  blockInstance: instance.instanceId,
                },
              },
            ],
          },
        },
      })
      dismiss()
      await navigate({ to: '/pages/$pageId', params: { pageId: page.id } })
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {problem && (
        <p role="alert" className="text-error-ink">
          {problem}
        </p>
      )}
      <Button
        size="sm"
        data-slot="place-on-page"
        disabled={busy}
        onClick={() => void place()}
      >
        Place on a page
      </Button>
    </>
  )
}

function Offer({ revision }: { revision: BlockRevision }) {
  const { client, isPending, missing } = useVaultClient()
  const dismiss = useBlockReuseStore((state) => state.dismissExtracted)
  return (
    <aside
      data-slot="block-offer"
      aria-label="Block saved"
      className="fixed bottom-4 end-4 z-50 flex max-w-xs flex-col items-start gap-2 rounded-xl border border-separator bg-artifact p-3 text-sm text-ink shadow-lg"
    >
      <p>
        Saved the block{' '}
        <span className="capitalize">{blockName(revision.definitionId)}</span>.
        {!revision.executable &&
          ` It cannot run here: ${revision.unusableReason?.message ?? 'unsupported'}`}
      </p>
      {client ? (
        <PlaceButton client={client} revision={revision} />
      ) : (
        <p className="text-ink-muted">
          {isPending
            ? 'Opening the vault…'
            : `Pages need the vault. ${missing}`}
        </p>
      )}
      <Button size="sm" variant="ghost" onClick={dismiss}>
        Not now
      </Button>
    </aside>
  )
}

export function BlockExtractedOffer() {
  const revision = useBlockReuseStore((state) => state.lastExtracted)
  return revision ? <Offer revision={revision} /> : null
}
