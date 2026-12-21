// SOURCING: the platform's Intl.NumberFormat for money; theme tokens only. The quote is
// Theorem's EffectQuote, shown as the server wrote it, on the canvas and in chat alike.
import type { EffectQuote } from '@/lib/program/media-contracts'

const DOLLARS = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 6,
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

/** What a run would send outside Theorem, one entry per external operation. */
export function EffectQuotes({ quotes }: { quotes: Array<EffectQuote> }) {
  if (quotes.length === 0) return null
  return (
    <ul aria-label="What this run sends" className="flex flex-col gap-2">
      {quotes.map((quote) => (
        <li key={quote.nodeId} className="flex flex-col gap-0.5">
          <p className="text-ink">
            {quote.nodeId} sends to {quote.endpointHost} ({quote.modelId})
          </p>
          <p>
            {quote.outputCount} {quote.outputCount === 1 ? 'result' : 'results'}
            . {costOf(quote)}.
          </p>
          {quote.inputs.length > 0 && (
            <p className="break-all">
              Sends {quote.inputs.map(inputOf).join(', ')}
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}
