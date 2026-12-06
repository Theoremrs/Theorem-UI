#!/usr/bin/env node
// SOURCING: vite + @vitejs/plugin-react + @tailwindcss/vite build the harness (installed into a scratch work
// directory at the versions the row names, with `bun install --ignore-scripts`), playwright-core is the story
// oracle's own driver (same Chromium build, same context options as scripts/story-oracle.mjs withPage), and the
// collage is the story oracle's (`story-oracle.mjs diff`). Nothing here draws or compares pixels of its own
// beyond structure.mjs.
//
// The translation-lane reference lever (ui-graph-plans, reference first): one ledger row's upstream component,
// rendered at the pinned commit inside its own app's stylesheet, on the same reference sheet and fixture as our
// story, captured in the same container our story is shot in. It writes
//   docs/plans/evidence/refs/<story>@<pin8>.png    the reference
//   docs/plans/evidence/refs/<story>@<pin8>.json   its sidecar: pin, source path, blob, sha256, fixture, harness
//                                                  versions, browser, viewport, the structure read from the page,
//                                                  and the command
// then runs the story oracle's `diff` (collage: reference, render, heatmap) and `interact` (the structural
// comparison and the ink-placement diff, scripts/e2e/upstream-reference/structure.mjs) for the story.
//
//   PLAYWRIGHT_BROWSERS_PATH=<dir> STORY_ORIGIN=http://localhost:3171 \
//   node scripts/e2e/upstream-reference/capture.mjs scripts/e2e/upstream-reference/rows/<row>.json \
//     --checkout <upstream checkout at the pin> [--work <scratch dir>] [--reference-only]
//
// The checkout is untrusted: nothing in it is installed or run. Only the component file, the files it imports
// (each one either resolved inside the checkout or replaced by a shim the row names) and the stylesheet are read.
// The attribution check fails the run when the checkout's HEAD is not the pin, or the source's blob or sha256 is
// not the row's. Exit 0 = captured and every check held; 1 = a check failed; 2 = blocked or infrastructure.
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { readSheetInPage } from './structure.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../../..')
const EVIDENCE = join(ROOT, 'docs/plans/evidence')
const ORIGIN = process.env.STORY_ORIGIN
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

function fail(code, message) {
  console.error(message)
  process.exit(code)
}

const argv = process.argv.slice(2)
const flag = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}
const rowPath =
  argv[0] && !argv[0].startsWith('--') ? resolve(argv[0]) : undefined
if (!rowPath || !existsSync(rowPath))
  fail(
    2,
    'usage: capture.mjs <row.json> --checkout <dir> [--work <dir>] [--reference-only]',
  )
if (!ORIGIN)
  fail(
    2,
    'STORY_ORIGIN is not set: the story list gives the viewport and the reference name',
  )
const row = JSON.parse(readFileSync(rowPath, 'utf8'))
const checkout = flag('--checkout') && resolve(flag('--checkout'))
if (!checkout || !existsSync(join(checkout, '.git')))
  fail(2, `--checkout ${checkout ?? ''}: not a git checkout`)
const work = resolve(
  flag('--work') ?? join(os.tmpdir(), 'upstream-reference', row.story),
)

// 1. Attribution: the checkout is the pin, and the file is the one the ledger row names.
const git = (...args) =>
  execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim()
const head = git('rev-parse', 'HEAD')
const blob = git('ls-tree', 'HEAD', '--', row.source).split(/\s+/)[2]
const sourceBytes = readFileSync(join(checkout, row.source))
const attribution = {
  head,
  blob,
  sha256: sha256(sourceBytes),
  head_is_pin: head === row.pin,
  blob_matches_row: blob === row.blob,
  sha256_matches_row: sha256(sourceBytes) === row.sha256,
}
console.log(
  JSON.stringify({
    step: 'attribution',
    row: row.row,
    source: row.source,
    ...attribution,
  }),
)
if (
  !attribution.head_is_pin ||
  !attribution.blob_matches_row ||
  !attribution.sha256_matches_row
)
  fail(
    1,
    `${row.row}: the checkout does not hold the row's source at the pin; not capturing`,
  )

// 2. The story: its viewport and reference name come from the list the oracle reads.
const listed = await fetch(`${ORIGIN}/stories.json`).then((r) =>
  r.ok
    ? r.json()
    : Promise.reject(new Error(`${ORIGIN}/stories.json answered ${r.status}`)),
)
const story = listed.find((s) => s.id === row.story)
if (!story) fail(2, `${row.story}: not a listed story at ${ORIGIN}`)
const expectedName = `${row.story}@${row.pin.slice(0, 8)}.png`
if (story.reference !== expectedName)
  fail(
    2,
    `${row.story}: the story names reference ${story.reference}; the pin gives ${expectedName}`,
  )

// 3. The harness, in the work directory: the row's dependency versions, installed without running any script.
mkdirSync(work, { recursive: true })
const pkg = {
  name: `upstream-reference-${row.story}`,
  private: true,
  type: 'module',
  dependencies: row.dependencies,
}
const pkgText = `${JSON.stringify(pkg, null, 2)}\n`
const pkgPath = join(work, 'package.json')
if (
  !existsSync(pkgPath) ||
  readFileSync(pkgPath, 'utf8') !== pkgText ||
  !existsSync(join(work, 'node_modules/vite'))
) {
  writeFileSync(pkgPath, pkgText)
  execFileSync('bun', ['install', '--ignore-scripts'], {
    cwd: work,
    stdio: 'inherit',
  })
}
const installed = Object.fromEntries(
  Object.keys(row.dependencies).map((name) => [
    name,
    JSON.parse(
      readFileSync(join(work, 'node_modules', name, 'package.json'), 'utf8'),
    ).version,
  ]),
)
// The upstream stylesheet, byte for byte, beside the harness so its own `@import "tailwindcss"` resolves to the
// row's tailwindcss; harness.css adds only the component as a Tailwind source.
const stylesheetBytes = readFileSync(join(checkout, row.stylesheet))
copyFileSync(join(checkout, row.stylesheet), join(work, 'upstream.css'))
writeFileSync(
  join(work, 'harness.css'),
  `@import "./upstream.css";\n@source ${JSON.stringify(join(checkout, row.source))};\n`,
)
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const aliases = Object.entries(row.aliases ?? {}).map(([find, shim]) => ({
  find: `^${escape(find)}$`,
  replacement: join(HERE, shim),
}))
writeFileSync(
  join(work, 'vite.config.mjs'),
  `import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
export default {
  root: ${JSON.stringify(work)},
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: ${JSON.stringify(aliases)}.map((a) => ({ find: new RegExp(a.find), replacement: a.replacement })),
    // The checkout has no node_modules: every bare import resolves from this harness, at the row's versions.
    dedupe: ${JSON.stringify(Object.keys(row.dependencies))},
  },
  server: { fs: { allow: ${JSON.stringify([work, checkout, ROOT])} }, hmr: false },
  clearScreen: false,
  logLevel: 'warn',
}
`,
)
writeFileSync(
  join(work, 'index.html'),
  `<!doctype html>
<html lang="en" class=${JSON.stringify(row.rootClass ?? '')}>
  <head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /></head>
  <body><div id="root"></div><script type="module" src="/main.jsx"></script></body>
</html>
`,
)
writeFileSync(
  join(work, 'main.jsx'),
  `import './harness.css'
import { createRoot } from 'react-dom/client'
import { ReferenceSheet } from ${JSON.stringify(join(ROOT, 'src/stories/reference-sheet.tsx'))}
import * as upstream from ${JSON.stringify(join(checkout, row.source))}
import fixture from ${JSON.stringify(join(ROOT, row.fixture))}

createRoot(document.getElementById('root')).render(<ReferenceSheet fixture={fixture} component={upstream[${JSON.stringify(row.export)}]} />)
document.fonts.ready.then(() =>
  requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.setAttribute('data-reference-ready', ''))),
)
`,
)

const freePort = () =>
  new Promise((ok, no) => {
    const srv = net.createServer()
    srv.on('error', no)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => ok(port))
    })
  })
const port = await freePort()
const vite = spawn(
  process.execPath,
  [
    join(work, 'node_modules/vite/bin/vite.js'),
    '--config',
    join(work, 'vite.config.mjs'),
    '--port',
    String(port),
    '--strictPort',
    '--host',
    '127.0.0.1',
  ],
  {
    cwd: work,
    stdio: ['ignore', 'pipe', 'pipe'],
  },
)
let viteLog = ''
vite.stdout.on('data', (d) => (viteLog += d))
vite.stderr.on('data', (d) => (viteLog += d))
const harness = `http://127.0.0.1:${port}/`

let code = 0
let browser
try {
  const deadline = Date.now() + 60_000
  for (;;) {
    try {
      if ((await fetch(harness)).ok) break
    } catch {}
    if (Date.now() > deadline)
      throw new Error(`harness did not start:\n${viteLog}`)
    await new Promise((r) => setTimeout(r, 250))
  }

  // 4. Capture, in the story oracle's container: its viewport rule, colour scheme, reduced motion and scale.
  browser = await chromium.launch()
  const container = {
    browser: 'chromium',
    version: browser.version(),
    playwright_core: JSON.parse(
      readFileSync(
        join(ROOT, 'node_modules/playwright-core/package.json'),
        'utf8',
      ),
    ).version,
    viewport: {
      width: Math.max(story.viewport.width, 1280),
      height: story.viewport.height,
    },
    clip: { x: 0, y: 0, ...story.viewport },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    platform: `${process.platform} ${os.release()}`,
  }
  const context = await browser.newContext({
    viewport: container.viewport,
    colorScheme: container.colorScheme,
    reducedMotion: container.reducedMotion,
    deviceScaleFactor: container.deviceScaleFactor,
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)))
  await page.goto(harness, { waitUntil: 'domcontentloaded' })
  await page
    .waitForSelector('html[data-reference-ready]', {
      state: 'attached',
      timeout: 60_000,
    })
    .catch(() => {
      throw new Error(
        `the harness never drew${errors.length ? `:\n${errors.join('\n')}` : ''}\n${viteLog}`,
      )
    })
  await page.waitForTimeout(600)
  if (errors.length)
    throw new Error(`page errors in the harness:\n${errors.join('\n')}`)
  const structure = await page.evaluate(readSheetInPage)
  if (!structure?.cases?.length || structure.cases.some((c) => !c.root))
    throw new Error(
      `the harness drew no component in some case: ${JSON.stringify(structure)}`,
    )
  const refPng = join(EVIDENCE, 'refs', expectedName)
  mkdirSync(dirname(refPng), { recursive: true })
  await page.screenshot({ path: refPng, clip: container.clip })
  const fixtureBytes = readFileSync(join(ROOT, row.fixture))
  const sidecar = {
    row: row.row,
    story: row.story,
    lane: story.lane,
    repo: row.repo,
    pin: row.pin,
    source: row.source,
    source_url: `${row.repo}/blob/${row.pin}/${row.source}`,
    blob: attribution.blob,
    source_sha256: attribution.sha256,
    license: row.license,
    export: row.export,
    reference: `docs/plans/evidence/refs/${expectedName}`,
    reference_sha256: sha256(readFileSync(refPng)),
    fixture: {
      path: row.fixture,
      sha256: sha256(fixtureBytes),
      value: JSON.parse(fixtureBytes),
    },
    harness: {
      stylesheet: row.stylesheet,
      stylesheet_sha256: sha256(stylesheetBytes),
      root_class: row.rootClass ?? '',
      aliases: row.aliases ?? {},
      dependencies: installed,
      install: 'bun install --ignore-scripts',
      sheet: 'src/stories/reference-sheet.tsx',
      notes: row.notes ?? null,
    },
    container,
    face_tracks: row.faceTracks ?? 0,
    ink_budget_pixels: row.inkBudgetPixels ?? 0,
    structure,
    command: `PLAYWRIGHT_BROWSERS_PATH=<dir> STORY_ORIGIN=<origin> node ${relative(ROOT, fileURLToPath(import.meta.url))} ${relative(ROOT, rowPath)} --checkout <checkout at ${row.pin.slice(0, 8)}>`,
  }
  writeFileSync(
    refPng.replace(/\.png$/, '.json'),
    `${JSON.stringify(sidecar, null, 2)}\n`,
  )
  console.log(
    JSON.stringify({
      step: 'reference',
      path: sidecar.reference,
      sha256: sidecar.reference_sha256,
      browser: container.version,
    }),
  )
} catch (error) {
  console.error(String(error?.stack ?? error))
  code = 2
} finally {
  await browser?.close()
  vite.kill()
}
if (code) process.exit(code)

// 5. The oracle: the collage (reference, render, heatmap) and the structural comparison.
if (!argv.includes('--reference-only')) {
  const oracle = join(ROOT, 'scripts/story-oracle.mjs')
  for (const command of ['diff', 'interact']) {
    const status = await new Promise((ok) =>
      spawn(process.execPath, [oracle, command, row.story], {
        stdio: 'inherit',
        env: process.env,
      }).on('close', ok),
    )
    if (status) code = Math.max(code, status === 1 ? 1 : 2)
  }
}
process.exit(code)
