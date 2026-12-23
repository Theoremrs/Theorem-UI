// A regeneration produces an image for review. An edit already has a print
// node targeting the slot, so finishing that run only requires a fresh read.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { ProgramRunCard } from '@/components/chat/program-run-part'
import { Button } from '@/components/ui/button'
import type { SlotRun } from '@/lib/artifacts/mixed-artifact'
import { mixedArtifactKeys } from '@/lib/artifacts/mixed-artifact'
import type { ProgramOutput } from '@/lib/program/media-contracts'
import { mediaValue } from '@/lib/program/media-contracts'
import { describeError } from '@/lib/theorem/client'
import { bindSlot } from '@/lib/program/media-api'

function SlotRunResult({
  run,
  outputs,
}: {
  run: SlotRun
  outputs: ProgramOutput[]
}) {
  const client = useQueryClient()
  const { artifactId, slotId, expectedRevision, action } = run
  useEffect(() => {
    if (action === 'edit') {
      void client.invalidateQueries({
        queryKey: mixedArtifactKeys.detail(artifactId),
      })
    }
  }, [action, artifactId, client])
  const bind = useMutation({
    mutationFn: (assetId: string) =>
      bindSlot(artifactId, slotId, {
        assetId,
        expectedRevision,
      }),
    onSuccess: (artifact) => {
      client.setQueryData(mixedArtifactKeys.detail(artifactId), artifact)
    },
    onError: () =>
      client.invalidateQueries({
        queryKey: mixedArtifactKeys.detail(artifactId),
      }),
    retry: false,
  })
  if (action === 'edit') return null
  const image = outputs.map((output) => mediaValue(output.value)).find(Boolean)
  if (!image)
    return <p role="alert">This run returned no image for the slot.</p>
  if (bind.isSuccess) return <p role="status">Image placed in {slotId}.</p>
  return bind.isError ? (
    <p role="alert">
      Could not replace {slotId}. {describeError(bind.error)}
    </p>
  ) : (
    <Button
      size="xs"
      disabled={bind.isPending}
      onClick={() => bind.mutate(image.assetId)}
    >
      Use image in {slotId}
    </Button>
  )
}

export function SlotRunCard({
  run,
  onDismiss,
}: {
  run: SlotRun
  onDismiss: () => void
}) {
  return (
    <section aria-label={`Image request for ${run.slotId}`}>
      <ProgramRunCard
        part={run.part}
        finished={(outputs) => <SlotRunResult run={run} outputs={outputs} />}
      />
      <Button size="xs" variant="ghost" onClick={onDismiss}>
        Dismiss request
      </Button>
    </section>
  )
}
