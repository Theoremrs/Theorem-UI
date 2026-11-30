// The sidebar against the real stack (SPEC-THEOREM-ADAPTIVE-SIDEBAR-1.0 A05, A08):
//
// - A05: a reply that lands while its thread is off screen reads unread on
//   Theorem and in the sidebar; looking clears it; selection, unread and
//   attention are separate marks on one row.
// - A08: another tenant's thread cannot be listed, read or acted on from this
//   account; the Activity provider is removed from the running app while a run
//   continues, its placed module names itself unavailable, and reinstalling
//   the provider brings the module back.
//
// Needs the stack with the other account admitted (E2E_FOREIGN_TENANT=1) and a
// server that serves the organization routes.
import { randomUUID } from 'node:crypto'
import { OTHER_ACCOUNT, UI } from './config.mjs'
import { READ, check, finish, log, open } from './lib.mjs'
import { turns } from './turns.mjs'

const run = randomUUID().slice(0, 8)
const LOOK_MS = 2_000

/** Writes as the signed-in browser of `session`. */
function api({ context }) {
  const call = (path, init = {}) =>
    context.request.fetch(`${UI}/api/chat/v1${path}`, { ...READ, ...init })
  const writing = async (extra = {}) => ({
    'X-CSRF-Token': (await (await call('/bootstrap')).json()).csrfToken,
    'Idempotency-Key': randomUUID(),
    'Content-Type': 'application/json',
    ...extra,
  })
  const write = async (method, path, data) =>
    call(path, { method, headers: await writing(), data })
  return { call, write, json: async (path) => (await call(path)).json() }
}

// ---- Another tenant's thread -------------------------------------------------
const other = await open('/', { account: OTHER_ACCOUNT })
const theirs = api(other)
const theirProject = await (
  await theirs.write('POST', '/projects', { title: `Foreign ${run}`, instructions: '' })
).json()
const foreignProjectId = theirProject.project?.projectId ?? theirProject.projectId
const theirThread = await (
  await theirs.write('POST', `/projects/${foreignProjectId}/threads`, {
    title: `Foreign thread ${run}`,
  })
).json()
const foreignThreadId = theirThread.thread?.threadId ?? theirThread.threadId
check('the other tenant holds a thread of its own', Boolean(foreignThreadId), foreignThreadId)
await other.browser.close()

// ---- This account ------------------------------------------------------------
const session = await open('/', { browser: 'firefox' })
const { page } = session
const mine = api(session)
const chat = turns(session)
await page.locator('nav[aria-label="Modes"]').first().waitFor({ timeout: 400_000 })

const organization = await mine.json('/organization')
check('Theorem serves the organization here', Array.isArray(organization.threads))
check(
  'the organization lists nothing of the other tenant',
  !JSON.stringify(organization).includes(foreignThreadId) &&
    !JSON.stringify(organization).includes(`Foreign ${run}`),
)
await page.waitForTimeout(2_000)
check(
  'the sidebar shows nothing of the other tenant',
  (await page.getByText(`Foreign thread ${run}`).count()) === 0 &&
    (await page.locator(`[data-session="${foreignThreadId}"]`).count()) === 0,
)
const refused = {
  read: (await mine.call(`/threads/${foreignThreadId}`)).status(),
  listProject: (await mine.call(`/projects/${foreignProjectId}/threads`)).status(),
  seen: (await mine.write('POST', `/threads/${foreignThreadId}/seen`)).status(),
  marks: (await mine.write('POST', `/threads/${foreignThreadId}/marks`, { unread: true })).status(),
  rename: (await mine.write('PATCH', `/threads/${foreignThreadId}`, { title: 'taken' })).status(),
  placement: (
    await mine.write('POST', `/threads/${foreignThreadId}/placement`, { add: [] })
  ).status(),
}
log('foreign thread answers', JSON.stringify(refused))
check(
  'every read and act on the foreign thread is refused',
  Object.values(refused).every((status) => status === 403 || status === 404),
  JSON.stringify(refused),
)
const after = await open('/', { account: OTHER_ACCOUNT })
const still = await api(after).json(`/threads/${foreignThreadId}`)
check('the foreign thread is unchanged', still.thread?.title === `Foreign thread ${run}`, still.thread?.title)
await after.browser.close()

// ---- Unread: a reply that lands off screen ----------------------------------
const inbox = organization.projects.find((p) => p.isInbox) ?? organization.projects[0]
const made = await (
  await mine.write('POST', `/projects/${inbox.projectId}/threads`, { title: `Away ${run}` })
).json()
const awayId = made.thread?.threadId ?? made.threadId
await page.goto(`${UI}/c/${awayId}`, { waitUntil: 'domcontentloaded' })
await page.getByRole('textbox').first().waitFor({ timeout: 120_000 })
await page.waitForTimeout(1_500)
const sent = await chat.send('Reply with the single word: ready.')
check('a run started in the away thread', Boolean(sent.run?.runId))
// Leave for a new chat while the reply is still being written.
await page.goto(`${UI}/`, { waitUntil: 'domcontentloaded' })
let ended
for (let look = 0; look < 150 && !ended; look++) {
  const current = await mine.json(`/threads/${awayId}`).catch(() => undefined)
  if (current && !current.thread?.activeRunId && current.thread?.lastRun?.outcome)
    ended = current.thread.lastRun
  else await page.waitForTimeout(LOOK_MS)
}
let entry
for (let look = 0; look < 30; look++) {
  entry = (await mine.json('/organization')).threads.find((t) => t.threadId === awayId)
  if (entry?.unread) break
  await page.waitForTimeout(LOOK_MS)
}
log('away thread after its run', JSON.stringify({ ended: ended?.outcome, unread: entry?.unread }))
check('Theorem says the away thread is unread', entry?.unread === true)
const row = page.locator(`[data-session="${awayId}"], a[href="/c/${awayId}"]`).first()
await page.waitForTimeout(16_000)
check(
  'its sidebar row shows the unread mark',
  (await row.getAttribute('data-unread').catch(() => null)) === 'true' ||
    (await row.locator('[data-unread-mark]').count()) > 0 ||
    (await page.locator(`a[href="/c/${awayId}"][data-unread]`).count()) > 0,
)
await page.screenshot({ path: '/Volumes/SSD Samsung/tmp/adaptive-sidebar-shots/states/unread-row.png' })

// Selected and unread at once: the IDE covers the open conversation.
await page.goto(`${UI}/c/${awayId}`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(4_000)
let cleared
for (let look = 0; look < 15; look++) {
  cleared = (await mine.json('/organization')).threads.find((t) => t.threadId === awayId)
  if (cleared && !cleared.unread) break
  await page.waitForTimeout(LOOK_MS)
}
check('looking at the thread clears unread on Theorem', cleared?.unread === false)
check(
  'the open row is selected and not marked unread',
  (await page.locator(`a[href="/c/${awayId}"][aria-current]`).count()) > 0 &&
    (await page.locator(`a[href="/c/${awayId}"][data-unread]`).count()) === 0,
)
const marked = await mine.write('POST', `/threads/${awayId}/marks`, { unread: true })
check('the owner can mark it unread', marked.ok(), String(marked.status()))
await page.getByRole('link', { name: /^IDE$|Workbench/ }).first().click().catch(() => {})
await page.waitForTimeout(18_000)
const ideRow = page.locator(`[data-session="${awayId}"]`).first()
const ideState = {
  selected: (await ideRow.getAttribute('aria-current').catch(() => null)) === 'page',
  unread: (await ideRow.getAttribute('data-unread').catch(() => null)) === 'true',
}
log('IDE row while the conversation is covered', JSON.stringify(ideState))
check('in the IDE the covered open session is selected and unread together', ideState.selected && ideState.unread, JSON.stringify(ideState))
await page.screenshot({ path: '/Volumes/SSD Samsung/tmp/adaptive-sidebar-shots/states/selected-unread-ide.png' })
await mine.write('POST', `/threads/${awayId}/seen`)

// ---- Provider removal while a run continues ---------------------------------
await page.goto(`${UI}/c/${awayId}`, { waitUntil: 'domcontentloaded' })
await page.getByRole('textbox').first().waitFor({ timeout: 120_000 })
const arranged = await page.evaluate(async () => {
  const { useShell } = await import('/src/components/shell/shell-state.ts')
  const { useNavigationCatalog } = await import('/src/lib/navigation/registry.ts')
  const chat = useNavigationCatalog.getState().compositions.find((c) => c.id === 'chat')
  const own = useShell.getState().navigation.chat
  const placed = own ?? chat.modules
  useShell.getState().setNavigation('chat', [
    ...placed.filter((m) => m.id !== 'in-progress'),
    { id: 'in-progress', module: 'theorem.activity.in-progress', label: 'In progress' },
  ])
  return own ?? null
})
await chat.send('Count slowly from one to forty, one number per line.')
const busy = await mine.json(`/threads/${awayId}`)
check('a run is working before the provider goes', Boolean(busy.thread?.activeRunId), busy.thread?.activeRunId)
const module = page.locator('[data-nav-instance="in-progress"]').first()
await module.waitFor({ timeout: 20_000 })
const before = await module.innerText()
await page.evaluate(async () => {
  const { useNavigationCatalog } = await import('/src/lib/navigation/registry.ts')
  useNavigationCatalog.setState((catalog) => ({
    providers: catalog.providers.filter((p) => p.id !== 'theorem.activity'),
    modules: catalog.modules.filter((m) => m.provider !== 'theorem.activity'),
  }))
})
await page.waitForTimeout(800)
const gone = await module.innerText()
const runAfterRemoval = await mine.json(`/threads/${awayId}`)
const removeAction = await module.getByRole('button', { name: 'Remove In progress' }).count()
log('module with its provider removed:', JSON.stringify(gone))
check('the placed module names itself unavailable', gone.includes('In progress is not available'), gone)
check('it offers its own removal', removeAction === 1)
check(
  'the run carries on with the provider gone',
  Boolean(runAfterRemoval.thread?.activeRunId) || runAfterRemoval.thread?.lastRun?.runId === busy.thread?.activeRunId,
)
await page.screenshot({ path: '/Volumes/SSD Samsung/tmp/adaptive-sidebar-shots/states/provider-removed.png' })
await page.evaluate(async () => {
  const { installActiveWork } = await import('/src/components/organize/active-work.tsx')
  installActiveWork()
})
await page.waitForTimeout(800)
const back = await module.innerText()
log('module after the provider returns:', JSON.stringify(back.slice(0, 120)))
check('reinstalling the provider brings the module back', !back.includes('not available') && back.includes('In progress'), back.slice(0, 80))
check(
  'the placement survived removal and return',
  await page.evaluate(async () => {
    const { useShell } = await import('/src/components/shell/shell-state.ts')
    return (useShell.getState().navigation.chat ?? []).some((m) => m.id === 'in-progress')
  }),
)
// Put the person's own arrangement back as it was.
await page.evaluate(async (own) => {
  const { useShell } = await import('/src/components/shell/shell-state.ts')
  if (own) useShell.getState().setNavigation('chat', own)
  else useShell.getState().restoreNavigation('chat')
}, arranged)
await chat.ended({ looks: 60 }).catch(() => undefined)
await finish(session)
