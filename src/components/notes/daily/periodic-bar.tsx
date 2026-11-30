// SOURCING: ui/button (the app's buttons), the periodic client (lib/theorem/notes-index/periodic) for which period a title names and the step between periods
import { Button } from '@/components/ui/button'
import { DayTasks, OpenTasks } from '../tasks/task-list'
import { periodOfTitle, stepPeriod } from '@/lib/theorem/notes-index/periodic'
import type { Period } from '@/lib/theorem/notes-index/periodic'

/**
 * Previous and Next on a daily note, and Week and Month for the periods that
 * hold it. Only a note named for a day, week or month has them; `open` is
 * what opens a period's note (useOpenPeriodic).
 */
export function PeriodicBar({
  title,
  open,
}: {
  title: string
  open: (period: Period, date: Date) => void
}) {
  const here = periodOfTitle(title)
  if (!here) return null
  return (
    <>
      <nav
        aria-label="Periods"
        className="mx-[clamp(20px,8cqi,72px)] flex items-center gap-1 pt-2"
      >
        <Button
          variant="ghost"
          size="xs"
          onClick={() =>
            open(here.period, stepPeriod(here.period, here.date, -1))
          }
        >
          Previous
        </Button>
        <Button
          variant="ghost"
          size="xs"
          onClick={() =>
            open(here.period, stepPeriod(here.period, here.date, 1))
          }
        >
          Next
        </Button>
        {here.period === 'day' && (
          <>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => open('week', here.date)}
            >
              Week
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => open('month', here.date)}
            >
              Month
            </Button>
          </>
        )}
      </nav>
      {here.period === 'day' && (
        <div className="mx-[clamp(20px,8cqi,72px)] pt-2">
          <DayTasks date={here.date} />
          <OpenTasks />
        </div>
      )}
    </>
  )
}
