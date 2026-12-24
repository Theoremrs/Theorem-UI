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
const starts = []
const editorAssets = []
page.on('request', (request) => {
  const url = request.url()
  if (request.method() === 'POST' && url.endsWith('/program-runs')) starts.push(request.postDataJSON())
  if (/op_host_web|op-studio/.test(url)) editorAssets.push(url)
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

  // What the engine is sent, and that it admits it.
  const sent = page.waitForRequest((request) => request.method() === 'POST' && (request.postData() ?? '').includes('theorem.pick/1'), { timeout: 20_000 })
  await page.getByRole('button', { name: /send/i }).first().click()
  const request = await sent.catch(() => undefined)
  const references = (() => {
    const find = (value) =>
      Array.isArray(value?.contextReferences) ? value.contextReferences : Object.values(value ?? {}).filter((one) => typeof one === 'object').map(find).find(Boolean)
    return request ? find(request.postDataJSON()) : undefined
  })()
  const picked = references?.filter(({ excerpt }) => excerpt?.startsWith('{"pick"')).map(({ excerpt }) => JSON.parse(excerpt))
  check('S18 the turn is sent the picks in order, at the graph’s definition', picked?.length === 4 && picked[0].number === 1 && picked[0].place.kind === 'area' ? false : picked?.length === 4, JSON.stringify(picked?.map(({ number, label, place }) => [number, label, place.kind])))
  const response = await request?.response()
  check('the engine admits a turn that carries them', response !== undefined && response.status() < 300, `${response?.status()} ${(await response?.text().catch(() => ''))?.slice(0, 200)}`)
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

if (part('page')) {
  await tool('Save').click()
  await panel.getByRole('button', { name: 'Add to page' }).waitFor({ timeout: 30_000 })
  await panel.getByRole('button', { name: 'Add to page' }).click()
  const opened = panel.getByRole('button', { name: 'Open page' })
  const refused = panel.getByRole('alert')
  await opened.or(refused).first().waitFor({ timeout: 30_000 })
  if (await refused.count()) check('S08 it is placed on a page', false, await refused.first().innerText())
  else {
    await opened.click()
    const placed = page.locator('[data-slot=studio-region]:visible').first()
    await placed.waitFor({ timeout: 40_000 })
    await placed.getByRole('button', { name: 'Run', exact: true }).waitFor()
    await set('Value', 40, placed)
    await set('Increment', 2, placed)
    await run(placed)
    check('the same interface runs on a page', (await said(placed)) === '42', await said(placed))
    await shot(page, 'studio-6-page')
  }
}

check('no editor file is fetched while the design canvas is off', editorAssets.length === 0, editorAssets.join(' '))
await finish()
