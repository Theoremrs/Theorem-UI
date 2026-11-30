// Cross-application continuity through the rail (SPEC-THEOREM-ADAPTIVE-SIDEBAR-1.0 A16), as the
// test account in the mounted app: a conversation with history, a draft with an attachment, a
// reading position, a live run, the agent terminal's tabs and, with an IDE host on the stack, a
// bound Herdr shell. The person goes Home -> IDE -> Notes -> Home through the rail and back and
// forward through history; every one of those must be the same thing afterwards.
//
// The Herdr part needs the stack started with E2E_IDE_HOST_BIN and E2E_HERDR_HC (see stack.mjs);
// without them that part is reported as not run, with the reason.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DATA_DIR, UI } from './config.mjs'
import { READ, check, finish, log, open } from './lib.mjs'
import { HOST_ROOT, coreTerminals, hostApi, hostUp, ideHostEnabled, setPrincipals } from './ide-host.mjs'
import { turns } from './turns.mjs'

const run = randomUUID().slice(0, 8)
const pause = (ms) => new Promise((settle) => setTimeout(settle, ms))
const session = await open('/', { browser: 'firefox' })
const { page, context } = session
const chat = turns(session)
const call = (path, init = {}) => context.request.fetch(`${UI}/api/chat/v1${path}`, { ...READ, ...init })
const write = async (method, path, data) =>
  call(path, {
    method,
    data,
    headers: {
      'X-CSRF-Token': (await (await call('/bootstrap')).json()).csrfToken,
      'Idempotency-Key': randomUUID(),
      'Content-Type': 'application/json',
    },
  })
await page.setViewportSize({ width: 1440, height: 900 })
await page.locator('nav[aria-label="Modes"]').first().waitFor({ state: 'attached', timeout: 400_000 })

// ---- A conversation with enough history to scroll ----------------------------
const projects = (await (await call('/projects')).json()).items
const project = projects.find((p) => p.provenance !== 'inbox') ?? projects[0]
const made = await (await write('POST', `/projects/${project.projectId}/threads`, { title: `Continuity ${run}` })).json()
let threadId = made.record?.threadId ?? made.thread?.threadId ?? made.threadId
await page.goto(`${UI}/c/${threadId}`, { waitUntil: 'domcontentloaded' })
await page.getByRole('textbox').first().waitFor({ timeout: 120_000 })
await page.waitForTimeout(1_500)
await chat.send('Write twelve short numbered paragraphs about rivers, one sentence each.')
await chat.ended()
// The conversation is whichever thread the page is on once it has a message.
const onPage = decodeURIComponent(new URL(page.url()).pathname.split('/').pop())
if (onPage !== threadId) log(`the composer wrote to ${onPage}, not the created ${threadId}`)
threadId = onPage
await chat.send('Now write twelve more about mountains, numbered thirteen to twenty-four.')
await chat.ended()

// ---- Reading position, a live run, a draft with an attachment, a terminal tab ----
const anchor = () =>
  page.evaluate(() => {
    const viewport = [...document.querySelectorAll('[data-message-id]')][0]?.closest('[data-radix-scroll-area-viewport], .overflow-y-auto, [class*="overflow-y"]')
    const messages = [...document.querySelectorAll('[data-message-id]')]
    const top = viewport?.getBoundingClientRect().top ?? 0
    const first = messages.find((m) => m.getBoundingClientRect().bottom > top + 8)
    return { scrollTop: Math.round(viewport?.scrollTop ?? -1), firstShown: first?.dataset.messageId ?? null, messages: messages.length }
  })
// A run still going while the person leaves, sent from the composer; the draft goes in after it.
{
  // Sent by hand: chat.send waits for the run's acting record, which lands close to its end.
  const box = page.getByRole('textbox').first()
  await box.click()
  await box.fill('Write a long story of about three thousand words about a lighthouse keeper, in many short chapters.')
  await page.keyboard.press('Enter')
  for (let look = 0; look < 40; look++) {
    const current = await (await call(`/threads/${threadId}`)).json()
    if (current.thread?.activeRunId) break
    await page.waitForTimeout(500)
  }
}
await page.evaluate(() => {
  const message = [...document.querySelectorAll('[data-message-id]')][1]
  message?.scrollIntoView({ block: 'start' })
})
await page.waitForTimeout(800)
const fixture = join(DATA_DIR, `continuity-${run}.txt`)
mkdirSync(DATA_DIR, { recursive: true })
writeFileSync(fixture, `continuity fixture ${run}\n`)
const chooser = page.waitForEvent('filechooser')
await page.getByRole('button', { name: 'Add Attachment' }).first().click()
await (await chooser).setFiles(fixture)
await page.waitForTimeout(1_500)
const box = page.getByRole('textbox').first()
await box.click()
await page.keyboard.type(`continuity draft ${run}`)
await page.evaluate(async (projectId) => {
  const { useShell } = await import('/src/components/shell/shell-state.ts')
  const shell = useShell.getState()
  if (!shell.terminalTabs[projectId]?.tabs.length) shell.openTerminalTab(projectId)
}, project.projectId)

const state = async () =>
  page.evaluate(async (threadId) => {
    const { useShell } = await import('/src/components/shell/shell-state.ts')
    const shell = useShell.getState()
    // Only what the person can see: a hidden page keeps its own composer mounted.
    const shown = (e) => e.getClientRects().length > 0 && !e.closest('[inert]')
    const draft = [...document.querySelectorAll('[contenteditable="true"], textarea')]
      .filter(shown)
      .map((e) => e.value ?? e.textContent)
      .find((t) => t?.includes('continuity draft')) ?? null
    const stored = [...document.querySelectorAll('[contenteditable="true"], textarea')]
      .map((e) => e.value ?? e.textContent)
      .find((t) => t?.includes('continuity draft')) ?? null
    return {
      path: decodeURIComponent(location.pathname),
      draft,
      stored,
      attachments: [...document.querySelectorAll('.aui-attachment-tile')].filter(shown).map((t) => t.textContent.trim()).filter(Boolean),
      project: shell.projectId,
      chatThreadId: shell.chatThreadId,
      terminal: JSON.stringify(shell.terminalTabs[shell.projectId] ?? null),
      selectedRow: !!document.querySelector(`[data-nav-panel] :is(a[href="/c/${threadId}"], a[href="/c/${encodeURIComponent(threadId)}"])[aria-current]`),
    }
  }, threadId)
const live = async () => {
  const current = await (await call(`/threads/${threadId}`)).json()
  return { active: current.thread?.activeRunId ?? null, last: current.thread?.lastRun?.runId ?? null }
}

const before = { ...(await state()), anchor: await anchor(), run: await live() }
log('before', JSON.stringify(before))
check('the draft and its attachment are in the composer', before.draft?.includes(run) && before.attachments.some((a) => a.includes(`continuity-${run}`)), JSON.stringify(before.attachments))
check('a run is live before leaving', Boolean(before.run.active), JSON.stringify(before.run))

// ---- Herdr shell, when the stack has an IDE host -----------------------------
let herdr
if (ideHostEnabled && (await hostUp())) {
  const identity = await (await context.request.get(`${UI}/api/environment/v1/bootstrap`, READ)).json()
  setPrincipals([identity.principalId])
  const workspaces = await hostApi('GET', '/workspaces')
  // The workbench's workspace is the conversation's project.
  const workspace = project.projectId.replaceAll(':', '-')
  log('host workspaces', JSON.stringify(workspaces.json ?? workspaces.status).slice(0, 300))
  // The host serves a workspace from its checkout under the host root, as the workbench scenario lays it out.
  mkdirSync(join(HOST_ROOT, workspace, 'checkout'), { recursive: true })
  const activated = await hostApi('POST', '/workspaces', { workspace_id: workspace })
  log('host opened the workspace', String(activated.status), String(activated.text ?? '').slice(0, 160))
  const opened = await hostApi('POST', `/workspaces/${workspace}/operations/terminal.open`, { backend: 'herdr', name: `continuity-${run}`, cols: 120, rows: 30 })
  herdr = { workspace, session: opened?.json?.session, status: opened?.status, answer: String(opened?.text ?? '').slice(0, 200), core: coreTerminals().map((t) => t.address) }
  log('herdr shell', JSON.stringify(herdr))
}

// ---- The trip ------------------------------------------------------------------
const rail = (name) => page.locator(`nav[aria-label="Modes"] :is(a,button)[aria-label="${name}"]`).first()
const trip = []
for (const name of ['IDE', 'Notes', 'Home']) {
  await rail(name).click()
  await page.waitForTimeout(2_500)
  trip.push({ name, ...(await state()) })
}
await page.waitForTimeout(1_500)
const returned = { ...(await state()), anchor: await anchor(), run: await live() }
await page.goBack()
await page.waitForTimeout(1_500)
await page.goForward()
await page.waitForTimeout(2_000)
const forward = { ...(await state()), anchor: await anchor() }
log('trip', JSON.stringify(trip))
log('returned', JSON.stringify(returned))
log('after back and forward', JSON.stringify(forward))

for (const [when, now] of [['after the trip', returned], ['after back and forward', forward]]) {
  check(`the same conversation is open ${when}`, now.path === `/c/${threadId}` && now.chatThreadId === threadId, now.path)
  check(`the draft is intact ${when}`, now.draft === before.draft, JSON.stringify(now.draft))
  check(`the attachment is still on the draft ${when}`, JSON.stringify(now.attachments) === JSON.stringify(before.attachments), JSON.stringify(now.attachments))
  check(`the project is unchanged ${when}`, now.project === before.project)
  check(`the agent terminal's tabs and their threads are the same ${when}`, now.terminal === before.terminal, now.terminal)
  check(`the conversation's row is still the selected one ${when}`, now.selectedRow)
  check(
    `the reading position is where it was ${when}`,
    now.anchor.firstShown === before.anchor.firstShown && Math.abs(now.anchor.scrollTop - before.anchor.scrollTop) <= 4,
    `${JSON.stringify(before.anchor)} -> ${JSON.stringify(now.anchor)}`,
  )
}
check(
  'the run that was live is the same run afterwards (still going, or ended as itself)',
  returned.run.active === before.run.active || returned.run.last === before.run.active,
  `${JSON.stringify(before.run)} -> ${JSON.stringify(returned.run)}`,
)
for (const step of trip)
  check(`the draft stays in the composer's store while ${step.name} shows`, step.chatThreadId === threadId && step.stored === before.draft, `${step.name}: ${step.chatThreadId} ${JSON.stringify(step.stored)}`)

if (herdr?.session) {
  const after = coreTerminals().map((t) => t.address)
  const same = await hostApi('GET', `/workspaces/${herdr.workspace}/terminals`)
  check('the Herdr shell is the same core terminal after the trip', herdr.core.every((address) => after.includes(address)), `${herdr.core} -> ${after}`)
  check('the host still lists the shell', JSON.stringify(same.json ?? '').includes(herdr.session), String(same.status))
} else {
  log(`not run: Herdr shell identity (${ideHostEnabled ? 'the host did not open a shell: ' + JSON.stringify(herdr) : 'the stack has no IDE host'})`)
}

// ---- Leave the account as found ---------------------------------------------
await page.getByRole('textbox').first().click()
await page.keyboard.press('Meta+a')
await page.keyboard.press('Backspace')
for (const remove of await page.getByRole('button', { name: /Remove attachment/i }).all()) await remove.click().catch(() => {})
await pause(500)
await finish(session)
