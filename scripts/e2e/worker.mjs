// Run the actual Nitro Worker and its static assets with the stack's local
// identity and Documents v2 server. Never load production bindings or tokens.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { API, UI_PORT } from './config.mjs'

// Use the workerd and compatibility adapter pinned by this project's Wrangler.
const { Miniflare, convertV4MiniflareOptions, fetch } = createRequire(
  import.meta.resolve('wrangler'),
)('miniflare')
const root = resolve('.output/server')
const config = JSON.parse(readFileSync(resolve(root, 'wrangler.json'), 'utf8'))
const entryDigest = createHash('sha256')
  .update(readFileSync(resolve(root, config.main)))
  .digest('hex')
const files = readdirSync(root, { recursive: true })
const modules = [config.main, ...files.filter((f) => f !== config.main)]
  .filter((file) => /\.(m?js|wasm)$/.test(file))
  .map((file) => ({
    path: resolve(root, file),
    type: file.endsWith('.wasm') ? 'CompiledWasm' : 'ESModule',
  }))

const runtime = new Miniflare(
  convertV4MiniflareOptions({
    name: config.name,
    host: '127.0.0.1',
    port: UI_PORT,
    modulesRoot: root,
    modules,
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    assets: {
      directory: resolve(root, config.assets.directory),
      binding: config.assets.binding,
      routerConfig: { has_user_worker: true },
    },
    bindings: {
      THEOREM_API_URL: API,
      THEOREM_OAUTH_ISSUER: API,
      THEOREM_OAUTH_DISCOVERY: 'oidc',
      THEOREM_OAUTH_CLIENT_ID: process.env.THEOREM_OAUTH_CLIENT_ID,
      THEOREM_SESSION_SECRET: process.env.THEOREM_SESSION_SECRET,
      THEOREM_SESSION_COOKIE: process.env.THEOREM_SESSION_COOKIE,
    },
    outboundService(request) {
      if (new URL(request.url).origin !== API)
        throw new Error('Only the local test authority is reachable')
      return fetch(request, { redirect: 'manual' })
    },
  }),
)
await runtime.ready
// Only this process can attest Worker mode. The shared stack also starts
// successfully with Vite or the Bun server, neither of which qualifies it.
console.log(`workerd ready: ${config.name} sha256:${entryDigest}`)
process.once('SIGTERM', () => runtime.dispose())
process.once('SIGINT', () => runtime.dispose())
