// SOURCING: the app's segmented control and checkbox (coss). Every version is
// drawn by the region a page uses, with the baseline's own values and result, so
// what is compared is the design and never two runs. None of them can start one.
import { useEffect, useMemo, useState } from 'react'
import { Checkbox } from '@/components/coss/checkbox'
import { SegmentedControl, SegmentedControlItem } from '@/components/coss/segmented-control'
import { Button } from '@/components/ui/button'
import { GROUP_WORDS, conflictsIn, withChanges } from '@/lib/studio/compare'
import type { Change } from '@/lib/studio/compare'
import { bindingsOf } from '@/lib/studio/interface'
import type { StudioInterface } from '@/lib/studio/interface'
import type { Native } from '@/lib/studio/native'
import { compilePlan } from '@/lib/studio/plan'
import { createRunner } from '@/lib/studio/runner'
import type { RunPort, Runner } from '@/lib/studio/runner'
import type { Review, Session } from '@/lib/studio/session'
import { StudioRegion } from './region'

const NOWHERE = `sha256:${'0'.repeat(64)}`

/** Nothing in a comparison may start a run, however it is asked. */
const NO_RUNS: RunPort = {
  start: async () => {
    throw new Error('Nothing runs while versions are compared.')
  },
  settled: async () => ({}),
  receipt: async () => {
    throw new Error('Nothing runs while versions are compared.')
  },
}

/** One version, with the baseline's values and last result, on controls of its own. */
export function Version({ held, from, natives }: { held: StudioInterface; from: Runner; natives?: ReadonlyMap<string, Native> }) {
  const [runner] = useState(() => {
    const copy = createRunner(() => held.controls, NO_RUNS)
    const { values, result } = from.store.getState()
    copy.store.setState((s) => ({ values: { ...s.values, ...values }, result }))
    return copy
  })
  const plan = useMemo(() => compilePlan(held.design, bindingsOf(held, NOWHERE)), [held])
  return (
    <StudioRegion
      title={held.title}
      plan={plan}
      controls={held.controls}
      runner={runner}
      natives={natives}
      still
      held="Compared with the values above. Nothing runs here."
    />
  )
}

const said = (value: unknown): string =>
  value === undefined || value === null
    ? 'not set'
    : typeof value === 'string'
      ? value
      : typeof value === 'object'
        ? JSON.stringify(value).slice(0, 80)
        : String(value)

const describe = ({ on, property, before, after }: Change) =>
  property === 'order'
    ? `${on.name}: its layers are in another order`
    : property === 'layers'
      ? `${on.name}: layers added or removed`
      : property === 'control'
        ? `${on.name}: control ${after ? 'added' : 'removed'}`
        : `${on.name}: ${property} from ${said(before)} to ${said(after)}`

/** Compares the original with its candidates, and takes all, some or none of what they change. */
export function ReviewBar({
  review,
  session,
  onShow,
}: {
  review: Review
  session: Session
  /** The version on screen instead of the original, while one is chosen. */
  onShow: (held: StudioInterface | undefined) => void
}) {
  const { candidates, baseline } = review
  const [shown, setShown] = useState<string>(candidates.at(-1)!.id)
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set())
  const mixing = taken.size > 0
  const parts = candidates.flatMap((candidate) =>
    [...new Set(candidate.changes.map(({ group }) => group))].map((group) => ({
      candidate,
      group,
      key: `${candidate.id}/${group}`,
      changes: candidate.changes.filter((one) => one.group === group),
    })),
  )
  const chosen = parts.filter(({ key }) => taken.has(key)).flatMap(({ changes }) => changes)
  const conflicts = conflictsIn(chosen)
  const mixed = useMemo(
    () => (mixing && conflicts.length === 0 ? withChanges(baseline, chosen) : undefined),
    // `taken` says which changes are chosen; the lists are new each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mixing, taken, baseline, review],
  )
  const candidate = candidates.find(({ id }) => id === shown)
  const visible = mixing ? mixed : candidate?.held
  useEffect(() => {
    onShow(visible)
  }, [visible, onShow])
  useEffect(() => () => onShow(undefined), [onShow])

  const versions: Array<{ id: string; name: string }> = [{ id: 'original', name: 'Original' }, ...candidates]
  const step = (by: number) => {
    const at = versions.findIndex(({ id }) => id === shown)
    setTaken(new Set())
    setShown(versions[(at + by + versions.length) % versions.length]!.id)
  }
  const use = () => session.accept(mixing ? chosen : (candidate?.changes ?? []))

  return (
    <section aria-label="Compare versions" className="flex flex-col gap-3 border-t border-separator p-3">
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl
          role="radiogroup"
          aria-label="Version on screen"
          size="sm"
          className="flex-wrap"
          onKeyDown={(event) => {
            const by = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
            if (!by) return
            event.preventDefault()
            event.stopPropagation()
            step(by)
            const buttons = event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')
            const at = versions.findIndex(({ id }) => id === shown)
            buttons[(at + by + versions.length) % versions.length]?.focus()
          }}
        >
          {versions.map(({ id, name }) => {
            const on = !mixing && id === shown
            return (
              <SegmentedControlItem
                key={id}
                role="radio"
                aria-checked={on}
                data-checked={on ? '' : undefined}
                tabIndex={id === shown ? 0 : -1}
                className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                onClick={() => {
                  setTaken(new Set())
                  setShown(id)
                }}
              >
                {name}
              </SegmentedControlItem>
            )
          })}
        </SegmentedControl>
        {mixing && <span className="self-center px-2 text-xs text-ink-muted">Your mix</span>}
      </div>

      {conflicts.length > 0 && (
        <p role="alert" className="text-xs text-destructive">
          {conflicts
            .map(({ name, why }) =>
              why === 'both' ? `Two of these set ${name} differently.` : `One of these removes ${name}, which another changes.`,
            )
            .join(' ')}{' '}
          Leave one out to go on.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={session.discard}>
          Discard
        </Button>
        <Button size="sm" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" disabled={conflicts.length > 0 || (!mixing && !candidate)} onClick={use}>
          {mixing ? 'Use this mix' : 'Use this'}
        </Button>
      </div>

      <div className="flex flex-col gap-2 text-xs text-ink-muted">
        <p className="font-medium text-ink">What changes</p>
        <ul className="flex flex-col gap-3">
          {parts.map(({ candidate: one, group, key, changes }) => (
            <li key={key} className="flex items-start gap-2">
              <Checkbox
                id={key}
                checked={taken.has(key)}
                onCheckedChange={(on) =>
                  setTaken((held) => {
                    const next = new Set(held)
                    if (on) next.add(key)
                    else next.delete(key)
                    return next
                  })
                }
              />
              <label htmlFor={key} className="min-w-0 flex-1">
                <span className="block text-ink">
                  {GROUP_WORDS[group]} from {one.name}
                </span>
                {changes.map((change) => (
                  <span key={change.key} className="block break-words">
                    {describe(change)}
                  </span>
                ))}
              </label>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
