// SOURCING: ui/button.
//
// What stands in a slice's place when it cannot be shown: why, and, where the host can keep a choice, the
// sections the person may point it at instead (every section of the note, or the ones sharing the name).
import { Button } from '@/components/ui/button'
import type { Heading, PageSlice, SliceIssue } from './page-headings'

function Choices({
  headings,
  slice,
  onBindSlice,
}: {
  headings: readonly Heading[]
  slice: PageSlice | undefined
  onBindSlice: (next: PageSlice) => void
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {headings.map((heading, index) => (
        <Button
          key={heading.id}
          type="button"
          variant="outline"
          size="xs"
          data-bind-heading-id={heading.id}
          onClick={() =>
            onBindSlice({ ...slice, heading: heading.text, headingBlockId: heading.id })
          }
        >
          Section {index + 1}: H{heading.level} {heading.text}
        </Button>
      ))}
    </div>
  )
}

export function SliceNotice({
  issue,
  slice,
  onBindSlice,
}: {
  issue: SliceIssue
  slice: PageSlice | undefined
  /** Keeps the person's choice; without it the notice only says why. */
  onBindSlice: ((next: PageSlice) => void) | undefined
}) {
  const choices = issue.status === 'ambiguous' ? issue.matches : (issue.choices ?? [])
  return (
    <div
      role={issue.status === 'ambiguous' ? 'alert' : 'status'}
      {...(issue.status === 'ambiguous'
        ? { 'data-slice-ambiguous': issue.heading }
        : { 'data-slice-missing': '' })}
      className="flex flex-col gap-2 rounded-md border border-dashed border-border bg-card/50 px-3 py-2 text-xs text-ink-muted"
    >
      <p>
        {issue.status === 'ambiguous'
          ? `Multiple headings named “${issue.heading}” exist in this note. Pick a section to bind so edits never target the wrong heading.`
          : issue.reason}
      </p>
      {onBindSlice !== undefined && choices.length > 0 && (
        <>
          {issue.status === 'missing' && <p>Pick a section to show instead:</p>}
          <Choices headings={choices} slice={slice} onBindSlice={onBindSlice} />
        </>
      )}
    </div>
  )
}
