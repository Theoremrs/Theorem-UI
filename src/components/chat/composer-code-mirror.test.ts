// SOURCING: the two ways a code block enters the composer profile -- a fence
// line read on Enter, and a paste of one fenced block or a semantic
// `<pre><code>` -- which are pure text rules over what the person typed or
// copied, apart from the editors that carry them.
import { describe, expect, test } from 'bun:test'
import { fenceLine, pastedCode } from './composer-code-mirror'

describe('a fence line', () => {
  test('is a language when the whole block is one fence', () => {
    expect(fenceLine('```ts')).toEqual({ language: 'ts' })
    expect(fenceLine('```c++')).toEqual({ language: 'c++' })
    expect(fenceLine('~~~python')).toEqual({ language: 'python' })
  })

  test('may carry no word at all, so the detector chooses one', () => {
    expect(fenceLine('```')).toEqual({ language: '' })
  })

  test('is prose as soon as it has a line of its own', () => {
    // A fence with something after it is text the person is writing: only the
    // lone line opens a block, which is where Markdown puts the fence.
    expect(fenceLine('```ts\nconst a = 1')).toBeNull()
    expect(fenceLine('see ```ts')).toBeNull()
    expect(fenceLine('``ts')).toBeNull()
    expect(fenceLine('')).toBeNull()
  })
})

describe('a pasted code block', () => {
  test('is read from the fences the clipboard carries', () => {
    expect(pastedCode('```ts\n  a / b\n```', '')).toEqual({
      language: 'ts',
      text: '  a / b',
    })
    expect(pastedCode('```abc9\n  a / `b`\n```', '')).toEqual({
      language: 'abc9',
      text: '  a / `b`',
    })
    // The plain text wins over rich markup that is only the same fences in
    // paragraphs, as the Markdown composer reads it.
    expect(
      pastedCode(
        '```abc9\n  a / `b`\n```',
        '<p>```abc9</p><p>  a / `b`</p><p>```</p>',
      ),
    ).toEqual({ language: 'abc9', text: '  a / `b`' })
  })

  test('is read from a semantic copy of code, with its language', () => {
    expect(
      pastedCode(
        '',
        '<pre><code class="language-c++">a / b<br>    c</code></pre>',
      ),
    ).toEqual({ language: 'c++', text: 'a / b\n    c' })
    expect(
      pastedCode('', '<pre data-language="py"><code>a &lt; b</code></pre>'),
    ).toEqual({ language: 'py', text: 'a < b' })
  })

  test('is not a block when the paste is anything else', () => {
    expect(pastedCode('a short note', '')).toBeNull()
    expect(pastedCode('```ts\nconst a = 1\n```\nand a sentence', '')).toBeNull()
    expect(pastedCode('', '<p>a paragraph</p>')).toBeNull()
  })
})
