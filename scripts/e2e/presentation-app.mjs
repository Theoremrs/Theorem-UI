// SOURCING: none: the exemplar's App document, read from the story fixture's
// own files so the real stack builds exactly what the story path shows. The
// scripted model writes it with `write_app`, which is how any App reaches a
// conversation; nothing here is a second copy of the source.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(
  import.meta.dirname,
  '../../src/stories/fixtures/gradient-descent-kit',
)
const read = (name) => readFileSync(join(dir, name), 'utf8')

const FILES = {
  'main.tsx': read('main.tsx'),
  'model.ts': read('model.ts'),
  'draw.ts': read('draw.ts'),
  'look.css': read('look.css'),
}

/** The App document, with the page's own margins reset, as the fixture has it. */
export const PRESENTATION_APP = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Why gradient descent zig-zags</title>
<style>html,body{margin:0;padding:0;height:100%;overflow:hidden;background:#14120f}</style>
</head><body>
<div id="root"></div>
${Object.entries(FILES)
  .map(
    ([path, source]) =>
      `<script type="text/theorem-source" data-path="${path}">${source}</script>`,
  )
  .join('\n')}
</body></html>
`

export const PRESENTATION_TITLE = 'Why gradient descent zig-zags'
/** What a person says to get it: the scripted model recognises this line. */
export const ASK_FOR_APP = 'Show the gradient descent exemplar.'
/** What a person says to have the agent drive one named control. */
export const ASK_FOR_CONTROL = 'Set its learning rate to 0.9.'
