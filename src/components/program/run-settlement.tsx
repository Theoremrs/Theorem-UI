// SOURCING: @tanstack/react-query over Theorem's person-only effect resolution route, coss ui
// NumberField, ui Button and ./section's refusal alert. A run's effects come from run_result
// (contracts.md C11, C12). Nothing here sends a request to a provider.
import { TheoremError } from '@theoremharness/sdk'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import {
  NumberField,
  NumberFieldGroup,
  NumberFieldInput,
} from '@/components/coss/number-field'
import { Button } from '@/components/ui/button'
import { programKeys, resolveProgramEffect } from '@/lib/program/api'
import type { EffectResolution } from '@/lib/program/api'
import { isLiveRun } from '@/lib/program/media-contracts'
import type { ProgramEffect, RunResult } from '@/lib/program/media-contracts'
import { DOLLAR_DIGITS, dollars } from './effect-quotes'
import { Labeled, ToolError } from './section'

/** Why Theorem would not settle one, in words. */
const REFUSALS: Record<string, string> = {
  program_effect_missing: 'Theorem has no record of this request.',
  effect_not_sent:
    'Nothing was sent for this one, so there is nothing to settle.',
  effect_in_flight:
    'The request is still under way. Settle it once it has ended.',
  effect_already_resolved: 'This one has already been settled.',
  effect_carried_out:
    'The provider answered this request, so only its charge can be settled.',
  amount_exceeds_reservation: 'The charge can be no more than what is held.',
  invoice_unavailable:
    'No invoice can be read from the provider yet. Nothing changed.',
}

function refusal(error: unknown) {
  if (!(error instanceof TheoremError)) return error
  const { data } = (error.body ?? {}) as { data?: { code?: string } }
  return (data?.code && REFUSALS[data.code]) || error
}

/** Whether the request, or what it cost, is still unknown. */
function isOpen(effect: ProgramEffect, running: boolean) {
  if (effect.state === 'effect_unknown') return true
  // Under way while the run is; left behind if the run died with it.
  if (effect.state === 'dispatch_recorded') return !running
  return effect.state === 'acknowledged' && effect.actualCostMicroUsd === null
}

const settledWords = (effect: ProgramEffect) =>
  effect.resolution?.resolution === 'not_carried_out'
    ? 'recorded as not carried out; nothing was charged.'
    : `settled at ${dollars(effect.actualCostMicroUsd ?? 0)}.`

function OpenEffect({
  runId,
  effect,
}: {
  runId: string
  effect: ProgramEffect
}) {
  const client = useQueryClient()
  const [charged, setCharged] = useState<number | null>(null)
  const answered = effect.state === 'acknowledged'
  const held = effect.reservedMicroUsd ?? 0
  const resolve = useMutation({
    mutationFn: (resolution: EffectResolution) =>
      resolveProgramEffect(effect.effectId, resolution),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: programKeys.result(runId) })
      void client.invalidateQueries({ queryKey: programKeys.grants() })
    },
  })
  return (
    <li
      data-slot="open-effect"
      className="flex flex-col gap-2 rounded-md border border-separator p-2"
    >
      <p className="text-ink">
        {effect.nodeId}:{' '}
        {answered
          ? 'the provider answered, and what it charged is not known.'
          : 'the request to the provider may or may not have been carried out.'}{' '}
        {held > 0
          ? `${dollars(held)} is held until this is settled.`
          : 'No money is held for it.'}
      </p>
      <div className="flex flex-wrap gap-1">
        <Button
          size="xs"
          variant="outline"
          disabled={resolve.isPending}
          onClick={() => resolve.mutate({ resolution: 'check_invoice' })}
        >
          Check the invoice
        </Button>
        {!answered && (
          <Button
            size="xs"
            variant="outline"
            disabled={resolve.isPending}
            onClick={() => resolve.mutate({ resolution: 'not_carried_out' })}
          >
            It was not carried out
          </Button>
        )}
      </div>
      <form
        className="flex items-end gap-1"
        onSubmit={(event) => {
          event.preventDefault()
          if (charged === null) return
          resolve.mutate({
            resolution: 'charged',
            amount_micro_usd: Math.round(charged * 1_000_000),
          })
        }}
      >
        <Labeled label={`Charged, in dollars, at most ${dollars(held)}`}>
          <NumberField
            size="sm"
            min={0}
            step="any"
            format={DOLLAR_DIGITS}
            value={charged}
            onValueChange={setCharged}
          >
            <NumberFieldGroup>
              <NumberFieldInput />
            </NumberFieldGroup>
          </NumberField>
        </Labeled>
        <Button
          type="submit"
          size="xs"
          disabled={resolve.isPending || charged === null}
        >
          Settle as charged
        </Button>
      </form>
      <ToolError error={refusal(resolve.error)} />
    </li>
  )
}

/**
 * What a run left unfinished: requests whose outcome or cost is unknown, and an
 * interrupted run to resume. Neither ever sends a request again.
 */
export function RunSettlement({
  result,
  onResume,
}: {
  result: RunResult
  /** Given only where the run's first start is known and its graph unchanged. */
  onResume?: () => void
}) {
  const running = isLiveRun(result.status)
  const open = result.effects.filter((effect) => isOpen(effect, running))
  const settled = result.effects.filter((effect) => effect.resolution)
  const interrupted = result.status === 'interrupted'
  if (!interrupted && !open.length && !settled.length) return null
  return (
    <div data-slot="run-settlement" className="flex flex-col gap-2">
      {interrupted &&
        (onResume ? (
          <>
            <p>
              This run was interrupted. Resuming carries on the same run; a
              request already sent is not sent again.
            </p>
            <Button size="xs" className="self-start" onClick={onResume}>
              Resume
            </Button>
          </>
        ) : (
          <p>
            This run was interrupted. It can be resumed only where it was
            started, with the graph as it was then.
          </p>
        ))}
      {open.length > 0 && (
        <ul aria-label="Requests not settled" className="flex flex-col gap-2">
          {open.map((effect) => (
            <OpenEffect
              key={effect.effectId}
              runId={result.run_id}
              effect={effect}
            />
          ))}
        </ul>
      )}
      {settled.map((effect) => (
        <p key={effect.effectId}>
          {effect.nodeId}: {settledWords(effect)}
        </p>
      ))}
      {(open.length > 0 || settled.length > 0) && (
        <p className="text-ink-muted">
          Theorem never sends these again. A new image is a new run.
        </p>
      )}
    </div>
  )
}
