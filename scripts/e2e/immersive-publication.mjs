// SOURCING: playwright-core (as scripts/e2e/lib.mjs drives it) and lib.mjs's
// signed-in `open`, check and finish. The mounted journey of the Theorem
// landing publication (SPEC-THEOREM-LANDING-EXPERIENCE-1.1, M1), run against a
// stack started by scripts/e2e/stack.mjs with
// THEOREM_IMMERSIVE_PUBLICATIONS_ENABLED=1, after
// scripts/immersive/publish-landing.ts has published the App at E2E_SLUG.
//
//   E2E_SLUG=join node scripts/e2e/immersive-publication.mjs
//
// Two people, in two browser contexts:
// - An anonymous visitor, in a fresh context with no stored state (it is never
//   signed in): the page and its fallback load, the workspace slot invites
//   sign-in, and nothing is sent.
// - The signed-in test account: sends a new prompt in the publication's live
//   workspace, drags the stored message onto the page's "Expand here", sees
//   the branch and the scene change, and reloads to find the work retained.
//
// Corrections the handoff requires of this runner: a page error, a Vite
// overlay or an unexpected API refusal in the publication fails the scenario
// (nothing is removed to get a clean capture), and the anonymous context is
// checked to be anonymous. With E2E_SCRIPTED_MODEL the replies come from the
// scripted model: that run proves wiring, never live-provider acceptance.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { DATA_DIR, UI } from './config.mjs'
import { SHOTS, check, finish, log, open } from './lib.mjs'

const SLUG = process.env.E2E_SLUG ?? 'join'
const PROMPT =
  process.env.E2E_PROMPT ??
  'What would a different way of organizing my research look like?'
const SCRIPTED = Boolean(process.env.E2E_SCRIPTED_MODEL)
const shots = join(SHOTS, 'immersive-publication')
mkdirSync(shots, { recursive: true })
const evidence = { slug: SLUG, scripted: SCRIPTED, ui: UI, steps: [] }
const step = (name, detail = {}) => {
  evidence.steps.push({ name, at: new Date().toISOString(), ...detail })
  log(name, JSON.stringify(detail))
}

/** The publication's frame: an opaque-origin sandbox Playwright still reaches. */
async function appFrame(page) {
  const handle = await page.waitForSelector(
    'section[aria-label$="interactive version"] iframe',
    { timeout: 120_000 },
  )
  const frame = await handle.contentFrame()
  await frame.waitForSelector('#world', { timeout: 120_000 })
  return frame
}

/** Scrolls the App to the start of a beat, as its own chapter buttons do. */
async function goToBeat(frame, beat) {
  await frame.evaluate((id) => {
    const button = document.querySelector(`#chapters button[data-beat="${id}"]`)
    button?.click()
  }, beat)
  await frame.waitForTimeout(1500)
}

/** Strict watchers: any page error, overlay or unexpected API refusal is a failure. */
// The composer reads whether dictation is configured; this server answers 404
// (and 401 signed out). That read is the composer's own, outside the publication.
const COMPOSER_READS = [/^\/api\/chat\/v1\/dictation\/status$/]

function watch(page, label, allowed = []) {
  allowed = [...allowed, ...COMPOSER_READS]
  const seen = []
  page.on('pageerror', (error) =>
    seen.push(`${label} pageerror: ${String(error).slice(0, 240)}`),
  )
  page.on('response', (response) => {
    const url = response.url()
    if (response.status() < 400 || !url.startsWith(UI)) return
    const path = url.replace(UI, '')
    if (allowed.some((pattern) => pattern.test(path))) return
    seen.push(
      `${label} ${response.status()} ${response.request().method()} ${path.slice(0, 100)}`,
    )
  })
  return seen
}

// ---------------------------------------------------------------------------
// The anonymous visitor: fresh context, no storage state, never signed in.
// ---------------------------------------------------------------------------
{
  const browser = await chromium.launch({ channel: 'chromium' })
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  const page = await context.newPage()
  // A signed-out read of the session is the expected answer, not a failure.
  const seen = watch(page, 'anonymous', [
    /^\/api\/chat\/v1\/(bootstrap|projects)/,
    /^\/api\/auth\//,
  ])
  const html = await (await context.request.get(`${UI}/p/${SLUG}`)).text()
  check(
    'anonymous: the server page carries the fallback text',
    html.includes('Explore an idea. Build something. Keep going.'),
  )
  await page.goto(`${UI}/p/${SLUG}`, {
    waitUntil: 'domcontentloaded',
    timeout: 120_000,
  })
  const boot = await context.request.get(`${UI}/api/chat/v1/bootstrap`)
  check(
    'anonymous: the context has no session',
    boot.status() === 401,
    `bootstrap ${boot.status()}`,
  )
  const frame = await appFrame(page)
  await page.waitForTimeout(4000)
  await page.screenshot({ path: join(shots, '01-anonymous-hero.png') })
  const stage = await frame.locator('#stage-name').innerText()
  const backend = await frame.locator('#stage-backend').innerText()
  step('anonymous hero', { stage, backend })
  check(
    'anonymous: the hero program runs',
    ['relax', 'settle'].includes(stage),
    stage,
  )
  await goToBeat(frame, 'reveal')
  await page.screenshot({ path: join(shots, '02-anonymous-reveal.png') })
  await goToBeat(frame, 'work')
  await page.waitForTimeout(1500)
  await page.screenshot({ path: join(shots, '03-anonymous-work.png') })
  const invite = page.getByRole('link', { name: 'Sign in to try it' })
  check(
    'anonymous: the workspace invites sign-in, honestly',
    await invite.isVisible().catch(() => false),
  )
  const composers = await page
    .locator(
      '[data-surface-kind="thread"] [contenteditable="true"], [data-surface-kind="thread"] textarea',
    )
    .count()
  check(
    'anonymous: no composer is offered without a session',
    composers === 0,
    `${composers} composers`,
  )
  await goToBeat(frame, 'ending')
  await page.waitForTimeout(1500)
  await page.screenshot({ path: join(shots, '04-anonymous-ending.png') })
  const ending = await frame.locator('#t-ending').innerText()
  check(
    'anonymous: the ending is the honest no-work state',
    ending === 'Make it yours.',
    ending,
  )
  check(
    'anonymous: no unexpected page or API errors',
    seen.length === 0,
    seen.join(' | '),
  )
  await browser.close()
}

// ---------------------------------------------------------------------------
// The signed-in test account: prompt, expand, scene change, reload.
// ---------------------------------------------------------------------------
const session = await open(`/p/${SLUG}`)
const { page } = session
const seen = watch(page, 'signed-in')
const frame = await appFrame(page)
await goToBeat(frame, 'work')
const thread = page.locator('[data-surface-kind="thread"]')
await thread
  .locator('[contenteditable="true"], textarea')
  .first()
  .waitFor({ timeout: 120_000 })
await page.screenshot({ path: join(shots, '05-signed-in-work.png') })
const before = await page.evaluate(
  (slug) => localStorage.getItem(`theorem:publication-thread:${slug}`),
  SLUG,
)
step('signed-in workspace open', {
  threadBefore: before ? 'kept from an earlier run' : 'none yet',
})

// A suggestion fills the draft and sends nothing; the person sends.
const composer = thread.locator('[contenteditable="true"], textarea').first()
await composer.click()
await page.keyboard.type(PROMPT)
await page.keyboard.press('Enter')
const userMessages = thread.locator('[data-role="user"]')
await userMessages.last().waitFor({ timeout: 60_000 })
step('prompt sent', { prompt: PROMPT })
await page.waitForFunction(
  (slug) => Boolean(localStorage.getItem(`theorem:publication-thread:${slug}`)),
  SLUG,
  { timeout: 120_000 },
)
// The reply settles: the page's own ending reads a settled answer from the
// scene events (message.settled), which is the canonical signal here.
await frame.waitForFunction(
  () =>
    /answer/.test(document.querySelector('#ending-text')?.textContent ?? ''),
  null,
  { timeout: 600_000, polling: 1000 },
)
await page.waitForTimeout(2500)
await page.screenshot({ path: join(shots, '06-signed-in-replied.png') })
const workNote = await frame.locator('#work-note').innerText()
step('scene after the reply', { workNote })
check(
  'signed-in: the page counts the asked question from scene events',
  /asked one question|asked \d+ questions/.test(workNote),
  workNote,
)

// Expand: drag the stored message onto the page's Expand here.
await goToBeat(frame, 'expand')
await page.waitForTimeout(1200)
const handle = thread.locator('[data-drag-handle="user-message"]').last()
await userMessages.last().hover()
await handle.waitFor({ state: 'attached', timeout: 60_000 })
const from = await handle.boundingBox()
const slot = await page
  .locator('[data-surface-kind="xanadu-branch"]')
  .boundingBox()
check(
  'signed-in: Expand here is on the page beside the workspace',
  Boolean(from && slot && slot.width > 0),
)
if (from && slot) {
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++)
    await page.mouse.move(
      from.x + ((slot.x + slot.width / 2 - from.x) * i) / 12,
      from.y + ((slot.y + 40 - from.y) * i) / 12,
    )
  const target = page.locator('[data-slot="xanadu-expand-target"]')
  await target.waitFor({ timeout: 10_000 })
  const box = await target.boundingBox()
  if (box)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
      steps: 4,
    })
  await page.screenshot({ path: join(shots, '07-signed-in-dragging.png') })
  await page.mouse.up()
}
const rail = page.locator(
  '[data-surface-kind="xanadu-branch"] [data-slot="xanadu-side-rail"]',
)
await rail.waitFor({ timeout: 120_000 }).catch(() => {})
check(
  'signed-in: the branch opens in the page region',
  await rail.isVisible().catch(() => false),
)
await page.waitForTimeout(8000)
await page.screenshot({ path: join(shots, '08-signed-in-branch.png') })
await goToBeat(frame, 'follow')
const followNote = await frame.locator('#follow-note').innerText()
step('scene after the expansion', { followNote })
check(
  'signed-in: the page draws the branch from its event',
  /a branch|\d+ branches/.test(followNote),
  followNote,
)

// Reload: the same conversation comes back; nothing is sent again.
const kept = await page.evaluate(
  (slug) => localStorage.getItem(`theorem:publication-thread:${slug}`),
  SLUG,
)
await page.reload({ waitUntil: 'domcontentloaded' })
const again = await appFrame(page)
await page
  .locator('[data-surface-kind="thread"] [data-role="user"]')
  .first()
  .waitFor({ timeout: 120_000 })
const after = await page.evaluate(
  (slug) => localStorage.getItem(`theorem:publication-thread:${slug}`),
  SLUG,
)
check(
  'signed-in: reload reopens the same conversation',
  kept !== null && kept === after,
)
const retained = await page.locator('[data-surface-kind="thread"]').innerText()
check(
  'signed-in: the prompt is retained after reload',
  retained.includes(PROMPT.slice(0, 40)),
)
await goToBeat(again, 'ending')
await page.waitForTimeout(2000)
await page.screenshot({ path: join(shots, '09-signed-in-ending.png') })
const ending = await again.locator('#t-ending').innerText()
check(
  "signed-in: the ending reads the visitor's own work",
  ending === 'Keep what you started.',
  ending,
)
check(
  'signed-in: no unexpected page or API errors',
  seen.length === 0,
  seen.join(' | '),
)
writeFileSync(
  join(DATA_DIR, 'immersive-publication-evidence.json'),
  JSON.stringify(evidence, null, 2),
)
await finish(session)
