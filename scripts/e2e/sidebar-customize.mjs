// The sidebar over real threads, as the test account: each row names what last
// worked in its thread, and the customize menu takes details off the rows,
// groups the threads by machine or by provider, keeps that over a reload, and
// puts it all back.
//
// Theorem names the machine and the model, so the threads here really run, on
// models from several makers, through the local stand-in:
//
//   E2E_CONTEXT_STANDIN=1 THEOREM_MACHINE_NAME="Studio" bun run e2e:stack
//   bun run e2e:sidebar-customize
//
// Run it again on a stack started with another THEOREM_MACHINE_NAME over the
// same data, and the machine grouping holds both.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { READ, SHOTS, check, finish, open } from './lib.mjs'
import { UI } from './config.mjs'

const WORK = [
  ['Theorem', 'Serve run machines', 'deepseek/deepseek-v4-pro-0813'],
  ['Theorem', 'Trace the journal replay', 'z-ai/glm-5.3'],
  ['Theorem-UI', 'Tighten the thread rows', 'qwen/qwen3.8-flash'],
  ['Theorem-UI', 'Group by provider', 'deepseek/deepseek-v4-flash-0731'],
  ['Platinum', 'Tab lifecycle notes', 'minimax/minimax-m3'],
]

const session = await open('/')
const { context, page } = session
const api = (path, init) =>
  context.request.fetch(`${UI}/api/chat/v1${path}`, { ...READ, ...init })
const json = async (path) => (await api(path)).json()
const { csrfToken } = await json('/bootstrap')
async function write(path, data, revision) {
  const response = await api(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
      'Idempotency-Key': randomUUID(),
      ...(revision !== undefined && { 'If-Match': `"${revision}"` }),
    },
    data,
  })
  if (!response.ok())
    throw new Error(`${path}: ${response.status()} ${await response.text()}`)
  return response.json()
}
const sidebar = () => json('/organization')

// Each run of the scenario adds these threads, on this machine. A workspace's
// first project is its inbox, which the sidebar lists as "No project".
const before = await sidebar()
if (!before.projects.length) await write('/projects', { title: 'Inbox' })
const projects = new Map(before.projects.map((p) => [p.title, p.projectId]))
const started = []
for (const [project, title, model] of WORK) {
  if (!projects.has(project)) {
    const { record } = await write('/projects', { title: project })
    projects.set(project, record.projectId)
  }
  const { record: thread } = await write(
    `/projects/${projects.get(project)}/threads`,
    { title },
  )
  await write(
    `/threads/${thread.threadId}/messages`,
    {
      branchId: thread.selectedBranchId,
      text: 'What is left to do here?',
      model: {
        provider: 'openrouter',
        model,
      },
    },
    thread.revision,
  )
  started.push({ threadId: thread.threadId, model })
}

let threads
const deadline = Date.now() + 90_000
do {
  await page.waitForTimeout(1_000)
  threads = (await sidebar()).threads
} while (
  Date.now() < deadline &&
  started.some(
    ({ threadId }) =>
      threads.find((t) => t.threadId === threadId)?.attention.running !== false,
  )
)
const agents = new Map(threads.map((t) => [t.threadId, t.agent]))
for (const { threadId, model } of started) {
  const agent = agents.get(threadId)
  check(
    `the thread on ${model} says so, with its machine and context use`,
    agent?.model === model &&
      agent.provider === 'openrouter' &&
      Boolean(agent.machine?.kind) &&
      agent.context?.window > 0,
    JSON.stringify(agent),
  )
}

// A first visit's sidebar, whatever an earlier run left (both server preferences and browser storage).
const initialPrefsRes = await api('/preferences')
if (initialPrefsRes.ok()) {
  const initialPrefs = await initialPrefsRes.json()
  if ('sidebar' in initialPrefs) {
    const { revision: prefsRev, sidebar: _sidebar, ...rest } = initialPrefs
    await api('/preferences', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
        'Idempotency-Key': randomUUID(),
        'If-Match': String(prefsRev),
      },
      data: rest,
    })
  }
}
await page.evaluate(() => {
  localStorage.removeItem('theorem-sidebar-prefs')
  localStorage.removeItem('theorem-sidebar-sync-meta')
})
await page.reload({ waitUntil: 'domcontentloaded' })
const panel = page.locator('[data-organize-panel]')
const [first] = started
const row = panel
  .locator(`a[href="/c/${encodeURIComponent(first.threadId)}"]`).first()
const maker = (model) => model.split('/')[0]
const mark = row.locator(`[data-model-mark="${maker(first.model)}"]`)
const shot = (name) =>
  panel.screenshot({ path: join(SHOTS, `sidebar-customize-${name}.png`) })
for (const project of new Set(WORK.map(([name]) => name))) {
  const show = panel.getByRole('button', {
    name: `Show sessions in ${project}`,
    exact: true,
  })
  await panel
    .getByRole('link', { name: project, exact: true })
    .waitFor(READ)
  if (await show.count()) await show.click()
}
await row.waitFor(READ)
check('a row carries its maker’s mark', (await mark.count()) === 1)
check('and how full its context is', /\d+%/.test(await row.innerText()))
await shot('projects')

const menu = page.getByRole('dialog', { name: 'Customize sidebar' })
async function customize(...presses) {
  await page.getByRole('button', { name: 'Customize sidebar' }).click()
  for (const [group, name] of presses)
    await (group ? menu.getByRole('group', { name: group }) : menu)
      .getByRole('button', { name, exact: true })
      .click()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
}
const ROW = 'On each thread'
const BY = 'Threads: Group by'

await customize([ROW, 'Provider'], [ROW, 'Context used'], [ROW, 'Machine'])
const trimmed = async () =>
  (await mark.count()) === 0 && !/\d+%/.test(await row.innerText())
check('provider and context come off the rows', await trimmed())
await page.reload({ waitUntil: 'domcontentloaded' })
await row.waitFor(READ)
check('and stay off after a reload', await trimmed())
await shot('trimmed')

const groups = panel.locator('[data-slot="thread-group"]')
/** Each group's heading with the threads listed under it. */
const listed = () =>
  groups.evaluateAll((all) =>
    all.map((group) => [
      group.querySelector('h3').textContent.trim(),
      [...group.querySelectorAll('a[href^="/c/"]')].map((a) =>
        decodeURIComponent(a.getAttribute('href').slice('/c/'.length)),
      ),
    ]),
  )
/** Whether every thread that ran is under the one heading its run names. */
async function sorted(name, headingOf) {
  await groups.first().waitFor()
  const under = await listed()
  const wrong = [...agents].filter(
    ([threadId, agent]) =>
      agent &&
      under
        .filter(([, ids]) => ids.includes(threadId))
        .map(([heading]) => heading)
        .join() !== headingOf(agent),
  )
  check(
    `every thread is under its ${name}`,
    under.length > 0 && wrong.length === 0,
    under.map(([heading, ids]) => `${heading}: ${ids.length}`).join(', '),
  )
}

await customize([null, 'Restore defaults'], [BY, 'Machine'])
await sorted('machine', ({ machine }) => machine.name)
await shot('machines')

const MAKERS = {
  deepseek: 'DeepSeek',
  minimax: 'MiniMax',
  qwen: 'Qwen',
  'z-ai': 'Z.ai',
}
await customize([BY, 'Provider'])
await sorted('provider', ({ model }) => MAKERS[maker(model)])
await shot('providers')

await customize([null, 'Restore defaults'])
await row.waitFor()
check(
  'Restore defaults brings the projects and every detail back',
  (await groups.count()) === 0 &&
    (await mark.count()) === 1 &&
    /\d+%/.test(await row.innerText()),
)

let restoredPrefs
const syncDeadline = Date.now() + 5_000
do {
  const res = await api('/preferences')
  if (res.ok()) restoredPrefs = await res.json()
  if (
    !restoredPrefs?.sidebar?.prefs?.sections &&
    !restoredPrefs?.sidebar?.prefs?.rowLayout
  )
    break
  await page.waitForTimeout(50)
} while (Date.now() < syncDeadline)
check(
  'Restore defaults syncs back to server preferences',
  !restoredPrefs?.sidebar?.prefs?.sections &&
    !restoredPrefs?.sidebar?.prefs?.rowLayout,
  JSON.stringify(restoredPrefs?.sidebar?.prefs),
)

await finish(session)
