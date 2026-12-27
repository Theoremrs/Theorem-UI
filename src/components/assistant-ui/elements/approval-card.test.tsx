// What the card draws for the text a person decides on. Layout (line breaks,
// scrolling, the buttons staying on screen) needs a browser, not this DOM.
import { afterEach, expect, test } from 'bun:test'
import { ApprovalCard } from './approval-card'
import { cleanup, render } from '../../../../test/blocks/render'

afterEach(cleanup)

const HINT = 'Scroll to read all of it.'

async function card(title: string, command?: string) {
  const { container } = await render(
    <ApprovalCard
      state="request"
      title={title}
      subtitle="Run code"
      command={command}
      onAllowOnce={() => {}}
    />,
  )
  return {
    container,
    question: container.querySelector('h5')!,
    command: container.querySelector('[data-slot="approval-card-command"]'),
  }
}

test('the question and the command keep their lines and indentation', async () => {
  const program = 'for f in files:\r\n    remove(f)\n\tdone'
  const { question, command } = await card(program, program)
  const written = 'for f in files:\n    remove(f)\n\tdone'
  expect(question.textContent).toBe(written)
  expect(command!.textContent).toBe(written)
  for (const text of [question, command!]) {
    expect(text.className).toContain('whitespace-pre-wrap')
    expect(text.className).toContain('overflow-y-auto')
  }
})

test('a box with more than it shows says so and takes the keyboard', async () => {
  // This DOM lays nothing out: stand in a box taller than what it shows.
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => 500,
  })
  try {
    const { question, command, container } = await card('program', 'arguments')
    expect(question.getAttribute('tabindex')).toBe('0')
    expect(command!.getAttribute('tabindex')).toBe('0')
    expect(container.textContent.split(HINT)).toHaveLength(3)
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
  }
})

test('a box that shows everything says nothing', async () => {
  const { question, container } = await card('Allow this tool to run?', '{}')
  expect(question.getAttribute('tabindex')).toBeNull()
  expect(container.textContent).not.toContain(HINT)
})

test.each([
  ['a right-to-left override', '\u202E', '⟨U+202E⟩'],
  ['a zero-width space', '\u200B', '⟨U+200B⟩'],
  ['a lone carriage return', '\r', '⟨U+000D⟩'],
  ['an escape', '\u001B', '⟨U+001B⟩'],
  ['a line separator', '\u2028', '⟨U+2028⟩'],
  ['a filler that draws blank', '\u3164', '⟨U+3164⟩'],
  ['a tag character', '\u{E0041}', '⟨U+E0041⟩'],
  ['a joiner outside an emoji', '\u200D', '⟨U+200D⟩'],
])('%s is shown, not obeyed', async (_name, hidden, shown) => {
  const { question, command } = await card(`rm ${hidden}a`, `x${hidden}`)
  expect(question.textContent).toBe(`rm ${shown}a`)
  expect(command!.textContent).toBe(`x${shown}`)
})

test('emoji are drawn as emoji', async () => {
  const text = 'Send ⚠️ to 👩🏽‍💻 and 👨‍👩‍👧'
  const { question } = await card(text)
  expect(question.textContent).toBe(text)
})
