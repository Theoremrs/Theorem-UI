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
import type { CancelAnswer, EffectResolution } from '@/lib/program/api'
import { isLiveRun } from '@/lib/program/media-contracts'
import type {
  ProgramEffect,
  RunResult,
  RunStatus,
} from '@/lib/program/media-contracts'
import { DOLLAR_DIGITS, dollars } from './effect-quotes'
import { Labeled, ToolError } from './section'

/** Why Theorem would not settle a request or resume a run, in words. */
const REFUSALS: Record<string, string> = {
  program_run_not_found:
    'Theorem kept no start for this run, so it cannot be resumed.',
  program_run_live: 'The run is under way, so there is nothing to resume.',
  program_run_parked:
    'The run is waiting on a person. Answer or settle what it waits on.',
  program_run_settled: 'The run has already ended, so it cannot be resumed.',
  program_run_start_withheld:
    'The start carried a credential Theorem does not keep. Start the graph again; that is a new run.',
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

/** The refusal's code is in the problem's `code`, or in the tool error's `data`. */
function refusal(error: unknown) {
  if (!(error instanceof TheoremError)) return error
  const body = (error.body ?? {}) as {
    code?: unknown
    data?: { code?: string }
  }
  const code = typeof body.code === 'string' ? body.code : body.data?.code
  return (code && REFUSALS[code]) || error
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
/** What a person decided about the requests that ended a run, as Theorem recorded it. */
function resolvedWords(effects: Array<ProgramEffect>) {
  const decided = effects
    .filter((effect) => effect.resolution)
    .map((effect) => {
      const cost = dollars(effect.actualCostMicroUsd ?? 0)
      switch (effect.resolution?.resolution) {
        case 'not_carried_out':
          return `${effect.nodeId}: you said it was not carried out, so nothing was charged.`
        case 'charged':
          return `${effect.nodeId}: you settled it as charged ${cost}; no image came back.`
        default:
          return `${effect.nodeId}: you settled it from the provider's invoice, ${cost}.`
      }
    })
  return `This run ended with your decision. ${decided.join(' ')}`
}

/** Resume is Theorem's to do: it kept the first start, and names why it will not. */
function ResumeRun({ resume }: { resume: () => Promise<unknown> }) {
  const resuming = useMutation({ mutationFn: resume })
  return (
    <>
      <p>
        This run was interrupted. Resuming carries on the same run; a request
        already sent is not sent again.
      </p>
      <Button
        size="xs"
        className="self-start"
        disabled={resuming.isPending}
        onClick={() => resuming.mutate()}
      >
        Resume
      </Button>
      <ToolError error={refusal(resuming.error)} />
    </>
  )
}

export function RunSettlement({
  result,
  onResume,
}: {
  result: RunResult
  /** Asks Theorem to resume the run, and follows it. */
  onResume: () => Promise<unknown>
}) {
  const running = isLiveRun(result.status)
  const open = result.effects.filter((effect) => isOpen(effect, running))
  const settled = result.effects.filter((effect) => effect.resolution)
  const interrupted = result.status === 'interrupted'
  const decided = result.settlement?.code === 'effect_resolved'
  if (!interrupted && !open.length && !settled.length) return null
  return (
    <div data-slot="run-settlement" className="flex flex-col gap-2">
      {interrupted && <ResumeRun resume={onResume} />}
      {decided && <p role="status">{resolvedWords(result.effects)}</p>}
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
      {!decided &&
        settled.map((effect) => (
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

const ENDED: Partial<Record<RunStatus, string>> = {
  finished: 'it finished',
  failed: 'it failed',
  refused: 'it was refused',
  cancelled: 'it was already cancelled',
  interrupted: 'it was interrupted',
  parked: 'it is waiting on you',
}

/**
 * What became of a cancel. Theorem says when a run had already ended; one that accepted
 * the request can still finish first, which only the run's record shows.
 */
export function CancelNotice({
  answer,
  status,
}: {
  answer: CancelAnswer | undefined
  /** The run's own status, where its record has been read. */
  status: RunStatus | undefined
}) {
  if (!answer) return null
  const words = !answer.cancel_requested
    ? `There was nothing to cancel: ${(answer.status && ENDED[answer.status]) || 'the run had ended'}.`
    : status === 'finished'
      ? 'The run finished before the cancel took effect.'
      : status === undefined || isLiveRun(status)
        ? 'Cancel requested. The run stops once the request under way is answered.'
        : undefined
  return words ? <p role="status">{words}</p> : null
}
