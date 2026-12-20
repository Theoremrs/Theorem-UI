// Lets bun test load Vite's `?raw` (a file's text), `?url` (its location) and
// `?react` (an SVG as a component, from vite-plugin-svgr) imports, which the
// block listener, the formula worker and the app's icons use. A Bun runtime
// plugin (Bun's documented `plugin` API), resolving the file without the query.
import path from 'node:path'
import { plugin } from 'bun'

plugin({
  name: 'vite-query-imports',
  setup(build) {
    build.onResolve({ filter: /\?(raw|url|react)$/ }, (args) => {
      const [specifier = '', query = ''] = args.path.split('?')
      const file = specifier.startsWith('.')
        ? path.resolve(path.dirname(args.importer), specifier)
        : Bun.resolveSync(specifier, path.dirname(args.importer))
      return { path: `${file}?${query}`, namespace: 'vite-query' }
    })
    build.onLoad({ filter: /.*/, namespace: 'vite-query' }, async (args) => {
      const [file = '', query] = args.path.split('?')
      // An icon draws as a bare <svg> carrying its props; the test reads
      // structure, never the drawing.
      if (query === 'react') {
        const { createElement } = await import('react')
        return {
          exports: {
            default: (props: Record<string, unknown>) =>
              createElement('svg', {
                'data-svg': path.basename(file),
                ...props,
              }),
          },
          loader: 'object',
        }
      }
      return {
        exports: {
          default: query === 'raw' ? await Bun.file(file).text() : file,
        },
        loader: 'object',
      }
    })
  },
})
