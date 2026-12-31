// SOURCING: playwright-core through ./lib, the records and turns helpers beside it, and scripts/e2e/context-standin.mjs as the model (modeled on scripts/e2e/crm-context.mjs).
//
// Theorem Memory and Self-Discovery 1.0 in a real browser, against a real
// rustyred-thg-server running as a node on a made-up home:
//
//   import a session -> see the belief -> correct it -> see it used in a chat
//   turn -> a draft that goes out of date -> a comparison without a person ->
//   Incognito on, reloaded and off -> models off -> archive -> erase.
//
// Data comes only from the made-up session written here, records made through
// the product's own API, and chat. Nothing is put in the store directly.
//
//   E2E_LOCAL_HOME=<empty dir> E2E_CONTEXT_STANDIN=1 E2E_DATA_DIR=<new dir> \
//     THEOREM_JS_CELL=<theorem-js-cell> E2E_SERVER_BIN=<rustyred-thg-server> \
//     node scripts/e2e/stack.mjs
//   E2E_LOCAL_HOME=<the same> E2E_DATA_DIR=<the same> node scripts/e2e/memory-discovery.mjs
//
// Run it on a new data directory: a belief already there is not learned twice.
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { userInfo } from 'node:os'
import { STANDIN, UI } from './config.mjs'
import { composerInput } from './composer-input.mjs'
import { SHOTS, check, finish, log, open } from './lib.mjs'
import { records, reset } from './crm-records.mjs'
import { turns } from './turns.mjs'

const home = process.env.E2E_LOCAL_HOME && resolve(process.env.E2E_LOCAL_HOME)
if (!home || home === userInfo().homedir)
  throw new Error('E2E_LOCAL_HOME names the made-up home the stack was given.')

const run = randomUUID().slice(0, 8)
const session = await open('/')
const { page, problems } = session
const api = records(session)
const chat = turns(session)

/** Every surface at the two widths, dark and light. */
async function shot(name) {
  for (const [width, scheme] of [
    [1440, 'dark'],
    [1440, 'light'],
    [420, 'dark'],
    [420, 'light'],
  ]) {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(SHOTS, `md-${name}-${width}-${scheme}.png`) })
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: 'dark' })
}

const read = (path) =>
  page.evaluate(async (path) => {
    const response = await fetch(path)
    return { status: response.status, body: await response.json().catch(() => null) }
  }, `/api/memory/v1/${path}`)

/** Waits for what the server does on its own time. */
async function until(what, ready, seconds = 90) {
  for (let second = 0; second < seconds; second++) {
    const found = await ready()
    if (found) return found
    await page.waitForTimeout(1000)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

const go = (path) =>
  page.goto(UI + path, { waitUntil: 'domcontentloaded', timeout: 120_000 })
const button = (name, exact = false) =>
  page.getByRole('button', { name, exact }).first()
const see = (text) => page.getByText(text).first().waitFor()
const view = (id) => go(`/index?view=${encodeURIComponent(id)}`)
const panel = (issueKey) =>
  go(`/index?item=${encodeURIComponent(`belief:${issueKey}`)}`)

const beliefAbout = async (predicate) =>
  (await read('beliefs?status=all')).body?.beliefs?.find(
    (belief) => belief.predicate === predicate,
  )

const asked = async () => {
  const requests = await (await fetch(`${STANDIN}/__requests`)).json()
  return JSON.stringify(requests.map((request) => request.body.messages))
}
const forget = () => fetch(`${STANDIN}/__requests`, { method: 'DELETE' })

async function say(message) {
  await forget()
  await go('/')
  await composerInput(page).waitFor()
  await chat.send(message)
  return chat.ended()
}

/** A step that cannot continue is one failure, and the rest still runs. */
async function step(name, body) {
  log(name)
  try {
    await body()
  } catch (error) {
    const lines = String(error).split('\n')
    const what = lines.find((line) => line.includes('waiting for')) ?? ''
    check(name, false, `${lines[0]} ${what.trim()}`)
    await shot(`stuck-${name.replaceAll(' ', '-')}`).catch(() => undefined)
  }
}

// The records a draft and a comparison are about.
const types = await reset(api)
const create = (type, input) =>
  api.verb(types[type].object_type_id, 'create_one', input)
const avery = `person:avery-${run}`
const noor = `person:noor-${run}`
const commitment = `commitment:materials-${run}`
await create('Person', { id: avery, name: 'Avery Quinn' })
await api.graphql('mutation Me($id: String!) { bindSelfPerson(recordId: $id) }', {
  id: avery,
})
await create('Person', { id: noor, name: 'Noor' })
await create('Commitment', {
  id: commitment,
  title: 'Send Noor the materials list',
  owed_by: avery,
  owed_to: noor,
  due: 'Wednesday, Dec 2',
  status: 'open',
})

// A made-up Claude Code session, the only one on the node's home.
const sessionId = randomUUID()
const folder = join(home, '.claude/projects/-made-up-workshop')
mkdirSync(folder, { recursive: true })
writeFileSync(
  join(folder, `${sessionId}.jsonl`),
  ['I always use pnpm for installs, never npm.', 'Run the tests before every commit.']
    .map((content, at) =>
      JSON.stringify({
        type: 'user',
        sessionId,
        cwd: '/made-up/workshop',
        uuid: `u${at}`,
        timestamp: `2026-11-23T10:0${at}:00Z`,
        message: { role: 'user', content },
      }),
    )
    .join('\n'),
)

let packageManager

await step('import a session', async () => {
  const adapters = (await read('sources/adapters')).body.adapters
  check(
    'every folder the node names is inside the made-up home',
    adapters.every((a) => !a.unavailableReason || !a.unavailableReason.includes(userInfo().homedir + '/.')),
  )
  await view('default:sources:coding_history')
  await button('Next', true).click()
  await button('Next', true).click()
  await button('Preview source').click()
  await see('I always use pnpm for installs, never npm.')
  await shot('01-preview')
  await button('Connect source').click()
  await see('Everything read has been dealt with.')
  await shot('02-arrived')
  await button('See your sources').click()
  await see('Claude Code')
  check('the source is listed', true)
  await shot('03-sources')
})

await step('see the belief', async () => {
  packageManager = await until('the belief', () => beliefAbout('package_manager'))
  await view('default:review')
  await see(/pnpm/)
  await shot('04-review')
  await panel(packageManager.issueKey)
  await button('Why', true).click()
  await see('“I always use pnpm for installs”')
  await see(/said by you/)
  const words = await page.locator('body').innerText()
  check('the panel says who said it in words', !/said by identity:|^identity:/m.test(words))
  check('the panel shows no raw server time', !/\[UTC\]/.test(words))
  await shot('05-belief-why')
})

const edit = async (value) => {
  await panel(packageManager.issueKey)
  await button('Edit', true).click()
  await page.getByLabel('Edit belief value').fill(value)
  await button('Save edit').click()
  await until(
    value,
    async () => (await beliefAbout('package_manager'))?.value === value,
  )
}

await step('correct it, and undo the correction', async () => {
  await edit('yarn')
  const reviews = (await read('reviews')).body ?? {}
  const questions = [...(reviews.items ?? []), ...(reviews.later ?? [])]
  check(
    'answering in the panel clears the same question from Review',
    !questions.some((item) => item.issueKey === packageManager.issueKey),
  )
  await shot('06-corrected')
  await button('Undo').click()
  const after = await until(
    'the undo to be answered',
    async () => {
      const belief = await beliefAbout('package_manager')
      return belief?.revision >= 2 ? belief : undefined
    },
  )
  check(
    'Undo brings back what was there before',
    after.value === 'pnpm',
    `value=${after.value} ${after.epistemicBadge}`,
  )
  await shot('06b-undone')
})

await step('correct it', async () => {
  await edit('bun')
  check('the correction is the value now', true)
  await panel(packageManager.issueKey)
  await button('History', true).click()
  await page.getByLabel('As of').waitFor()
  await shot('07-history')
})

await step('see it used in a chat turn', async () => {
  const turn = await say('Which package manager should the workshop project use?')
  check('the turn completes', turn?.outcome === 'completed', turn?.outcome)
  check('the model was given the corrected value', (await asked()).includes('bun'))
  await shot('08-chat')
  await panel(packageManager.issueKey)
  await button('Used in', true).click()
  await page.getByRole('link', { name: 'Open the chat' }).first().waitFor()
  check('Used in names the answer and opens its chat', true)
  await shot('09-used-in')
})

await step('a draft goes out of date', async () => {
  // Approve a date on the exact commitment the draft will use. A coding
  // preference learned from a different source cannot invalidate this draft.
  const move = await say(`Move the materials list ${commitment} to Friday.`)
  check('the date proposal completes', move?.outcome === 'completed', move?.outcome)
  await button('Approve', true).click()
  const deadline = async () => {
    const result = await read(`beliefs?subject=${encodeURIComponent(commitment)}`)
    return result.body?.beliefs?.find(
      (belief) => belief.predicate === 'due' && belief.value === 'Friday',
    )
  }
  const due = await until('the approved Friday deadline', deadline)
  const turn = await say(`Draft a message for ${commitment} to ${noor}`)
  check('the drafting turn completes', turn?.outcome === 'completed', turn?.outcome)
  await button('Approve', true).click()
  const draftLink = page.getByRole('link', { name: 'Open the draft' }).first()
  await draftLink.waitFor()
  const draftId = new URL(await draftLink.getAttribute('href'), UI).searchParams.get('item')
  if (!draftId) throw new Error('The saved draft has no document link')
  check('the approved draft is saved and can be opened', true)
  await shot('10-draft-approved')
  await button('Open belief', true).click()
  await page.waitForTimeout(3000)
  check(
    'the change the approval reports can be opened',
    (await page.getByText(/Could not load this belief/).count()) === 0,
  )
  await shot('10b-change-belief')

  const receipt = await until('the approved draft to reference its deadline', async () => {
    const current = await deadline()
    return current?.issueKey === due.issueKey && current.uses.find(
      (use) => use.targetKind === 'draft' && use.targetId === draftId && !use.stale,
    )
  })
  await staleDraft(due.issueKey, receipt)
})

async function staleDraft(issueKey, receipt) {
  await panel(issueKey)
  await button('Used in', true).click()
  await button(/^Mark as sent/).waitFor()
  await button('More', true).click()
  await page.getByRole('menuitem', { name: /Always wrong/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Always wrong/ }).click()
  // Wait for the write before navigating away. A panel heading can also
  // mention the correction, so check the original receipt and its own tag.
  await until('the same draft receipt to go stale', async () => {
    const { body } = await read(`explain/${encodeURIComponent(issueKey)}`)
    return body?.uses?.some(
      (use) =>
        use.useId === receipt.useId &&
        use.targetId === receipt.targetId &&
        use.revisionUsed === receipt.revisionUsed &&
        use.stale,
    )
  })
  await panel(issueKey)
  await button('Used in', true).click()
  await page.getByText('Out of date', { exact: true }).first().waitFor()
  check(
    'an out-of-date draft is not offered as simply sent',
    (await page.getByRole('button', { name: /^Mark as sent/ }).count()) === 0,
  )
  await shot('11-stale-draft')
  const dispatchPath = `/api/memory/v1/drafts/${encodeURIComponent(receipt.targetId)}/dispatch`
  const [dispatchResponse] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().includes(dispatchPath),
    ),
    button(/^I already sent/).click(),
  ])
  const dispatchStatus = dispatchResponse.status()
  const dispatchBody = await dispatchResponse.json().catch(() => null)
  if (dispatchStatus !== 200 || dispatchBody?.status !== 'marked_sent') {
    throw new Error(
      `Stale draft dispatch returned HTTP ${dispatchStatus} status=${dispatchBody?.status ?? 'none'} basis=${dispatchBody?.basis ?? 'none'} code=${dispatchBody?.code ?? 'none'}`,
    )
  }
  if (dispatchBody?.basis === 'current') {
    throw new Error(
      `Stale draft dispatch unexpectedly accepted basis=current (HTTP ${dispatchStatus} status=${dispatchBody.status})`,
    )
  }
  if (dispatchBody?.basis !== 'revoked' && dispatchBody?.basis !== 'out_of_date') {
    throw new Error(
      `Stale draft dispatch returned unexpected basis=${dispatchBody?.basis ?? 'none'} (HTTP ${dispatchStatus} status=${dispatchBody.status})`,
    )
  }
  await until('the stale draft to clear from active stale uses', async () => {
    const { body } = await read(`explain/${encodeURIComponent(issueKey)}`)
    return !body?.uses?.some(
      (use) => use.useId === receipt.useId && use.stale,
    )
  })
  try {
    await see('Marked as sent')
  } catch (error) {
    const explained = await read(`explain/${encodeURIComponent(issueKey)}`).catch(() => null)
    const usesSummary = (explained?.body?.uses ?? []).map((use) => ({
      kind: use.targetKind,
      stale: use.stale,
      rev: use.revisionUsed,
    }))
    const panelText = (
      await page.locator('aside').first().innerText().catch(() => '')
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 240)
    throw new Error(
      `${String(error).split('\n')[0]} | dispatch=${dispatchStatus}/${dispatchBody?.status}/${dispatchBody?.basis} explainUses=${JSON.stringify(usesSummary)} panel=${JSON.stringify(panelText)}`,
    )
  }
  check(
    'the person can say it was already sent',
    (await page.getByRole('button', { name: /^(I already sent|Mark as sent)/ }).count()) === 0 &&
      (await page.locator('aside').getByRole('link', { name: /^Open draft/ }).count()) === 0,
    `dispatch=${dispatchStatus}/${dispatchBody.status}/${dispatchBody.basis}`,
  )
  await shot('12-already-sent')
  await see('Marked as sent')
}

await step('a comparison without a person', async () => {
  await view(`default:record:person/${noor}`)
  await button('More for Noor').click()
  await page.getByRole('menuitem', { name: 'Try without Noor…' }).click()
  // With nothing ambiguous to settle, the comparison is set up straight away.
  await button('Discard…').waitFor()
  await see(/without/i)
  await shot('14-without-compare')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await button('Open the kept comparison').click()
  await button('Discard…').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Discard', exact: true }).click()
  check('the comparison opens, survives a reload and can be discarded', true)
})

const incognito = () => page.locator('[data-incognito]').first()

await step('incognito on, reload, off', async () => {
  await go('/')
  await incognito().click()
  await page.locator('[data-incognito-disclosure]').first().waitFor()
  await shot('15-incognito')
  await forget()
  // An Incognito turn leaves no run to read back, so the reply on screen is it.
  const box = composerInput(page)
  await box.click()
  await box.fill(`Incognito probe ${run}`)
  await box.press('Enter')
  await page.getByText('I have no saved record about that.').first().waitFor()
  check('the Incognito turn is answered', true)
  check('no belief reaches an Incognito turn', !(await asked()).includes('before every commit'))
  const kept = await page.evaluate(
    (probe) =>
      [localStorage, sessionStorage].flatMap((storage) =>
        Object.keys(storage).filter((key) => `${key}${storage.getItem(key)}`.includes(probe)),
      ),
    `Incognito probe ${run}`,
  )
  check('nothing typed in Incognito is kept by the browser', kept.length === 0, JSON.stringify(kept))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await composerInput(page).waitFor()
  await page.waitForTimeout(3000)
  check('a reload keeps none of the Incognito words', (await page.getByText(`Incognito probe ${run}`).count()) === 0)
  await shot('16-incognito-reloaded')
  await go('/')
  await incognito().waitFor()
  if ((await incognito().getAttribute('data-incognito')) === 'on') await incognito().click()
  await until('Incognito off', async () => (await incognito().getAttribute('data-incognito')) === 'off', 20)
  const after = await say('A normal message after Incognito')
  check('a normal turn works afterwards', after?.outcome === 'completed', after?.outcome)
})

await step('models off', async () => {
  await go('/settings/import')
  await page.getByRole('switch').first().click()
  await until('the setting', async () => (await read('settings')).body.generativeModelsDisabled)
  await shot('17-models-off')
  await forget()
  await go('/')
  const box = composerInput(page)
  await box.click()
  await box.fill(`Held while models are off ${run}`)
  await box.press('Enter')
  await page.getByRole('alert').first().waitFor()
  await page.waitForTimeout(1500)
  check('the words stay in the composer', (await box.innerText()).includes(run) || (await box.inputValue().catch(() => '')).includes(run))
  check('no model is asked', !(await asked()).includes(run))
  await shot('18-models-off-refused')
  await go('/settings/import')
  await page.getByRole('switch').first().click()
  await until('the setting', async () => !(await read('settings')).body.generativeModelsDisabled)
})

await step('export and restore preview', async () => {
  await view('default:sources')
  await button('Options').click()
  await page.getByRole('menuitem', { name: /export/i }).click()
  await button('Export memory').click()
  await button('Download archive').waitFor()
  await shot('19-export')
  const [download] = await Promise.all([page.waitForEvent('download'), button('Download archive').click()])
  const archive = join(SHOTS, `archive-${run}`)
  await download.saveAs(archive)
  await view('default:sources')
  await button('Options').click()
  await page.getByRole('menuitem', { name: /restore/i }).click()
  await page.locator('input[type="file"]').first().setInputFiles(archive)
  await button('Preview restore').click()
  await button('Restore archive').waitFor()
  check('an exported archive can be previewed for restore', true)
  await shot('20-restore-preview')
})

await step('erase', async () => {
  await view('default:sources')
  await page.locator('[aria-label^="Actions for Claude Code"]').first().click()
  await page.getByRole('menuitem', { name: 'Remove imported data…' }).click()
  // A change of width closes a question without answering it, so one width only.
  await page.screenshot({ path: join(SHOTS, 'md-21-erase-ask-1440-dark.png') })
  await page.getByRole('dialog').getByRole('button', { name: 'Yes, remove it' }).click()
  await until('the belief to go', async () => !(await beliefAbout('style:before_commit')))
  check('removing the source removes what was learned from it', true)
  await view('default:sources')
  await page.waitForTimeout(2000)
  await shot('22-erased')
})

log('memory-discovery e2e complete; problems:', problems.length)
await finish(session)
