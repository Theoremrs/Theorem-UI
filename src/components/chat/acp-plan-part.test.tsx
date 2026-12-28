import { afterEach, expect, test } from 'bun:test'
import type { ComponentProps } from 'react'
import { cleanup, render } from '../../../test/blocks/render'
import { AcpPlanPart, readAcpPlan } from './acp-plan-part'

afterEach(cleanup)

const props = (data: unknown) =>
  ({ name: 'theorem-plan', data }) as unknown as ComponentProps<typeof AcpPlanPart>

test('a plan part renders its entries as an ordered list with their state in words', async () => {
  const { container } = await render(
    <AcpPlanPart
      {...props({
        type: 'plan',
        partId: 'p1',
        entries: [
          { content: 'Read the failing test', priority: 'high', status: 'completed' },
          { content: 'Fix the parser', priority: 'medium', status: 'in_progress' },
          { content: 'Run the suite', priority: 'low', status: 'pending' },
        ],
      })}
    />,
  )
  expect(container.querySelector('section')?.getAttribute('aria-label')).toBe('Plan')
  const rows = [...container.querySelectorAll('ol > li')]
  expect(rows.map((row) => row.getAttribute('data-status'))).toEqual(['completed', 'in_progress', 'pending'])
  expect(rows[0]!.textContent).toContain('Done · high priority')
  expect(rows[1]!.textContent).toContain('In progress')
  expect(container.querySelector('h4')?.textContent).toBe('Plan · 1 of 3 done')
})

test('an unknown status or priority falls back, and a plan with no entries draws nothing', async () => {
  expect(readAcpPlan({ entries: [{ content: 'x', priority: 'urgent', status: 'weird' }] })?.entries[0]).toEqual({
    content: 'x',
    priority: 'medium',
    status: 'pending',
  })
  const { container } = await render(<AcpPlanPart {...props({ entries: [] })} />)
  expect(container.textContent).toBe('')
})
