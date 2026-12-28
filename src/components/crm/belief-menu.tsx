// SOURCING: the panel's menu (interaction model: Always wrong, Only here, Stop using, Forget, Try without), coss Menu and the app's Dialog; each says what it will do before it does it, then decides through ./review-decisions
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal } from 'lucide-react'
import { DecisionWaiting, explainTarget } from '@/lib/theorem/memory'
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
  ReviewQueueItem,
} from '@/lib/theorem/memory'
import {
  describeScope, FORGET_EXPLANATION } from './belief-model'
import { release, useHeld } from './held-state'
import { useMemoryNavigate } from './navigation'
import {
  DecisionError,
  OfflineNote,
  clearReceipts,
  isRecordConflict,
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
  /** The belief as the dialog shows it. */
  seen: BeliefAssessmentView
  /** It has been read again since the question was first asked. */
  changed?: boolean
}

/** One confirmation for whichever change was chosen. */
function ConfirmChange({
  assessment,
  asking,
  asked,
  onAsked,
  onDone,
  request,
}: {
  /** Set when this agrees to what an agent asked. */
  request?: ReviewQueueItem['request']
  /** The belief as it is now, which may be newer than what was asked about. */
  assessment: BeliefAssessmentView
  asking: (typeof ACTIONS)[number]
  asked: Asked
  onAsked: (next: Asked) => void
  onDone: () => void
}) {
  const decide = useDecide()
  const online = useOnline()
  const queryClient = useQueryClient()
  // What the dialog shows, and what is sent, is what was there when it was
  // asked. A newer value is taken up only when the person asks to see it, so
  // nothing is confirmed about a value they have not read.
  const { seen } = asked
  const stale = assessment.revision !== seen.revision || isRecordConflict(decide.error)
  const reread = useMutation({
    mutationFn: () => explainTarget(seen.issueKey),
    onSuccess: (now) => {
      decide.reset()
      onAsked({ ...asked, seen: now, changed: true })
      void queryClient.invalidateQueries({ queryKey: ['theorem', 'memory'] })
    },
  })
  const needsDay = Boolean(asking.needsDay)
  // Asked and waiting in Review: asking again would be the same request.
  const waits = decide.error instanceof DecisionWaiting
  const confirm = () => {
    clearReceipts()
    decide.mutate(
      {
        item: {
          issueKey: seen.issueKey,
          currentAssessment: seen,
          request,
        },
        action: asking.action,
        allowPersonalization: false,
        ...(needsDay ? { effectiveFrom: asked.day, newValue: asked.next.trim() } : {}),
      },
      { onSuccess: onDone },
    )
  }
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{asking.label}</DialogTitle>
        <DialogDescription>
          {asking.will(seen.displayValue, seen.scope)}
        </DialogDescription>
      </DialogHeader>
      {needsDay && (
        <Input
          size="sm"
          type="date"
          aria-label="Changed on date"
          className="w-44"
          value={asked.day}
          onChange={(event) => onAsked({ ...asked, day: event.target.value })}
        />
      )}
      {needsDay && (
        <Input
          size="sm"
          aria-label="New value"
          placeholder="New value"
          value={asked.next}
          onChange={(event) => onAsked({ ...asked, next: event.target.value })}
        />
      )}
      <OfflineNote />
      {asked.changed && !stale && (
        <p role="status" className="text-xs text-ochre-ink">
          This changed since you first asked. Read it again before confirming.
        </p>
      )}
      {stale ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span role="alert" className="text-error-ink">
            This changed since you asked. Refresh to see what it says now.
          </span>
          <Button size="xs" variant="outline" disabled={reread.isPending} onClick={() => reread.mutate()}>
            Refresh
          </Button>
          <DecisionError error={reread.error} />
        </div>
      ) : (
        <DecisionError error={decide.error} />
      )}
      <DialogFooter>
        <Button variant="ghost" onClick={onDone}>
          {waits ? 'Close' : 'Cancel'}
        </Button>
        <Button
          variant="destructive"
          disabled={!online || decide.isPending || waits || stale || (needsDay && (!asked.day || !asked.next.trim()))}
          onClick={confirm}
        >
          {asking.label}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

/** Agreeing to a request to forget, confirmed as forgetting is from the menu. */
export function ForgetAsked({
  item,
  onDone,
}: {
  item: ReviewQueueItem
  onDone: () => void
}) {
  const [asked, setAsked] = useHeld<Asked>(`forget-asked:${item.issueKey}`, {
    action: 'forget',
    day: '',
    next: '',
    seen: item.currentAssessment,
  })
  const done = () => {
    release(`forget-asked:${item.issueKey}`)
    onDone()
  }
  return (
    <Dialog open onOpenChange={(open) => !open && done()}>
      <ConfirmChange
        assessment={item.currentAssessment}
        asking={ACTIONS.find((entry) => entry.action === 'forget')!}
        asked={asked}
        onAsked={setAsked}
        onDone={done}
        request={item.request}
      />
    </Dialog>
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
              onClick={() => setAsked({ action: item.action, day: '', next: '', seen: assessment })}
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
            asked={asked!}
            onAsked={setAsked}
            onDone={() => setAsked(undefined)}
          />
        )}
      </Dialog>
    </>
  )
}
