// SOURCING: bun:test over the sidebar's context header, rendered with React into happy-dom.
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, click, render } from '../../../test/blocks/render'
import { ContextHeader } from './context-header'
import type { ContextModel } from './context-header'

afterEach(async () => {
  await cleanup()
})

const Dot = ({ className }: { className?: string }) => (
  <i className={className} />
)

const model = (change: Partial<ContextModel> = {}): ContextModel => ({
  kind: 'Canvas',
  title: 'Lighthouse study',
  untitled: 'Untitled canvas',
  mark: <Dot />,
  ...change,
})

/** Type into a field the way a person does, so React sees it. */
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    input.focus()
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const key = (input: HTMLInputElement, init: KeyboardEventInit) =>
  act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
    )
  })

describe('context header', () => {
  test('it is one card: a named article with the kind, the state, the figures as a list, rows and a footer', async () => {
    const { container } = await render(
      <ContextHeader
        model={model({
          state: { label: 'Running', tone: 'live' },
          note: 'Three renders of the same lighthouse at dusk.',
          facts: [
            { label: 'Inputs', value: 2 },
            { label: 'Transformers', value: 3 },
            { label: 'Wires', value: 4 },
          ],
          links: [{ label: 'Space', Mark: Dot, value: 'Studio' }],
          actions: [
            { label: '+ Node', onAct: () => {} },
            { label: 'Run', primary: true, onAct: () => {} },
          ],
        })}
      />,
    )
    const card = container.querySelector('article[data-slot="context-header"]')!
    const heading = card.querySelector('h2')!
    expect(heading.textContent).toBe('Lighthouse study')
    expect(card.getAttribute('aria-labelledby')).toBe(heading.id)
    expect(card.querySelector('header')!.textContent).toContain('Canvas')
    const state = card.querySelector('[role="status"]')!
    expect(state.textContent).toBe('Running')
    expect(state.getAttribute('data-tone')).toBe('live')
    expect(card.querySelector('[data-slot="context-note"]')!.textContent).toBe(
      'Three renders of the same lighthouse at dusk.',
    )
    // Each figure is a term with its value, so it is read as a pair.
    expect(
      [...card.querySelectorAll('dl > div')].map((pair) => [
        pair.querySelector('dt')!.textContent,
        pair.querySelector('dd')!.textContent,
      ]),
    ).toEqual([
      ['Inputs', '2'],
      ['Transformers', '3'],
      ['Wires', '4'],
    ])
    expect(card.querySelector('ul li')!.textContent).toBe('SpaceStudio')
    expect(
      [...card.querySelectorAll('footer button')].map((b) => b.textContent),
    ).toEqual(['+ Node', 'Run'])
  })

  test('it holds at most two actions and three figures, whatever it is given', async () => {
    const act3 = ['One', 'Two', 'Three'].map((label) => ({
      label,
      onAct: () => {},
    }))
    const facts = ['A', 'B', 'C', 'D'].map((label) => ({ label, value: 1 }))
    const { container } = await render(
      <ContextHeader model={model({ actions: act3, facts })} />,
    )
    expect(
      [...container.querySelectorAll('footer button')].map((b) => b.textContent),
    ).toEqual(['One', 'Two'])
    expect(container.querySelectorAll('dl > div')).toHaveLength(3)
  })

  test('with nothing but a name it is only the head: no empty strip, rows or footer', async () => {
    const { container } = await render(
      <ContextHeader model={model({ title: '' })} />,
    )
    const card = container.querySelector('article')!
    // A resource with no name yet reads as what it would be called.
    expect(card.querySelector('h2')!.textContent).toBe('Untitled canvas')
    expect(card.querySelector('dl')).toBeNull()
    expect(card.querySelector('ul')).toBeNull()
    expect(card.querySelector('footer')).toBeNull()
    expect(card.querySelector('[role="status"]')).toBeNull()
  })

  test('an action acts, a disabled one does not, and a switch row says whether it is on', async () => {
    const acted: Array<string> = []
    const { container } = await render(
      <ContextHeader
        model={model({
          actions: [
            { label: '+ Node', onAct: () => acted.push('node') },
            { label: 'Run', disabled: true, onAct: () => acted.push('run') },
          ],
          links: [
            {
              label: 'Use as a node',
              Mark: Dot,
              value: 'Off',
              pressed: false,
              onAct: () => acted.push('share'),
            },
            { label: 'Last message', Mark: Dot, value: '2 hours ago' },
          ],
        })}
      />,
    )
    const [add, run] = [
      ...container.querySelectorAll<HTMLButtonElement>('footer button'),
    ]
    await click(add!)
    await click(run!)
    expect(run!.disabled).toBe(true)
    const rows = [...container.querySelectorAll('ul li')]
    const toggle = rows[0]!.querySelector('button')!
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    await click(toggle)
    // A plain fact is not a control.
    expect(rows[1]!.querySelector('button, a')).toBeNull()
    expect(acted).toEqual(['node', 'share'])
  })

  test('the name is changed in place; Enter keeps it, Escape puts it back, and a composing Enter does neither', async () => {
    const renamed: Array<string> = []
    const { container } = await render(
      <ContextHeader model={model({ rename: (title) => renamed.push(title) })} />,
    )
    const card = container.querySelector('article')!
    const field = card.querySelector<HTMLInputElement>(
      'input[aria-label="Canvas name"]',
    )!
    expect(field.value).toBe('Lighthouse study')
    // An editable name is a field, so the card is named directly.
    expect(card.querySelector('h2')).toBeNull()
    expect(card.getAttribute('aria-label')).toBe('Canvas: Lighthouse study')

    // Enter while a character is being composed belongs to the input method.
    await type(field, 'Lighthouse 灯')
    await key(field, { key: 'Enter', isComposing: true })
    expect(document.activeElement).toBe(field)
    expect(renamed).toEqual([])

    await key(field, { key: 'Enter' })
    expect(document.activeElement).not.toBe(field)
    expect(renamed).toEqual(['Lighthouse 灯'])

    await type(field, 'Thrown away')
    await key(field, { key: 'Escape' })
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)))
    expect(renamed).toEqual(['Lighthouse 灯'])
    expect(field.value).toBe('Lighthouse study')

    // An empty name, or the same one, changes nothing.
    await type(field, '   ')
    await act(async () => field.blur())
    expect(renamed).toEqual(['Lighthouse 灯'])
  })
})
