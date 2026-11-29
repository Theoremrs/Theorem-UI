import { useAuiState } from '@assistant-ui/react'
import { Button } from '@/components/ui/button'
import { useRetrySavedSend, useSavedSendStatus } from '@/lib/theorem/runtime'

/** Shows an interrupted admission without automatically replaying it. */
export function ComposerSavedSend() {
  const recovery = useSavedSendStatus()
  const retry = useRetrySavedSend()
  const running = useAuiState((s) => s.thread.isRunning)
  if (!recovery || running) return null
  const saved = recovery === 'saved' || recovery === 'saved-readonly'
  const canRetry = recovery === 'saved' || recovery === 'unconfirmed'
  return (
    <div className="flex items-center justify-between gap-2 px-2 pb-2 text-xs">
      <span role="status">
        {saved
          ? 'A message was saved and is waiting to start.'
          : recovery === 'retrying' || recovery === 'checking'
            ? 'Checking the saved send…'
            : 'Theorem has not confirmed this send.'}
      </span>
      {canRetry && (
        <Button type="button" variant="outline" size="sm" onClick={() => void retry()}>
          Retry saved send
        </Button>
      )}
    </div>
  )
}
