// SOURCING: scripts/e2e/media-lib.mjs (playwright-core, the tally, the no-network
// guard) over the real engine and UI scripts/e2e/studio-stack.mjs leaves running.
//
// An interface as a person makes and uses one: a saved graph's panel, the engine's
// own 40 + 2, a design change that runs nothing, picks in a message, versions
// compared and restored, and the same interface on a page. Every run here is the
// engine's; nothing is answered by the script.
//
//   UI_ORIGIN=http://127.0.0.1:3391 node scripts/e2e/studio.mjs [part ...]
//
// Parts: run, point, compare, page, wide. All of them when none is named.
import { check, finish, open, shot } from './media-lib.mjs'
import { ORIGIN, saveQuickProgram, session } from './studio-lib.mjs'

const wanted = new Set(process.argv.slice(2))
const part = (name) => wanted.size === 0 || wanted.has(name)

const at = await session()
const saved = await saveQuickProgram(at, `Calculator ${Date.now().toString(36)}`)
const page = await open()
// A step that stalls leaves what was on screen, named for the parts asked for.
process.on('uncaughtException', async (error) => {
  await shot(page, `studio-stalled-${[...wanted].join('-') || 'all'}`).catch(() => {})
  console.error(String(error.stack).split('\n').slice(0, 12).join('\n'))
  process.exit(1)
})
const starts = []
const editorAssets = []
let pagePath
page.on('response', async (response) => {
  if (response.url().endsWith('/api/pages/v1/save') && response.ok()) pagePath = (await response.json()).path
})
page.on('request', (request) => {
  const url = request.url()
  if (request.method() === 'POST' && url.endsWith('/program-runs')) starts.push(request.postDataJSON())
  if (/op_host_web|op-studio/.test(url)) editorAssets.push(url)
})
// The message's body is a stream Playwright does not read, so the page keeps a copy.
await page.addInitScript(() => {
  const send = window.fetch
  window.fetch = async (input, init) => {
    const request = new Request(input, init)
    if (request.method === 'POST' && request.url.endsWith('/messages'))
      window.__sentMessage = { url: request.url, headers: [...request.headers], body: await request.clone().text() }
    return send(request)
  }
})
const settings = (on) =>
  page.evaluate(
    (on) => localStorage.setItem('theorem.studio.settings', JSON.stringify({ state: { on }, version: 0 })),
    on,
  )
const ALL = { graph: true, pages: true, canvas: false, native: false }
const GRAPH = `${ORIGIN}/spaces?mediaGraph=${encodeURIComponent(saved.nodeId)}`

const panel = page.locator('[data-slot=interface-panel]')
const region = panel.locator('[data-slot=studio-region]').first()
const tool = (name) => panel.getByRole('button', { name, exact: true })
const field = (name, within = region) => within.getByRole('textbox', { name, exact: true })
async function set(name, value, within = region) {
  const box = field(name, within)
  await box.fill(String(value))
  await box.press('Enter')
}
const answer = (within = region) => within.locator('output').first()
const said = async (within = region) => (await answer(within).innerText()).replace(/\s+/g, ' ').trim()
async function run(within = region) {
  const before = starts.length
  await within.getByRole('button', { name: 'Run', exact: true }).click()
  await within.getByRole('button', { name: 'Run', exact: true }).waitFor({ timeout: 40_000 })
  return starts.length - before
}
const operate = (args) =>
  page.evaluate(async (args) => {
    const { answerAppRequest } = await import('/src/lib/blocks/app-operations.ts')
    return answerAppRequest({ runId: 'e2e', requestRef: crypto.randomUUID(), operation: 'app.control', args, expectedRevision: 0 })
  }, args)
const views = () =>
  page.evaluate(async () => (await import('/src/lib/blocks/running-apps.ts')).runningApps())

// S01: with every part off, the graph is as it was.
await page.goto(GRAPH)
await page.locator('.react-flow__node').first().waitFor()
check('S01 no Interface tab while the setting is off', (await page.getByRole('tab', { name: 'Interface' }).count()) === 0)
await settings(ALL)
await page.reload()
await page.locator('.react-flow__node').first().waitFor()
await page.getByRole('tab', { name: 'Interface' }).click()
await tool('Make interface').or(page.getByRole('button', { name: 'Make interface' })).click()
await region.waitFor()
// The canvas is marked, so a remount would lose the mark.
await page.locator('.react-flow').first().evaluate((flow) => (flow.dataset.mark = 'here'))
const marked = () => page.locator('.react-flow[data-mark=here]').count()

if (part('run')) {
  await set('Value', 40)
  await set('Increment', 2)
  check('nothing ran while values were set', starts.length === 0)
  check('S04 one press is one run', (await run()) === 1)
  check('40 + 2 answers 42, from the engine', (await said()) === '42', await said())
  check('the run is the engine’s, for this node', starts[0]?.options?.tweaks?.quick?.increment === 2 && starts[0]?.node_id === saved.nodeId)
  await set('Increment', 3)
  check('S10 an earlier answer says it is from earlier values', (await said()).includes('From earlier values'), await said())
  await run()
  check('3 answers 43', (await said()) === '43', await said())
  check('each press had an invocation of its own', new Set(starts.map(({ options }) => options.invocation_id)).size === starts.length)
  await shot(page, 'studio-1-run')

  // A visual edit starts nothing and leaves the graph and the answer alone.
  const before = starts.length
  await tool('Design').click()
  await panel.getByRole('list', { name: 'Layers' }).getByRole('button', { name: 'Increment Words' }).click()
  const words = panel.getByRole('textbox', { name: 'Words' })
  await words.fill('Step size')
  await words.blur()
  await shot(page, 'studio-2-design')
  await tool('Use').click()
  check('S02 the label changed and the answer stayed', (await field('Step size').count()) === 1 && (await said()) === '43')
  check('S02 a visual edit starts no run', starts.length === before)
  check('S02 the canvas is the same mount', (await marked()) === 1)
  await tool('Undo').click()
  check('S03 one undo takes the label back', (await field('Increment').count()) === 1)
  await tool('Redo').click()
  // The same operation, asked for by Theo's own route, on the exact view.
  const [view] = await views()
  await operate({ action: 'set', viewId: view.viewId, name: 'increment', value: 5 })
  const pressed = await operate({ action: 'invoke', viewId: view.viewId, name: 'run' })
  check('S04 Theo sets and runs the same control by its id, whatever its label', pressed.outcome === 'applied' && (await said()) === '45', JSON.stringify(pressed).slice(0, 200))
  const refused = await operate({ action: 'set', viewId: view.viewId, name: 'increment', value: 500 })
  check('a value outside the range is refused in words', refused.outcome === 'rejected' && refused.reason.includes('largest'), refused.reason)
  const stored = await at.tool('programmable_graph', { action: 'load', node_id: saved.nodeId })
  check('the saved program is the one it was', stored.content_id === saved.contentId)
}

if (part('point')) {
  const composer = page.locator('.theorem-composer .ProseMirror')
  const chips = () =>
    page.locator('.theorem-composer [data-pick]').evaluateAll((all) => [...new Map(all.map((one) => [one.dataset.pick, `${one.dataset.number} ${one.dataset.label}`])).values()])
  const context = () => page.getByRole('list', { name: 'Context' }).getByRole('listitem').allInnerTexts()
  const before = starts.length
  await tool('Point').click()
  const box = await region.locator('[data-studio-control=increment]').boundingBox()
  await page.mouse.click(box.x + 20, box.y + box.height / 2)
  // The Run button is picked, never pressed.
  const button = await region.locator('[data-studio-control=run]').boundingBox()
  await page.mouse.click(button.x + 30, button.y + 10)
  // An area, by dragging.
  await page.mouse.move(box.x + 5, box.y - 20)
  await page.mouse.down()
  await page.mouse.move(box.x + 160, box.y + 30, { steps: 5 })
  await page.mouse.up()
  // And one from the keyboard's list.
  const listed = panel.getByRole('list', { name: 'Point at' }).getByRole('button', { name: 'Value', exact: true })
  await listed.focus()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  const made = await chips()
  check('S18 four picks are numbered chips in order', made.length === 4 && made[1] === '2 Run' && made[2] === '3 Area' && made[3] === '4 Value', JSON.stringify(made))
  check('S18 pointing pressed nothing', starts.length === before)
  check('S18 the message carries them in the same order', JSON.stringify((await context()).map((one) => one.trim())) === JSON.stringify(made), JSON.stringify(await context()))
  await shot(page, 'studio-3-point')
  await page.keyboard.press('Escape')
  check('Escape ends pointing and returns to its button', await tool('Point').evaluate((one) => one === document.activeElement))
  await composer.click()
  await page.keyboard.press('Meta+ArrowDown')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(200)
  check('S18 deleting a chip drops its pick', (await context()).length === 3, JSON.stringify(await context()))
  await page.keyboard.press('Meta+z')
  await page.waitForTimeout(200)
  check('S18 undo brings the same pick back', (await context()).length === 4, JSON.stringify(await context()))
  await page.keyboard.type(' [1] :pick[Increment]{name=pick-000000000000} ')
  await page.waitForTimeout(200)
  check('S18 typed marker text points at nothing', (await context()).length === 4)

  // What the engine is sent. This stack has no chat model, so the engine keeps the
  // turn, references checked, and says its run did not start.
  const answered = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/messages'))
  await page.locator('[data-slot=aui_composer-shell]').getByRole('button', { name: /^send/i }).first().click()
  const response = await answered
  const sent = JSON.parse(await page.evaluate(() => window.__sentMessage.body))
  const find = (value) =>
    Array.isArray(value?.contextReferences)
      ? value.contextReferences
      : Object.values(value ?? {}).filter((one) => one && typeof one === 'object').map(find).find(Boolean)
  const references = (find(sent) ?? []).filter(({ excerpt }) => excerpt?.startsWith('{"pick"'))
  const picks = references.map(({ excerpt }) => JSON.parse(excerpt))
  check(
    'S18 the turn carries each pick once, in order, with its own target',
    JSON.stringify(picks.map(({ number, label, place }) => [number, label, place.kind])) ===
      '[[1,"Increment","control"],[2,"Run","control"],[3,"Area","area"],[4,"Value","control"]]',
    JSON.stringify(picks.map(({ number, label, place }) => [number, label, place.kind])),
  )
  check('S16 at the definition that was on screen', references.length === 4 && references.every(({ location }) => location.revision === saved.contentId && location.resource.objectId === saved.nodeId))
  const problem = await response.json()
  check('the engine admits the references', references.length === 4 && problem.code === 'chat_run_start_pending' && problem.detail.includes('credential'), `${response.status()} ${problem.code} ${problem.detail}`)
  // The same turn for a graph that is not the one saved: refused, and nothing recorded.
  const stale = await page.evaluate(async (saved) => {
    const { url, headers, body } = window.__sentMessage
    const answer = await fetch(url, {
      method: 'POST',
      headers: { ...Object.fromEntries(headers), 'idempotency-key': crypto.randomUUID() },
      body: body.replaceAll(saved, `${saved.slice(0, -4)}${saved.endsWith('0000') ? '1111' : '0000'}`),
    })
    return { status: answer.status, code: (await answer.json()).code }
  }, saved.contentId)
  check('S16 a turn about a graph that has moved on is refused', stale.status === 412 && stale.code === 'context_revision_mismatch', JSON.stringify(stale))
}

if (part('compare')) {
  const [view] = await views()
  await page.locator('.theorem-composer .ProseMirror').click()
  await tool('Point').click()
  await panel.getByRole('list', { name: 'Point at' }).getByRole('button').nth(1).click()
  await page.keyboard.press('Escape')
  const seen = await operate({ action: 'studio.inspect', viewId: view.viewId })
  const label = seen.result.studio.layers.find(({ id }) => id === 'value-label')
  check('Theo reads the layers it may change', label?.may.includes('fontSize'), JSON.stringify(seen).slice(0, 200))
  const pickId = await page.evaluate(async () => (await import('/src/lib/studio/picks.ts')).usePicks.getState().named.at(-1))
  const propose = (name, changes) => operate({ action: 'studio.propose', viewId: view.viewId, name, picks: [pickId], changes })
  const outside = await propose('Too far', [{ layer: 'interface', set: { gap: 40 } }])
  check('S19 a change outside the pick is refused', outside.outcome === 'rejected' && outside.reason.includes('not in what was picked'), outside.reason)
  const before = starts.length
  const a = await propose('Quiet', [{ layer: 'value-label', set: { fontSize: 12, fontWeight: 400 } }])
  const b = await propose('Bold', [{ layer: 'value-label', set: { fontSize: 18, content: 'Starting value' } }])
  check('S20 two versions stand beside the original', a.outcome === 'applied' && b.outcome === 'applied', JSON.stringify([a, b]).slice(0, 300))
  const review = page.getByRole('region', { name: 'Compare versions' })
  await review.getByRole('radio', { name: 'Original' }).click()
  check('S20 the original is still what it was', (await field('Value').count()) === 1)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  check('S20 the arrow keys walk the versions', (await field('Starting value').count()) === 1)
  await shot(page, 'studio-4-compare')
  await review.getByText('What changes').click()
  await review.getByRole('checkbox', { name: /Type from Quiet/ }).click()
  await review.getByRole('checkbox', { name: /Type from Bold/ }).click()
  check('S20 two that disagree are named, and cannot be used', (await review.getByRole('alert').innerText()).includes('differently') && (await review.getByRole('button', { name: 'Use this mix' }).isDisabled()))
  await review.getByRole('checkbox', { name: /Type from Bold/ }).click()
  await review.getByRole('checkbox', { name: /Wording from Bold/ }).click()
  await shot(page, 'studio-5-mix')
  await review.getByRole('button', { name: 'Use this mix' }).click()
  const size = () => region.locator('[data-studio-layer=value-label]').evaluate((one) => getComputedStyle(one).fontSize)
  check('S20 the wording of one with the type of the other', (await field('Starting value').count()) === 1 && (await size()) === '12px', await size())
  check('S20 comparing and choosing ran nothing', starts.length === before)
  await tool('Restore').click()
  check('S20 restore puts the original back', (await field('Value').count()) === 1 && (await size()) === '13px', await size())
  check('the canvas is still the same mount', (await marked()) === 1)
}

/** Saves the interface and puts it on a new page, opened. */
const placed = page.locator('[data-slot=studio-region]:visible').first()
async function place() {
  await tool('Save').click()
  await panel.getByRole('button', { name: 'Add to page' }).waitFor({ timeout: 30_000 })
  await panel.getByRole('button', { name: 'Add to page' }).click()
  const opened = panel.getByRole('button', { name: 'Open page' })
  const refused = panel.getByRole('alert')
  await opened.or(refused).first().waitFor({ timeout: 30_000 })
  if (await refused.count()) {
    check('S08 it is placed on a page', false, await refused.first().innerText())
    return false
  }
  await opened.click()
  // The panel stays drawn until the page is, so what is typed next goes to the page's own.
  await page.waitForURL(/\/pages\//)
  await placed.getByRole('button', { name: 'Run', exact: true }).waitFor({ timeout: 40_000 })
  await panel.waitFor({ state: 'hidden' })
  return true
}

if (part('page')) {
  if (await place()) {
    const compute = async () => {
      await set('Value', 40, placed)
      await set('Increment', 2, placed)
      const started = await run(placed)
      return started === 1 ? said(placed) : `${started} runs`
    }
    await placed.evaluate((one) => (one.dataset.mark = 'placed'))
    const first = await compute()
    check('S08 the same interface runs on a page', first === '42', first)
    check('S08 nothing on the page was drawn again by it', (await page.locator('[data-mark=placed]').count()) === 1)
    await shot(page, 'studio-6-page')

    // Its result, handed to a module beside it.
    const listed = await (await at.send('/api/pages/v1/pages')).json().catch(() => undefined)
    const path = pagePath ?? listed?.pages?.[0]?.path
    const now = await (await at.send(`/api/pages/v1/page?path=${encodeURIComponent(path)}`)).json()
    const source = now.page.layout.content[0].props
    check('S08 the page names one saved version, and holds none of its design', /^sha256:/.test(source.revision) && !JSON.stringify(now.page).includes('"plan"'))
    const joined = await at.post('/api/pages/v1/patch', {
      path,
      expectedRevision: now.revision,
      ops: [
        {
          op: 'insert',
          index: 1,
          component: { type: 'theorem.value', props: { id: 'theorem.value-e2e', v: 1, title: 'Answer', bind: { value: { from: source.id, port: 'result' } } } },
        },
      ],
    })
    check('S08 a second module is joined to its result', joined.status === 200, JSON.stringify(joined.value).slice(0, 200))
    const lost = await at.post('/api/pages/v1/patch', { path, expectedRevision: now.revision, ops: [{ op: 'remove', componentId: source.id }] })
    check('S08 a writer who had the page before that is refused', lost.status === 409, `${lost.status} ${lost.value.code}`)
    await page.reload()
    await placed.getByRole('button', { name: 'Run', exact: true }).waitFor({ timeout: 40_000 })
    const beside = page.getByRole('region', { name: 'Answer', exact: true })
    await beside.waitFor()
    check('S08 opening the page again runs nothing', (await said(placed)) === 'Not run yet')
    const again = await compute()
    await page.waitForTimeout(300)
    check('S08 after a reload its answer reaches the module beside it', again === '42' && /\b42\b/.test(await beside.innerText()), `${again} | ${(await beside.innerText()).replace(/\s+/g, ' ')}`)
    await shot(page, 'studio-7-joined')

    await page.getByRole('button', { name: 'History', exact: true }).click()
    await page.getByRole('list', { name: 'Versions' }).getByRole('listitem').nth(1).getByRole('button').first().click()
    await page.getByRole('button', { name: 'Restore this version' }).click()
    await beside.waitFor({ state: 'detached' })
    const back = await (await at.send(`/api/pages/v1/page?path=${encodeURIComponent(path)}`)).json()
    // A page's revision is its content's hash, so the history is what says one was added.
    const kept = await (await at.send(`/api/pages/v1/history?path=${encodeURIComponent(path)}`)).json()
    check('S08 the earlier page is back, as a new version', back.page.layout.content.length === 1 && back.page.layout.content[0].props.revision === source.revision && kept.revisions.length === 3, `${kept.revisions?.length} versions`)
    await placed.getByRole('button', { name: 'Run', exact: true }).waitFor()
    const restored = await compute()
    check('S08 and its interface still runs', restored === '42', restored)
  }
}

if (part('wide')) {
  if (await place()) {
    const at = page.url()
    for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height })
      await page.goto(at)
      await placed.getByRole('button', { name: 'Run', exact: true }).waitFor({ timeout: 40_000 })
      const seen = await placed.evaluate((region) => {
        const box = region.getBoundingClientRect()
        const inside = [...region.querySelectorAll('[data-studio-layer]')].map((one) => one.getBoundingClientRect())
        return {
          out: inside.filter((one) => one.left < box.left - 1 || one.right > box.right + 1).length,
          off: box.left < -1 || box.right > window.innerWidth + 1,
          sideways: document.scrollingElement.scrollWidth - window.innerWidth,
        }
      })
      check(`S13 at ${width} everything is inside its panel and the page`, seen.out === 0 && !seen.off && seen.sideways <= 0, JSON.stringify(seen))
      await shot(page, `studio-8-${width}`)
    }
    // From the first field to the answer without a pointer.
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim())
    await field('Value', placed).focus()
    await page.keyboard.press('Meta+a')
    await page.keyboard.type('40')
    const walked = []
    for (let i = 0; i < 8 && walked.at(-1) !== 'Run'; i++) {
      await page.keyboard.press('Tab')
      walked.push(await focused())
      if (await field('Increment', placed).evaluate((one) => one === document.activeElement)) {
        await page.keyboard.press('Meta+a')
        await page.keyboard.type('2')
      }
    }
    const before = starts.length
    await page.keyboard.press('Enter')
    await placed.locator('output').filter({ hasText: '42' }).waitFor({ timeout: 40_000 }).catch(() => {})
    check('S13 the keyboard alone sets, runs and keeps its place', (await said(placed)) === '42' && starts.length === before + 1 && (await focused()) === 'Run', `${walked.join(' > ')} | ${await said(placed)} | ${await focused()}`)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const moving = await placed.evaluate((region) => region.getAnimations({ subtree: true }).filter((one) => one.playState === 'running').length)
    check('S13 nothing in it moves when motion is reduced', moving === 0, String(moving))
  }
}

check('no editor file is fetched while the design canvas is off', editorAssets.length === 0, editorAssets.join(' '))
await finish()
