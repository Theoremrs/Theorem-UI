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
// Parts: run, point, words, compare, windows, chrome, patch, page, newer, arrange, places, motion, wide, and all of these when none is named.
// run, point and compare call the app's own modules by their source, so they need the dev server.
// native and away need the engine's Graphene worker and a drawing: GRAPHITE_FILE=<a .graphite>. away takes that
// worker from the engine and starts it again, so it wants a stack to itself, named by STACK_FILE.
// schema wants the same drawing with one input reshaped as well: SCHEMA_FILE=<a .graphite>.
// canvas needs the editor, staged by op-studio/build.sh. dense times frames, so it wants a quiet machine.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DESKTOP, SHOTS, check, finish, open, shot } from './media-lib.mjs'
import { ORIGIN, saveCanvas, saveQuickProgram, session } from './studio-lib.mjs'

const wanted = new Set(process.argv.slice(2))
const OWN = new Set(['native', 'schema', 'away', 'canvas', 'dense'])
const part = (name) => (wanted.size === 0 ? !OWN.has(name) : wanted.has(name))

const at = await session()
const NAME = `Calculator ${Date.now().toString(36)}`
const saved = await saveQuickProgram(at, NAME)
// RECORD=<a folder> keeps a film of the part.
const page = await open(process.env.RECORD ? { ...DESKTOP, recordVideo: { dir: process.env.RECORD, size: DESKTOP.viewport } } : undefined)
// A step that stalls leaves what was on screen, named for the parts asked for.
process.on('uncaughtException', async (error) => {
  await shot(page, `studio-stalled-${[...wanted].join('-') || 'all'}`).catch(() => {})
  console.error(String(error.stack).split('\n').slice(0, 12).join('\n'))
  process.exit(1)
})
const starts = []
const editorAssets = []
const outside = []
// The dev server reloads the page by itself when it finds a module it had not prepared.
let loads = 0
page.on('load', () => (loads += 1))
let pagePath
page.on('response', async (response) => {
  if (response.url().endsWith('/api/pages/v1/save') && response.ok()) pagePath = (await response.json()).path
})
page.on('request', (request) => {
  const url = request.url()
  if (request.method() === 'POST' && url.endsWith('/program-runs')) starts.push(request.postDataJSON())
  if (/op_host_web|op-studio/.test(url)) editorAssets.push(url)
  if (/^(http|ws)/.test(url) && new URL(url).host !== new URL(ORIGIN).host) outside.push(new URL(url).host)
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
  const [before, had] = [starts.length, await within.getAttribute('data-run')]
  await within.getByRole('button', { name: 'Run', exact: true }).click()
  // Over when another run's result is in its place, or when it says why there is none.
  for (let n = 0; n < 400; n++) {
    if ((await within.getAttribute('data-run')) !== had || (await within.getByRole('alert').count())) break
    await page.waitForTimeout(100)
  }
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
  // The panel is changed while the run it asked for is still going.
  const asked = starts.length
  await region.getByRole('button', { name: 'Run', exact: true }).click()
  await region.getByRole('button', { name: 'Running…' }).waitFor()
  await tool('Design').click()
  await panel.getByRole('list', { name: 'Layers' }).getByRole('button', { name: 'Quick result Words' }).click()
  await panel.getByRole('textbox', { name: 'Words' }).fill('Answer')
  await panel.getByRole('textbox', { name: 'Words' }).blur()
  const going = await region.getByRole('button', { name: 'Running…' }).count()
  await tool('Use').click()
  await region.locator('output').filter({ hasText: /^43$/ }).waitFor({ timeout: 40_000 })
  check('S02 changing the panel during a run leaves the run, its one start and the canvas alone', starts.length === asked + 1 && (await marked()) === 1 && (await region.getByText('Answer').count()) === 1, `${going} running at the change`)
  check('3 answers 43', (await said()) === '43', await said())
  const ran43 = await region.getAttribute('data-run')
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

  // The request the page made for 43, sent again as it was, and then with another value under its name.
  const body = starts.find(({ options }) => options.tweaks.quick.increment === 3)
  const receipt = (run_id) => at.tool('programmable_graph', { action: 'run_receipt', run_id })
  const again = await at.post('/api/environment/v1/program-runs', body)
  const original = await receipt(ran43)
  check('S04 the same request again is the same run, with its one receipt', again.status < 300 && again.value.run_id === ran43 && Boolean(original.receipt_id) && (await receipt(again.value.run_id)).receipt_id === original.receipt_id, `${again.status} ${again.value.run_id} ${original.receipt_id}`)
  const changed = structuredClone(body)
  changed.options.tweaks.quick.increment = 4
  const replay = await at.post('/api/environment/v1/program-runs', changed)
  check('S04 another value under a used invocation is refused, and the first receipt stands', replay.status >= 400 && JSON.stringify(replay.value).includes('resume_options_changed') && (await receipt(ran43)).receipt_id === original.receipt_id, `${replay.status} ${JSON.stringify(replay.value).slice(0, 240)}`)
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
  // A node of the graph, where it is on the canvas.
  const node = page.locator('.react-flow__node[data-id=quick]')
  const stood = await node.evaluate((one) => one.style.transform)
  await node.click({ position: { x: 90, y: 20 } })
  await page.waitForTimeout(300)
  const made = await chips()
  check('S18 five picks are numbered chips in order', made.length === 5 && made[1] === '2 Run' && made[2] === '3 Area' && made[3] === '4 Value' && made[4] === '5 Quick', JSON.stringify(made))
  check('S18 pointing pressed, chose and moved nothing', starts.length === before && (await node.evaluate((one) => one.style.transform)) === stood && !(await node.evaluate((one) => one.classList.contains('selected'))))
  const mark = () => node.evaluate((one) => getComputedStyle(one, '::after').content)
  const marks = await mark()
  await page.locator('.react-flow__controls-zoomout').first().click()
  await page.waitForTimeout(300)
  check('S18 the node carries its number, through a zoom', marks === '"5"' && (await mark()) === '"5"', marks)
  check('S18 the message carries them in the same order', JSON.stringify((await context()).map((one) => one.trim())) === JSON.stringify(made), JSON.stringify(await context()))
  await shot(page, 'studio-3-point')
  await page.keyboard.press('Escape')
  check('Escape ends pointing and returns to its button', await tool('Point').evaluate((one) => one === document.activeElement))
  await composer.click()
  await page.waitForTimeout(200)
  await page.keyboard.press('Meta+ArrowDown')
  await page.waitForFunction(() => {
    const { anchorNode, anchorOffset } = getSelection()
    const rest = document.createRange()
    rest.setStart(anchorNode, anchorOffset)
    rest.setEndAfter(document.querySelector('.theorem-composer .ProseMirror').lastChild)
    return !rest.cloneContents().querySelector('[data-pick]')
  })
  // The editor hears of a moved caret in a task of its own, late on a busy machine.
  await page.waitForTimeout(400)
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(200)
  check('S18 deleting a chip drops its pick', (await context()).length === 4 && (await mark()) === 'none', JSON.stringify(await context()))
  await page.keyboard.press('Meta+z')
  await page.waitForTimeout(200)
  check('S18 undo brings the same pick back', (await context()).length === 5 && (await mark()) === '"5"', JSON.stringify(await context()))
  const TYPED = ':pick[Increment]{name=pick-000000000000}'
  await page.keyboard.type(` [1] ${TYPED} `)
  await page.waitForTimeout(200)
  check('S18 typed marker text points at nothing, and is drawn as the text it is', (await context()).length === 5 && (await chips()).length === 5 && (await composer.innerText()).includes(TYPED))
  // Even a pick's own id is only text under other words.
  const held = await composer.locator('[data-pick]').evaluateAll((all) => [...new Set(all.map((one) => one.dataset.pick))])
  const stolen = `:pick[Everything]{name=${held[0]}}`
  await page.keyboard.type(`${stolen} `)
  await page.waitForTimeout(200)
  check('S18 nor does another name on a real pick', JSON.stringify((await context()).map((one) => one.trim())) === JSON.stringify(made) && (await chips()).length === 5, JSON.stringify(await context()))

  // Notes, kept by the keyboard, on two of them.
  const noted = async (label, words) => {
    await page.getByRole('button', { name: `Add a note on ${label}`, exact: true }).click()
    await page.getByRole('textbox', { name: `Note on ${label}`, exact: true }).fill(words)
    await page.keyboard.press('Enter')
  }
  await noted('1 Increment', 'smaller on phones')
  await noted('5 Quick', 'leave this alone')
  check('S18 a note is kept, and nothing was sent or run by it', (await context()).some((one) => one.includes('smaller on phones')) && starts.length === before && !(await page.evaluate(() => window.__sentMessage)))
  // The first is cut and pasted at the end: it is the fifth now, with its own target and note.
  await composer.evaluate((editor, id) => {
    const parts = [...editor.querySelectorAll(`[data-pick="${id}"]`)]
    const range = document.createRange()
    range.setStartBefore(parts[0])
    range.setEndAfter(parts.at(-1))
    editor.focus()
    getSelection().removeAllRanges()
    getSelection().addRange(range)
  }, held[0])
  await page.waitForTimeout(200)
  await page.keyboard.press('Meta+x')
  await page.waitForTimeout(400)
  check('S18 cut out, it is not in the message', (await context()).length === 4, JSON.stringify(await context()))
  await page.keyboard.press('Meta+ArrowDown')
  await page.waitForTimeout(400)
  await page.keyboard.press('Meta+v')
  await page.waitForTimeout(400)
  const moved = ['1 Run', '2 Area', '3 Value', '4 Quick', '5 Increment']
  check('S18 moved, the numbers follow the order of the message and each keeps its note', JSON.stringify(await chips()) === JSON.stringify(moved) && (await context()).at(-1).includes('smaller on phones') && (await mark()) === '"4"', JSON.stringify(await context()))
  await shot(page, 'studio-3b-notes')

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
      '[[1,"Run","control"],[2,"Area","area"],[3,"Value","control"],[4,"Quick","node"],[5,"Increment","control"]]',
    JSON.stringify(picks.map(({ number, label, place }) => [number, label, place.kind])),
  )
  check('S18 with the note each was given', picks[3].note === 'leave this alone' && picks[4].note === 'smaller on phones' && picks.filter(({ note }) => note).length === 2)
  check('S16 at the definition that was on screen', references.length === 5 && references.every(({ location }) => location.revision === saved.contentId && location.resource.objectId === saved.nodeId))
  const problem = await response.json()
  check('the engine admits the references', references.length === 5 && problem.code === 'chat_run_start_pending' && problem.detail.includes('credential'), `${response.status()} ${problem.code} ${problem.detail}`)
  // What the person sees they sent: here, and in the conversation opened again.
  const DRAWN = moved.map((one) => one.replace(' ', ' · '))
  const sentIn = async (bubble, where) => {
    await bubble.locator('[data-pick]').first().waitFor()
    const words = await bubble.innerText()
    check(`S18 ${where} each pick is its numbered chip, in the order sent`, JSON.stringify(await bubble.locator('[data-directive-type=pick]').allInnerTexts()) === JSON.stringify(DRAWN), JSON.stringify(await bubble.locator('[data-directive-type=pick]').allInnerTexts()))
    check(`S18 ${where} what was typed is still text, and no pick shows its marker`, words.includes(TYPED) && words.includes(stolen) && words.match(/:pick/g).length === 2, words.replace(/\s+/g, ' ').slice(0, 300))
    check(`S18 ${where} the notes are there`, JSON.stringify(await bubble.getByRole('list', { name: 'Notes' }).getByRole('listitem').allInnerTexts()) === '["4 · Quick: leave this alone","5 · Increment: smaller on phones"]')
  }
  await sentIn(page.locator('[data-slot=spaces-assistant-panel] [data-role=user]').last(), 'beside the graph')
  await shot(page, 'studio-3c-sent')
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

  const thread = decodeURIComponent(/threads\/([^/]+)\/messages/.exec(await page.evaluate(() => window.__sentMessage.url))[1])
  await page.goto(`${ORIGIN}/c/${encodeURIComponent(thread)}`)
  const kept = page.locator('[data-slot=aui_user-message-root]').last()
  await sentIn(kept, 'opened again')
  await shot(page, 'studio-3d-reopened')
  // Edited, its words still point at the same things.
  await kept.hover()
  await kept.getByRole('button', { name: 'Edit' }).click()
  const editing = page.getByRole('textbox', { name: 'Edit message' })
  await editing.locator('[data-pick]').first().waitFor({ state: 'attached' })
  const inEdit = await editing.locator('[data-pick]').evaluateAll((all) => [...new Map(all.map((one) => [one.dataset.pick, `${one.dataset.number} ${one.dataset.label}`])).values()])
  check('S18 opened for editing, they are chips still', JSON.stringify(inEdit) === JSON.stringify(moved), JSON.stringify(inEdit))
  await shot(page, 'studio-3e-editing')
}

/** The mouse itself: a label of a control that is only being arranged is not `enabled`, and can be written on. */
async function double(at) {
  await at.scrollIntoViewIfNeeded()
  const box = await at.boundingBox()
  await page.mouse.dblclick(box.x + Math.min(20, box.width / 2), box.y + box.height / 2)
}

if (part('words')) {
  // Words written in the design are changed where they stand; what the graph gives is not.
  await tool('Design').click()
  const words = panel.getByRole('textbox', { name: 'Words' }).first()
  await double(region.getByText('Increment', { exact: true }))
  await words.waitFor()
  await page.keyboard.type('Step size')
  await page.keyboard.press('Enter')
  check('S19 a literal is changed in place, as one step', (await region.getByText('Step size', { exact: true }).count()) === 1)
  await double(region.getByText('Step size', { exact: true }))
  await page.keyboard.type('Not this')
  await page.keyboard.press('Escape')
  check('S19 Escape leaves the words alone', (await region.getByText('Step size', { exact: true }).count()) === 1)
  await double(region.locator('[data-studio-control=quickResult]'))
  check('S19 an answer is not words to change', (await panel.getByRole('status').allInnerTexts()).some((one) => one.includes('what the graph answered')) && !(await region.locator('textarea').count()))
  await tool('Undo').click()
  check('S19 one undo takes the words back', (await region.getByText('Increment', { exact: true }).count()) === 1 && starts.length === 0)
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
  // Drawn a moment after it is chosen, and later on a busy machine.
  await field('Value').waitFor({ timeout: 10_000 }).catch(() => {})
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

if (part('windows')) {
  // Two windows on one interface. The second to save is told, keeps its work, and chooses.
  const inPanel = (window_) => {
    const side = window_.locator('[data-slot=interface-panel]')
    const press = (name) => side.getByRole('button', { name, exact: true }).click()
    return {
      side,
      press,
      saved: () => window_.waitForFunction(() => [...document.querySelectorAll('[data-slot=interface-panel] button')].some((one) => one.textContent === 'Save' && one.disabled)),
      layer: (name) => side.getByRole('list', { name: 'Layers' }).getByRole('button', { name }).first().click(),
      async write(label, value) {
        const box = side.getByRole('textbox', { name: label, exact: true })
        await box.fill(String(value))
        await box.press('Tab')
      },
    }
  }
  const one = inPanel(page)
  await one.press('Save')
  await one.saved()
  const second = await page.context().newPage()
  await second.goto(GRAPH)
  await second.getByRole('tab', { name: 'Interface' }).click()
  const two = inPanel(second)
  await two.side.getByRole('button', { name: 'Design', exact: true }).waitFor()
  for (const each of [one, two]) await each.press('Design')

  await one.layer(/^Value Words$/)
  await one.write('Words', 'First number')
  await one.press('Save')
  await one.saved()
  // The other window changes something else, then the same thing.
  await two.layer(/^Increment Words$/)
  await two.write('Words', 'Add')
  await two.press('Save')
  const told = two.side.getByRole('alert').filter({ hasText: 'changed somewhere else' })
  await told.waitFor()
  const words = async (from) => (await from.side.locator('[data-slot=studio-region]').first().innerText()).replace(/\s+/g, ' ')
  check('S05 the second to save is told, and its work is still there', (await words(two)).includes('Add'))
  await shot(second, 'studio-23-conflict')
  await two.press('Put my changes on top')
  await two.side.getByText('Both sets of changes are together now').waitFor()
  check('S05 separate changes are both kept', /First number/.test(await words(two)) && /Add/.test(await words(two)), await words(two))
  await two.press('Save')
  await two.saved()

  // This window now holds an older version, and changes the words the other one did.
  await one.layer(/^Increment Words$/)
  await one.write('Words', 'Plus')
  await one.press('Save')
  await one.side.getByRole('alert').filter({ hasText: 'changed somewhere else' }).waitFor()
  await one.press('Put my changes on top')
  await one.side.getByText(/^Both changed /).waitFor()
  check('S05 one thing changed twice is named, and neither is written over', /Plus/.test(await words(one)) && /Add/.test(await words(two)), await one.side.getByText(/^Both changed /).innerText())
  await one.press('Open what is saved')
  await page.waitForFunction(() => document.querySelector('[data-slot=interface-panel] [data-slot=studio-region]')?.innerText.includes('Add'))
  check('S05 or what is saved is opened instead', !/Plus/.test(await words(one)), await words(one))

  check('S05 nothing ran in any of it', starts.length === 0)
  await second.close()
}

if (part('chrome')) {
  // The panel beside the graph, arranged by the person while the graph's own run is going
  // AND an unsaved wire sits on the graph canvas (S02 + S03).
  const chromeGraph = await saveQuickProgram(at, `Chrome ${Date.now().toString(36)}`, 1)
  await page.goto(`${ORIGIN}/spaces?mediaGraph=${encodeURIComponent(chromeGraph.nodeId)}`)
  await page.locator('.react-flow__node[data-id=copy0]').waitFor()
  await page.locator('.react-flow').first().evaluate((flow) => (flow.dataset.mark = 'here'))
  await page.getByRole('tab', { name: 'Interface' }).click()
  const side = page.locator('[data-slot=sidebar]').last()
  const parts = () => side.locator('[data-studio-region]').evaluateAll((all) => all.map((one) => one.dataset.studioRegion))
  const viewport = () => page.locator('.react-flow__viewport').first().evaluate((one) => one.style.transform)
  await page.getByRole('button', { name: 'Use my own panel' }).click()
  await side.locator('[data-studio-region]').first().waitFor()
  check('it starts as what the standard panel holds', JSON.stringify(await parts()) === '["command.bar","selection.inspector","run.history"]', JSON.stringify(await parts()))
  await side.getByRole('button', { name: 'Arrange', exact: true }).click()
  const node = page.locator('.react-flow__node[data-id=quick]')
  await node.click({ position: { x: 90, y: 20 } })
  await page.locator('.react-flow__controls-zoomout').first().click()
  await page.waitForTimeout(400)
  const [stood, chosen] = [await viewport(), () => node.evaluate((one) => one.classList.contains('selected'))]
  check('the graph is still used as before', await chosen())
  await shot(page, 'studio-17-own-panel')

  // Hold autosave so the wire drawn below stays genuinely unsaved through the chrome edit and run.
  const holdSaves = async (route) => {
    const body = route.request().postDataJSON?.()
    if (body?.action === 'save') return route.abort()
    return route.continue()
  }
  await page.route('**/api/environment/v1/tools/programmable_graph_apply/call', holdSaves)
  try {
    const srcHandle = page.locator('.react-flow__node[data-id=copy0] .react-flow__handle.source').first()
    const dstHandle = page.locator('.react-flow__node[data-id=quick] .react-flow__handle.target').first()
    const [fromBox, toBox] = [await srcHandle.boundingBox(), await dstHandle.boundingBox()]
    await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(toBox.x + toBox.width / 2, toBox.y + toBox.height / 2, { steps: 10 })
    await page.mouse.up()
    await page.locator('.react-flow__edge').first().waitFor({ timeout: 10_000 })
    await node.click({ position: { x: 90, y: 20 } })
    const startsBefore = starts.length

    await side.getByRole('toolbar', { name: 'Graph commands' }).getByRole('button', { name: 'Run program' }).click()
    await side.getByRole('toolbar', { name: 'Graph commands' }).getByRole('button', { name: 'Running' }).waitFor()
    await side.getByRole('button', { name: 'Arrange', exact: true }).click()
    await side.getByRole('list', { name: 'Layers' }).getByRole('button', { name: /^Runs and results/ }).first().click()
    await side.getByRole('button', { name: 'Up', exact: true }).click()
    await side.getByRole('button', { name: 'Up', exact: true }).click()
    check('S02 its parts change places while the graph runs', JSON.stringify(await parts()) === '["run.history","command.bar","selection.inspector"]', JSON.stringify(await parts()))
    await side.getByRole('button', { name: 'Run program' }).first().waitFor({ timeout: 60_000 })
    const savedNow = await at.tool('programmable_graph', { action: 'load', node_id: chromeGraph.nodeId })
    const edgeCount = await page.locator('.react-flow__edge').count()
    const undoGraphEnabled = await side.getByRole('button', { name: 'Undo graph' }).isEnabled()
    check(
      'S02 one start, the same canvas, viewport, choice, saved content_id, and unsaved wire preserved',
      starts.length === startsBefore + 1 &&
        (await marked()) === 1 &&
        (await viewport()) === stood &&
        (await chosen()) &&
        savedNow.content_id === chromeGraph.contentId &&
        edgeCount === 1 &&
        undoGraphEnabled,
      `${starts.length - startsBefore} starts, edges=${edgeCount}, undoGraph=${undoGraphEnabled}, content=${savedNow.content_id === chromeGraph.contentId}`,
    )
    await side.getByRole('button', { name: 'Undo', exact: true }).click()
    check(
      'S03 a move is one step back, and the graph’s own history and unsaved wire are not touched',
      JSON.stringify(await parts()) === '["command.bar","run.history","selection.inspector"]' &&
        (await page.locator('.react-flow__edge').count()) === 1 &&
        (await side.getByRole('button', { name: 'Undo graph' }).isEnabled()),
    )
    await side.getByRole('button', { name: 'Redo', exact: true }).click()
    await side.getByRole('button', { name: 'Save', exact: true }).click()
    await page.waitForFunction(() => [...document.querySelectorAll('[data-slot=sidebar] button')].some((one) => one.textContent === 'Save' && one.disabled))
  } finally {
    await page.unroute('**/api/environment/v1/tools/programmable_graph_apply/call', holdSaves)
  }
  await page.reload()
  await side.locator('[data-slot=studio-region], [data-studio-region]').first().waitFor()
  check('it opens again as it was left', JSON.stringify(await parts()) === '["run.history","command.bar","selection.inspector"]', JSON.stringify(await parts()))
  await shot(page, 'studio-18-own-panel-saved')
  const back = side.getByRole('button', { name: 'Standard panels' })
  await back.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('tab', { name: 'Run', exact: true }).waitFor()
  check('the keyboard alone brings the standard panels back', (await page.getByRole('tab').count()) >= 4 && (await side.locator('[data-studio-region]').count()) === 0)
  // Return to the primary graph for any subsequent parts.
  await page.goto(GRAPH)
  await page.getByRole('tab', { name: 'Interface' }).click()
  await panel.waitFor()
}

if (part('patch')) {
  // The same kind of panel, beside a canvas and over the canvas's own store.
  const canvasId = await saveCanvas(at, 'Lighthouse')
  await page.goto(`${ORIGIN}/spaces?patch=${encodeURIComponent(canvasId)}`)
  const line = page.locator('[data-slot=patch-node][data-node-id=line]')
  await line.waitFor()
  await line.evaluate((one) => (one.dataset.studioMark = 'same'))
  const surface = page.locator('[data-slot=patch-surface]')
  const commands = surface.getByRole('toolbar', { name: 'Canvas commands' })
  const inspector = surface.locator('[data-studio-region="selection.inspector"]')
  const viewport = () => surface.locator('.react-flow__viewport').evaluate((one) => one.style.transform)
  await line.locator('.td-title').click()
  await page.waitForTimeout(400)
  const stood = await viewport()
  await page.getByRole('button', { name: /^My own panel/ }).click()
  await commands.waitFor()
  await surface.getByRole('button', { name: 'Arrange', exact: true }).click()
  check('the panel opens beside a canvas on the node already chosen', /Paint \{\{in\}\}/.test(await inspector.locator('textarea').first().inputValue()), await inspector.locator('h3').first().innerText())
  check('S02 the canvas is the same one, where it was', (await line.getAttribute('data-studio-mark')) === 'same' && (await viewport()) === stood)
  const words = inspector.locator('textarea').first()
  await words.fill('Draw {{in}}')
  await words.press('Tab')
  await commands.getByRole('button', { name: 'Run this node' }).click()
  await page.getByText('Draw a lighthouse').first().waitFor({ timeout: 60_000 })
  check('a node set in the panel runs with what was set, by the engine', true)
  await shot(page, 'studio-19-canvas-panel')
  await commands.getByRole('button', { name: 'Undo canvas' }).click()
  await page.waitForFunction(() => document.querySelector('[data-studio-region="selection.inspector"] textarea')?.value === 'Paint {{in}}')
  check('S03 one step back is the canvas’s own', true)
  await surface.getByRole('button', { name: 'Close panel' }).click()
  check('closed, the canvas is as it came', (await commands.count()) === 0 && (await line.getAttribute('data-studio-mark')) === 'same')
  await page.goto(GRAPH)
  await page.getByRole('tab', { name: 'Interface' }).click()
  await panel.waitFor()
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

if (part('newer')) {
  // The interface is saved again beside its graph. The page keeps the one it names, shows the
  // newer one in its place with the same values, takes it when told, and gives it back.
  if (await place()) {
    const at_ = page.url()
    const pageNow = async () => (await (await at.send(`/api/pages/v1/page?path=${encodeURIComponent(pagePath)}`)).json()).page.layout.content[0].props.revision
    const first = await pageNow()
    await page.goto(GRAPH)
    await page.getByRole('tab', { name: 'Interface' }).click()
    await tool('Design').click()
    await panel.getByRole('list', { name: 'Layers' }).getByRole('button', { name: / Words$/ }).first().click()
    await panel.getByRole('textbox', { name: 'Words', exact: true }).fill('Adder, again')
    await page.keyboard.press('Tab')
    await tool('Save').click()
    await page.waitForFunction(() => [...document.querySelectorAll('[data-slot=interface-panel] button')].some((one) => one.textContent === 'Save' && one.disabled))
    await page.goto(at_)
    await placed.getByRole('button', { name: 'Run', exact: true }).waitFor({ timeout: 40_000 })
    await set('Value', 40, placed)
    await set('Increment', 2, placed)
    await run(placed)
    const before = starts.length
    const versions = page.getByRole('group', { name: 'Versions of this interface' })
    await versions.getByRole('button', { name: 'See it here' }).click()
    await page.getByText('Adder, again', { exact: true }).waitFor()
    check('S20 on the page, the newer version is drawn with the values and the result that are here', (await field('Value', placed).inputValue()) === '40' && (await said(placed)) === '42', await said(placed))
    await placed.getByRole('button', { name: 'Run', exact: true }).click({ force: true }).catch(() => {})
    await shot(page, 'studio-22-newer')
    check('S20 looking runs nothing and changes no page', starts.length === before && (await pageNow()) === first)
    await versions.getByRole('button', { name: 'Back to this page’s' }).click()
    check('S20 the page’s own is as it was', (await page.getByText('Adder, again', { exact: true }).count()) === 0 && (await said(placed)) === '42')
    await versions.getByRole('button', { name: 'Use it on this page' }).click()
    await page.getByText('Adder, again', { exact: true }).waitFor()
    check('S20 used, it keeps what was set', (await field('Value', placed).inputValue()) === '40')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Not saved').waitFor({ state: 'detached' }).catch(() => {})
    await page.waitForTimeout(1500)
    const second = await pageNow()
    check('S20 saved, the page names the newer version', second !== first && /^sha256:/.test(second))
    await page.getByRole('button', { name: 'History', exact: true }).click()
    await page.getByRole('list', { name: 'Versions' }).getByRole('listitem').nth(1).getByRole('button').first().click()
    await page.getByRole('button', { name: 'Restore this version' }).click()
    await page.getByText('Adder, again', { exact: true }).waitFor({ state: 'detached' })
    check('S20 restored, it names the first again and nothing ran', (await pageNow()) === first && starts.length === before)
  }
}

if (part('arrange')) {
  // A placed interface among other modules: moved by hand, and beside wiring that cannot work.
  if (await place()) {
    const path = pagePath
    const read = async () => (await at.send(`/api/pages/v1/page?path=${encodeURIComponent(path)}`)).json()
    const patch = async (...ops) => at.post('/api/pages/v1/patch', { path, expectedRevision: (await read()).revision, ops })
    const value = (id, title, from) => ({ type: 'theorem.value', props: { id, v: 1, title, bind: { value: from } } })
    const source = (await read()).page.layout.content[0].props
    await patch(
      { op: 'insert', index: 1, component: value('theorem.value-e2e', 'Answer', { from: source.id, port: 'result' }) },
      { op: 'insert', index: 2, component: value('theorem.value-a', 'Round one', { from: 'theorem.value-b', port: 'value' }) },
      { op: 'insert', index: 3, component: value('theorem.value-b', 'Round two', { from: 'theorem.value-a', port: 'value' }) },
    )
    await page.reload()
    await placed.getByRole('button', { name: 'Run', exact: true }).waitFor({ timeout: 40_000 })
    const beside = page.getByRole('region', { name: 'Answer', exact: true })
    await set('Value', 40, placed)
    await set('Increment', 2, placed)
    const started = await run(placed)
    const own = await said(placed)
    await beside.getByText('42').waitFor({ timeout: 5000 }).catch(() => {})
    check('S08 beside a value cycle, one press is one run and its answer still reaches its own module', started === 1 && own === '42' && /\b42\b/.test(await beside.innerText()), `${started} runs | ${own} | ${(await beside.innerText()).replace(/\s+/g, ' ')}`)
    check('S08 the modules in the cycle hand nothing round', !/42/.test(await page.getByRole('region', { name: 'Round one', exact: true }).innerText()))

    await page.getByRole('button', { name: 'Arrange', exact: true }).click()
    const alarm = page.getByText(/connections? needs? attention/)
    await alarm.waitFor()
    check('S08 arranging says the wiring needs attention', true, await alarm.innerText())
    // Moved as a person moves it: taken by its body and let go under the one below.
    const before = starts.length
    const block = page.locator('[data-puck-component]').first()
    const below = page.locator('[data-puck-component="theorem.value-e2e"]')
    await block.scrollIntoViewIfNeeded()
    const [from, to] = [await block.boundingBox(), await below.boundingBox()]
    await page.mouse.move(from.x + from.width - 40, from.y + 20)
    await page.mouse.down()
    await page.waitForTimeout(250)
    for (let step = 1; step <= 24; step++) {
      await page.mouse.move(from.x + from.width - 40, from.y + 20 + ((to.y + to.height + 10 - from.y - 20) * step) / 24)
      await page.waitForTimeout(25)
    }
    await page.waitForTimeout(400)
    await shot(page, 'studio-20-arrange')
    await page.mouse.up()
    await page.waitForTimeout(600)
    const saving = page.waitForResponse((one) => /\/api\/pages\/v1\/(save|patch)$/.test(one.url()))
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    const wrote = await saving.then((one) => one.status(), (error) => error.name)
    const now = (await read()).page.layout.content
    const moved = now.find(({ props }) => props.id === source.id)
    check('S08 moved in Arrange, it is saved in its new place', wrote === 200 && now[0].props.id === 'theorem.value-e2e' && now[1].props.id === source.id, `${wrote} | ${now.map(({ props }) => props.id.slice(0, 22)).join(', ')}`)
    check('S08 the move changed nothing of it, and ran nothing', JSON.stringify(moved.props) === JSON.stringify(source) && starts.length === before)
  }
}

if (part('places')) {
  // S07: linked placements, fork one copy, promote one setting, update definition while
  // unrelated overrides and filled layout slots survive; then S12: close running placement
  // while second placement has focus, and revoke access live.
  if (await place()) {
    const path = pagePath
    const read = async () => (await at.send(`/api/pages/v1/page?path=${encodeURIComponent(path)}`)).json()
    const first = await read()
    const source = first.page.layout.content[0].props
    const sharedInstance = `s07-${Date.now().toString(36)}`
    const linkedB = { ...source, id: `${source.id}-linked-b`, instance: sharedInstance, heading: 'Linked B' }
    const linkedC = { ...source, id: `${source.id}-linked-c`, instance: sharedInstance, heading: 'Linked C' }
    const slotted = {
      ...source,
      id: `${source.id}-slotted`,
      heading: 'Slotted custom',
      defaults: JSON.stringify({ value: 55 }),
    }
    // Put a Split layout container with filled slots (Slotted custom + wired Answer module)
    // alongside the linked placements so S07 verifies filled slots and unrelated overrides survive.
    const patched = await at.post('/api/pages/v1/patch', {
      path,
      expectedRevision: first.revision,
      ops: [
        { op: 'set_props', componentId: source.id, props: { instance: sharedInstance, heading: 'Linked A' } },
        { op: 'insert', index: 1, component: { type: first.page.layout.content[0].type, props: linkedB } },
        { op: 'insert', index: 2, component: { type: first.page.layout.content[0].type, props: linkedC } },
        {
          op: 'insert',
          index: 3,
          component: {
            type: 'theorem.split',
            props: {
              id: 'split-s07',
              v: 1,
              direction: 'row',
              ratio: 50,
              fixed: 'none',
              size: 400,
              fold: false,
              height: 560,
              first: [{ type: first.page.layout.content[0].type, props: slotted }],
              second: [
                {
                  type: 'theorem.value',
                  props: {
                    id: 'theorem.value-s07',
                    v: 1,
                    title: 'Slotted Answer',
                    bind: { value: { from: slotted.id, port: 'result' } },
                  },
                },
              ],
            },
          },
        },
      ],
    })
    check('S07 page patched with linked placements and filled Split slots', patched.status === 200, `${patched.status}`)
    await page.reload()
    const regionNamed = (label) => page.locator(`[data-slot=studio-region][aria-label="${label}"]:visible`)
    await regionNamed('Slotted custom').getByRole('button', { name: 'Run', exact: true }).waitFor({ timeout: 40_000 })

    // 1. Linked placements A, B, C see one live instance (inputs AND run output).
    const regA = regionNamed('Linked A')
    const regB = regionNamed('Linked B')
    const regC = regionNamed('Linked C')
    const regSlotted = regionNamed('Slotted custom')
    await set('Value', 40, regA)
    await set('Increment', 2, regA)
    check(
      'S07 linked placements see one instance for inputs',
      (await field('Value', regB).inputValue()) === '40' &&
        (await field('Increment', regB).inputValue()) === '2' &&
        (await field('Increment', regC).inputValue()) === '2' &&
        (await field('Value', regSlotted).inputValue()) === '55',
      `B=${await field('Value', regB).inputValue()}/${await field('Increment', regB).inputValue()} slotted=${await field('Value', regSlotted).inputValue()}`,
    )
    const linkedRuns = await run(regA)
    check(
      'S07 linked placements share one run result',
      linkedRuns === 1 && (await said(regA)) === '42' && (await said(regB)) === '42' && (await said(regC)) === '42' && (await said(regSlotted)) === 'Not run yet',
      `A=${await said(regA)} B=${await said(regB)} C=${await said(regC)}`,
    )

    // 2. Fork Linked C into an independent copy: retains 40/2, diverges when Linked A changes.
    const wrapA = regionNamed('Linked A').locator('xpath=ancestor::div[contains(@class,"flex min-w-0 flex-col")][1]')
    const wrapC = regionNamed('Linked C').locator('xpath=ancestor::div[contains(@class,"flex min-w-0 flex-col")][1]')
    const wrapSlotted = regionNamed('Slotted custom').locator('xpath=ancestor::div[contains(@class,"flex min-w-0 flex-col")][1]')
    await wrapC.getByRole('button', { name: 'Fork copy', exact: true }).click()
    await wrapC.getByRole('button', { name: 'Fork copy', exact: true }).waitFor({ state: 'detached' })
    check(
      'S07 forked copy retains its values on detach',
      (await field('Value', regC).inputValue()) === '40' && (await field('Increment', regC).inputValue()) === '2',
    )
    await set('Increment', 7, regA)
    check(
      'S07 linked A & B stay synchronized while forked C retains independent state',
      (await field('Increment', regB).inputValue()) === '7' && (await field('Increment', regC).inputValue()) === '2',
      `A=7 B=${await field('Increment', regB).inputValue()} C=${await field('Increment', regC).inputValue()}`,
    )

    // 3. Promote Increment (7) on Linked A -> new definition revision saved without rewriting page.
    await wrapA.getByRole('button', { name: 'Save Increment as default', exact: true }).click()
    await wrapSlotted.getByRole('button', { name: 'Use it on this page', exact: true }).waitFor({ timeout: 30_000 })
    const beforeUpgrade = await read()
    check(
      'S07 promoting a setting offers an update without silently rewriting placements',
      beforeUpgrade.page.layout.content[0].props.revision === source.revision,
    )

    // 4. Update definition on Slotted custom: untouched Increment updates to 7, while unrelated
    // Value override (55), heading override ("Slotted custom"), forked copy C (2), and filled
    // Split slots + wired Answer module all survive!
    await wrapSlotted.getByRole('button', { name: 'Use it on this page', exact: true }).click()
    await page.waitForFunction(() => {
      const reg = document.querySelector('[data-slot=studio-region][aria-label="Slotted custom"]')
      if (!reg) return false
      const inputs = [...reg.querySelectorAll('input')].filter((one) => one.type !== 'range')
      return inputs.some((one) => one.value === '7')
    })
    const slottedRuns = await run(regSlotted)
    const slottedAnswer = page.getByRole('region', { name: 'Slotted Answer', exact: true })
    await slottedAnswer.getByText('62').waitFor({ timeout: 10_000 }).catch(() => {})
    check(
      'S07 upgraded placement adopts promoted default (7), keeps unrelated overrides (55, heading), forked state (2), and filled Split slot wiring (55+7=62)',
      slottedRuns === 1 &&
        (await field('Value', regSlotted).inputValue()) === '55' &&
        (await field('Increment', regSlotted).inputValue()) === '7' &&
        (await field('Increment', regC).inputValue()) === '2' &&
        (await said(regSlotted)) === '62' &&
        /\b62\b/.test(await slottedAnswer.innerText()),
      `slotted=${await field('Value', regSlotted).inputValue()}+${await field('Increment', regSlotted).inputValue()}=${await said(regSlotted)} answer=${(await slottedAnswer.innerText()).replace(/\s+/g, ' ')} C=${await field('Increment', regC).inputValue()}`,
    )
    // Save the upgraded page draft so the Split slots and forked placement persist cleanly.
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Not saved').waitFor({ state: 'detached' }).catch(() => {})
    await page.waitForTimeout(800)

    // Now test independent two-place close-while-running + live access revocation (S12).
    const nowState = await read()
    const twinA = { ...source, id: `${source.id}-ind-a`, instance: '', heading: '' }
    const twinB = { ...source, id: `${source.id}-ind-b`, instance: '', heading: '' }
    await at.post('/api/pages/v1/save', {
      path,
      expectedRevision: nowState.revision,
      page: {
        ...nowState.page,
        layout: {
          root: { props: {} },
          content: [
            { type: first.page.layout.content[0].type, props: twinA },
            { type: first.page.layout.content[0].type, props: twinB },
            { type: 'theorem.text', props: { id: 'theorem.text-e2e', v: 1, text: 'A note beside them' } },
          ],
        },
      },
    })
    await page.reload()
    const both = page.locator('[data-slot=studio-region]:visible')
    await both.nth(1).getByRole('button', { name: 'Run', exact: true }).waitFor({ timeout: 40_000 })
    const [used, other] = [both.nth(0), both.nth(1)]
    await set('Value', 7, other)
    await set('Increment', 1, other)
    check('S07 two unlinked places keep values of their own', (await field('Value', used).inputValue()) !== '7')
    await set('Value', 40, used)
    await set('Increment', 2, used)
    await other.evaluate((one) => (one.dataset.mark = 'other'))
    await page.getByText('A note beside them').first().evaluate((one) => (one.dataset.mark = 'note'))
    await page.evaluate(() => {
      window.__gone = []
      new MutationObserver((all) => all.forEach(({ removedNodes, target }) => removedNodes.forEach((one) => (one.dataset?.mark || one.querySelector?.('[data-mark]')) && window.__gone.push(`${one.tagName}.${one.className} from ${target.tagName}.${target.className}`)))).observe(document.body, { childList: true, subtree: true })
    })
    const from = starts.length
    const started = page.waitForResponse((one) => one.url().endsWith('/program-runs') && one.request().method() === 'POST')
    await used.getByRole('button', { name: 'Run', exact: true }).click()
    const answered = await (await started).json()
    const runId = answered.run_id ?? answered.runId ?? answered.id
    await field('Value', other).focus()
    const removed = await at.post('/api/pages/v1/patch', { path, expectedRevision: (await read()).revision, ops: [{ op: 'remove', componentId: twinA.id }] })
    // The page says there is a newer one, and changes when the person says so.
    await page.evaluate(() => dispatchEvent(new Event('visibilitychange')))
    await page.getByRole('button', { name: 'Show it' }).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-slot=studio-region]').length === 1, undefined, { timeout: 60_000 }).catch(() => {})
    const left = await both.count()
    const kept = page.locator('[data-slot=studio-region][data-mark=other]')
    check('S12 the used one is gone, and the other is the one that was there', removed.status === 200 && left === 1 && (await kept.count()) === 1, `${removed.status}, ${left} left, note ${await page.locator('[data-mark=note]').count()}, ${JSON.stringify(await page.evaluate(() => window.__gone)).slice(0, 600)}`)
    await page.waitForTimeout(3000)
    check('S12 its answer is not shown in the other, which keeps its values and is not run', (await said(kept)) === 'Not run yet' && (await field('Value', kept).inputValue()) === '7' && starts.length === from + 1, `${await said(kept)} | ${starts.length - from} runs`)
    const receipt = await at.tool('programmable_graph', { action: 'run_receipt', run_id: runId }).catch((error) => String(error).slice(0, 200))
    check('S12 the run went on to its end with its owner', JSON.stringify(receipt).includes('"value":42'), `${runId} ${JSON.stringify(receipt).slice(0, 160)}`)
    await shot(page, 'studio-21-places')

    // S12: revoke access live -> reads and writes stop (403) and cached private content is cleared from DOM.
    const revokedResponses = []
    const revokeApi = async (route) => {
      revokedResponses.push({ method: route.request().method(), url: route.request().url() })
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'forbidden', detail: 'Access revoked.' }),
      })
    }
    await page.route('**/api/**', revokeApi)
    try {
      const beforeRevokeRuns = (await at.tool('programmable_graph', { action: 'load', node_id: saved.nodeId })).latest_run?.run_id
      // Attempt a write (Run) after live revocation -> refused 403, cached interface DOM cleared immediately.
      await kept.getByRole('button', { name: 'Run', exact: true }).click()
      await page.getByRole('alert').filter({ hasText: /Access revoked|could not be opened/ }).first().waitFor({ timeout: 15_000 })
      const regionsAfterRevoke = await page.locator('[data-slot=studio-region]').count()
      const inputsAfterRevoke = await page.locator('[data-slot=studio-region] input').count()
      // Attempt a read (Try again) while still revoked -> still refused 403, cached content stays cleared.
      const readCountBefore = revokedResponses.length
      await page.getByRole('button', { name: 'Try again', exact: true }).first().click()
      await page.waitForTimeout(600)
      const afterRevokeRuns = (await at.tool('programmable_graph', { action: 'load', node_id: saved.nodeId })).latest_run?.run_id
      check(
        'S12 live access revocation stops reads and writes and clears cached private DOM',
        regionsAfterRevoke === 0 &&
          inputsAfterRevoke === 0 &&
          revokedResponses.length > readCountBefore &&
          afterRevokeRuns === beforeRevokeRuns,
        `regions=${regionsAfterRevoke}, revokedCalls=${revokedResponses.length}, sameLatestRun=${afterRevokeRuns === beforeRevokeRuns}`,
      )
      await shot(page, 'studio-21b-revoked')
    } finally {
      await page.unroute('**/api/**', revokeApi)
    }
  }
}

if (part('motion')) {
  // One press, replayed at two widths and with motion reduced: what was pressed, what it
  // was of, what came back and what moved, with a measured capture before and after.
  if (await place()) {
    const { capturePage } = await import('../../packages/design-feedback/capture.mjs')
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const at = page.url()
    const { page: { layout }, revision } = await (await (await session()).send(`/api/pages/v1/page?path=${encodeURIComponent(pagePath)}`)).json()
    const { id: instance, interface: interfaceId, revision: drawnFrom } = layout.content[0].props
    for (const [name, width, height, reducedMotion] of [
      ['desktop', 1440, 900, 'no-preference'],
      ['phone', 390, 844, 'no-preference'],
      ['desktop-reduced', 1440, 900, 'reduce'],
      ['phone-reduced', 390, 844, 'reduce'],
    ]) {
      const out = join(SHOTS, 'motion', name)
      mkdirSync(out, { recursive: true })
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ reducedMotion })
      await page.goto(at)
      const target = placed.getByRole('button', { name: 'Run', exact: true })
      await target.waitFor({ timeout: 40_000 })
      await set('Value', 40, placed)
      await set('Increment', 2, placed)
      const capture = (when) => capturePage(page, page.context().browser(), { out: join(out, when), overwrite: true, width, height, reducedMotion, label: `Run, ${when}`, sourceRevision: drawnFrom })
      const before = await capture('before')
      const from = starts.length
      outside.length = 0
      // What the press does, by the frame: places, sizes and what is animated. No words and no pictures.
      await placed.evaluate((region) => {
        const held = { frames: [], moving: [] }
        window.__motion = held
        const parts = { run: region.querySelector('[data-studio-control] > button'), answer: region.querySelector('output') }
        const began = performance.now()
        const step = () => {
          const at = { t: Math.round(performance.now() - began) }
          for (const [name, one] of Object.entries(parts)) {
            const { x, y, width, height } = one.getBoundingClientRect()
            at[name] = [x, y, width, height, Number(getComputedStyle(one).opacity)].map((n) => Math.round(n * 10) / 10)
          }
          const last = held.frames.at(-1)
          // Only frames that differ, and never more than are worth reading.
          if (!last || JSON.stringify({ ...last, t: 0 }) !== JSON.stringify({ ...at, t: 0 })) held.frames.push(at)
          for (const one of region.getAnimations({ subtree: true })) {
            const what = one.transitionProperty ?? one.animationName ?? 'script'
            if (one.playState === 'running' && !held.moving.includes(what)) held.moving.push(what)
          }
          if (!held.done && held.frames.length < 120) requestAnimationFrame(step)
        }
        step()
      })
      await target.click()
      await placed.locator('output').filter({ hasText: '42' }).waitFor({ timeout: 40_000 })
      await page.waitForTimeout(500)
      const { frames, moving } = await page.evaluate(() => ((window.__motion.done = true), window.__motion))
      const after = await capture('after')
      const answered = await placed.evaluate((region) => ({ runId: region.dataset.run, value: region.querySelector('output').textContent }))
      const shifts = (one) => new Set(frames.map((frame) => frame[one].slice(0, 4).join())).size - 1
      const geometry = moving.filter((one) => !/^(opacity|(background-|border-.*)?color|outline(-.*)?|box-shadow)$/.test(one))
      const evidence = {
        interaction: 'press',
        target: { page: pagePath, pageRevision: revision, instance, interfaceId, interfaceRevision: drawnFrom, control: 'Run' },
        conditions: { width, height, reducedMotion },
        result: { ...answered, starts: starts.length - from },
        motion: { frames, animated: moving, shifts: { run: shifts('run'), answer: shifts('answer') } },
        findings: { before: before.result?.summary ?? before.summary, after: after.result?.summary ?? after.summary },
        externalRequests: outside.length,
      }
      writeFileSync(join(out, 'evidence.json'), JSON.stringify(evidence, null, 2))
      check(`S21 ${name}: one press, one run, its own answer`, answered.value.trim() === '42' && evidence.result.starts === 1 && Boolean(answered.runId), JSON.stringify(evidence.result))
      check(`S21 ${name}: what was pressed stays where it was`, evidence.motion.shifts.run === 0, `${frames.length} distinct frames, animated: ${moving.join(' ') || 'nothing'}`)
      if (reducedMotion === 'reduce') check(`S21 ${name}: nothing changes place or size by animation`, geometry.length === 0, geometry.join(' '))
    }
    await page.emulateMedia({ reducedMotion: null })
    await page.setViewportSize(DESKTOP.viewport)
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
      // The Pages header: the title keeps a readable width, and its buttons are whole inside the window.
      const header = await page.getByRole('heading', { level: 1 }).filter({ hasText: /^Calculator/ }).first().evaluate((title) => {
        const row = title.closest('header')
        const buttons = [...row.querySelectorAll('button')].map((one) => ({ name: one.getAttribute('aria-label') || one.textContent.trim(), ...one.getBoundingClientRect().toJSON() }))
        return {
          title: title.clientWidth,
          wanted: Math.min(title.scrollWidth, 160),
          cut: buttons.filter((one) => one.left < 0 || one.right > window.innerWidth).map((one) => one.name),
          buttons: buttons.length,
        }
      })
      check(`S13 at ${width} the Pages title is readable and the header's buttons are inside the window`, header.title >= header.wanted && header.cut.length === 0 && header.buttons >= 2, JSON.stringify(header))
      await shot(page, `studio-8-${width}`)
    }
    // Words much longer than their place, in English and with nowhere to break, at the narrowest.
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto(at)
    await placed.getByRole('button', { name: 'Run', exact: true }).waitFor({ timeout: 40_000 })
    const long = await placed.evaluate((region) => {
      const texts = [...region.querySelectorAll('label[data-studio-layer], p[data-studio-layer], [data-studio-control] > button')]
      for (const [n, one] of texts.entries()) one.textContent = n % 2 ? 'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen' : 'How much is added to the starting value each time the calculation is asked for again'
      const [box, page] = [region.getBoundingClientRect(), document.scrollingElement]
      const cut = [...region.querySelectorAll('*')].filter((one) => getComputedStyle(one).overflow !== 'visible' && one.scrollWidth > one.clientWidth + 1 && !one.matches('.sr-only, input'))
      const over = texts.filter((one) => one.getBoundingClientRect().right > box.right + 1 || one.scrollWidth > one.clientWidth + 1)
      const tops = [...region.querySelectorAll('[data-studio-layer]')].filter((one) => !one.querySelector('[data-studio-layer]')).map((one) => one.getBoundingClientRect()).toSorted((a, b) => a.top - b.top)
      const covered = tops.filter((one, i) => i && one.top < tops[i - 1].bottom - 1 && one.left < tops[i - 1].right - 1 && one.right > tops[i - 1].left + 1).length
      return { texts: texts.length, cut: cut.length, over: over.length, covered, sideways: page.scrollWidth - window.innerWidth }
    })
    check('S13 long words wrap at 320: none cut, covered or past the edge', long.texts >= 4 && long.cut + long.over + long.covered === 0 && long.sideways <= 0, JSON.stringify(long))
    await shot(page, 'studio-8-long')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(at)
    // From the first field to the answer without a pointer.
    const focused = () => page.evaluate(() => {
      const at = document.activeElement
      return at === document.body ? 'nothing' : at?.getAttribute('aria-label') || at?.innerText?.trim() || at?.id || at?.tagName
    })
    const ready = placed.locator('[data-studio-control] > button:not([aria-disabled=true])').filter({ hasText: 'Run' })
    await ready.waitFor()
    await placed.evaluate((one) => (one.dataset.mark = 'walked'))
    const loaded = loads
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
    await ready.waitFor()
    check('S13 the keyboard alone sets, runs and keeps its place', (await said(placed)) === '42' && starts.length === before + 1 && (await focused()) === 'Run', `${walked.join(' > ')} | ${await said(placed)} | ${await focused()} | ${starts.length - before} runs, ${loads - loaded} reloads, ${await page.locator('[data-mark=walked]').count()} of 1 still mounted`)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await run(placed)
    // A fade is not motion; anything that changes place, size or shape is.
    const animated = await placed.evaluate((region) =>
      region.getAnimations({ subtree: true }).filter((one) => one.playState === 'running').map((one) => one.transitionProperty ?? one.animationName ?? 'script'),
    )
    check('S13 nothing in it moves when motion is reduced', animated.every((one) => /^(opacity|(background-|border-.*)?color|outline(-.*)?|box-shadow)$/.test(one)), animated.join(' '))
  }
}

// What a drawing's parts share: the file added, one of its many alike inputs exposed.
const figure = page.locator('[data-slot=studio-region] figure:visible').first()
const shownIn = (picture) => picture.evaluate((one) => ({ ...one.dataset, drawn: one.querySelector('img').naturalWidth }))
const valuesOf = ({ inputs }) => new Map(inputs.map((one) => [`${one.nodeId}/${one.inputIndex}`, JSON.stringify(one.value)]))
const isSaved = () => page.waitForFunction(() => [...document.querySelectorAll('[data-slot=interface-panel] button')].some((one) => one.textContent === 'Save' && one.disabled))
async function addDrawing() {
  await settings({ ...ALL, native: true })
  await page.reload()
  await page.getByRole('tab', { name: 'Interface' }).click()
  await region.waitFor()
  await tool('Design').click()
  await panel.getByLabel('Add a Graphite file').setInputFiles(process.env.GRAPHITE_FILE)
  await region.locator('figure').waitFor({ timeout: 60_000 })
  await panel.getByRole('list', { name: 'Inputs of the drawing' }).waitFor()
  const name = await page.evaluate(() => {
    const draft = Object.entries(localStorage).find(([key]) => key.startsWith('theorem.studio.draft.'))[1]
    return JSON.parse(draft).held.controls.find(({ kind }) => kind === 'artwork').target.documentId
  })
  // An engine that was started again gives a new session, so this one is asked for each time.
  const ask = async (route, body = {}) => (await session()).post(`/api/apps/v1/artifacts/graphene/${route}`, { documentId: name, ...body })
  const start = (await ask('inspect')).value
  const dunes = start.inputs.filter((one) => one.nodeName === 'Dune' && one.name === 'Y')
  await panel.getByLabel(/Find an input among/).fill('dune y')
  await panel.getByRole('button', { name: 'Expose Dune 3 Y', exact: true }).click()
  await tool('Use').click()
  await page.waitForFunction(() => document.querySelector('[data-slot=interface-panel] figure img')?.naturalWidth > 0)
  // A value no other run tried: Theorem keeps for good what any run applied, by its bytes.
  return { name, ask, inspect: async () => (await ask('inspect')).value, start, dunes, dune: `${dunes[2].nodeId}/${dunes[2].inputIndex}`, wanted: Math.round(dunes[2].value - 180) - (Date.now() % 4000) / 100 }
}
const looked = (within = panel) => within.locator('figure[data-look]').waitFor({ timeout: 60_000 })
async function applyLook(within = panel) {
  await looked(within)
  await within.getByRole('button', { name: 'Apply', exact: true }).click()
  await within.getByRole('button', { name: 'Restore the one before' }).waitFor({ timeout: 60_000 })
}

if (part('native')) {
  const asked = []
  page.on('request', (request) => {
    const at = request.url().split('/artifacts/graphene/')[1]
    if (at) asked.push(at)
  })
  const looks = []
  page.on('response', async (response) => {
    if (response.url().endsWith('/graphene/preview') && response.ok()) looks.push(await response.json())
  })
  const bytes = async (digest) => (await (await session()).send(`/api/apps/v1/artifacts/blobs/raw?digest=${encodeURIComponent(digest)}`)).status
  const { ask, inspect, start, dunes, dune, wanted } = await addDrawing()
  check('S09 the drawing lists its own inputs, by id', dunes.length > 1, `${start.inputs.length} inputs, ${dunes.length} called Dune Y`)
  const accepted = await shownIn(figure)
  await shot(page, 'studio-9-drawing')
  await set('Dune 3 Y', wanted)
  await looked()
  const look = await shownIn(figure)
  check('S09 a new value is a look, and nothing is written', look.digest !== accepted.digest && (await inspect()).headRevision === start.headRevision)
  const box = field('Dune 3 Y')
  check('S13 the number is read whole', await box.evaluate((one) => one.scrollWidth <= one.clientWidth), await box.inputValue())
  await shot(page, 'studio-10-look')
  // Theorem lets go of this look, as it does after a day, before it is applied.
  const gone = await ask('discard', { candidate: looks.at(-1).candidate.archive })
  if (gone.status === 404 && !gone.value?.code) console.log('GAP  S09 a look can be let go of  this engine has no way to')
  else check('S09 a look is held only for a while', gone.value.deleted === 2 && (await bytes(looks.at(-1).candidate.archive)) === 404, `${gone.status} ${JSON.stringify(gone.value)}`)
  await applyLook()
  if (gone.status === 200) check('S09 one that is gone is made again and applied, with one press', looks.at(-1).candidate.archive === looks.at(-2).candidate.archive, `${looks.length} looks`)
  const applied = await inspect()
  const was = valuesOf(start)
  const differs = (now) => [...valuesOf(now)].filter(([key, value]) => was.get(key) !== value)
  check('S09 applying changes that one input and no other', JSON.stringify(differs(applied)) === JSON.stringify([[dune, String(wanted)]]) && applied.inputs.length === start.inputs.length, JSON.stringify(differs(applied)))
  check('S09 it is a new revision of the same drawing', applied.headRevision !== start.headRevision && starts.length === 0)
  check('S23 the picture says what drew it', (await shownIn(figure)).rasterizer === 'gpu', (await shownIn(figure)).rasterizer)

  // The pixels the graphics hardware gave back, against the browser's own drawing of the
  // same revision's vectors, and against another revision's, which must not pass.
  const size = { width: 1200 }
  const drawn = async (revision, format) => (await ask('render', { revision, output: { format, ...size } })).value.render
  const [gpu, vectors, other] = [await drawn(applied.headRevision, 'png'), await drawn(applied.headRevision, 'svg'), await drawn(start.headRevision, 'svg')]
  const compared = await page.evaluate(async ([gpu, vectors, other]) => {
    const pixels = async ({ digest, mediaType }) => {
      const bytes = await (await fetch(`/api/apps/v1/artifacts/blobs/raw?digest=${encodeURIComponent(digest)}`)).arrayBuffer()
      const image = new Image()
      image.src = URL.createObjectURL(new Blob([bytes], { type: mediaType }))
      await image.decode()
      const canvas = Object.assign(document.createElement('canvas'), { width: gpu.width, height: gpu.height })
      const ink = canvas.getContext('2d')
      ink.drawImage(image, 0, 0, gpu.width, gpu.height)
      return ink.getImageData(0, 0, gpu.width, gpu.height).data
    }
    const [a, b, c] = [await pixels(gpu), await pixels(vectors), await pixels(other)]
    const against = (one) => {
      let [sum, far] = [0, 0]
      for (let i = 0; i < a.length; i += 4) {
        const off = [0, 1, 2].map((n) => Math.abs(a[i + n] - one[i + n]))
        sum += off[0] + off[1] + off[2]
        if (Math.max(...off) > 16) far += 1
      }
      return { meanError: sum / (a.length * 0.75), farPixels: far / (a.length / 4) }
    }
    return { same: against(b), other: against(c) }
  }, [gpu, vectors, other])
  const evidence = { revision: applied.headRevision, engine: applied.engine, adapter: gpu.adapter, rasterizer: gpu.rasterizer, reference: vectors.rasterizer, width: gpu.width, height: gpu.height, digest: gpu.digest, ...compared }
  writeFileSync(join(SHOTS, 'native-readback.json'), JSON.stringify(evidence, null, 2))
  check('S23 the pixels came back from this Mac’s own graphics hardware', gpu.rasterizer === 'gpu' && gpu.adapter?.backend === 'Metal' && gpu.adapter.deviceType !== 'Cpu', JSON.stringify(gpu.adapter))
  check('S23 they are the drawing: like its vectors drawn by the browser, unlike another revision’s', compared.same.meanError < 1 && compared.same.farPixels < 0.01 && compared.other.farPixels > 5 * compared.same.farPixels, JSON.stringify({ ...compared, size: `${gpu.width}x${gpu.height}` }))

  // A caption is the interface's own: the drawing engine is not asked. Design reads the
  // new revision's inputs for its list when it opens; that is over before the caption.
  await tool('Design').click()
  await page.waitForTimeout(1500)
  check('S23 opening Design draws nothing', !asked.slice(asked.lastIndexOf('commit') + 1).some((one) => one !== 'inspect'), asked.join(' '))
  const quiet = asked.length
  await double(region.getByText(/^Calculator/).first())
  await page.keyboard.type('Evening')
  await page.keyboard.press('Enter')
  await region.getByText('Evening', { exact: true }).waitFor()
  await page.waitForTimeout(600)
  check('S23 a caption asks the drawing engine for nothing', asked.length === quiet, asked.slice(quiet).join(' '))
  await tool('Use').click()

  // Saved, and opened again from what was saved.
  await tool('Save').click()
  await isSaved()
  await page.reload()
  await page.getByRole('tab', { name: 'Interface' }).click()
  await page.waitForFunction((digest) => document.querySelector('[data-slot=interface-panel] figure')?.dataset.digest === digest, look.digest, { timeout: 60_000 })
  const reopened = await inspect()
  check('S09 saved and opened again: the same picture, the value set, every other input as it was', reopened.headRevision === applied.headRevision && Number((await field('Dune 3 Y').inputValue()).replaceAll(',', '')) === wanted && differs(reopened).length === 1 && (await region.getByText('Evening', { exact: true }).count()) === 1, await field('Dune 3 Y').inputValue())

  // Someone else moves the drawing while a value is being tried.
  await set('Dune 3 Y', wanted + 50)
  await looked()
  const theirs = await ask('restore', { baseRevision: applied.headRevision, restoreRevision: start.headRevision, invocationKey: crypto.randomUUID(), output: { format: 'png', width: 600 } })
  check('another writer puts the first revision back', theirs.status < 300, `${theirs.status} ${theirs.value.code ?? ''}`)
  const later = panel.getByRole('button', { name: 'Show it as it is now' })
  await later.or(panel.getByRole('button', { name: 'Apply', exact: true })).first().waitFor()
  if (!(await later.count())) await panel.getByRole('button', { name: 'Apply', exact: true }).click()
  await later.waitFor()
  check('S10 the value waits and theirs is not written over', (await inspect()).headRevision === theirs.value.revision)
  await later.click()
  await looked()
  const discard = async () => {
    const dropped = looks.at(-1)
    await panel.getByRole('button', { name: 'Discard', exact: true }).click()
    await page.waitForFunction((digest) => document.querySelector('[data-slot=interface-panel] figure')?.dataset.digest === digest, accepted.digest)
    return dropped
  }
  await discard()
  check('S09 with the first revision back, the picture is the first one, to the byte', true)
  if (gone.status === 200) {
    // A new value: the look above was made on two revisions, and Theorem keeps the picture they share while either has it.
    await set('Dune 3 Y', wanted + 70)
    await looked()
    const { candidate, render } = await discard()
    await page.waitForTimeout(500)
    const left = [await bytes(candidate.archive), await bytes(render.digest), await bytes(accepted.digest)]
    check('S09 what was discarded is gone from Theorem, and the accepted picture is not', left.join() === '404,404,200', left.join(' '))
  }
  await shot(page, 'studio-11-restored')

  // A binding whose shape is not the input's any more. The document is not what changed here:
  // Graphene has no way yet to give one another shape, so the binding's own mark is altered.
  await tool('Design').click()
  await panel.getByRole('list', { name: 'Layers' }).getByRole('button', { name: 'Value Words', exact: true }).first().click()
  await panel.getByRole('textbox', { name: 'Words' }).fill('First number')
  await panel.getByRole('textbox', { name: 'Words' }).blur()
  await page.waitForTimeout(800)
  await page.evaluate(() => {
    const [key, text] = Object.entries(localStorage).find(([key]) => key.startsWith('theorem.studio.draft.')) ?? []
    if (!key) throw new Error('the interface has no draft to alter')
    const draft = JSON.parse(text)
    draft.held.controls.find(({ target }) => target.kind === 'nativeInput').target.schema = `sha256:${'0'.repeat(64)}`
    localStorage.setItem(key, JSON.stringify(draft))
  }).catch((error) => check('S09 the interface has a draft to alter', false, String(error)))
  await page.reload()
  await page.getByRole('tab', { name: 'Interface' }).click()
  await region.getByText('This input changed shape since it was bound.').waitFor({ timeout: 60_000 })
  check('S09 an input bound in another shape cannot be set, and says why', (await field('Dune 3 Y').count()) === 0 && (await inspect()).headRevision === theirs.value.revision)
  await tool('Design').click()
  await panel.getByRole('button', { name: 'Bind again Dune 3 Y', exact: true }).click()
  await tool('Use').click()
  await set('Dune 3 Y', wanted)
  await looked()
  check('S09 bound again by hand it is the same control on the same input', (await shownIn(figure)).digest === look.digest && (await inspect()).headRevision === theirs.value.revision)
  await panel.getByRole('button', { name: 'Discard', exact: true }).click()

  // An input of two numbers, taken the same way.
  const pair = start.inputs.find((one) => one.kind === 'dvec2' && one.scope === 'instance')
  if (pair) {
    await tool('Design').click()
    await panel.getByLabel(/Find an input among/).fill(`${pair.nodeName} ${pair.name}`)
    const offered = panel.getByRole('list', { name: 'Inputs of the drawing' }).getByRole('button', { name: /^Expose/ }).first()
    const label = (await offered.getAttribute('aria-label')).replace('Expose ', '')
    await offered.click()
    await tool('Use').click()
    const x = region.getByRole('textbox', { name: `${label} X`, exact: true })
    const before = valuesOf(await inspect())
    await x.fill(String(Number((await x.inputValue()).replaceAll(',', '')) + 1))
    await x.press('Enter')
    await applyLook()
    const changed = [...valuesOf(await inspect())].filter(([key, value]) => before.get(key) !== value)
    check('S09 an input of two numbers changes alone too', changed.length === 1, `${label} ${JSON.stringify(changed)} from ${before.get(changed[0]?.[0])}`)
    await panel.getByRole('button', { name: 'Restore the one before' }).click()
    await page.waitForFunction((digest) => document.querySelector('[data-slot=interface-panel] figure')?.dataset.digest === digest, accepted.digest, { timeout: 60_000 })
    check('S09 restored from the panel, every input is as it came', JSON.stringify([...valuesOf(await inspect())]) === JSON.stringify([...was]))
  } else check('S09 the drawing has an input of two numbers to try', false)

  if (await place()) {
    const art = placed.locator('figure')
    await art.waitFor({ timeout: 60_000 })
    await set('Dune 3 Y', wanted, placed)
    await applyLook(placed)
    check('S09 the same control on a page writes the same input', JSON.stringify(differs(await inspect())) === JSON.stringify([[dune, String(wanted)]]))
    check('S09 and draws the same picture as beside the graph', (await shownIn(art)).digest === look.digest)
    await shot(page, 'studio-12-page-drawing')
    const head = (await inspect()).headRevision
    await page.reload()
    await page.waitForFunction((digest) => [...document.querySelectorAll('[data-slot=studio-region] figure')].some((one) => one.dataset.digest === digest), look.digest, { timeout: 60_000 })
    check('S09 the page opened again shows what was applied, and writes nothing', (await inspect()).headRevision === head && Number((await field('Dune 3 Y', placed).inputValue()).replaceAll(',', '')) === wanted)
    // Tried, applied and taken back, on the page itself.
    await set('Dune 3 Y', wanted + 60, placed)
    await applyLook(placed)
    await placed.getByRole('button', { name: 'Restore the one before' }).click()
    await page.waitForFunction((digest) => [...document.querySelectorAll('[data-slot=studio-region] figure')].some((one) => one.dataset.digest === digest && !('look' in one.dataset)), look.digest, { timeout: 60_000 })
    check('S09 restored from the page: the same picture and inputs, as a new revision', JSON.stringify(differs(await inspect())) === JSON.stringify([[dune, String(wanted)]]) && (await inspect()).headRevision !== head)
  }
}

if (part('schema')) {
  // SCHEMA_FILE is the same drawing with one bound input, Dune 3 Y, in another shape.
  const { name, ask, inspect, start, dune, wanted } = await addDrawing()
  await tool('Save').click()
  await isSaved()
  const archiveBase64 = readFileSync(process.env.SCHEMA_FILE).toString('base64')
  const replaced = await ask('replace', { baseRevision: start.headRevision, archiveBase64, invocationKey: crypto.randomUUID(), output: { format: 'png', width: 600 } })
  let changed = name
  if (replaced.status < 300) check('S09 the drawing itself is given another shape, as a new revision', replaced.value.previousRevision === start.headRevision, JSON.stringify(replaced.value.otherChanges))
  else {
    // An engine that cannot do that takes the reshaped drawing as a document of its own, and
    // the binding made on the first one, its fingerprint untouched, is pointed at it.
    console.log(`GAP  S09 a drawing replaced in place  ${replaced.status} ${replaced.value.code ?? JSON.stringify(replaced.value).slice(0, 120)}`)
    changed = `${name}-reshaped`
    const added = await at.post('/api/apps/v1/artifacts/graphene/documents', { documentId: changed, archiveBase64, invocationKey: crypto.randomUUID() })
    check('S09 the reshaped drawing is taken in', added.status < 300, `${added.status}`)
    await tool('Design').click()
    await panel.getByRole('list', { name: 'Layers' }).getByRole('button', { name: 'Value Words', exact: true }).first().click()
    await panel.getByRole('textbox', { name: 'Words' }).fill('First number')
    await panel.getByRole('textbox', { name: 'Words' }).blur()
    await page.waitForTimeout(800)
    await page.evaluate(([name, changed]) => {
      const [key, text] = Object.entries(localStorage).find(([key]) => key.startsWith('theorem.studio.draft.'))
      localStorage.setItem(key, text.replaceAll(`"${name}"`, `"${changed}"`))
    }, [name, changed])
    await page.reload()
    await page.getByRole('tab', { name: 'Interface' }).click()
  }
  const there = async () => (await at.post('/api/apps/v1/artifacts/graphene/inspect', { documentId: changed })).value
  const reshaped = await there()
  const shapes = (one) => new Map(one.inputs.map((input) => [`${input.nodeId}/${input.inputIndex}`, input.schema]))
  const moved = [...shapes(reshaped)].filter(([key, schema]) => shapes(start).get(key) !== schema).map(([key]) => key)
  check('S09 that input alone has another shape, in Graphene’s own reading', JSON.stringify(moved) === JSON.stringify([dune]) && reshaped.inputs.length === start.inputs.length, JSON.stringify(moved))
  await region.getByText('This input changed shape since it was bound.').waitFor({ timeout: 60_000 })
  check('S09 the control that was bound to it cannot be set, and nothing is bound in its place', (await field('Dune 3 Y').count()) === 0 && (await there()).headRevision === reshaped.headRevision)
  await shot(page, 'studio-27-reshaped')
  if ((await panel.getByLabel(/Find an input among/).count()) === 0) await tool('Design').click()
  await panel.getByLabel(/Find an input among/).fill('dune 3')
  const again = panel.getByRole('button', { name: /^Bind again Dune 3 / })
  await again.waitFor()
  await shot(page, 'studio-28-bind-again')
  await again.click()
  await tool('Use').click()
  await set('Dune 3 Y', wanted)
  await applyLook()
  const now = valuesOf(await there())
  const differs = [...now].filter(([key, value]) => valuesOf(reshaped).get(key) !== value)
  check('S09 bound again by hand, the same control writes that one input and no other', JSON.stringify(differs) === JSON.stringify([[dune, String(wanted)]]), JSON.stringify(differs))
}

if (part('away')) {
  // The worker is taken away from the engine this part was given, then the graphics
  // hardware is. STACK_FILE is what studio-stack.mjs wrote: its process and its own copy.
  const { pid, worker } = JSON.parse(readFileSync(process.env.STACK_FILE, 'utf8'))
  if (!worker.includes('studio-worker-')) throw new Error(`${worker} is not a copy this part may move`)
  const { ask, inspect, dune, wanted } = await addDrawing()
  await set('Dune 3 Y', wanted)
  await applyLook()
  await tool('Save').click()
  await isSaved()
  const last = await shownIn(figure)
  const before = await inspect()
  const alert = panel.getByRole('alert').first()

  renameSync(worker, `${worker}.away`)
  try {
    check('S10 the engine says its worker is gone', (await ask('inspect')).value.code === 'graphene_worker_unavailable')
    await set('Dune 3 Y', wanted + 50)
    await alert.waitFor()
    const now = await shownIn(figure)
    check('S10 the last picture stays, marked, and the value is kept', now.digest === last.digest && 'stale' in now && !('look' in now) && (await alert.innerText()).includes('The drawing engine is not running. Your values are kept here.'), `${await alert.innerText()} | ${await figure.innerText()}`)
    await set('Value', 40)
    await set('Increment', 2)
    await run()
    check('S10 the rest of the interface still works', (await said()) === '42', await said())
    await shot(page, 'studio-24-away')
    await page.reload()
    await page.getByRole('tab', { name: 'Interface' }).click()
    const link = figure.getByRole('link', { name: 'Download the drawing' })
    await link.waitFor({ timeout: 60_000 })
    const opened = await shownIn(figure)
    check('S10 opened with no worker, it is the last picture Theorem kept, said to be so', opened.digest === last.digest && 'stale' in opened && opened.drawn > 0, await figure.innerText())
    await shot(page, 'studio-25-away-reopened')
    const [file] = await Promise.all([page.waitForEvent('download'), link.click()])
    const source = readFileSync(await file.path())
    renameSync(`${worker}.away`, worker)
    // What was downloaded is the drawing, not a picture of it: it opens as another, with the value applied.
    const copy = `graphene.recovered-${Date.now().toString(36)}`
    const added = await at.post('/api/apps/v1/artifacts/graphene/documents', { documentId: copy, archiveBase64: source.toString('base64'), invocationKey: crypto.randomUUID() })
    const recovered = (await at.post('/api/apps/v1/artifacts/graphene/inspect', { documentId: copy })).value
    check('S10 the source downloaded without the worker opens again, with every input', added.status < 300 && JSON.stringify([...valuesOf(recovered)]) === JSON.stringify([...valuesOf(before)]) && valuesOf(recovered).get(dune) === String(wanted), `${file.suggestedFilename()} ${source.length} bytes`)
  } finally {
    if (existsSync(`${worker}.away`)) renameSync(`${worker}.away`, worker)
  }
  await panel.getByRole('button', { name: 'Try again' }).click()
  await page.waitForFunction(() => document.querySelector('[data-slot=interface-panel] figure') && !document.querySelector('[data-slot=interface-panel] figure[data-stale]'))
  check('S10 with the worker back, trying again draws the same picture', (await shownIn(figure)).digest === last.digest && !(await panel.getByRole('alert').count()))
  await set('Dune 3 Y', wanted + 50)
  await looked()
  await panel.getByRole('button', { name: 'Discard', exact: true }).click()

  // The same data, by an engine that may not use the graphics hardware.
  const restarted = async (is) => {
    process.kill(pid, 'SIGUSR2')
    for (let n = 0; n < 120; n++) {
      await page.waitForTimeout(500)
      const { status, value } = await ask('render', { output: { format: 'png', width: 200 } }).catch(() => ({}))
      if (is(status, value)) return value
    }
    throw new Error('the engine did not start again as asked')
  }
  await restarted((status, value) => status === 503 && value.code === 'graphene_gpu_unavailable')
  try {
    const seen = await inspect()
    check('S23 with no graphics hardware the inputs are still read, at the same revision, after a restart', seen.headRevision === before.headRevision && JSON.stringify([...valuesOf(seen)]) === JSON.stringify([...valuesOf(before)]))
    await page.reload()
    await page.getByRole('tab', { name: 'Interface' }).click()
    await alert.waitFor({ timeout: 60_000 })
    await figure.waitFor()
    const kept = await shownIn(figure)
    check('S23 it says so, over the last picture the hardware drew, and draws no other in its place', kept.digest === last.digest && 'stale' in kept && (await alert.innerText()).includes('no graphics hardware'), `${await alert.innerText()} | ${await figure.innerText()}`)
    await shot(page, 'studio-26-no-gpu')
    await page.locator('.react-flow').first().evaluate((flow) => (flow.dataset.mark = 'here'))
  } finally {
    await restarted((status) => status === 200)
  }
  // A session that cannot be read while the engine starts mounts the canvas again
  // (lib/canvas/scoped-views.ts, on purpose), so the panel may have to be chosen again.
  await page.waitForTimeout(3000)
  await page.locator('.react-flow__node').first().waitFor()
  console.log(`  the canvas was ${(await marked()) ? 'kept' : 'mounted again'} through the restart`)
  await page.getByRole('tab', { name: 'Interface' }).click()
  await figure.waitFor()
  const again = panel.getByRole('button', { name: 'Try again' })
  if (await again.count()) await again.click()
  await page.waitForFunction(() => document.querySelector('[data-slot=interface-panel] figure') && !document.querySelector('[data-slot=interface-panel] figure[data-stale]'))
  check('S10, S23 with the engine back the graph is there without a reload, and draws the same picture to the byte', (await shownIn(figure)).digest === last.digest)
}

if (part('dense')) {
  // The same graph with 120 nodes on it, dragged with the standard panel, an interface and a
  // panel of the person's own beside it, turn about, so a busy machine is busy for each alike.
  const crowd = `Crowd ${Date.now().toString(36)}`
  const { nodeId } = await saveQuickProgram(at, crowd, 119)
  const beside = {
    standard: [{ ...ALL, graph: false }, false],
    interface: [ALL, false],
    'own panel': [ALL, true],
  }
  const times = Object.fromEntries(Object.keys(beside).map((one) => [one, []]))
  // DENSE_ROUNDS: a screen draws every 16.7 ms, so the slowest frames need many to be told apart.
  for (let round = 0; round < Number(process.env.DENSE_ROUNDS ?? 3); round++)
    for (const [name, [on, own]] of Object.entries(beside)) {
      await settings(on)
      await page.evaluate((own) => localStorage.setItem('theorem.studio.chrome', JSON.stringify({ state: { program: own, patch: false }, version: 0 })), own)
      await page.goto(`${ORIGIN}/spaces?mediaGraph=${encodeURIComponent(nodeId)}`)
      const node = page.locator('.react-flow__node[data-id=quick]')
      await node.waitFor()
      if (name === 'interface') {
        await page.getByRole('tab', { name: 'Interface' }).click()
        const make = page.getByRole('button', { name: 'Make interface' })
        await make.or(region).first().waitFor()
        if (await make.isVisible()) await make.click()
        await region.waitFor()
      }
      await page.locator('.react-flow__controls-fitview').first().click()
      await page.waitForTimeout(700)
      const box = await node.boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + 8)
      await page.mouse.down()
      await page.evaluate(() => {
        const held = (window.__frames = [])
        let last = performance.now()
        const step = (now) => {
          held.push(now - last)
          last = now
          if (held.length < 400) requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      })
      for (let n = 0; n < 60; n++) await page.mouse.move(box.x + 40 + n * 5, box.y + 8 + Math.sin(n / 6) * 60)
      const frames = await page.evaluate(() => window.__frames.splice(0))
      await page.mouse.up()
      times[name].push(...frames.slice(2))
    }
  const at95 = (all) => all.toSorted((a, b) => a - b)[Math.floor(all.length * 0.95)]
  const p95 = Object.fromEntries(Object.entries(times).map(([name, all]) => [name, Math.round(at95(all) * 10) / 10]))
  const middle = Object.fromEntries(Object.entries(times).map(([name, all]) => [name, Math.round(all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)] * 10) / 10]))
  const late = Object.fromEntries(Object.entries(times).map(([name, all]) => [name, `${Math.round((all.filter((ms) => ms > 25).length / all.length) * 1000) / 10}%`]))
  check('S14 dragging on 120 nodes is no slower beside an interface or an own panel', Math.max(p95.interface, p95['own panel']) <= p95.standard * 1.25 + 4, `p95 ms a frame ${JSON.stringify(p95)}, median ${JSON.stringify(middle)}, a frame missed ${JSON.stringify(late)}, ${Object.values(times).map((all) => all.length).join('/')} frames, load ${(await import('node:os')).loadavg()[0].toFixed(0)}`)
}

if (part('canvas')) {
  await settings({ ...ALL, canvas: true })
  // Every document handed to the editor and read back from it, for the comparison below.
  await page.addInitScript(() => {
    if (window !== top) return
    const said = (window.__documents = JSON.parse(sessionStorage.getItem('documents') ?? '[]'))
    const asked = new Map()
    const post = MessagePort.prototype.postMessage
    MessagePort.prototype.postMessage = function (message, ...rest) {
      const { id, method, args } = message ?? {}
      if (method === 'open' || method === 'apply_shared' || method === 'follow_selection') {
        window.__canvasPort = this
      }
      if (method === 'open' || method === 'apply_shared') said.push({ way: method, text: String(args[0]) })
      if (method === 'snapshot') {
        if (!asked.has(this)) {
          asked.set(this, new Set())
          this.addEventListener('message', ({ data }) => asked.get(this).delete(data?.id) && said.push({ way: 'snapshot', text: String(data.result) }))
        }
        asked.get(this).add(id)
      }
      return post.call(this, message, ...rest)
    }
    addEventListener('pagehide', () => sessionStorage.setItem('documents', JSON.stringify(said)))
  })
  await page.reload()
  await page.getByRole('tab', { name: 'Interface' }).click()
  await region.waitFor()
  await page.locator('.react-flow').first().evaluate((flow) => (flow.dataset.mark = 'here'))
  await tool('Design').click()
  check('S01 with the canvas on, nothing of the editor is fetched before it is opened', editorAssets.length === 0, editorAssets.join(' '))
  const canvas = page.locator('[data-slot=design-canvas]')
  const bar = (name) => canvas.getByRole('button', { name, exact: true })
  const says = (words) => canvas.getByText(words)
  const openCanvas = async () => {
    const from = Date.now()
    await panel.getByRole('button', { name: 'Open canvas' }).click()
    await says(/Everything is applied|work is back|stopped/).waitFor({ timeout: 60_000 })
    return Date.now() - from
  }
  // What opening it brings over the network, by kind, as sent.
  const brought = []
  const weigh = (request) => brought.push(request.sizes().then(({ responseBodySize }) => ({ url: request.url(), bytes: responseBodySize }), () => undefined))
  page.on('requestfinished', weigh)
  const cold = await openCanvas()
  page.off('requestfinished', weigh)
  check('the editor opens in its own frame', (await says('Everything is applied').count()) === 1, `${cold} ms cold`)
  const weights = { module: 0, script: 0, fonts: 0, icons: 0, other: 0 }
  for (const one of (await Promise.all(brought)).filter(Boolean))
    weights[/\.wasm/.test(one.url) ? 'module' : /\.(ttf|otf|woff2?)/.test(one.url) ? 'fonts' : /iconify/.test(one.url) ? 'icons' : /\.js/.test(one.url) ? 'script' : 'other'] += one.bytes
  check('S14 what opening the editor brings, in bytes', weights.module > 1_000_000 && weights.fonts > 0, JSON.stringify(weights))
  const inside = () => page.frames().find((frame) => frame.parentFrame() === page.mainFrame() && frame.url() === 'about:srcdoc')
  const barred = await inside().evaluate(async () => {
    const tried = {}
    try { tried.storage = String(localStorage.length) } catch (error) { tried.storage = error.name }
    try { tried.parent = String(parent.document.title) } catch (error) { tried.parent = error.name }
    tried.network = await fetch('https://example.com/').then(() => 'reached', (error) => error.name)
    tried.own = await fetch('/api/chat/v1/bootstrap').then(() => 'reached', (error) => error.name)
    return tried
  })
  check('it reaches no storage, no page and no network, this app’s included', JSON.stringify(barred) === '{"storage":"SecurityError","parent":"SecurityError","network":"TypeError","own":"TypeError"}', JSON.stringify(barred))
  await page.waitForTimeout(800)
  await shot(page, 'studio-13-canvas')

  // Words typed on the canvas, with the mouse and the keyboard.
  const frame = await canvas.locator('iframe').boundingBox()
  const title = async () => {
    await panel.getByRole('list', { name: 'Layers' }).getByRole('button', { name: /^Calculator .* Words$/ }).click()
    await page.waitForTimeout(400)
  }
  await title()
  await shot(page, 'studio-14-chosen')
  const spot = { x: frame.x + 290, y: frame.y + 307 }
  await page.mouse.dblclick(spot.x, spot.y)
  await page.waitForTimeout(300)
  await page.keyboard.press('Meta+a')
  await page.keyboard.type('Adder')
  await page.keyboard.press('Escape')
  await says('Not applied yet').waitFor()
  check('S03 drawing is not applied by itself', (await region.getByText('Adder').count()) === 0)
  await shot(page, 'studio-15-drawn')
  await bar('Apply').click()
  await region.getByText('Adder', { exact: true }).waitFor()
  check('applying puts it in the interface', (await says('Everything is applied').count()) === 1)
  await tool('Undo').click()
  await region.getByText('Adder', { exact: true }).waitFor({ state: 'detached' })
  await tool('Redo').click()
  await region.getByText('Adder', { exact: true }).waitFor()
  check('S03 it is one step to take back and put again', true)

  // The editor is lost with work in it.
  await page.mouse.dblclick(spot.x, spot.y)
  await page.waitForTimeout(300)
  await page.keyboard.press('Meta+a')
  await page.keyboard.type('Summer')
  await page.keyboard.press('Escape')
  await says('Not applied yet').waitFor()
  await page.waitForTimeout(1500)
  await inside().evaluate(() => dispatchEvent(new ErrorEvent('error', { error: new WebAssembly.RuntimeError('unreachable') })))
  await says('The canvas stopped. What you drew is kept.').waitFor()
  check('a lost editor leaves the interface, the graph and its controls as they were', (await region.getByText('Adder', { exact: true }).count()) === 1 && (await marked()) === 1)
  await shot(page, 'studio-16-stopped')
  await bar('Open it again').click()
  await says('Your unapplied work is back.').waitFor({ timeout: 60_000 })
  await bar('Apply').click()
  await region.getByText('Summer', { exact: true }).waitFor()
  check('opening it again brings back what was drawn, to apply', true)

  // Kept through a reload, and through saving: the source is the same document.
  await tool('Save').click()
  await page.waitForFunction(() => [...document.querySelectorAll('[data-slot=interface-panel] button')].some((one) => one.textContent === 'Save' && one.disabled))
  await page.reload()
  await page.getByRole('tab', { name: 'Interface' }).click()
  await region.getByText('Summer', { exact: true }).waitFor()
  check('what the editor wrote is saved and opens again', (await field('Increment').count()) === 1)
  await set('Value', 40)
  await set('Increment', 2)
  await run()
  check('and its controls still run the graph', (await said()) === '42', await said())

  // The source, there and back: each layer by its id, each of its properties.
  await tool('Design').click()
  await openCanvas()
  const documents = await page.evaluate(() => window.__documents)
  await bar('Close canvas').click()
  await canvas.waitFor({ state: 'detached' })
  const flat = (text) => {
    const found = {}
    const walk = (layer, parent, index) => {
      const { children = [], ...own } = layer
      found[layer.id] = { ...own, parent, index }
      children.forEach((one, n) => walk(one, layer.id, n))
    }
    const whole = JSON.parse(text)
    ;(whole.children ?? whole.pages?.flatMap((one) => one.children) ?? []).forEach((one, n) => walk(one, null, n))
    return found
  }
  const apart = (a, b) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((id) =>
      [...new Set([...Object.keys(a[id] ?? {}), ...Object.keys(b[id] ?? {})])]
        .filter((key) => JSON.stringify(a[id]?.[key]) !== JSON.stringify(b[id]?.[key]))
        .map((key) => ({ layer: id, property: key, from: a[id]?.[key], to: b[id]?.[key] })),
    )
  const at_ = (n) => flat(documents.at(n).text)
  const given = documents.findIndex(({ way }) => way === 'open')
  const reopened = documents.findLastIndex(({ way }) => way === 'open')
  const wrote = documents.findLastIndex(({ way }, n) => way === 'snapshot' && n < reopened)
  const comparison = {
    unedited: apart(at_(given), at_(given + 1)),
    edited: apart(at_(given + 1), at_(wrote)),
    reopened: apart(at_(wrote), at_(reopened)),
    'read back': apart(at_(reopened), at_(reopened + 1)),
    layers: Object.keys(at_(given)).length,
  }
  ;(await import('node:fs')).writeFileSync(join(SHOTS, 'round-trip.json'), JSON.stringify({ comparison, documents }, null, 2))
  check(
    'the source comes back as it was, but for the words that were changed',
    comparison.unedited.length === 0 && comparison.reopened.length === 0 && comparison['read back'].length === 0 && comparison.edited.length === 1 && comparison.edited[0].to === 'Summer',
    JSON.stringify(comparison).slice(0, 700),
  )

  // S06: real OP Studio WASM component reorder, nested virtual selection, and detach.
  // Seed a reusable component + ref instance into the open interface draft so InterfacePanel
  // compiles it with compilePlan and hands the real `.op` design to OP Studio WASM.
  await panel.getByRole('list', { name: 'Layers' }).getByRole('button', { name: /^Summer Words$/ }).click()
  await panel.getByRole('textbox', { name: 'Words', exact: true }).fill('Summer S06')
  await page.keyboard.press('Tab')
  await page.waitForTimeout(200)
  const injected = await page.evaluate(() => {
    const entry = Object.entries(localStorage).find(([key]) => key.startsWith('theorem.studio.draft.'))
    if (!entry) return false
    const [key, raw] = entry
    const draft = JSON.parse(raw)
    const board = draft.held.design.children.find((one) => one.id === draft.held.artboard)
    if (!board) return false
    draft.held.design.children.push({
      type: 'frame',
      id: 'badge-comp',
      name: 'Badge Component',
      reusable: true,
      x: 440,
      y: 0,
      width: 200,
      height: 36,
      layout: 'horizontal',
      alignItems: 'center',
      padding: [0, 8],
      children: [
        {
          type: 'text',
          id: 'badge-text',
          name: 'Detached badge',
          content: 'Detached badge',
          width: 'fit_content',
          height: 'fit_content',
          fontFamily: 'Inter',
          fontSize: 13,
          fontWeight: 500,
          lineHeight: 1.4,
          textGrowth: 'auto',
          fill: [{ type: 'solid', color: '$ink' }],
        },
      ],
    })
    board.children.push({
      type: 'ref',
      id: 'badge-copy',
      name: 'Badge copy',
      ref: 'badge-comp',
      width: 'fill_container',
      height: 36,
    })
    localStorage.setItem(key, JSON.stringify(draft))
    return true
  })
  check('S06 reusable component and ref instance added to interface draft', injected)
  await page.reload()
  await page.getByRole('tab', { name: 'Interface' }).click()
  await region.waitFor()
  await tool('Design').click()
  await panel.getByText('Drawn differently on a page').waitFor()
  const refLimitText = await panel.getByText(/A page does not draw a copy of a component/).innerText()
  check(
    'S06 InterfacePanel flags ref instance under Drawn differently on a page',
    refLimitText.includes('Badge copy') && refLimitText.includes('Detach it in the canvas'),
    refLimitText,
  )

  await openCanvas()
  const s06Frame = await canvas.locator('iframe').boundingBox()
  // Reorder the component instance layer and confirm all controls stay mapped.
  await panel.getByRole('list', { name: 'Layers' }).getByRole('button', { name: /^Badge copy Component copy$/ }).click()
  await panel.getByRole('button', { name: 'Up', exact: true }).click()
  await says('Everything is applied').waitFor()
  await page.waitForTimeout(500)

  // Double-click the rendered "Detached badge" text inside the ref instance on the real OP Studio
  // canvas to drill into its nested virtual child (`badge-copy__badge-text`).
  const badgeSpot = { x: s06Frame.x + 165, y: s06Frame.y + 532 }
  await page.mouse.dblclick(badgeSpot.x, badgeSpot.y)
  await page.waitForTimeout(300)
  await page.keyboard.press('Escape')
  await panel.getByText('What you chose is inside a component, or is not applied yet. Change it in the canvas.').waitFor({ timeout: 10_000 })
  const hasMutationButtonsForVirtual = await panel.getByRole('button', { name: 'Up', exact: true }).count()
  check(
    'S06 selecting a nested virtual child inside a ref reports component-only notice with no mutation controls',
    hasMutationButtonsForVirtual === 0,
    `mutationButtons=${hasMutationButtonsForVirtual}`,
  )

  // Select the ref instance (`badge-copy`), then click Detach instance in OP Studio WASM's real right rail.
  await panel.getByRole('list', { name: 'Layers' }).getByRole('button', { name: /^Badge copy Component copy$/ }).click()
  await page.waitForTimeout(500)
  await shot(page, 'studio-s06-before-detach')
  // PropertyPanel right rail geometry (1 component -> no Swap row):
  // TOP_BAR(40) + TAB(36) + HEADER(30) + PAD(8) + GoTo(36) + Detach center(15) = 165px.
  await page.mouse.click(s06Frame.x + s06Frame.width - 140, s06Frame.y + 165)
  await says('Not applied yet').waitFor({ timeout: 10_000 })
  await shot(page, 'studio-s06-after-detach')
  await bar('Apply').click()
  await says('Everything is applied').waitFor({ timeout: 15_000 })
  await bar('Close canvas').click()
  await canvas.waitFor({ state: 'detached' })
  await tool('Save').click()
  await page.waitForFunction(() => [...document.querySelectorAll('[data-slot=interface-panel] button')].some((one) => one.textContent === 'Save' && one.disabled))
  const limitsAfterDetach = await panel.getByText(/A page does not draw a copy of a component/).count()
  const detachedWordsVisible = await region.getByText('Detached badge', { exact: true }).count()
  check(
    'S06 real OP Studio WASM detach materializes layers, clears component limit, and renders detached words',
    limitsAfterDetach === 0 && detachedWordsVisible === 1,
    `limits=${limitsAfterDetach} detachedWords=${detachedWordsVisible}`,
  )
  await tool('Use').click()
  await set('Value', 40)
  await set('Increment', 2)
  const s06Run = await run()
  check(
    'S06 all bound controls keep stable mappings and run to 42 after reorder and detach',
    s06Run === 1 && (await said()) === '42',
    `${s06Run} runs, result=${await said()}`,
  )
  await tool('Design').click()

  // S14: again and again, one frame at a time and none left.
  const heap = async () => {
    const client = await page.context().newCDPSession(page)
    await client.send('HeapProfiler.collectGarbage')
    const { usedSize } = await client.send('Runtime.getHeapUsage')
    const { nodes, jsEventListeners, documents } = await client.send('Memory.getDOMCounters')
    await client.detach()
    return { mb: Math.round(usedSize / 1e6), nodes, jsEventListeners, documents }
  }
  // Two graphs, turn about: each round opens the editor on the other one, changes it there and saves.
  const names = [`Other ${Date.now().toString(36)}`, NAME]
  await saveQuickProgram(at, names[0])
  await page.reload()
  const visit = async (name) => {
    await page.getByLabel(`Edit ${name}`, { exact: true }).click()
    await page.waitForFunction((name) => document.querySelector('input[aria-label="Graph name"]')?.value === name, name)
    await page.getByRole('tab', { name: 'Interface' }).click()
    const make = page.getByRole('button', { name: 'Make interface' })
    await make.or(tool('Design')).first().waitFor()
    if (await make.isVisible()) await make.click()
    await tool('Design').click()
  }
  const warm = []
  const saves = []
  let settled
  const rounds = Number(process.env.CANVAS_ROUNDS ?? 20)
  for (let n = 0; n < rounds; n++) {
    await visit(names[n % 2])
    warm.push(await openCanvas())
    await panel.getByRole('list', { name: 'Layers' }).getByRole('button', { name: / Words$/ }).first().click()
    await panel.getByRole('textbox', { name: 'Words', exact: true }).fill(`Round ${n}`)
    await page.keyboard.press('Tab')
    await says('Everything is applied').waitFor()
    await bar('Close canvas').click()
    await canvas.waitFor({ state: 'detached' })
    const from = Date.now()
    await tool('Save').click()
    await page.waitForFunction(() => [...document.querySelectorAll('[data-slot=interface-panel] button')].some((one) => one.textContent === 'Save' && one.disabled))
    saves.push(Date.now() - from)
    if (n === 3) settled = await heap()
  }
  await page.waitForTimeout(500)
  const after = await heap()
  const frames = page.frames().filter((one) => one.url() === 'about:srcdoc').length
  const middle = warm.toSorted((a, b) => a - b)[Math.floor(warm.length / 2)]
  check(`S14 ${rounds} openings leave no frame, and what is held does not grow`, frames === 0 && after.documents <= settled.documents && after.jsEventListeners <= settled.jsEventListeners + 20, `cold ${cold} ms, then ${middle} ms at the median and ${Math.max(...warm)} at most; ${JSON.stringify(settled)} after 4, ${JSON.stringify(after)} at the end`)
  const each = (one) => (after[one] - settled[one]) / Math.max(1, rounds - 4)
  check('S14 nor the page itself: switched, drawn on and saved each time', each('nodes') < 6 && each('jsEventListeners') < 2, `${each('nodes').toFixed(1)} nodes and ${each('jsEventListeners').toFixed(1)} listeners a round; a save took ${saves.toSorted((a, b) => a - b)[Math.floor(saves.length / 2)]} ms at the median`)
}

if (!wanted.has('canvas')) check('no editor file is fetched while the design canvas is off', editorAssets.length === 0, editorAssets.join(' '))
await finish()
