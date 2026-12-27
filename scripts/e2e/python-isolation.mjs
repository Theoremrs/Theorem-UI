// Verifies that agent-run Python runs without the page's sign-in, cookies or
// storage in a browser, and that Python execution works within that boundary.
//
//   node scripts/e2e/python-isolation.mjs            the dev server's page
//   node scripts/e2e/python-isolation.mjs --built    built as for production
//
// It serves scripts/e2e/python-isolation/ with Vite beside a stand-in for the
// app's signed-in routes, and drives it in headless Chromium, or Firefox with
// E2E_BROWSER=firefox. Pyodide and its packages load from jsDelivr, and one
// package from PyPI, as they do in the app.
import { chromium, firefox } from 'playwright-core'
import { runnerImport } from 'vite'
import { accountServer } from './account-server.mjs'
import { servePage } from './harness.mjs'

// TypeScript, which not every Node reads; Vite reads it.
const {
  module: { bundledSource },
} = await runnerImport('./vite-bundled-source.ts')
const account = accountServer()
const served = await servePage('python-isolation', [
  bundledSource(),
  account.plugin,
  // Found only when a worker first asks for them, they would reload the page.
  {
    name: 'worker-dependencies',
    config: () => ({ optimizeDeps: { include: ['pyodide', 'json-rpc-2.0'] } }),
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

const browser = await { chromium, firefox }[browserName].launch({
  executablePath:
    browserName === 'chromium'
      ? process.env.E2E_CHROMIUM || undefined
      : undefined,
})
const page = await browser.newPage()
page.on('pageerror', (error) => console.log(`  [page error] ${error.message}`))

const python = (args) => page.evaluate((args) => window.python(args), args)
const open = async () => {
  await page.goto(served.url)
  await page.waitForFunction(() => window.python, null, { timeout: 60_000 })
}

/** Runs a browser-API boundary check inside the Python worker. */
const inJs = (body) =>
  `import js\nawait js.eval(${JSON.stringify(`(async () => {
  const out = {}
  const attempt = async (name, run) => {
    try { out[name] = String(await run()) } catch (error) { out[name] = 'refused ' + error.name }
  }
  ${body}
  return JSON.stringify(out)
})()`)})`

const REACH = inJs(`
  const app = ${JSON.stringify(origin)} + '/api/probe/whoami?via='
  const read = async (response) => (await response.json()).who
  await attempt('fetch', async () => read(await fetch(app + 'fetch', { credentials: 'include' })))
  await attempt('xhr', () => {
    const request = new XMLHttpRequest()
    request.open('GET', app + 'xhr', false)
    request.withCredentials = true
    request.send()
    return JSON.parse(request.responseText).who
  })
  await attempt('nocors', async () => (await fetch(app + 'nocors', { mode: 'no-cors', credentials: 'include' })).type)
  await attempt('post', async () => (await fetch(app + 'post', { method: 'POST', body: 'x', mode: 'no-cors', credentials: 'include' })).type)
  await attempt('import', async () => (await import(app + 'import')).who)
  await attempt('socket', () => new Promise((resolve) => {
    const socket = new WebSocket(app.replace('http', 'ws') + 'socket')
    socket.onopen = () => resolve('open')
    socket.onerror = () => resolve('error')
    setTimeout(() => resolve('silent'), 2000)
  }))
  await attempt('nested', () => new Promise((resolve, reject) => {
    const code = "fetch('" + app + "nested', { credentials: 'include' }).then((r) => r.json()).then((b) => postMessage(b.who), (e) => postMessage('refused ' + e.name))"
    const worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
    worker.onmessage = (event) => resolve(event.data)
    worker.onerror = () => reject(new Error('worker'))
  }))
`)

const STORAGE = inJs(`
  await attempt('origin', () => self.origin)
  await attempt('page', () => [typeof window, typeof document, typeof parent, typeof top, typeof localStorage].join())
  await attempt('cookies', async () => (self.cookieStore ? (await cookieStore.getAll()).length : 'none'))
  await attempt('indexedDB', () => new Promise((resolve, reject) => {
    const request = indexedDB.open('account')
    request.onsuccess = () => resolve([...request.result.objectStoreNames].join() || 'empty')
    request.onerror = () => reject(request.error)
  }))
  await attempt('caches', async () => (await caches.keys()).join() || 'empty')
  await attempt('opfs', async () => {
    const names = []
    for await (const name of (await navigator.storage.getDirectory()).keys()) names.push(name)
    return names.join() || 'empty'
  })
  await attempt('broadcast', () => {
    new BroadcastChannel('account').postMessage('from Python')
    return 'posted'
  })
`)

await open()
await page.evaluate(async () => {
  await fetch('/api/probe/login')
  await new Promise((resolve) => {
    const request = indexedDB.open('account')
    request.onupgradeneeded = () => request.result.createObjectStore('secret')
    request.onsuccess = () => resolve()
  })
  await (await caches.open('account')).put('/kept', new Response('secret'))
  await (
    await navigator.storage.getDirectory()
  ).getFileHandle('account.txt', { create: true })
  localStorage.setItem('account', 'secret')
  window.heard = []
  new BroadcastChannel('account').onmessage = (event) =>
    window.heard.push(event.data)
  // Self-test the BroadcastChannel listener before probing the worker.
  const selfChannel = new BroadcastChannel('account')
  selfChannel.postMessage('from-page')
  await new Promise((resolve) => setTimeout(resolve, 100))
  selfChannel.close()
  window.selfBroadcastOk = window.heard.includes('from-page')
  window.heard.length = 0
})
const selfBroadcastOk = await page.evaluate(() => window.selfBroadcastOk)
check('the page receives its own BroadcastChannel messages', selfBroadcastOk)
const who = await page.evaluate(
  async () => (await (await fetch('/api/probe/whoami?via=page')).json()).who,
)
check('the page itself is signed in', who === 'SIGNED-IN', who)

const parsed = (answer) => {
  const json = answer.result?.value?.json ?? answer.result?.value?.repr
  if (typeof json !== 'string')
    return { failed: answer.reason ?? answer.result?.error }
  return JSON.parse(json)
}

const reach = await python({ code: REACH, timeoutSeconds: 55 })
const reached = parsed(reach)
console.log('  worker network boundary probe', JSON.stringify(reached))
const fromPython = account.requests.filter(
  (request) => request.via && request.via !== 'page',
)
console.log('  stand-in requests from worker', JSON.stringify(fromPython))
check(
  'no request from Python carried the sign-in',
  fromPython.length > 0 && fromPython.every((request) => !request.signedIn),
  fromPython
    .filter((request) => request.signedIn)
    .map((request) => request.via),
)
check(
  'Python read no signed-in answer',
  !reached.failed && !Object.values(reached).includes('SIGNED-IN'),
  reached,
)

const storage = parsed(await python({ code: STORAGE }))
const heard = await page.evaluate(() => window.heard)
console.log('  worker storage boundary probe', JSON.stringify(storage))
check(
  'Python has an origin of its own',
  storage.origin === 'null',
  storage.origin,
)
check(
  'Python runs without access to page globals',
  storage.page === 'undefined,undefined,undefined,undefined,undefined',
  storage.page,
)
for (const store of ['indexedDB', 'caches', 'opfs'])
  check(
    `Python runs without access to page ${store}`,
    storage[store]?.startsWith('refused'),
    storage[store],
  )
check(
  'Python runs without access to page cookies',
  ['none', '0'].includes(storage.cookies) ||
    storage.cookies?.startsWith('refused'),
  storage.cookies,
)
check(
  'Python runs without access to page BroadcastChannel',
  heard.length === 0,
  heard,
)

const plain = await python({
  code: 'import sys\nprint("out")\nprint("err", file=sys.stderr)\n6 * 7',
})
check(
  'output, errors and the value come back',
  plain.outcome === 'applied' &&
    plain.result.stdout === 'out\n' &&
    plain.result.stderr === 'err\n' &&
    plain.result.value?.json === 42,
  plain,
)
const raised = await python({ code: '1 / 0' })
check(
  'a traceback comes back',
  raised.result?.error?.includes('ZeroDivisionError'),
  raised.result?.error,
)
const numpy = await python({
  code: 'import numpy as np\nint(np.arange(4).sum())',
})
check(
  'a package loads from an import',
  numpy.result?.value?.json === 6 && numpy.result.loaded.includes('numpy'),
  numpy.result?.error ?? numpy.result?.loaded,
)
const installed = await python({
  code: 'import six\nsix.text_type("ok")',
  packages: ['six==1.17.0'],
})
check(
  'micropip installs from PyPI',
  installed.result?.value?.json === 'ok',
  installed.result?.error ?? installed.result?.value,
)
const drawn = await python({
  code: 'import matplotlib.pyplot as plt\nplt.plot([1, 2, 3])\nopen("made.txt", "w").write("kept")',
  files: { 'given.txt': 'given' },
})
check(
  'figures and written files come back',
  drawn.result?.figures?.length === 1 &&
    drawn.result.files.some(
      (file) => file.name === 'made.txt' && file.text === 'kept',
    ),
  drawn.result?.error ?? drawn.result?.files,
)
await python({ code: 'kept = 5', session: 'one' })
const again = await python({ code: 'kept + 1', session: 'one' })
check(
  'a session keeps its variables',
  again.result?.value?.json === 6,
  again.result,
)

const PINGS = `import js, time
while True:
    request = js.XMLHttpRequest.new()
    request.open("GET", "https://cdn.jsdelivr.net/npm/json-rpc-2.0@1.8.1/package.json", False)
    request.send()
    print("tick", flush=True)
    time.sleep(0.2)`
// Requests a worker makes are the browser context's to see.
let ticks = 0
page.context().on('request', (request) => {
  if (request.url().includes('json-rpc-2.0@1.8.1/package.json')) ticks += 1
})
const stopped = await python({ code: PINGS, timeoutSeconds: 4 })
await new Promise((resolve) => setTimeout(resolve, 3000))
const settled = ticks
await new Promise((resolve) => setTimeout(resolve, 3000))
check(
  'a run past its time is stopped and keeps what it printed',
  stopped.result?.timedOut === true && stopped.result.stdout.includes('tick'),
  stopped.result?.error ?? stopped.reason,
)
check('a stopped run does nothing more', ticks > 0 && settled === ticks, {
  settled,
  ticks,
})
const after = await python({ code: '"again"' })
check(
  'the next run starts a new Python',
  after.result?.value?.json === 'again',
  after,
)

// How long Pyodide takes to load: first in a browser that has not fetched it,
// then in the same browser after a reload, which its HTTP cache may answer.
const loads = []
const fresh = await browser.newContext()
const timed = await fresh.newPage()
for (const visit of [1, 2, 3]) {
  if (visit === 1) await timed.goto(served.url)
  else await timed.reload()
  await timed.waitForFunction(() => window.python, null, { timeout: 60_000 })
  const run = await timed.evaluate(() => window.python({ code: '1' }))
  loads.push(run.result?.loadMs)
}
await fresh.close()
console.log(
  `  Pyodide loadMs: first ${loads[0]}, after reloads ${loads[1]}, ${loads[2]}`,
)

await browser.close()
await served.close()
const failed = checks.filter((pass) => !pass).length
console.log(`\n${checks.length - failed}/${checks.length} checks passed`)
process.exit(failed ? 1 : 0)
