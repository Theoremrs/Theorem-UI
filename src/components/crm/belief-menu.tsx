// SOURCING: the panel's menu (interaction model: Always wrong, Only here, Stop using, Forget, Try without), coss Menu and the app's Dialog; each says what it will do before it does it, then decides through ./review-decisions
import { MoreHorizontal } from 'lucide-react'
import { Input } from '@/components/coss/input'
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type {
  BeliefAssessmentView,
  BeliefDecisionAction,
} from '@/lib/theorem/memory'
import {
  describeScope, FORGET_EXPLANATION } from './belief-model'
import { useHeld } from './held-state'
import { useMemoryNavigate } from './navigation'
import {
  DecisionError,
  OfflineNote,
  clearReceipts,
  useDecide,
} from './review-decisions'
import { useOnline } from './use-online'

const ACTIONS: ReadonlyArray<{
  action: BeliefDecisionAction
  label: string
  will: (value: string, scope: string) => string
  /** Asks for the day it changed before it can be said. */
  needsDay?: true
}> = [
  {
    action: 'changed_on',
    label: 'Changed on',
    needsDay: true,
    will: (value) =>
      `Theorem will treat “${value}” as true until that day, and not after.`,
  },
  {
    action: 'always_wrong',
    label: 'Always wrong',
    will: (value) =>
      `Theorem will treat “${value}” as never true, including in the past.`,
  },
  {
    action: 'only_here',
    label: 'Only here',
    will: (value, scope) =>
      `Theorem will use “${value}” only ${describeScope(scope) === scope ? `in ${scope}` : 'here'}, and nowhere else.`,
  },
  {
    action: 'stop_using',
    label: 'Stop using',
    will: (value) =>
      `Theorem will keep “${value}” on record and stop using it in answers.`,
  },
  {
    action: 'forget',
    label: 'Forget',
    will: (value) => `Theorem will erase “${value}”. ${FORGET_EXPLANATION}`,
  },
]

/** The change being confirmed, and what has been typed for it. */
interface Asked {
  action: BeliefDecisionAction
  day: string
  next: string
}

/** One confirmation for whichever change was chosen. */
function ConfirmChange({
  assessment,
  asking,
  day,
  onDay,
  next,
  onNext,
  onDone,
}: {
  assessment: BeliefAssessmentView
  asking: (typeof ACTIONS)[number]
  day: string
  onDay: (day: string) => void
  next: string
  onNext: (value: string) => void
  onDone: () => void
}) {
  const decide = useDecide()
  const online = useOnline()
  const needsDay = Boolean(asking.needsDay)
  const confirm = () => {
    clearReceipts()
    decide.mutate(
      {
        item: {
          issueKey: assessment.issueKey,
          currentAssessment: assessment,
        },
        action: asking.action,
        allowPersonalization: false,
        ...(needsDay ? { effectiveFrom: day, newValue: next.trim() } : {}),
      },
      { onSuccess: onDone },
    )
  }
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{asking.label}</DialogTitle>
        <DialogDescription>
          {asking.will(assessment.displayValue, assessment.scope)}
        </DialogDescription>
      </DialogHeader>
      {needsDay && (
        <Input
          size="sm"
          type="date"
          aria-label="Changed on date"
          className="w-44"
          value={day}
          onChange={(event) => onDay(event.target.value)}
        />
      )}
      {needsDay && (
        <Input
          size="sm"
          aria-label="New value"
          placeholder="New value"
          value={next}
          onChange={(event) => onNext(event.target.value)}
        />
      )}
      <OfflineNote />
      <DecisionError error={decide.error} />
      <DialogFooter>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button
          variant="destructive"
          disabled={!online || decide.isPending || (needsDay && (!day || !next.trim()))}
          onClick={confirm}
        >
          {asking.label}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

export function BeliefMenu({
  assessment,
}: {
  assessment: BeliefAssessmentView
}) {
  const { tryWithout } = useMemoryNavigate()
  // Held, so a change of width keeps the question open with what was typed.
  const [asked, setAsked] = useHeld<Asked | undefined>(
    `belief-menu:${assessment.issueKey}`,
    undefined,
  )
  const asking = ACTIONS.find((item) => item.action === asked?.action)
  // A record's value changes in its field, which then asks about the change.
  const actions = ACTIONS.filter((item) => !(item.needsDay && assessment.crmFieldRef))
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button size="icon-xs" variant="ghost" aria-label="More">
              <MoreHorizontal aria-hidden />
            </Button>
          }
        />
        <MenuPopup align="end">
          <MenuItem
            onClick={() =>
              void tryWithout({
                kind: 'issue',
                id: assessment.issueKey,
                name: assessment.displayValue,
              })
            }
          >
            Try without this…
          </MenuItem>
          <MenuSeparator />
          {actions.map((item) => (
            <MenuItem
              key={item.action}
              onClick={() => setAsked({ action: item.action, day: '', next: '' })}
            >
              {item.label}…
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
      <Dialog
        open={Boolean(asking)}
        onOpenChange={(open) => !open && setAsked(undefined)}
      >
        {asking && (
          <ConfirmChange
            assessment={assessment}
            asking={asking}
            day={asked!.day}
            onDay={(day) => setAsked({ ...asked!, day })}
            next={asked!.next}
            onNext={(next) => setAsked({ ...asked!, next })}
            onDone={() => setAsked(undefined)}
          />
        )}
      </Dialog>
    </>
  )
}
