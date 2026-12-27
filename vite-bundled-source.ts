// SOURCING: esbuild-wasm's Node API and Vite's plugin hooks. `import code from
// './x.ts?bundled'` is that module and everything it imports, as one script's
// text. A worker in a sandboxed frame has an origin of its own and cannot
// import the app's files, so it is handed its code instead. Vite's `?worker`
// gives a worker of the page's origin, and `?worker&inline` is inlined only in
// a build, so neither does this.
import path from 'node:path'
import * as esbuild from 'esbuild-wasm'
import type { Plugin } from 'vite'

const QUERY = '?bundled'
const PREFIX = '\0theorem:bundled:'

export function bundledSource(): Plugin {
  return {
    name: 'theorem:bundled-source',
    enforce: 'pre',
    async resolveId(id, importer) {
      if (!id.endsWith(QUERY)) return
      const found = await this.resolve(id.slice(0, -QUERY.length), importer, {
        skipSelf: true,
      })
      // Named without its extension, so no other plugin reads it as TypeScript.
      if (found) return `${PREFIX}${found.id}${QUERY}`
    },
    async load(id, options) {
      if (!id.startsWith(PREFIX)) return
      // Non-client (SSR/Worker) builds never start the browser worker.
      if (options?.ssr || this.environment.name !== 'client')
        return 'export default ""'
      const result = await esbuild.build({
        entryPoints: [id.slice(PREFIX.length, -QUERY.length)],
        bundle: true,
        write: false,
        metafile: true,
        minify: true,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        // Pyodide's loader imports these only under Node.
        external: ['node:*', 'ws'],
      })
      for (const input of Object.keys(result.metafile.inputs))
        this.addWatchFile(path.resolve(input))
      return `export default ${JSON.stringify(result.outputFiles[0]!.text)}`
    },
  }
}
