// SOURCING: bun:test over the region a page draws, mounted with React into happy-dom.
import { act, useRef } from 'react'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { useStore } from 'zustand'
import { cleanup, render } from '../../../test/blocks/render'
import { editLayer, findLayer, removeLayers, textOf } from '@/lib/studio/design'
import { addControl, bindingsOf, makeInterface } from '@/lib/studio/interface'
import { compilePlan } from '@/lib/studio/plan'
import { createSession } from '@/lib/studio/session'
import type { Session } from '@/lib/studio/session'
import { interfaceStore } from '@/lib/studio/store'
import { InlineWords } from './inline-words'
import { StudioRegion } from './region'
import { useRunner } from './use-studio'

beforeEach(() => localStorage.clear())
afterEach(async () => {
  await cleanup()
  localStorage.clear()
})

/** Two controls called the same: only their ids tell the rows apart. */
const rows = () => {
  const target = (nodeId: string) => ({ kind: 'runTweak' as const, nodeId, field: 'size' })
  return ['a', 'b'].reduce(
    (held, node) => addControl(held, { label: 'Size', kind: 'number', limits: { min: 0, max: 10 }, target: target(node) }),
    makeInterface('Sizes', { record: 'program-draft:a', content: 'program:sha256:a' }, []),
  )
}
const NOWHERE = `sha256:${'0'.repeat(64)}`

function Shown({ session, said }: { session: Session; said: Array<string> }) {
  const view = useRef<HTMLDivElement>(null)
  const { held } = useStore(session.store)
  const runner = useRunner(held.controls, undefined)
  return (
    <div ref={view}>
      <StudioRegion title={held.title} plan={compilePlan(held.design, bindingsOf(held, NOWHERE))} controls={held.controls} runner={runner} arranging />
      <InlineWords
        view={view}
        session={session}
        shows={(layer) => (held.controls.some(({ node, kind }) => node === layer && kind !== 'action') ? 'This is a value.' : undefined)}
        onSay={(words) => said.push(words)}
      />
    </div>
  )
}

async function opened() {
  const session = createSession('one', { held: rows() }, interfaceStore())
  const said: Array<string> = []
  const { container } = await render(<Shown session={session} said={said} />)
  const double = (layer: string) =>
    act(async () => {
      container.querySelector(`[data-studio-layer="${layer}"]`)!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
  const write = (value: string) =>
    act(async () => {
      const field = container.querySelector('textarea')!
      field.value = value
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
  const words = (layer: string) => {
    const found = findLayer(session.store.getState().held.design, layer)
    return found && textOf(found.layer)
  }
  return { session, said, container, double, write, words }
}

test('S19: words change on the row pointed at, and the row called the same is left alone', async () => {
  const { session, container, double, write, words } = await opened()
  await double('size2-label')
  await write('Second size')
  expect(words('size2-label')).toBe('Second size')
  expect(words('size-label')).toBe('Size')
  expect(container.querySelector('textarea')).toBeNull()
  expect(session.store.getState().past).toHaveLength(1)
})

test('S19: words changed by someone else meanwhile are not written over, and what was typed is still there', async () => {
  const { session, container, double, write, words } = await opened()
  await double('size-label')
  await act(async () => {
    session.apply((held) => ({ ...held, design: editLayer(held.design, 'size-label', { content: 'Width' }) }))
  })
  await write('Height')
  expect(words('size-label')).toBe('Width')
  expect(session.store.getState().problem).toBe('Those words were changed to “Width” while you were writing. Yours were not put in.')
  expect(container.querySelector('textarea')?.value).toBe('Height')
})

test('S19: words whose layer went are not put anywhere else', async () => {
  const { session, double, write, words } = await opened()
  await double('size-label')
  await act(async () => {
    session.apply((held) => ({ ...held, design: removeLayers(held.design, new Set(['size-label'])) }))
  })
  await write('Height')
  expect(session.store.getState().problem).toContain('were removed while you were writing')
  expect(words('size2-label')).toBe('Size')
})

test('S19: a value says where it is set instead of turning into words', async () => {
  const { session, said, container, double } = await opened()
  await double('size-layer')
  expect(said).toEqual(['This is a value.'])
  expect(container.querySelector('textarea')).toBeNull()
  expect(session.store.getState().past).toEqual([])
})

test('InlineWords ignores Enter and Escape while IME composition is active', async () => {
  const { session, container, double, words } = await opened()
  await double('size2-label')
  const field = container.querySelector('textarea')!
  field.value = 'Composing'

  await act(async () => {
    field.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  expect(container.querySelector('textarea')).not.toBeNull()
  expect(words('size2-label')).toBe('Size')
  expect(session.store.getState().past).toHaveLength(0)

  await act(async () => {
    field.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  expect(container.querySelector('textarea')).not.toBeNull()
  expect(field.value).toBe('Composing')
})
