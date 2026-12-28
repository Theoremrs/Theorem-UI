// SOURCING: the platform's Intl.NumberFormat for money; theme tokens only. The quote is
// Theorem's EffectQuote, shown as the server wrote it, on the canvas and in chat alike; the
// prompt it does not carry is read from the graph the quote was made for.
import { VisibleText } from '@/components/ui/visible-text'
import type { JsonValue, ProgramDefinition } from '@/lib/program/contracts'
import type { EffectQuote } from '@/lib/program/media-contracts'

/** Money is quoted in millionths of a dollar, so nothing that shows it may round sooner. */
export const DOLLAR_DIGITS: Intl.NumberFormatOptions = {
  maximumFractionDigits: 6,
}
const DOLLARS = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  ...DOLLAR_DIGITS,
})

export const dollars = (microUsd: number) =>
  DOLLARS.format(microUsd / 1_000_000)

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
    Record<string, unknown> | undefined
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
        const prompt = promptOf(quote, quoted)
        const nonPromptInputs = quote.inputs.filter(
          (input) => input.role !== 'prompt',
        )
        return (
          <li key={quote.nodeId} className="flex flex-col gap-0.5">
            <p className="break-words text-ink">
              <VisibleText text={quote.nodeId} /> sends to{' '}
              <VisibleText text={quote.endpointHost} /> (
              <VisibleText text={quote.modelId} />)
            </p>
            <p>
              {quote.outputCount}{' '}
              {quote.outputCount === 1 ? 'result' : 'results'}. {costOf(quote)}.
            </p>
            {prompt && (
              <p className="break-words whitespace-pre-wrap text-ink">
                <VisibleText text={prompt} />
              </p>
            )}
            {nonPromptInputs.length > 0 && (
              <div className="flex flex-wrap items-baseline gap-1">
                <span>Sends</span>
                <ul
                  aria-label="Inputs sent"
                  className="inline-flex flex-wrap gap-1"
                >
                  {nonPromptInputs.map((input, index) => (
                    <li
                      key={`${input.role}:${input.assetId ?? input.fromNode ?? index}`}
                      className="rounded border border-separator px-1.5 py-0.5 break-all text-ink"
                    >
                      <VisibleText text={inputOf(input)} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
