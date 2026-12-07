// Run against scripts/e2e/stack.mjs with E2E_CONTEXT_STANDIN=1.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { STANDIN, UI } from './config.mjs'
import { check, finish, open, SHOTS } from './lib.mjs'
import { turns } from './turns.mjs'

if (process.env.E2E_CONTEXT_STANDIN !== '1')
  throw new Error('The Xanadu oracle requires the local context stand-in')
const session = await open('/')
const { context, page } = session
const chat = turns(session)
const model = 'openrouter/deepseek/deepseek-v4-flash-0731'
const report = { sources: [] }
const shot = (name) =>
  page.screenshot({ path: join(SHOTS, 'xanadu-' + name + '.png') })
const save = () =>
  writeFileSync(
    join(SHOTS, 'xanadu-evidence.json'),
    JSON.stringify(report, null, 2),
  )
const currentThread = () =>
  decodeURIComponent(new URL(page.url()).pathname.split('/').pop())
const block = (text) =>
  page.locator('[data-block-state="settled"]').filter({ hasText: text }).first()
const handle = (node) => node.locator('[data-drag-handle="response-block"]')
async function select(node) {
  await handle(node).press('Shift+Enter')
  report.sources.push(
    await node.evaluate(
      (element, threadId) => ({
        threadId,
        blockId: element.dataset.blockId,
        revisionId: element.dataset.blockRevision,
        messageId: element.dataset.blockMessage,
      }),
      currentThread(),
    ),
  )
  save()
}
const captured = async () => (await fetch(STANDIN + '/__requests')).json()
const firstRequest = (await captured()).length
try {
  assert.ok(
    (await chat.json('/models')).models.some((entry) => entry.ref === model),
    'local model is in catalog',
  )
  await chat.setPreferences([], model)
  await page.reload()
  const main = page.getByRole('textbox', { name: 'Message input' }).first()
  await main.waitFor({ timeout: 60000 })
  await chat.send('How do courtyards cool a house?', { box: main })
  const shade = block('Shade keeps direct sun')
  await shade.waitFor({ timeout: 30000 })
  await shot('before-placement')
  const requestsBeforePlacement = (await captured()).length
  await handle(shade).press('Enter')
  const placed = page.locator('[data-slot="xanadu-margin-item"]').first()
  await placed.waitFor({ timeout: 15000 })
  assert.equal(
    (await captured()).length,
    requestsBeforePlacement,
    'placement did not invoke the model',
  )
  await select(shade)
  await shot('margin')
  const origin = currentThread()
  await page
    .getByRole('button', { name: 'New thread', exact: true })
    .first()
    .click()
  await chat.send('What changes with a thicker wall?', { box: main })
  const mass = block('Thermal mass delays')
  await mass.waitFor({ timeout: 30000 })
  assert.notEqual(currentThread(), origin)
  await select(mass)
  await main.fill('Keep my main draft.')
  const combine = page.getByRole('button', { name: 'Combine 2 into thread' })
  const creation = page.waitForResponse(
    (r) =>
      r.url().endsWith('/discussions/from-seeds') &&
      r.request().method() === 'POST',
  )
  await combine.click()
  const record = (await (await creation).json()).record
  report.discussion = record.thread.threadId
  report.lineage = record.lineage
  save()
  const side = page.getByRole('textbox', { name: 'Reply to side discussion' })
  await side.fill('How do the two ideas work together?')
  await side.press('Enter')
  await page
    .getByText(
      'Shade reduces incoming heat while thermal mass delays the remaining peak.',
      { exact: true },
    )
    .first()
    .waitFor({ timeout: 45000 })
  assert.equal(await main.inputValue(), 'Keep my main draft.')
  await shot('side-discussion')
  const turnsToProvider = (await captured()).slice(firstRequest)
  report.providerRequest = turnsToProvider.at(-1).body
  const wire = JSON.stringify(report.providerRequest)
  for (const source of report.sources)
    assert.ok(
      wire.includes(source.revisionId),
      'exact revision in provider evidence',
    )
  assert.ok(!wire.includes('UNSELECTED_WALL_CANARY'))
  const thread = await chat.json(
    '/threads/' + encodeURIComponent(report.discussion),
  )
  report.run = thread.thread.lastRun
  report.admission = await chat.json(
    '/runs/' + encodeURIComponent(report.run.runId) + '/context-admission',
  )
  save()
  await page.goto(UI + '/c/' + encodeURIComponent(report.discussion))
  await page.reload()
  const pins = (
    await (
      await context.request.get(
        UI +
          '/api/xanadu/v1/threads/' +
          encodeURIComponent(report.discussion) +
          '/placements',
      )
    ).json()
  ).placements
  for (const s of report.sources)
    assert.ok(
      pins.some(
        (p) => p.blockId === s.blockId && p.revisionId === s.revisionId,
      ),
    )
  report.reloaded = pins.map((p) => p.placementId)
  save()
} catch (error) {
  report.failure = String(error.message).split('\n')[0]
  report.requestsThroughFailure = (await captured())
    .slice(firstRequest)
    .map((r) => r.body)
  await shot('failure').catch(() => {})
  save()
  check('Mounted Xanadu flow', false, report.failure)
} finally {
  await finish(session)
}
