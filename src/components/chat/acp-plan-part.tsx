// SOURCING: the `plan` part an agent-runtime (ACP) run streams, which the SDK hands over as the data part `theorem-plan`: entries of {content, priority, status}, each emission replacing the last. A small accessible list; no existing renderer draws a checklist (plan-graph.tsx draws Theorem's own plan ledger).
import { z } from 'zod'
import type { DataMessagePartComponent } from '@assistant-ui/react'

const planSchema = z.object({
  entries: z.array(
    z.object({
      content: z.string(),
      priority: z.enum(['high', 'medium', 'low']).catch('medium'),
      status: z.enum(['pending', 'in_progress', 'completed']).catch('pending'),
    }),
  ),
})
export const readAcpPlan = (data: unknown) => planSchema.safeParse(data).data

const STATUS = { pending: 'To do', in_progress: 'In progress', completed: 'Done' } as const
const MARK = { pending: '○', in_progress: '◐', completed: '●' } as const

export const AcpPlanPart: DataMessagePartComponent = ({ data }) => {
  const plan = readAcpPlan(data)
  if (!plan?.entries.length) return null
  const done = plan.entries.filter((entry) => entry.status === 'completed').length
  return (
    <section
      aria-label="Plan"
      data-slot="acp-plan"
      className="my-1 rounded-lg border border-separator px-3 py-2 text-sm"
    >
      <h4 className="text-xs text-ink-muted">
        Plan · {done} of {plan.entries.length} done
      </h4>
      <ol className="mt-1 flex flex-col gap-1">
        {plan.entries.map((entry, index) => (
          <li
            key={index}
            data-status={entry.status}
            className="flex items-baseline gap-2"
          >
            <span aria-hidden="true" className="text-ink-muted">
              {MARK[entry.status]}
            </span>
            <span
              className={entry.status === 'completed' ? 'text-ink-muted line-through' : 'text-ink'}
            >
              {entry.content}
            </span>
            <span className="ms-auto shrink-0 text-xs text-ink-muted">
              {STATUS[entry.status]}
              {entry.priority === 'high' && ' · high priority'}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
