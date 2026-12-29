// SOURCING: bun:test over React in happy-dom with a real ProseMirror EditorView (editor-plugins/test-doc.ts) tracked by the editor views registry, as the pane's editor is
import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render } from '../../../../test/workspace'
import { headingsOf } from '../editor-plugins/doc-model'
import { trackViews, useEditorViews } from '../editor-plugins/editor-views'
import { docOf, h, p, viewOf } from '../editor-plugins/test-doc'
import { OUTLINE_TOOL, OutlineTool, dragSection } from './outline-tool'

afterEach(() => {
  cleanup()
  useEditorViews.setState({ views: new Set() })
})

async function mount() {
  const pane = document.createElement('div')
  pane.dataset.notePane = 'note:one'
  document.body.append(pane)
  const made = viewOf(
    docOf(
      h(1, 'Plan'),
      p('intro'),
      h(2, 'Risks'),
      p('one'),
      h(2, 'Next steps'),
      p('go'),
    ),
    [trackViews()],
  )
  pane.append(made.view.dom)
  const { container } = await render(
    <OutlineTool subject={{ kind: 'note', key: 'one', paneId: 'note:one' }} />,
  )
  return { ...made, container }
}

test('the outline lists the headings, indented by level', async () => {
  const { container } = await mount()
  const rows = [...container.querySelectorAll('li')]
  expect(rows.map((r) => r.textContent)).toEqual([
    'Plan',
    'Risks',
    'Next steps',
  ])
  expect(rows[1]!.style.paddingInlineStart).toBe('12px')
})

test('clicking a heading puts the cursor in it', async () => {
  const { view, container } = await mount()
  const target = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Next steps',
  )!
  await act(async () => target.click())
  const at = view.state.selection.from
  expect(view.state.doc.resolve(at).parent.textContent).toBe('Next steps')
})

test('the heading the cursor is under is marked current', async () => {
  const { container } = await mount()
  const target = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Risks',
  )!
  await act(async () => target.click())
  const marked = container.querySelector('[aria-current="location"]')
  expect(marked?.textContent).toBe('Risks')
})

test('dragging a heading moves its section as one change', async () => {
  const { view, dispatched } = await mount()
  dispatched.length = 0
  expect(dragSection(view, 'h2:risks', 'h2:next-steps')).toBe(true)
  expect(dispatched.length).toBe(1)
  expect(headingsOf(view.state.doc).map((x) => x.text)).toEqual([
    'Plan',
    'Next steps',
    'Risks',
  ])
  expect(view.state.doc.child(5).textContent).toBe('one')
  expect(dragSection(view, 'h2:risks', 'h2:risks')).toBe(false)
})

test('the Outline tab is for a note that has a page', () => {
  expect(
    OUTLINE_TOOL.applies({
      kind: 'note',
      key: 'x',
      paneId: 'p',
      documentKind: 'authored',
    }),
  ).toBe(true)
  expect(OUTLINE_TOOL.applies({ kind: 'record', key: 'x', paneId: 'p' })).toBe(
    false,
  )
})

test('the Automerge outline follows headings in its own pane across edits', async () => {
  const pane = document.createElement('div')
  pane.dataset.notePane = 'note:page'
  pane.innerHTML =
    '<div data-note-engine><h1 class="ce-header" data-level="1">Plan</h1></div>'
  document.body.append(pane)
  try {
    const { container } = await render(
      <OutlineTool
        subject={{ kind: 'note', key: 'page', paneId: 'note:page' }}
      />,
    )
    expect(container.querySelector('button')?.textContent).toBe('Plan')
    await act(async () => {
      pane.querySelector('h1')!.textContent = 'Schedule'
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    expect(container.querySelector('button')?.textContent).toBe('Schedule')
  } finally {
    pane.remove()
  }
})
