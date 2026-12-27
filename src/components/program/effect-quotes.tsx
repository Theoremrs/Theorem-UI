// SOURCING: the platform's Intl.NumberFormat for money; theme tokens only. The quote is
// Theorem's EffectQuote, shown as the server wrote it, on the canvas and in chat alike; the
// prompt it does not carry is read from the graph the quote was made for. Extended with
// World Labs Atlas quote metadata (project/account, rollout slot budget <= 128, exported
// data classes, retention/transient horizon, next-task vs chain credits, remaining cap).
import { evaluateRolloutBudget } from '@/lib/patch/spatial-discovery'
import type { JsonValue, ProgramDefinition } from '@/lib/program/contracts'
import type {
  AtlasQuoteMetadata,
  EffectQuote,
} from '@/lib/program/media-contracts'

/** Money is quoted in millionths of a dollar, so nothing that shows it may round sooner. */
export const DOLLAR_DIGITS: Intl.NumberFormatOptions = {
  maximumFractionDigits: 6,
}
const DOLLARS = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  ...DOLLAR_DIGITS,
})
const CREDITS = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

export const dollars = (microUsd: number) =>
  DOLLARS.format(microUsd / 1_000_000)

export const formatCredits = (credits: number | null | undefined) =>
  credits === null || credits === undefined
    ? 'Unknown rate (blocks auto-spend)'
    : `${CREDITS.format(credits)} credits`

export function costOf(quote: EffectQuote) {
  if (!quote.billable) return 'Not billed'
  return quote.maxCostMicroUsd === null
    ? 'No price limit is known'
    : `Up to ${dollars(quote.maxCostMicroUsd)}`
}

const inputOf = (input: EffectQuote['inputs'][number]) =>
  `${input.role} from ${input.assetId ?? input.fromNode ?? 'this graph'}`

/** The graph the quotes are for, and the tweaks its run would take. */
export type Quoted = {
  program: ProgramDefinition
  tweaks?: Record<string, JsonValue>
}

/**
 * The prompt a request would carry, in the engine's order: a run tweak, else the wire
 * that supplies it (named, as its value exists only at dispatch), else the node's text.
 */
function promptOf(quote: EffectQuote, quoted: Quoted | undefined) {
  const wire = quote.inputs.find((input) => input.role === 'prompt')
  if (wire) return `Prompt from node ${wire.fromNode}`
  const node = quoted?.program.nodes.find((made) => made.id === quote.nodeId)
  const tweak = quoted?.tweaks?.[quote.nodeId] as
    | Record<string, unknown>
    | undefined
  const keys = quote.operation.endsWith('image_edit')
    ? ['prompt', 'edit_prompt', 'text']
    : ['prompt', 'text', 'summary']
  for (const held of [tweak, node?.parameters]) {
    for (const key of keys) {
      const text = held?.[key]
      if (typeof text === 'string' && text.trim()) return `Prompt: ${text}`
    }
  }
  return undefined
}

export function atlasMethodForOperation(
  operation: string | undefined,
): string | undefined {
  if (!operation) return undefined
  if (operation.endsWith('atlasChisel') || operation.endsWith('atlas_chisel')) {
    return 'atlasChisel'
  }
  if (
    operation.endsWith('atlasGenerate') ||
    operation.endsWith('atlas_generate')
  ) {
    return 'atlasGenerate'
  }
  if (
    operation.endsWith('posedImages2Splats') ||
    operation.endsWith('posed_images_2_splats')
  ) {
    return 'posedImages2Splats'
  }
  if (operation.endsWith('splats2Mesh') || operation.endsWith('splats_2_mesh')) {
    return 'splats2Mesh'
  }
  if (
    operation.endsWith('images2PosedRGBD') ||
    operation.endsWith('images_2_posed_rgbd')
  ) {
    return 'images2PosedRGBD'
  }
  if (
    operation.endsWith('spatial_interpret') ||
    operation.endsWith('spatial.interpret')
  ) {
    return 'spatial_interpret'
  }
  if (
    operation.endsWith('reconstruct_asset') ||
    operation.endsWith('spatial.reconstruct_asset')
  ) {
    return 'reconstruct_asset'
  }
  if (
    operation.endsWith('spatial_register') ||
    operation.endsWith('spatial.register')
  ) {
    return 'spatial_register'
  }
  return undefined
}

function AtlasQuoteDetails({ atlas }: { atlas: AtlasQuoteMetadata }) {
  const controlled = atlas.controlledTargets ?? 0
  const cameraOnly = atlas.cameraOnlyTargets ?? 0
  const contexts = atlas.contextFrames ?? 0
  const hasSlotCounts = controlled > 0 || cameraOnly > 0 || contexts > 0
  const limit = atlas.slotBudgetLimit ?? 128
  const budget = hasSlotCounts
    ? evaluateRolloutBudget({
        controlledTargets: controlled,
        cameraOnlyTargets: cameraOnly,
        contextFrames: contexts,
        limit,
      })
    : typeof atlas.slotBudgetUsed === 'number'
      ? {
          slots: atlas.slotBudgetUsed,
          limit,
          accepted: atlas.slotBudgetUsed <= limit,
        }
      : undefined

  return (
    <div
      data-slot="atlas-quote-details"
      className="mt-1 flex flex-col gap-1 rounded-sm border border-separator bg-sheet p-2 text-xs text-ink-muted tabular-nums"
    >
      {(atlas.project || atlas.account || atlas.method) && (
        <p className="text-ink">
          {[
            atlas.method,
            atlas.project ? `Project ${atlas.project}` : undefined,
            atlas.account ? `Account ${atlas.account}` : undefined,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}

      {budget && (
        <p
          data-slot="atlas-slot-budget"
          data-accepted={budget.accepted ? 'true' : 'false'}
          className={budget.accepted ? 'text-ink-muted' : 'font-medium text-destructive'}
        >
          {hasSlotCounts ? (
            <>
              Frames: {controlled + cameraOnly} target
              {controlled + cameraOnly === 1 ? '' : 's'}
              {contexts > 0 ? ` + ${contexts} context` : ''} ·{' '}
            </>
          ) : null}
          Rollout budget {budget.slots} / {budget.limit} slots
          {budget.accepted ? '' : ' (exceeds 128-slot limit)'}
        </p>
      )}

      {atlas.exportedDataClasses && atlas.exportedDataClasses.length > 0 && (
        <p>Exports: {atlas.exportedDataClasses.join(', ')}</p>
      )}

      {(atlas.retentionPolicy || typeof atlas.transient === 'boolean') && (
        <p>
          Retention:{' '}
          {atlas.retentionPolicy ?? (atlas.transient ? 'Transient' : 'Retained')}
          {atlas.retentionPolicy && typeof atlas.transient === 'boolean'
            ? atlas.transient
              ? ' · transient'
              : ' · project-retained'
            : ''}
        </p>
      )}

      {(atlas.nextTaskCredits !== undefined ||
        atlas.cumulativeChainMaxCredits !== undefined ||
        atlas.remainingBudgetCredits !== undefined) && (
        <p className="font-mono text-ink">
          Next task: {formatCredits(atlas.nextTaskCredits)}
          {atlas.cumulativeChainMaxCredits !== undefined
            ? ` · Chain max: ${formatCredits(atlas.cumulativeChainMaxCredits)}`
            : ''}
          {atlas.remainingBudgetCredits !== undefined
            ? ` · Remaining cap: ${formatCredits(atlas.remainingBudgetCredits)}`
            : ''}
        </p>
      )}

      {typeof atlas.refine === 'boolean' && (
        <p>
          Splat mode: {atlas.refine ? 'Refined (refine: true)' : 'Draft (refine: false)'}
        </p>
      )}

      {atlas.rateSource && (
        <p className="text-xs">
          Rate: {atlas.rateSource}
          {atlas.rateExpiresAt ? ` (expires ${atlas.rateExpiresAt})` : ''}
        </p>
      )}
    </div>
  )
}

/** What a run would send outside Theorem, one entry per external operation. */
export function EffectQuotes({
  quotes,
  quoted,
}: {
  quotes: Array<EffectQuote>
  quoted?: Quoted
}) {
  if (quotes.length === 0) return null
  return (
    <ul aria-label="What this run sends" className="flex flex-col gap-2">
      {quotes.map((quote) => {
        const inferredMethod = atlasMethodForOperation(quote.operation)
        const resolvedAtlas: AtlasQuoteMetadata | undefined = quote.atlas
          ? {
              ...quote.atlas,
              ...(quote.atlas.method
                ? {}
                : inferredMethod
                  ? { method: inferredMethod }
                  : {}),
            }
          : inferredMethod
            ? { method: inferredMethod }
            : undefined

        return (
          <li key={quote.nodeId} className="flex flex-col gap-0.5">
            <p className="text-ink">
              {quote.nodeId} sends to {quote.endpointHost} ({quote.modelId})
            </p>
            <p>
              {quote.outputCount} {quote.outputCount === 1 ? 'result' : 'results'}
              . {costOf(quote)}.
            </p>
            {promptOf(quote, quoted) && (
              <p className="break-words whitespace-pre-wrap text-ink">
                {promptOf(quote, quoted)}
              </p>
            )}
            {quote.inputs.some((input) => input.role !== 'prompt') && (
              <p className="break-all">
                Sends{' '}
                {quote.inputs
                  .filter((input) => input.role !== 'prompt')
                  .map(inputOf)
                  .join(', ')}
              </p>
            )}
            {resolvedAtlas && <AtlasQuoteDetails atlas={resolvedAtlas} />}
          </li>
        )
      })}
    </ul>
  )
}
