// The reference the code oracle compares the page's code paint with: Shiki's
// own tokens for the same text and theme. Shiki gives up on a line after 500 ms
// and colours the rest of it as one token, so a reference made on a busy machine
// differed from the same reference made on a quiet one and failed the oracle
// for nothing the page did. The oracle's reference has no time limit.
export function referenceTokens(highlighter, text, theme) {
  return highlighter.codeToTokens(text, {
    lang: 'typescript',
    theme,
    tokenizeTimeLimit: 0,
  })
}
