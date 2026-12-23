// SOURCING: the SyntaxHighlighter element (./shiki-highlighter) over a stand-in
// for the Shiki highlighter, which records what the element asks of it. The
// element's own rendering is covered with the real Shiki in code-file.test.tsx.
import { afterEach, expect, test } from 'bun:test'
import { SyntaxHighlighter, TOKENIZE_TIME_LIMIT_MS } from './shiki-highlighter'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'

afterEach(cleanup)

test('a line is given more time than a busy machine needs to tokenize it', async () => {
  // Shiki stops tokenizing a line after 500 ms and gives the rest of it one
  // colour. A first block on a busy or slow machine takes that long, so the
  // same code was drawn in fewer colours there than elsewhere.
  const asked: Array<Record<string, unknown>> = []
  const highlighter = {
    getLoadedLanguages: () => ['ts'],
    getLoadedThemes: () => ['vitesse-light'],
    codeToHast: (_code: string, options: Record<string, unknown>) => {
      asked.push(options)
      return { type: 'root', children: [] }
    },
  }
  await render(
    <SyntaxHighlighter
      code="const a = 1"
      language="ts"
      theme="vitesse-light"
      highlighter={highlighter as never}
    />,
  )
  await waitFor(() => asked.length > 0)
  expect(asked[0]?.tokenizeTimeLimit).toBe(TOKENIZE_TIME_LIMIT_MS)
  expect(TOKENIZE_TIME_LIMIT_MS).toBeGreaterThan(500)
})
