// SOURCING: the settings frame's row, coss Switch; lib/theorem/memory-settings
import { useId } from 'react'
import { Switch } from '@/components/coss/switch'
import { describeError } from '@/lib/theorem/client'
import {
  useMemorySettings,
  useSetModelsDisabled,
} from '@/lib/theorem/memory-settings'

const SINCE = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
})

/** Whether Theorem runs generative models over memory, and what waits while it does not. */
function WaitingForModel({
  waiting,
}: {
  waiting: NonNullable<
    ReturnType<typeof useMemorySettings>['data']
  >['pendingAnalyses']
}) {
  if (!waiting.length) return null
  return (
    <ul aria-label="Waiting for a model" className="text-xs text-ink-muted">
      {waiting.map((analysis) => (
        <li key={analysis.id}>
          {analysis.label} · waiting since{' '}
          {SINCE.format(new Date(analysis.waitingSince))}
        </li>
      ))}
    </ul>
  )
}

export function ModelsSetting() {
  const label = useId()
  const settings = useMemorySettings()
  const save = useSetModelsDisabled()
  const off = settings.data?.generativeModelsDisabled === true
  const error = settings.error ?? save.error
  return (
    <div className="flex flex-col gap-1 border-t border-separator px-4 py-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <span id={label} className="text-ink">
          Generative models off
        </span>
        <span className="flex items-center gap-2">
          {save.isPending && (
            <span role="status" className="text-xs text-ink-muted">
              Saving…
            </span>
          )}
          <Switch
            aria-labelledby={label}
            checked={off}
            disabled={!settings.data || save.isPending}
            onCheckedChange={(next) => save.mutate(next)}
          />
        </span>
      </div>
      {off && (
        <WaitingForModel waiting={settings.data?.pendingAnalyses ?? []} />
      )}
      {error && (
        <p role="alert" className="text-xs text-error-ink">
          {describeError(error)}
        </p>
      )}
    </div>
  )
}
