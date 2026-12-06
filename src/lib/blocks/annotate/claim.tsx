// SOURCING: none: a claim is an `Annotation` (annotation.tsx) whose slot holds
// the person's words and, beside them, what the claim reads now
// (evidence.ts). The two are separate elements, always: no state change reaches
// the words, and no reading is written into them.
import type { ReactNode } from 'react'
import { Annotation } from './annotation'
import type { AnnotationProps } from './annotation'
import type { Verdict } from './evidence'

export interface ClaimProps extends Omit<
  AnnotationProps,
  'anchor' | 'children'
> {
  /** The person's own words. Shown exactly as written, always. */
  prose: string
  /** What the claim is about, and what it says now (`evaluateClaim`). */
  verdict: Verdict
  /**
   * How the value a derivation read is written; the default writes a number as
   * it stands and anything else as the JSON it is. Whatever it writes is in the
   * reading's own element, never in the words.
   */
  show?: (value: unknown) => ReactNode
  /** Any controls the App writes: a pin, a dismiss, a link to the step. */
  children?: ReactNode
}

const written = (value: unknown): string =>
  typeof value === 'number' ||
  typeof value === 'string' ||
  typeof value === 'boolean'
    ? String(value)
    : typeof value === 'undefined'
      ? ''
      : JSON.stringify(value)

/**
 * A note about a subject, with the words a person wrote and — as its own line —
 * what the claim reads from the state the subject shows now, or why it no longer
 * speaks for it. The note is placed at its subject's identity through the layer,
 * so a camera move, a reorder or a host overlay changes where it is and never
 * what it says.
 */
export function Claim({
  prose,
  verdict,
  show = written,
  children,
  className,
  ...annotation
}: ClaimProps) {
  return (
    <Annotation
      {...annotation}
      anchor={verdict.anchor}
      className={['tn-claim', className].filter(Boolean).join(' ')}
      data-claim={verdict.validity}
    >
      <p className="tn-claim-prose">{prose}</p>
      {verdict.reading && (
        <p
          className="tn-claim-reading"
          data-revision={verdict.reading.revision}
        >
          {show(verdict.reading.value)}
        </p>
      )}
      {verdict.because && <p className="tn-claim-because">{verdict.because}</p>}
      {children}
    </Annotation>
  )
}
