// SOURCING: the app's Button and BlockMessage. What a view says while a new
// revision has not reported ready and the current one keeps running.
import { Button } from '@/components/ui/button'
import { BlockMessage } from './block-status'
import type { StalledStandby } from './standby-swap-controller'

export function RevisionNotReady({ stalled }: { stalled: StalledStandby }) {
  return (
    <div
      data-slot="revision-not-ready"
      className="rounded-artifact border border-separator bg-raised"
    >
      <BlockMessage>
        <p role="status" className="text-ink">
          The new version isn’t ready yet. The current one is still running.
        </p>
        <p>Opening it now may lose your progress in the current one.</p>
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="mt-1.5 pointer-coarse:h-11"
          disabled={stalled.opening}
          onClick={stalled.openAnyway}
        >
          {stalled.opening
            ? 'Opening the new version…'
            : 'Open the new version anyway'}
        </Button>
      </BlockMessage>
    </div>
  )
}
