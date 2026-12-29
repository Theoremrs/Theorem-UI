import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

import { tanstackStart } from '@tanstack/react-start/plugin/vite'

import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { nitro } from 'nitro/vite'
import svgr from 'vite-plugin-svgr'
import { theoremVars } from './theorem-vars'
import { bundledSource } from './vite-bundled-source'

// `bun run deploy:cloudflare` builds for Workers; every other build is the Bun server.
const cloudflare = process.env.NITRO_PRESET === 'cloudflare_module'
// Provisioning is opt-in so a preview or a Worker account without R2 can
// still deploy. The local test uses the same binding, backed by Miniflare.
const q8Bucket = process.env.THEOREM_SEMANTIC_Q8_R2_BUCKET?.trim()

// The Worker's routes leave out src/routes/desktop (D4: the web deployment
// never serves workspace or bridge routes, and their native addons cannot load
// in a Worker). That route tree is generated apart from the committed one, in
// TanStack's own ignored folder, and stands in for it in this build only.
const workerRouteTree = fileURLToPath(
  new URL('./.tanstack/routeTree.worker.gen.ts', import.meta.url),
)

// Browser pages load the WASM asset by URL. The Bun desktop state owner
// needs WASM too, but Nitro relocates the Node entry without its sibling
// binary. Workers only render the shell and must not compile WASM bytes.
const automerge: Plugin = {
  name: 'theorem:automerge',
  enforce: 'pre',
  resolveId(id, importer) {
    if (id !== '@automerge/automerge') return
    if (this.environment.name === 'client')
      return fileURLToPath(
        new URL('./src/lib/sync/automerge/browser.ts', import.meta.url),
      )
    if (!cloudflare)
      return fileURLToPath(
        new URL('./src/lib/sync/automerge/bun.ts', import.meta.url),
      )
    return this.resolve('@automerge/automerge/slim', importer, {
      skipSelf: true,
    })
  },
}
const serverOnlyPackages = ['trash', '@rustyreddb/node']

// A rule whose :has() argument is :empty makes the browser check every `:has()` in the page for each change to any
// text in it: with Puck's `body:has(._DropZone--isAnimating_*:empty) [data-puck-overlay]` in the page, every key typed
// in a 1,000-block note restyled the whole document (110 ms a key). The rule only hides Puck's overlay while a drop
// zone animates empty, so it is left out of Puck's sheet; the page's own rules do not use :empty inside :has().
const puckHasEmpty: Plugin = {
  name: 'theorem:puck-has-empty',
  enforce: 'pre',
  transform(code, id) {
    if (!/@puckeditor\/core\/.*\.css(\?|$)/.test(id)) return
    return code.replace(
      /body:has\(\._DropZone--isAnimating_\w+:empty\)\s*\[data-puck-overlay\]\s*\{[^}]*\}/,
      '',
    )
  },
}

// The Worker serves the shell, not the App compiler or code editors. Lazy
// imports still count toward the isolate's module memory, and Nitro can
// include the raw App libraries in both the SSR and server chunks.
const workerEditorBoundary: Plugin = {
  name: 'theorem:worker-editor-boundary',
  enforce: 'pre',
  applyToEnvironment: (environment) =>
    cloudflare && environment.name !== 'client',
  resolveId(id) {
    if (id === 'shiki/langs' || id === 'shiki/themes') return `\0theorem:${id}`
  },
  load(id) {
    // The chat highlighter loads themes and grammars in browser effects.
    if (id === '\0theorem:shiki/langs')
      return 'export const bundledLanguages = {}'
    if (id === '\0theorem:shiki/themes')
      return 'export const bundledThemes = {}'
    if (id.endsWith('/src/lib/code-classes.ts'))
      return `
        export const languageOf = () => undefined
        export const classedLines = () => { throw new Error('Tokenization requires the browser') }
      `
    if (id.endsWith('/src/lib/blocks/app-library-sources.ts'))
      return `
        export const librarySources = {}
        export const libraryModule = () => { throw new Error('App bundling requires the browser') }
        export const libraryModuleAt = libraryModule
      `
    if (id.endsWith('/src/lib/blocks/vendor/modules.ts'))
      return 'export const vendorModules = {}'
    if (id.endsWith('/src/lib/blocks/runtime-sources.ts'))
      return 'export const runtimeSources = {}'
  },
}

// Pierre's diffs build their wasm highlighter at import time, which no server
// bundle here survives: the import throws before a request is answered. A
// diff is only ever shown when a person opens a change row, in the browser,
// so servers get components that render nothing and the browser keeps the
// real package, lazily (delegation-parts).
const diffsServerStub: Plugin = {
  name: 'theorem:diffs-server-stub',
  enforce: 'pre',
  applyToEnvironment: (environment) => environment.name !== 'client',
  resolveId(id) {
    if (id === '@pierre/diffs/react') return '\0theorem:pierre-diffs-react'
  },
  load(id) {
    if (id === '\0theorem:pierre-diffs-react')
      return 'export const PatchDiff = () => null;\nexport const MultiFileDiff = () => null;\n'
  },
}

// The App graph database and the workbench's device checkpoint keep their
// records in @rustyreddb/browser: a dedicated worker of the page, on the origin
// private file system. No server opens one — a Worker has neither OPFS nor a
// page Worker — but the lazy imports in blocks/app-db and workbench/layout/
// checkpoint still pull its wasm into the server bundle. The vendored 0.2.0
// tarball grew that wasm to ~16.5 MiB, which alone pushed the Worker past
// Cloudflare's 63.9 MiB uncompressed limit and failed every deploy (code
// 10027). Servers get inert stubs; the browser keeps the real package, lazily.
const rustyredServerStub: Plugin = {
  name: 'theorem:rustyred-server-stub',
  enforce: 'pre',
  applyToEnvironment: (environment) => environment.name !== 'client',
  resolveId(id) {
    if (id === '@rustyreddb/browser' || id.startsWith('@rustyreddb/browser/'))
      return '\0theorem:rustyred-browser'
  },
  load(id) {
    if (id === '\0theorem:rustyred-browser')
      return `const unavailable = () =>
  Promise.reject(new Error('RustyRedDB runs in a browser worker, not on the server.'))
export const open = unavailable
export const inMemory = unavailable
export default ''
`
  },
}

// App source bundling runs in the browser via esbuild-wasm (export.ts's
// browserEsbuild); the Cloudflare Worker SSR bundle never compiles Apps and
// would otherwise embed the 13.6 MiB esbuild.wasm binary in the server script.
const esbuildServerStub: Plugin = {
  name: 'theorem:esbuild-server-stub',
  enforce: 'pre',
  applyToEnvironment: (environment) => environment.name !== 'client',
  resolveId(id) {
    if (id === 'esbuild-wasm') return '\0theorem:esbuild-wasm'
    if (id.startsWith('esbuild-wasm/')) return '\0theorem:esbuild-wasm-asset'
  },
  load(id) {
    if (id === '\0theorem:esbuild-wasm')
      return `const unavailable = () =>
  Promise.reject(new Error('esbuild-wasm runs in the browser, not on the server.'))
export const initialize = unavailable
export const build = unavailable
export const transform = unavailable
export default { initialize, build, transform }
`
    if (id === '\0theorem:esbuild-wasm-asset') return `export default ''\n`
  },
}

// Rapier 2D physics (3.3 MiB inlined WASM) only steps browser scenes and Apps;
// stubbing it out of non-client SSR keeps the Worker well under Cloudflare's
// uncompressed script limit while the browser keeps the real package.
const rapierServerStub: Plugin = {
  name: 'theorem:rapier-server-stub',
  enforce: 'pre',
  applyToEnvironment: (environment) => environment.name !== 'client',
  resolveId(id) {
    if (id === '@dimforge/rapier2d-compat') return '\0theorem:rapier2d-compat'
  },
  load(id) {
    if (id === '\0theorem:rapier2d-compat')
      return `const unavailable = () =>
  Promise.reject(new Error('Rapier 2D runs in the browser, not on the server.'))
export const init = unavailable
export default { init }
`
  },
}

// SceneryStack's kite/paper dependency calls canvas.getContext('2d') at import
// time, which fails in SSR/Worker environments. Client bundles and authored Apps
// always receive the real pinned scenerystack@3.0.0 package.
const sceneryServerStub: Plugin = {
  name: 'theorem:scenery-server-stub',
  enforce: 'pre',
  applyToEnvironment: (environment) => environment.name !== 'client',
  resolveId(id) {
    if (id === 'scenerystack' || id.startsWith('scenerystack/'))
      return `\0theorem:scenery-stub:${id}`
  },
  load(id) {
    if (id.startsWith('\0theorem:scenery-stub:')) {
      return `const noop = class {};
export const Display = noop;
export const Node = noop;
export const Circle = noop;
export const Rectangle = noop;
export const Path = noop;
export const Text = noop;
export const DragListener = noop;
export const KeyboardDragListener = noop;
export const RichDragListener = noop;
export const KeyboardListener = noop;
export const FireListener = noop;
export const Property = noop;
export const BooleanProperty = noop;
export const DerivedProperty = noop;
export const stepTimer = { emit() {}, addListener() {}, removeListener() {} };
export const Vector2 = noop;
export const Bounds2 = noop;
export const Matrix3 = noop;
export const Transform3 = noop;
export const Shape = noop;
export const RectangularPushButton = noop;
export const FlatAppearanceStrategy = noop;
export const nullSoundPlayer = { play() {}, stop() {} };
export const Tandem = { OPT_OUT: {} };
export default {};
`
    }
  },
}

// @nteract/sift and @nteract/sift-csv carry ~12.5 MiB of Rust/Arrow WASM used
// only in interactive browser exploration. Stubbing them out of non-client SSR
// keeps the Cloudflare Worker well under its 63.9 MiB uncompressed limit while
// the browser lazy-loads the real packages and WASM assets.
const siftServerStub: Plugin = {
  name: 'theorem:sift-server-stub',
  enforce: 'pre',
  applyToEnvironment: (environment) => environment.name !== 'client',
  resolveId(id) {
    if (id === '@nteract/sift') return '\0theorem:sift'
    if (id === '@nteract/sift-csv') return '\0theorem:sift-csv'
    if (id.startsWith('@nteract/sift/') || id.startsWith('@nteract/sift-csv/'))
      // This module exports a URL string. Retaining the original .css
      // suffix makes Vite send the JS stub through the CSS minifier.
      return '\0theorem:sift-asset'
  },
  load(id) {
    if (id === '\0theorem:sift') {
      return `const unavailable = () =>
  Promise.reject(new Error('@nteract/sift runs in the browser, not on the server.'))
export const SiftTable = () => null
export const loadTableFile = unavailable
export const setWasmUrl = () => {}
export const engineStateToExplorerState = (state) => ({
  filters: [],
  sort: [],
  resultCount: state?.filteredCount ?? 0,
  totalCount: state?.totalCount ?? 0,
})
export const predicateToEnglish = () => ''
`
    }
    if (id === '\0theorem:sift-csv') {
      return `export const csvToArrowIpc = () =>
  Promise.reject(new Error('@nteract/sift-csv runs in the browser, not on the server.'))
export const setWasmUrl = () => {}
`
    }
    if (id === '\0theorem:sift-asset') return `export default ''\n`
  },
}

// @nteract/output-frame's browser runtime IIFE (frame-runtime.gen.ts) and
// iframe host mounter only run in the browser. Stubbing the generated runtime
// and host mount entry on non-client SSR/Worker builds keeps the Cloudflare
// Worker bundle small and SSR-safe while leaving @nteract/output-frame/bootstrap
// available to the local desktop block server.
const outputFrameServerStub: Plugin = {
  name: 'theorem:output-frame-server-stub',
  enforce: 'pre',
  applyToEnvironment: (environment) => environment.name !== 'client',
  resolveId(id) {
    if (
      id === '@/lib/output-frame/frame-runtime.gen' ||
      id === '#/lib/output-frame/frame-runtime.gen' ||
      id.endsWith('/lib/output-frame/frame-runtime.gen') ||
      id.endsWith('/lib/output-frame/frame-runtime.gen.ts')
    )
      return '\0theorem:output-frame-runtime'
    if (
      id === '@/lib/output-frame/live-comm-runtime.gen' ||
      id === '#/lib/output-frame/live-comm-runtime.gen' ||
      id.endsWith('/lib/output-frame/live-comm-runtime.gen') ||
      id.endsWith('/lib/output-frame/live-comm-runtime.gen.ts')
    )
      return '\0theorem:output-frame-live-runtime'
    if (
      id === '@/lib/output-frame/live-comm-host' ||
      id === '#/lib/output-frame/live-comm-host' ||
      id.endsWith('/lib/output-frame/live-comm-host') ||
      id.endsWith('/lib/output-frame/live-comm-host.ts')
    )
      return '\0theorem:output-frame-live-host'
    if (id === '@nteract/output-frame') return '\0theorem:output-frame-host'
  },
  load(id) {
    if (id === '\0theorem:output-frame-runtime')
      return `export const UPSTREAM_COMMIT = ''
export const FRAME_BOOTSTRAP_SHA256 = ''
export const FRAME_RUNTIME_SHA256 = ''
export const FRAME_RUNTIME = ''
`
    if (id === '\0theorem:output-frame-live-runtime')
      return `export const LIVE_COMM_RUNTIME_SHA256 = ''
export const LIVE_COMM_FRAME_RUNTIME = ''
`
    if (id === '\0theorem:output-frame-live-host')
      return `export const mountLiveCommOutput = () => {
  throw new Error('Live comm output frame mounts in the browser, not on the server.')
}
`
    if (id === '\0theorem:output-frame-host')
      return `const unavailable = () => {
  throw new Error('@nteract/output-frame mounts in the browser, not on the server.')
}
export const mountModuleOutput = unavailable
export const mountAnywidgetOutput = unavailable
export const readHostContext = unavailable
export const OUTPUT_STYLE_VARIABLES = Object.freeze([])
export const MAX_WHOLE_FILE_TOTAL = 32 * 1024 * 1024
`
  },
}

// PlayCanvas (2.9 MiB) and textmode.js (190 KiB) are browser-only GPU
// rendering libraries; stubbing them out of non-client SSR keeps the Worker
// lean while the browser and authored Apps keep the exact pinned closures.
const playcanvasServerStub: Plugin = {
  name: 'theorem:playcanvas-server-stub',
  enforce: 'pre',
  applyToEnvironment: (environment) => environment.name !== 'client',
  resolveId(id) {
    if (id === 'playcanvas') return '\0theorem:playcanvas-stub'
    if (id === 'textmode.js') return '\0theorem:textmode-stub'
  },
  load(id) {
    if (id === '\0theorem:playcanvas-stub') {
      return `const noop = class {};
export const AppBase = noop;
export const AppOptions = noop;
export const CameraComponentSystem = noop;
export const Color = noop;
export const Entity = noop;
export const LightComponentSystem = noop;
export const Mat4 = noop;
export const Mesh = noop;
export const MeshInstance = noop;
export const Picker = noop;
export const Quat = noop;
export const RenderComponentSystem = noop;
export const StandardMaterial = noop;
export const Vec3 = noop;
export const VertexBuffer = noop;
export const VertexFormat = noop;
export const WebglGraphicsDevice = noop;
export const WebgpuGraphicsDevice = noop;
export const BUFFER_DYNAMIC = 1;
export const BUFFER_STATIC = 0;
export const CULLFACE_NONE = 0;
export const DEVICETYPE_WEBGL2 = 'webgl2';
export const DEVICETYPE_WEBGPU = 'webgpu';
export const PRIMITIVE_LINES = 1;
export const PRIMITIVE_POINTS = 0;
export const PRIMITIVE_TRIANGLES = 4;
export const PROJECTION_ORTHOGRAPHIC = 1;
export const PROJECTION_PERSPECTIVE = 0;
export const SEMANTIC_COLOR = 'COLOR';
export const SEMANTIC_NORMAL = 'NORMAL';
export const SEMANTIC_POSITION = 'POSITION';
export const TYPE_FLOAT32 = 6;
export const version = '2.24.3';
export const createGraphicsDevice = () => Promise.reject(new Error('PlayCanvas runs in the browser, not on the server.'));
`
    }
    if (id === '\0theorem:textmode-stub') {
      return `export const textmode = { create() { throw new Error('textmode.js runs in the browser, not on the server.'); } };
`
    }
  },
}

// The Worker's plain variables, including the pinned sign-in authority, live in
// theorem-vars.ts so the predeploy authority gate checks exactly what deploys.

// The browser Q8 producer's code assets (scripts/semantic-q8/stage.mjs) are
// small, pinned, and ship with the build as public assets. Its model weights
// are not: they exceed a Worker asset's 25 MiB, so src/server/semantic-q8.ts
// streams them. This directory is the code-only stage and never holds a model
// (stage.mjs refuses to write one there), so no ignore glob keeps a weight out
// of the build. Without it the build carries no Q8 assets and the browser's
// producer refuses with runtime_unavailable. The assets mount one directory at
// a time, never /semantic/q8/v1 itself: Nitro answers 404 for any path under a
// public asset's baseURL that is not one of its files, which would shadow the
// model route.
const semanticQ8Dir = fileURLToPath(
  new URL('./.semantic-q8/public', import.meta.url),
)
const semanticQ8Staged = existsSync(`${semanticQ8Dir}/manifest.json`)

// CADrs's Part Studio, prebuilt and released by scripts/cad (vendor/cad/releases.lock.json
// selects one release). A part's worker loads it from /studio/v1/<release-id>/, which
// src/server/cad-studio.ts streams from the private CAD release bucket on the Worker and from
// .studio/v1 on Bun. The loader is built against the release scripts/cad/stage.mjs staged
// (its receipt, .cad-release.json). The Worker build accepts only the deploy preflight's
// receipt for the locked release and a configured bucket: a deployment never goes out
// without its Studio.
const cadBucket = process.env.THEOREM_CAD_R2_BUCKET?.trim()
const cadLock = JSON.parse(
  readFileSync(
    new URL('./vendor/cad/releases.lock.json', import.meta.url),
    'utf8',
  ),
) as { units: { studio: { releaseId: string | null } } }
const cadReceiptPath = fileURLToPath(
  new URL('./.cad-release.json', import.meta.url),
)
const cadReceipt = existsSync(cadReceiptPath)
  ? (JSON.parse(readFileSync(cadReceiptPath, 'utf8')) as {
      mode: string
      units: { studio?: { releaseId: string } }
    })
  : null
const studioRelease =
  cadReceipt?.units.studio?.releaseId ??
  cadLock.units.studio.releaseId ??
  undefined
if (cloudflare) {
  if (!cadBucket)
    throw new Error(
      'THEOREM_CAD_R2_BUCKET is not set: the Worker cannot serve CADrs Part Studio',
    )
  if (
    cadReceipt?.mode !== 'deploy' ||
    !cadLock.units.studio.releaseId ||
    studioRelease !== cadLock.units.studio.releaseId
  )
    throw new Error(
      'The CAD releases are not staged by the deploy preflight (bun scripts/cad/stage.mjs --deploy)',
    )
}

const config = defineConfig({
  // Oracle harnesses and their captured DOM are not application sources.
  // Their writes must not hot-reload another concurrent browser check.
  server: {
    watch: {
      ignored: [
        /[/\\]docs[/\\]plans[/\\]composable-appearance[/\\]evidence[/\\]/,
        /[/\\](?:scripts|tests)[/\\]design-oracles[/\\]/,
      ],
    },
  },
  // The dev server's client dependency scan follows the route tree into the
  // desktop routes, and cannot pre-bundle these for the browser: rolldown
  // cannot load a .node file, and trash's globby needs unicorn-magic's Node
  // build. The client never imports them, so they are left out.
  optimizeDeps: {
    exclude: [...serverOnlyPackages, '@automerge/automerge'],
    // The initial route scan misses the dedicated database worker. Discovering
    // its entry on the first Notes open otherwise reloads the active page.
    include: ['@rustyreddb/browser/worker'],
  },
  // The Studio release the loader fetches (src/lib/patch/studio.ts).
  define: {
    'import.meta.env.VITE_THEOREM_STUDIO_RELEASE': JSON.stringify(
      studioRelease ?? '',
    ),
  },
  // The composer's language detector imports its model weights (a .bin) as
  // an inlined asset in the chunk it loads on first use (chat/code-language).
  assetsInclude: ['**/*.bin'],
  resolve: {
    tsconfigPaths: true,
    dedupe: ['react', 'react-dom', '@base-ui/react', '@editorjs/editorjs'],
    alias: [
      // The packages are consumed as SOURCE in the app bundle, by name, exactly
      // as the root tsconfig maps them for tsc and the tests. `packages/*` is
      // not a bun workspace, and a `file:` dependency would be copied into
      // node_modules with its own materialized peers -- a second
      // `@automerge/automerge`, whose WASM keeps state per module instance.
      {
        find: /^@theorem\/automerge-editorjs$/,
        replacement: fileURLToPath(
          new URL('./packages/automerge-editorjs/src/index.ts', import.meta.url),
        ),
      },
      {
        find: /^editorjs-cn\/style\.css$/,
        replacement: fileURLToPath(
          new URL('./packages/editorjs-cn/src/style.css', import.meta.url),
        ),
      },
      {
        find: /^editorjs-cn\/controller$/,
        replacement: fileURLToPath(
          new URL('./packages/editorjs-cn/src/controller/index.ts', import.meta.url),
        ),
      },
      {
        find: /^editorjs-cn\/react$/,
        replacement: fileURLToPath(
          new URL('./packages/editorjs-cn/src/react/index.ts', import.meta.url),
        ),
      },
      {
        find: /^editorjs-cn$/,
        replacement: fileURLToPath(
          new URL('./packages/editorjs-cn/src/index.ts', import.meta.url),
        ),
      },
      {
        find: /^@theorem\/automerge-editorjs\/tools$/,
        replacement: fileURLToPath(
          new URL(
            './packages/automerge-editorjs/src/tools.ts',
            import.meta.url,
          ),
        ),
      },
      {
        find: /^editorjs-cn$/,
        replacement: fileURLToPath(
          new URL('./packages/editorjs-cn/src/index.ts', import.meta.url),
        ),
      },
      {
        find: /^editorjs-cn\/controller$/,
        replacement: fileURLToPath(
          new URL(
            './packages/editorjs-cn/src/controller/index.ts',
            import.meta.url,
          ),
        ),
      },
      {
        find: /^editorjs-cn\/react$/,
        replacement: fileURLToPath(
          new URL('./packages/editorjs-cn/src/react/index.ts', import.meta.url),
        ),
      },
      {
        find: /^editorjs-cn\/style\.css$/,
        replacement: fileURLToPath(
          new URL('./packages/editorjs-cn/src/style.css', import.meta.url),
        ),
      },
      {
        find: /^@nteract\/output-frame$/,
        replacement: fileURLToPath(
          new URL('./packages/output-frame/dist/host.js', import.meta.url),
        ),
      },
      {
        find: /^@nteract\/output-frame\/styles\.css$/,
        replacement: fileURLToPath(
          new URL('./packages/output-frame/src/styles.css', import.meta.url),
        ),
      },
      {
        find: /^@nteract\/output-frame\/(.+)$/,
        replacement: `${fileURLToPath(
          new URL('./packages/output-frame/dist/', import.meta.url),
        )}$1.js`,
      },
      ...(cloudflare
        ? [{ find: /^\.\/routeTree\.gen$/, replacement: workerRouteTree }]
        : []),
    ],
  },
  plugins: [
    automerge,
    bundledSource(),
    workerEditorBoundary,
    puckHasEmpty,
    diffsServerStub,
    rustyredServerStub,
    esbuildServerStub,
    rapierServerStub,
    sceneryServerStub,
    siftServerStub,
    outputFrameServerStub,
    playcanvasServerStub,
    tailwindcss(),
    // Noun icons are filled contours on a 100 viewBox with no declared fill.
    svgr({
      svgrOptions: {
        dimensions: false,
        svgProps: {
          'data-icon': '',
          'aria-hidden': 'true',
          focusable: 'false',
        },
      },
    }),
    tanstackStart({
      router: cloudflare
        ? {
            routeFileIgnorePattern: '^desktop$',
            generatedRouteTree: workerRouteTree,
          }
        : {},
    }),
    // Self-hosted on Bun beside the Theorem authority, or the theorem-ui Worker
    // on theorem.rs. Code is the in-app /code route; no separate IDE build is served.
    nitro({
      preset: cloudflare ? 'cloudflare_module' : 'bun',
      minify: cloudflare,
      // The dictation WebSocket upgrades through the Bun preset's crossws
      // adapter; the fetch proxy alone drops the upgrade header.
      features: { websocket: true },
      // Keep dependencies of the lazy Neon Auth routes out of eagerly loaded
      // library chunks. The browser adapter generates a UUID on module load.
      ...(cloudflare && {
        rolldownConfig: {
          output: { codeSplitting: { includeDependenciesRecursively: false } },
        },
      }),
      cloudflare: {
        deployConfig: true,
        nodeCompat: true,
        // Secrets are set with `wrangler secret put`; see README.
        wrangler: {
          name: 'theorem-ui',
          compatibility_date: '2026-10-01',
          // Link previews use the public Internet boundary, including same-zone URLs.
          compatibility_flags: ['global_fetch_strictly_public'],
          routes: [{ pattern: 'theorem.rs', custom_domain: true }],
          // Also reachable at theorem-ui.<account>.workers.dev.
          workers_dev: true,
          vars: theoremVars,
          ...((q8Bucket || cadBucket) && {
            r2_buckets: [
              ...(q8Bucket
                ? [{ binding: 'THEOREM_Q8_MODELS', bucket_name: q8Bucket }]
                : []),
              ...(cadBucket
                ? [{ binding: 'THEOREM_CAD_RELEASES', bucket_name: cadBucket }]
                : []),
            ],
          }),
          // Workers Builds deploys other branches with `wrangler preview`,
          // which takes its vars from here; Previews talk to the same Theorem.
          previews: { vars: theoremVars },
        },
      },
      publicAssets: [
        ...(semanticQ8Staged
          ? [
              ...['producer', 'transformers', 'runtime'].map((name) => ({
                baseURL: `/semantic/q8/v1/${name}`,
                dir: `${semanticQ8Dir}/${name}`,
                maxAge: 31536000,
              })),
            ]
          : []),
      ],
      // Desktop mode (docs/desktop/local-server.md) lives in the Bun server
      // only: it loads native addons a Worker cannot run. The plugin and every
      // route answer only when the desktop host started the server, so the Bun
      // build for the web carries them inert.
      routes: {
        // Q8 weights stream from the staged directory on Bun, or private R2
        // behind the signed-in session on Cloudflare.
        '/semantic/q8/v1/models/**': {
          handler: './src/server/semantic-q8.ts',
        },
        // CADrs's Part Studio releases, by release ID (src/server/cad-studio.ts).
        '/studio/v1/**': { handler: './src/server/cad-studio.ts' },
        ...(cloudflare && {
          // Native requests must not boot the SSR router. The exact
          // dictation and terminal upgrade handlers below take precedence.
          '/api/documents/v2/**': { handler: './src/server/api-proxy.ts' },
          '/api/chat/v1/**': { handler: './src/server/api-proxy.ts' },
          '/api/environment/v1/**': { handler: './src/server/api-proxy.ts' },
          '/api/files/v1/**': { handler: './src/server/api-proxy.ts' },
          '/api/project-files/v1/**': { handler: './src/server/api-proxy.ts' },
          '/api/publish/v1/**': { handler: './src/server/publish-nitro.ts' },
          '/api/releases/v1/status': {
            handler: './src/server/release-status.ts',
          },
        }),
        // Dictation upgrades to a WebSocket on both hosts: the fetch proxy
        // drops the upgrade header, so this nitro route hands it to crossws
        // (the Bun adapter locally, the cloudflare_module adapter on the
        // Worker).
        '/api/chat/v1/dictation': {
          handler: './src/server/dictation-proxy.ts',
          method: 'GET',
        },
        '/api/environment/v1/workspaces/:workspace/terminal/stream': {
          handler: './src/server/terminal-stream-proxy.ts',
          method: 'GET',
        },
        ...(!cloudflare && {
          '/desktop/session': {
            handler: './src/server/desktop/session.ts',
            method: 'GET',
          },
          '/desktop/host/rpc': {
            handler: './src/server/desktop/rpc.ts',
            method: 'POST',
          },
          '/desktop/host/events': {
            handler: './src/server/desktop/events.ts',
            method: 'GET',
          },
        }),
      },
      ...(!cloudflare && {
        plugins: ['./src/server/desktop/plugin.ts'],
        // Copied whole so each binary ships beside its module instead of
        // being lost to bundling.
        traceDeps: serverOnlyPackages.map((name) => `${name}*`),
      }),
    }),
    viteReact(),
  ],
})

export default config
