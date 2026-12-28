// SOURCING: scripts/e2e/media-lib.mjs over a UI scripts/e2e/studio-stack.mjs leaves
// running, and the live App host story, which mounts Apps through Theorem's own frames
// and bridge. No engine or model is asked for anything.
//
// Two open views of one App document, in a browser: a request reaches the view it names
// and no other, through a close and a remount, and a view's own selection is heard or
// refused in words.
//
//   UI_ORIGIN=http://127.0.0.1:3391 node scripts/e2e/app-views.mjs
import { check, finish, open, shot } from './media-lib.mjs'

const APP = `<!doctype html><html><head><title>Level</title></head>
<body style="font:16px system-ui;background:#fff"><p>Level <output id="level">0</output></p>
<script>
  let level = 0
  theorem.controls.register({
    name: 'level', label: 'Level', kind: 'number', min: 0, max: 100,
    read: () => level,
    set: (value) => { level = value; document.getElementById('level').textContent = value },
  })
  window.pick = (selection) => theorem.select(selection).then(() => 'taken', (error) => String(error.message))
</script></body></html>`

const page = await open()
await page.goto(`${process.env.UI_ORIGIN ?? 'http://127.0.0.1:3391'}/story/live-app-host?same`)
await page.waitForFunction(() => window.__LOAD_SECOND_THEOREM_APP_HTML__, undefined, { timeout: 60_000 })
const views = () => page.evaluate(() => window.__THEOREM_HOST_INSPECT__.runningApps())
const ask = (args) => page.evaluate((args) => window.__THEOREM_HOST_INSPECT__.control(args), args)
const load = (slot) =>
  page.evaluate(([html, slot]) => (slot === 'a' ? window.__LOAD_THEOREM_APP_HTML__(html) : window.__LOAD_SECOND_THEOREM_APP_HTML__(html)), [APP, slot])
const until = async (count) => {
  for (let left = 200; left && (await views()).length !== count; left--) await page.waitForTimeout(150)
  return views()
}
/** What each open frame shows, by the slot it is in. */
const levels = async () => {
  const seen = {}
  for (const slot of ['a', 'b']) {
    const frame = await (await page.$(`[data-app-slot=${slot}] iframe`))?.contentFrame()
    seen[slot] = await frame?.locator('#level').innerText()
  }
  return seen
}

await load('a')
const [older] = await until(1)
await load('b')
const both = await until(2)
const newer = both.find(({ viewId }) => viewId !== older.viewId)
check('S17 two frames of one document are two views', both.length === 2 && both.every(({ documentId }) => documentId === older.documentId), JSON.stringify(both.map(({ viewId, documentId }) => [viewId, documentId])))

const either = await ask({ documentId: older.documentId, action: 'set', name: 'level', value: 7 })
check('S17 a request that names only the document is refused, with both views named', either.outcome === 'rejected' && either.reason.includes(older.viewId) && either.reason.includes(newer.viewId), either.reason?.slice(0, 200))
check('and neither view moved', JSON.stringify(await levels()) === '{"a":"0","b":"0"}', JSON.stringify(await levels()))

const one = await ask({ viewId: older.viewId, action: 'set', name: 'level', value: 7 })
check('S17 the older view answers when it is the one named', one.outcome === 'applied' && one.result.viewId === older.viewId && JSON.stringify(await levels()) === '{"a":"7","b":"0"}', JSON.stringify(await levels()))
const wrong = await ask({ viewId: older.viewId, documentId: 'another-document', action: 'set', name: 'level', value: 9 })
check('a view and a document that do not go together are refused', wrong.outcome === 'rejected' && (await levels()).a === '7', wrong.reason?.slice(0, 160))

// The older view is replaced: its handle is not the new one's.
await load('a')
for (let left = 200; left && (await views()).some(({ viewId }) => viewId === older.viewId); left--) await page.waitForTimeout(150)
await until(2)
const gone = await ask({ viewId: older.viewId, action: 'set', name: 'level', value: 50 })
check('S17 the handle of a view that closed is expired, and no other view takes it', gone.outcome === 'rejected' && JSON.stringify(await levels()) === '{"a":"0","b":"0"}', `${gone.reason?.slice(0, 160)} ${JSON.stringify(await levels())}`)
const still = await ask({ viewId: newer.viewId, action: 'set', name: 'level', value: 3 })
check('the other view kept its own', still.outcome === 'applied' && (await levels()).b === '3', JSON.stringify(await levels()))

// S16: what a view says is chosen in it, where nothing in the page is an element.
const frame = await (await page.$('[data-app-slot=b] iframe')).contentFrame()
const pick = (selection) => frame.evaluate((selection) => window.pick(selection), selection)
check('S16 something that is no element is taken by its label, ids and state', (await pick({ label: 'Ridge 3', ids: ['ridge-3'], state: { height: 12 } })) === 'taken')
const empty = await pick({ label: 'Ridge 3', ids: [''] })
check('S16 an empty id is refused in words, to the view that sent it', empty !== 'taken', empty)
const heavy = await pick({ label: 'Ridge 3', ids: ['ridge-3'], state: { note: 'x'.repeat(5000) } })
check('S16 state too large to carry is refused', heavy !== 'taken', heavy)
await shot(page, 'app-views')
await finish()
