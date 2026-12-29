import { useAuiState } from '@assistant-ui/react'
import { Button } from '@/components/ui/button'
import { useSyncExternalStore } from 'react'
import {
  matchesCurrentSession,
  pendingSendBody,
  pendingSendKey,
  pendingSendOwner,
  pendingSendText,
  subscribeSessionOwner,
} from '@/lib/theorem/client'
import {
  PERMISSION_MODE_INFO,
  WEB_MODE_INFO,
  readAccessPolicy,
} from '@/lib/theorem/access'
import { originLabelParts } from '@/lib/theorem/message-origin'
import {
  dismissBlockedSend,
  dismissRefusedOriginSend,
  useRefusedOriginSend,
  useRetryRefusedOriginSend,
  useRetrySavedSend,
  useSavedSendStatus,
} from '@/lib/theorem/runtime'

/** Describe the exact request that Retry will replay, including after reload. */
function RetryAccess({ body }: { body?: string }) {
  if (!body) return null
  let access: ReturnType<typeof readAccessPolicy>
  try {
    const payload = JSON.parse(body) as { webResearch?: boolean }
    access = readAccessPolicy(payload)
    if (access && payload.webResearch === true) access.webMode = 'research'
  } catch {
    return null
  }
  const labels = [
    access?.permissionMode && PERMISSION_MODE_INFO[access.permissionMode].label,
    access?.webMode && `Web ${WEB_MODE_INFO[access.webMode].label}`,
  ].filter(Boolean)
  return labels.length ? (
    <span className="text-ink">
      Retry uses the original settings · {labels.join(' · ')}
    </span>
  ) : null
}

const cannotRetry =
  'This message cannot be sent again from here. Copy it before dismissing.'

function BlockedSend({ threadId }: { threadId: string }) {
  const verified = useSyncExternalStore(
    subscribeSessionOwner,
    () => {
      const owner = pendingSendOwner(threadId)
      return !!owner && matchesCurrentSession(owner)
    },
    () => false,
  )
  const key = pendingSendKey(threadId)
  if (!verified || !key)
    return (
      <span role="status">
        Sign in as the sender to review this saved message.
      </span>
    )
  return (
    <section data-slot="blocked-send">
      <span role="status">
        Check the conversation first. It may already have been sent.{' '}
        {cannotRetry}
      </span>
      <div className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words">
        {pendingSendText(threadId)}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => dismissBlockedSend(threadId, key)}
      >
        Dismiss
      </Button>
    </section>
  )
}

/** Shows an interrupted admission or a refused App/card send without pushing originated words into the composer. */
export function ComposerSavedSend() {
  const recovery = useSavedSendStatus()
  const retry = useRetrySavedSend()
  const refusedOrigin = useRefusedOriginSend()
  const retryOrigin = useRetryRefusedOriginSend(refusedOrigin)
  const threadId = useAuiState((s) => s.threadListItem.remoteId)
  const running = useAuiState((s) => s.thread.isRunning)
  if (running && refusedOrigin)
    return (
      <span role="status">
        {refusedOrigin.checkHistory
          ? 'This message may already have been sent. Check the conversation when the reply finishes.'
          : refusedOrigin.outgoing
            ? 'This message is waiting for the reply to finish. Retry it afterwards.'
            : cannotRetry}
      </span>
    )
  if ((!recovery && !refusedOrigin) || running) return null
  const saved = recovery === 'saved' || recovery === 'saved-readonly'
  const canRetry = recovery === 'saved' || recovery === 'unconfirmed'
  const originParts = refusedOrigin
    ? originLabelParts(refusedOrigin.origin)
    : undefined
  return (
    <div className="flex flex-col gap-2 px-2 pb-2 text-xs">
      {recovery === 'blocked' && threadId && (
        <BlockedSend threadId={threadId} />
      )}
      {recovery && recovery !== 'blocked' && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span role="status">
            {saved
              ? 'A message was saved and is waiting to start.'
              : recovery === 'retrying' || recovery === 'checking'
                ? 'Checking the saved send…'
                : 'Theorem has not confirmed this send.'}
          </span>
          {canRetry && threadId && (
            <RetryAccess body={pendingSendBody(threadId)} />
          )}
          {canRetry && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void retry()}
            >
              Retry saved send
            </Button>
          )}
        </div>
      )}
      {refusedOrigin && originParts && (
        <section
          data-slot="refused-origin-send"
          className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-separator bg-raised px-3 py-2 text-xs text-ink"
        >
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
            <span className="min-w-0 break-words font-medium text-ink">
              {originParts.prefix}
              {originParts.name && <bdi>{originParts.name}</bdi>}
              {originParts.suffix}
              {originParts.item && (
                <>
                  {' '}
                  on <bdi>{originParts.item}</bdi>
                </>
              )}
            </span>
            <span role="alert" className="min-w-0 break-words text-error-ink">
              {refusedOrigin.reason}
            </span>
          </div>
          <div
            data-slot="refused-origin-text"
            className="max-h-36 overflow-y-auto rounded-md border border-separator bg-background px-2.5 py-1.5 whitespace-pre-wrap break-words text-ink"
          >
            {refusedOrigin.text}
          </div>
          {refusedOrigin.memoryOnly && (
            <>
              <span role="alert">
                Storage is full or unavailable. Copy these messages before
                reloading or leaving this page.
              </span>
              {refusedOrigin.waiting?.length ? (
                <details>
                  <summary>Other unsent messages</summary>
                  {refusedOrigin.waiting.map((item) => (
                    <div
                      key={item.retryKey}
                      className="break-words whitespace-pre-wrap"
                    >
                      {item.text}
                    </div>
                  ))}
                </details>
              ) : null}
            </>
          )}
          {refusedOrigin.outgoing ? (
            <RetryAccess body={refusedOrigin.retryBody} />
          ) : (
            <span role="status">{cannotRetry}</span>
          )}
          {refusedOrigin.outgoing && recovery && (
            <span role="status">
              Finish the saved send before retrying this message.
            </span>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {refusedOrigin.outgoing && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={Boolean(recovery)}
                onClick={(event) => {
                  if (!event.nativeEvent.isTrusted) return
                  retryOrigin()
                }}
              >
                Retry
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                if (threadId) dismissRefusedOriginSend(threadId, refusedOrigin)
              }}
            >
              Dismiss
            </Button>
          </div>
        </section>
      )}
    </div>
  )
}
