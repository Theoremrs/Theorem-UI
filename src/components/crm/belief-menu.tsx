// SOURCING: the panel's menu (interaction model: Always wrong, Only here, Stop using, Forget, Try without), coss Menu and the app's Dialog; each says what it will do before it does it, then decides through ./review-decisions
import { MoreHorizontal } from 'lucide-react'
import { useState } from 'react'
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from '@/components/coss/menu'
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
import { FORGET_EXPLANATION } from './belief-model'
import { useMemoryNavigate } from './navigation'
import { DecisionError, clearReceipts, useDecide } from './review-decisions'

const ACTIONS: ReadonlyArray<{
  action: BeliefDecisionAction
  label: string
  will: (value: string, scope: string) => string
}> = [
  {
    action: 'always_wrong',
    label: 'Always wrong',
    will: (value) => `Theorem will treat “${value}” as never true, including in the past.`,
  },
  {
    action: 'only_here',
    label: 'Only here',
    will: (value, scope) => `Theorem will use “${value}” only in ${scope}, and nowhere else.`,
  },
  {
    action: 'stop_using',
    label: 'Stop using',
    will: (value) => `Theorem will keep “${value}” on record and stop using it in answers.`,
  },
  {
    action: 'forget',
    label: 'Forget',
    will: (value) => `Theorem will erase “${value}”. ${FORGET_EXPLANATION}`,
  },
]

export function BeliefMenu({
  assessment,
}: {
  assessment: BeliefAssessmentView
}) {
  const { tryWithout } = useMemoryNavigate()
  const decide = useDecide()
  const [asking, setAsking] = useState<(typeof ACTIONS)[number]>()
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
          {ACTIONS.map((item) => (
            <MenuItem key={item.action} onClick={() => setAsking(item)}>
              {item.label}…
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
      <Dialog
        open={Boolean(asking)}
        onOpenChange={(next) => !next && setAsking(undefined)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{asking?.label}</DialogTitle>
            <DialogDescription>
              {asking?.will(assessment.displayValue, assessment.scope)}
            </DialogDescription>
          </DialogHeader>
          <DecisionError error={decide.error} />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAsking(undefined)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={decide.isPending}
              onClick={() => {
                clearReceipts()
                decide.mutate(
                  {
                    item: { issueKey: assessment.issueKey, currentAssessment: assessment },
                    action: asking!.action,
                    allowPersonalization: false,
                  },
                  { onSuccess: () => setAsking(undefined) },
                )
              }}
            >
              {asking?.label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
