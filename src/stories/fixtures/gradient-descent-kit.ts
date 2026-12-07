// SOURCING: none: the gradient-descent exemplar as an App document holds it,
// its files carried as source scripts (lib/blocks/app-source.ts), which the
// host builds in the same pipeline as any App the agent writes.
import DRAW from './gradient-descent-kit/draw.ts?raw'
import LOOK from './gradient-descent-kit/look.css?raw'
import MAIN from './gradient-descent-kit/main.tsx?raw'
import MODEL from './gradient-descent-kit/model.ts?raw'

const FILES: Record<string, string> = {
  'main.tsx': MAIN,
  'model.ts': MODEL,
  'draw.ts': DRAW,
  'look.css': LOOK,
}

/**
 * The App document, with the page's own margins reset: a fill stage cannot
 * remove the padding another document put on its body (WP3's follow-up (b)), so
 * the document that owns the body resets it.
 */
export const GRADIENT_DESCENT_KIT = `<!doctype html>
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
