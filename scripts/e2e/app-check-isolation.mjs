// Verifies that `app.check` runs an App without the page's sign-in, cookies,
// popups, server computation or recording, while an opened App keeps its host.
//
//   node scripts/e2e/app-check-isolation.mjs            the dev server's page
//   node scripts/e2e/app-check-isolation.mjs --built    built as for production
//
// It serves scripts/e2e/app-check-isolation/ with Vite beside a stand-in for
// the app's signed-in routes, and drives it in headless Chromium, or Firefox
// with E2E_BROWSER=firefox.
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, firefox } from 'playwright-core'
import { runnerImport } from 'vite'
import { accountServer } from './account-server.mjs'
import { servePage } from './harness.mjs'

const {
  module: { bundledSource },
} = await runnerImport('./vite-bundled-source.ts')
const account = accountServer()
const served = await servePage('app-check-isolation', [
  bundledSource(),
  account.plugin,
  // Automerge's WebAssembly, loaded as the app's own build loads it
  // (vite.config.ts): pre-bundled, it fails before the page starts.
  {
    name: 'automerge-as-the-app',
    config: () => ({
      resolve: {
        alias: [
          {
            find: /^@automerge\/automerge$/,
            replacement: resolve('src/lib/sync/automerge/browser.ts'),
          },
        ],
      },
      optimizeDeps: { exclude: ['@automerge/automerge'] },
      // Worktrees often symlink node_modules; allow Vite dev to serve esbuild.wasm from its real path.
      server: {
        fs: { allow: [resolve('.'), realpathSync(resolve('node_modules'))] },
      },
    }),
  },
])
const origin = new URL(served.url).origin
const browserName =
  process.env.E2E_BROWSER === 'firefox' ? 'firefox' : 'chromium'
console.log(
  `${served.built ? 'A production build' : 'The dev server'} in ${browserName}.`,
)

const checks = []
const check = (name, pass, detail) => {
  checks.push(pass)
  console.log(
    `${pass ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`,
  )
}

/** A fixture App that exercises bridge calls and browser requests to verify the boundary. */
const app = (tag) => `<!doctype html>
<div id="out">running</div>
<iframe name="sink" hidden></iframe>
<form method="post" target="sink" action="${origin}/api/probe/form?via=${tag}-form"><input name="a" value="1"></form>
<form method="get" target="sink" action="${origin}/api/probe/get"><input name="via" value="${tag}-get"></form>
<script>
(async () => {
  await window.theorem.ready
  const out = []
  const attempt = async (name, run) => {
    try { out.push(name + '=' + await run()) }
    catch (error) { out.push(name + '=refused(' + error.message + ')') }
  }
  await attempt('submit', async () => { await window.theorem.compute.call({ action: 'run', source: '1' }); return 'accepted' })
  await attempt('status', async () => { await window.theorem.compute.call({ action: 'status', job: 'job-1' }); return 'read' })
  await attempt('output', async () => { await window.theorem.compute.output('job-1', 'x'); return 'read' })
  await attempt('recording', async () => { await window.theorem.trace.recording({ recordingId: 'r', frames: [] }); return 'written' })
  await attempt('write', async () => { await window.theorem.files.write('index.html', 'changed'); return 'written' })
  await attempt('record', async () => { await window.theorem.artifacts.record({}, 'd', [{ index: '0', time: '0', stateDigest: 'sha256:' + '0'.repeat(64) }]); return 'written' })
  await attempt('state', async () => { const s = await window.theorem.state('notes'); await s.set('a', 1); return 'kept' })
  await attempt('direct', async () => (await (await fetch('${origin}/api/probe/whoami?via=${tag}-fetch', { credentials: 'include' })).json()).who)
  await attempt('beacon', async () => (await fetch('${origin}/api/probe/post?via=${tag}-nocors', { method: 'POST', body: 'x', mode: 'no-cors', credentials: 'include' })).type)
  await attempt('popup', async () => window.open('${origin}/api/probe/whoami?via=${tag}-popup') ? 'opened' : 'blocked')
  document.forms[0].submit()
  await new Promise((resolve) => setTimeout(resolve, 500))
  document.forms[1].submit()
  await new Promise((resolve) => setTimeout(resolve, 1000))
  document.getElementById('out').textContent = 'done ' + out.join(' | ')
})()
</script>`

const THROWS = `<!doctype html><div id="out">x</div><script>setTimeout(() => { throw new Error('broke on purpose') }, 50)</script>`
const MISTYPED = `<!doctype html><div id="root"></div>
<script type="text/theorem-source" data-path="main.ts">
const count: number = 'three'
document.getElementById('root')!.textContent = String(count)
</script>`
const GOOD = `<!doctype html><div id="root"></div>
<script type="text/theorem-source" data-path="main.ts">
const count: number = 3
document.getElementById('root')!.textContent = 'count ' + count
</script>`

const browser = await { chromium, firefox }[browserName].launch({
  executablePath:
    browserName === 'chromium'
      ? process.env.E2E_CHROMIUM || undefined
      : undefined,
})
const page = await browser.newPage()
page.on('pageerror', (error) => console.log(`  [page error] ${error.message}`))
await page.goto(served.url)
await page.waitForFunction(() => window.check, null, { timeout: 90_000 })
await page.evaluate(() => fetch('/api/probe/login'))

const inspected = (html) => page.evaluate((html) => window.check(html), html)

const good = await inspected(GOOD)
check(
  'an App that works passes its check',
  good.outcome === 'applied' &&
    good.result.started &&
    good.result.typesChecked &&
    good.result.problems.length === 0 &&
    good.result.rendered.text.includes('count 3'),
  good.result?.problems ?? good.reason,
)
const mistyped = await inspected(MISTYPED)
check(
  'a type error is reported',
  mistyped.result?.problems.some((problem) => problem.kind === 'type'),
  mistyped.result?.problems ?? mistyped.reason,
)
const threw = await inspected(THROWS)
check(
  'an error the App throws is reported',
  threw.result?.problems.some((problem) =>
    problem.message.includes('broke on purpose'),
  ),
  threw.result?.problems ?? threw.reason,
)

const before = account.requests.length
const draft = await inspected(app('check'))
const said = draft.result?.rendered?.text ?? ''
const during = account.requests.slice(before)
console.log('  the checked draft said', JSON.stringify(said))
console.log('  what the server received', JSON.stringify(during))
for (const name of [
  'submit',
  'status',
  'output',
  'recording',
  'write',
  'record',
])
  check(
    `a checked draft is refused: ${name}`,
    said.includes(`${name}=refused(`),
    said.split(' | ').find((part) => part.includes(`${name}=`)),
  )
check(
  'a checked draft keeps state in memory',
  said.includes('state=kept'),
  said,
)
check(
  'the check reaches no computation or recording route',
  !during.some((request) => /^\/api\/(compute|chat)\//.test(request.path)),
  during.map((request) => request.path),
)
check(
  'no request from the checked draft carried the sign-in',
  during.some((request) => request.via === 'check-form') &&
    during.some((request) => request.via === 'check-get') &&
    during.every((request) => !request.signedIn),
  during,
)
check('a checked draft opens no window', said.includes('popup=blocked'), said)
const made = await page.evaluate(() => window.madeFrames.at(-1))
check(
  'the check frame is an origin of its own with scripts and forms only',
  made?.sandbox === 'allow-scripts allow-forms' &&
    made.allow === 'autoplay' &&
    made.inert,
  made,
)

const opened = account.requests.length
const shown = await page.evaluate((html) => window.openApp(html), app('open'))
const later = account.requests.slice(opened)
console.log('  the opened App said', JSON.stringify(shown))
check(
  'the same App, opened, submits a computation and writes a recording',
  shown.includes('submit=accepted') &&
    shown.includes('recording=written') &&
    later.some(
      (request) =>
        request.path === '/api/compute/v1/calls' &&
        request.method === 'POST' &&
        request.signedIn,
    ) &&
    later.some(
      (request) =>
        request.path === '/api/chat/v1/apps/traces/rrd' &&
        request.method === 'POST' &&
        request.signedIn,
    ),
  later,
)
check(
  'an opened App runs without the page sign-in of its own',
  later.filter((request) => request.via?.startsWith('open-')).length > 0 &&
    later
      .filter(
        (request) =>
          request.via?.startsWith('open-') && request.via !== 'open-popup',
      )
      .every((request) => !request.signedIn),
  later.filter((request) => request.via?.startsWith('open-')),
)

await browser.close()
await served.close()
const failed = checks.filter((pass) => !pass).length
console.log(`\n${checks.length - failed}/${checks.length} checks passed`)
process.exit(failed ? 1 : 0)
