// Serves one of the pages under scripts/e2e/ with Vite, for a scenario that
// needs the app's own modules in a browser and no Theorem server.
//
// By default the page is served as the dev server serves it. With `--built`
// it is built as for production first and the build is served: a worker or a
// wasm module the bundler drops or misplaces shows up only there.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build, createServer, preview } from 'vite'

const root = resolve(import.meta.dirname, '../..')

const automergeClientPlugin = {
  name: 'theorem:e2e-automerge',
  enforce: 'pre',
  resolveId(id) {
    if (id === '@automerge/automerge') {
      return resolve(root, 'src/lib/sync/automerge/browser.ts')
    }
  },
}

const config = {
  root,
  configFile: false,
  logLevel: 'error',
  resolve: {
    tsconfigPaths: true,
    // The server's request storage is left out of the app's client build;
    // these pages are served without that build.
    alias: {
      '@tanstack/start-storage-context': resolve(
        root,
        'scripts/e2e/start-storage.ts',
      ),
    },
  },
}

/** Serves `scripts/e2e/<name>/index.html`. Returns its address and how to stop. */
export async function servePage(name, plugins = []) {
  const path = `scripts/e2e/${name}/index.html`
  const built = process.argv.includes('--built')
  const allPlugins = [automergeClientPlugin, ...plugins]
  if (!built) {
    const cacheDir = mkdtempSync(join(tmpdir(), `theorem-e2e-${name}-cache-`))
    const server = await createServer({
      ...config,
      plugins: allPlugins,
      cacheDir,
      optimizeDeps: {
        entries: [path],
        exclude: ['@automerge/automerge'],
      },
      server: { host: '127.0.0.1', port: 0 },
    })
    await server.listen()
    const { port } = server.httpServer.address()
    return {
      built,
      url: `http://127.0.0.1:${port}/${path}`,
      close: async () => {
        await server.close()
        rmSync(cacheDir, { recursive: true, force: true })
      },
    }
  }
  const outDir = mkdtempSync(join(tmpdir(), `theorem-e2e-${name}-`))
  await build({
    ...config,
    plugins: allPlugins,
    build: {
      outDir,
      emptyOutDir: true,
      target: 'es2022',
      rollupOptions: { input: resolve(root, path) },
    },
  })
  const server = await preview({
    ...config,
    plugins: allPlugins,
    build: { outDir },
    preview: { host: '127.0.0.1', port: 0 },
  })
  const { port } = server.httpServer.address()
  return {
    built,
    url: `http://127.0.0.1:${port}/${path}`,
    close: async () => {
      await server.close()
      rmSync(outDir, { recursive: true, force: true })
    },
  }
}
