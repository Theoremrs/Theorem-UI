import { afterEach, expect, test } from 'bun:test'
import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import typescript from 'shiki/langs/typescript.mjs'
import vitesseLight from 'shiki/themes/vitesse-light.mjs'
import { referenceTokens } from '../../scripts/design-oracles/code-reference.mjs'

const realNow = Date.now
afterEach(() => {
  Date.now = realNow
})

const TEXT = 'const appearance = { material: "flat", contentScale: 1 }'

test('the reference is the same on a machine too slow to tokenize a line in 500 ms', async () => {
  const highlighter = await createHighlighterCore({
    engine: createJavaScriptRegexEngine({ target: 'ES2018' }),
    langs: [typescript],
    themes: [vitesseLight],
  })
  const colors = () =>
    referenceTokens(highlighter, TEXT, 'vitesse-light')
      .tokens.flat()
      .map((token) => [token.content, token.color])
  const quiet = colors()
  // A clock that moves 300 ms at every reading: a line is over its limit at
  // the second step, as one is when the machine is busy.
  let now = realNow()
  Date.now = () => (now += 300)
  const slow = colors()
  Date.now = realNow
  expect(slow).toEqual(quiet)
  expect(quiet.length).toBeGreaterThan(8)
})
