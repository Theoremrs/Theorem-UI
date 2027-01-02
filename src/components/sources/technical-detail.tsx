// SOURCING: a native <details> disclosure, as the archive panel used for the server's own words; lib/theorem/client describeError when the answer has no sentence for a person
import { TheoremError } from '@theoremharness/sdk'
import { describeError } from '@/lib/theorem/client'

/** For whoever fixes it: closed until asked for. Nothing when there is none. */
export function TechnicalDetail({
  text,
}: {
  text: ReadonlyArray<string | undefined>
}) {
  // The server may send the same words twice.
  const lines = [...new Set(text.filter(Boolean))]
  if (!lines.length) return null
  return (
    <details className="text-ink-muted">
      <summary className="cursor-pointer">Technical detail</summary>
      {lines.map((line) => (
        <p key={line} className="wrap-anywhere">
          {line}
        </p>
      ))}
    </details>
  )
}

/** A refused memory request: the server's sentence, with its raw words aside. */
export function ServerFailure({ error }: { error: unknown }) {
  const body = (error instanceof TheoremError ? error.body : undefined) as
    | {
        message?: unknown
        title?: unknown
        detail?: unknown
        technicalDetail?: unknown
      }
    | undefined
  const words = (value: unknown) =>
    typeof value === 'string' && value ? value : undefined
  const plain = words(body?.message) ?? words(body?.title)
  return (
    <div className="flex flex-col gap-1">
      <p role="alert" className="text-error-ink">
        {plain ?? describeError(error)}
      </p>
      {plain && (
        <TechnicalDetail
          text={[words(body?.detail), words(body?.technicalDetail)]}
        />
      )}
    </div>
  )
}
