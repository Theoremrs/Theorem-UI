// SOURCING: bun:test over app-composer-tools.tsx with the render helpers the
// block tests share (test/blocks/render.tsx): typing into an App's number
// control from the composer, and what a person sees when a press fails.
import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import type { ControlAct, ControlState } from '@/lib/blocks/sandbox/protocol'
import { AppComposerTools } from './app-composer-tools'

afterEach(cleanup)

const density: ControlState = { name: 'density', label: 'Density', kind: 'number', value: 4, min: 0, max: 100, step: 1 }

async function type(input: HTMLInputElement, text: string) {
  await act(async () => {
    input.focus()
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    set.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('typing a number keeps what the person typed and sends only whole numbers', async () => {
  const sent: Array<ControlAct> = []
  const view = await render(
    <AppComposerTools controls={[density]} act={async (request) => void sent.push(request)} />,
  )
  const input = view.container.querySelector<HTMLInputElement>('input[data-app-control="density"]')!
  // Clearing the field is a step on the way to another number, not a zero.
  await type(input, '')
  expect(input.value).toBe('')
  expect(sent).toEqual([])
  // The App has not answered yet: the field still shows what was typed.
  await type(input, '1')
  await type(input, '12')
  expect(input.value).toBe('12')
  expect(sent.map((each) => each.value)).toEqual([1, 12])
  // Once the person leaves the field it shows the App's value again.
  await act(async () => {
    input.blur()
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  })
  expect(input.value).toBe('4')
})

test('a press the App refuses is said, not dropped', async () => {
  const run: ControlState = { name: 'run', label: 'Run', kind: 'action' }
  const view = await render(
    <AppComposerTools
      controls={[run]}
      act={async () => {
        throw new Error('the App has no control named run')
      }}
    />,
  )
  const button = view.container.querySelector<HTMLButtonElement>('button[data-app-control="run"]')!
  await act(async () => button.click())
  const status = await waitFor(() => view.container.querySelector('[data-app-controls-failure]'))
  expect(status.textContent).toContain('Run')
  expect(status.textContent).toContain('the App has no control named run')
})
