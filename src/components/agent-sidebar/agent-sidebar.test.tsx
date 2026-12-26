import { afterEach, describe, expect, mock, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render } from '../../../test/blocks/render'
import {
  AgentRow,
  AgentSidebar,
  MachineSection,
  ProjectGroup,
  StartedRow,
} from './agent-sidebar'
import { contextTone } from '@/components/organize/thread-row-bands'

afterEach(cleanup)

const text = (element: Element | null | undefined) =>
  element?.textContent.replace(/\s+/g, ' ').trim()

describe('agent sidebar', () => {
  test('context warms at 50 and turns hot at 80', () => {
    expect([0, 49, 50, 79, 80, 100].map(contextTone)).toEqual([
      'text-teal-ink',
      'text-teal-ink',
      'text-ochre-ink',
      'text-ochre-ink',
      'text-error-ink',
      'text-error-ink',
    ])
  })

  test('an agent row says its state and facts in words, and leaves out what it was not given', async () => {
    const { container } = await render(
      <ul>
        <AgentRow
          title="Full"
          status="needs-you"
          vendor="openai"
          model="GPT"
          details={['high']}
          contextPercent={70.6}
          age="4m"
        />
        <AgentRow title="Bare" status="idle" vendor="openai" model="GPT" />
      </ul>,
    )
    const [full, bare] = container.querySelectorAll('[data-slot=agent-row]')
    expect(text(full?.querySelector('[data-slot=thread-status]'))).toBe(
      'Needs you',
    )
    const facts = '[data-row-band=bottom]'
    // Waiting on a person is said in words, in the age's place.
    expect(text(full?.querySelector(facts))).toBe(
      'GPT·high·71% of context used·Needs you',
    )
    expect(text(bare?.querySelector(facts))).toBe('GPT')
  })

  test('a project shows only the git state it has', async () => {
    const { container } = await render(
      <>
        <ProjectGroup name="clean" />
        <ProjectGroup name="busy" changed={1} ahead={2} behind={3} />
      </>,
    )
    const [clean, busy] = container.querySelectorAll('[data-slot=project-row]')
    expect(text(clean)).toBe('clean')
    expect(
      [...busy!.querySelectorAll('.sr-only')].map((label) => text(label)),
    ).toEqual(['1 uncommitted file', '2 to push', '3 to pull'])
  })

  test('pointing at or focusing either end of a link lights both, and only them', async () => {
    const open = mock(() => {})
    const { container } = await render(
      <AgentSidebar title="Agents">
        <MachineSection name="This computer">
          <ProjectGroup name="a">
            <AgentRow title="Parent" status="working" vendor="x" model="m">
              <StartedRow
                title="Sent"
                kind="agent"
                linkId="one"
                onSelect={open}
              />
              <StartedRow title="Other" kind="agent" linkId="two" />
            </AgentRow>
          </ProjectGroup>
          <ProjectGroup name="b">
            <AgentRow
              title="Received"
              status="working"
              vendor="x"
              model="m"
              linkId="one"
            />
          </ProjectGroup>
        </MachineSection>
      </AgentSidebar>,
    )
    const buttons = [...container.querySelectorAll('button')]
    const named = (name: string) =>
      buttons.find((button) => button.textContent.includes(name))!
    const lit = () =>
      [...container.querySelectorAll('[data-lit] button')].map((button) =>
        text(button.querySelector('[data-slot=thread-row-title]') ?? button),
      )
    expect(lit()).toEqual([])
    await act(async () => named('Received').focus())
    expect(lit()).toEqual(['Agent: Sent', 'Received'])
    await act(async () => named('Received').blur())
    expect(lit()).toEqual([])
    await act(async () => named('Sent').focus())
    expect(lit()).toEqual(['Agent: Sent', 'Received'])
    await act(async () => named('Sent').click())
    expect(open).toHaveBeenCalledTimes(1)
  })
})
