// SOURCING: playwright-core (as scripts/e2e/lib.mjs drives it) and lib.mjs's
// signed-in `open`, check and finish. The mounted journey of the Theorem
// landing publication (SPEC-THEOREM-LANDING-EXPERIENCE-1.1, M1 + M2), run
// against a stack started by scripts/e2e/stack.mjs with
// THEOREM_IMMERSIVE_PUBLICATIONS_ENABLED=1 (and E2E_GUESTS=1 for M2 guest
// workspaces & account continuation), after scripts/immersive/publish-landing.ts
// has published the App at E2E_SLUG.
//
//   E2E_SLUG=theorem-landing E2E_GUESTS=1 node scripts/e2e/immersive-publication.mjs
//
// When E2E_GUESTS=1 (M2):
// - Anonymous Visitor 1 arrives passively (0 guest workspaces allocated),
//   checks that Look Closer has NO mouse-following X-ray circle while the
//   explicit Inspect button works, sees the live guest composer + suggestions +
//   disclosure, clicks a suggestion (draft only, still 0 workspaces), submits a
//   real prompt (admits HttpOnly guest cookie, streams reply, updates scene &
//   $10 budget banner), drags the message onto "Expand here" to open a Xanadu
//   branch, and reloads to find the guest conversation retained.
// - Anonymous Visitor 2 in a separate fresh browser context sees none of
//   Visitor 1's work and receives 404 when attempting to read Visitor 1's
//   thread even after starting Visitor 2's own guest workspace.
// - Visitor 1 clicks "Keep what you started — Create account", signs in as
//   ACCOUNT (`claude-e2e`), redeems the sealed single-use claim continuation,
//   transfers the workspace graph with a 1-to-1 bijection into `claude-e2e`,
//   clears the guest cookie, and reopens the publication with the retained
//   conversation and Xanadu branches in their authenticated account.
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { ACCOUNT, DATA_DIR, UI } from './config.mjs'
import { SHOTS, check, finish, log, open } from './lib.mjs'

const SLUG = process.env.E2E_SLUG ?? 'join'
const PROMPT =
  process.env.E2E_PROMPT ??
  'What would a different way of organizing my research look like?'
const SCRIPTED = Boolean(process.env.E2E_SCRIPTED_MODEL)
const GUESTS_EXPECTED = Boolean(process.env.E2E_GUESTS)
const shots = join(SHOTS, 'immersive-publication')
mkdirSync(shots, { recursive: true })
const evidence = {
  slug: SLUG,
  scripted: SCRIPTED,
  guestsExpected: GUESTS_EXPECTED,
  ui: UI,
  steps: [],
}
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

async function verifyInspectWithoutMouseFollower(page, frame, shotPrefix) {
  await goToBeat(frame, 'inspect')
  await page.mouse.move(620, 420)
  await page.waitForTimeout(600)
  const hasFollowerCode = await frame.evaluate(() => {
    const scripts = Array.from(document.querySelectorAll('script'))
      .map((s) => s.textContent ?? '')
      .join('\n')
    return scripts.includes('ink per cell') || scripts.includes('xrayOn')
  })
  check(
    `${shotPrefix}: mouse-following X-ray circle is removed from the landing App`,
    !hasFollowerCode,
  )
  await page.screenshot({ path: join(shots, `${shotPrefix}-inspect-clean.png`) })
  const inspectBtn = frame.locator('#inspect')
  await inspectBtn.waitFor({ timeout: 15_000 })
  await inspectBtn.click()
  await frame.waitForTimeout(400)
  const panelVisible = await frame
    .locator('#inspect-panel')
    .evaluate((el) => !el.hidden)
    .catch(() => false)
  check(
    `${shotPrefix}: explicit Inspect toggle button still opens the inspect panel`,
    panelVisible,
  )
  await inspectBtn.click()
  await frame.waitForTimeout(250)
}

async function dragMessageToExpand(page, frame, thread, userMessages, shotPath) {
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
    'Expand here is on the page beside the workspace',
    Boolean(from && slot && slot.width > 0),
  )
  if (from && slot) {
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(
        from.x + ((slot.x + slot.width / 2 - from.x) * i) / 12,
        from.y + ((slot.y + 40 - from.y) * i) / 12,
      )
    }
    const target = page.locator('[data-slot="xanadu-expand-target"]')
    await target.waitFor({ timeout: 10_000 })
    const box = await target.boundingBox()
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
        steps: 4,
      })
    }
    await page.screenshot({ path: shotPath })
    await page.mouse.up()
  }
}

// Probe whether guest workspaces are enabled on this stack.
const guestProbe = await fetch(`${UI}/api/guest/v1/session`).catch(() => null)
const guestsEnabled = guestProbe?.status === 200
if (GUESTS_EXPECTED) {
  check(
    'stack has guest workspaces enabled (/api/guest/v1/session -> 200)',
    guestsEnabled,
    `status ${guestProbe?.status ?? 'unreachable'}`,
  )
}

if (guestsEnabled) {
  // -------------------------------------------------------------------------
  // M2 Full Journey: Passive Anonymous -> Guest Workspace -> Cross-Guest
  // Isolation -> "Keep what you started" Sign-up Claim -> Account Continuation
  // -------------------------------------------------------------------------
  const browser = await chromium.launch(
    process.env.E2E_CHROMIUM
      ? { executablePath: process.env.E2E_CHROMIUM }
      : { channel: 'chromium' },
  )
  const context1 = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  const page = await context1.newPage()
  const seen1 = watch(page, 'guest-1', [
    /^\/api\/chat\/v1\/bootstrap$/,
    /^\/api\/auth\//,
  ])

  const html = await (await context1.request.get(`${UI}/p/${SLUG}`)).text()
  check(
    'anonymous: server page carries the fallback text',
    html.includes('Explore an idea. Build something. Keep going.'),
  )

  await page.goto(`${UI}/p/${SLUG}`, {
    waitUntil: 'domcontentloaded',
    timeout: 120_000,
  })

  // Passive arrival must allocate zero guest workspaces and hold no auth session.
  const passiveGuest = await (
    await context1.request.get(`${UI}/api/guest/v1/session`)
  ).json()
  check(
    'passive visit: allocates zero guest workspaces on arrival',
    passiveGuest.guest === null && !passiveGuest.signedIn,
    JSON.stringify(passiveGuest),
  )
  const passiveBoot = await context1.request.get(`${UI}/api/chat/v1/bootstrap`)
  check(
    'passive visit: bootstrap is 401 before deliberate guest start',
    passiveBoot.status() === 401,
    `bootstrap ${passiveBoot.status()}`,
  )

  const frame = await appFrame(page)
  await page.waitForTimeout(3500)
  await page.screenshot({ path: join(shots, '01-anonymous-hero.png') })
  const stage = await frame.locator('#stage-name').innerText()
  const backend = await frame.locator('#stage-backend').innerText()
  step('anonymous hero', { stage, backend })
  check(
    'anonymous: hero program runs',
    ['relax', 'settle'].includes(stage),
    stage,
  )

  // Verify mouse-following circle is removed in Look closer while Inspect button works.
  await verifyInspectWithoutMouseFollower(page, frame, '02-anonymous')

  // Move to Work beat: anonymous visitor gets a live guest composer, floating
  // in its own composer surface over the landscape.
  await goToBeat(frame, 'work')
  await page.waitForTimeout(1200)
  const composer = page.locator('[data-surface-kind="composer"]')
  const passiveTextarea = composer.locator('textarea[name="prompt"]')
  await passiveTextarea.waitFor({ timeout: 30_000 })
  await page.screenshot({ path: join(shots, '03-anonymous-guest-composer.png') })
  check(
    'anonymous: live guest composer is rendered before sign-in',
    await passiveTextarea.isVisible(),
  )

  // Clicking a starting point fills the draft without starting a workspace.
  const firstSuggestion = composer
    .locator('ul[aria-label="Starting points"] button')
    .first()
  await firstSuggestion.click()
  const draftAfterSuggestion = await passiveTextarea.inputValue()
  const stillPassive = await (
    await context1.request.get(`${UI}/api/guest/v1/session`)
  ).json()
  check(
    'anonymous: clicking a suggestion fills draft and allocates nothing',
    draftAfterSuggestion.length > 10 && stillPassive.guest === null,
  )

  // Deliberate first submit admits the guest workspace and dispatches the prompt!
  await passiveTextarea.fill(PROMPT)
  await composer.locator('button[type="submit"]').click()

  const thread = page.locator('[data-surface-kind="thread"]')
  const userMessages = thread.locator('[data-role="user"]')
  await userMessages.last().waitFor({ timeout: 60_000 })

  const activeGuest = await (
    await context1.request.get(`${UI}/api/guest/v1/session`)
  ).json()
  check(
    'guest admitted: session is active with $10.00 allowance',
    activeGuest.guest?.state === 'active' &&
      activeGuest.guest?.budget?.limitMicros === 10_000_000,
    JSON.stringify(activeGuest.guest ?? null),
  )
  step('guest workspace admitted', {
    budget: activeGuest.guest?.budget,
    expiresAt: activeGuest.guest?.expiresAt,
  })

  await page.waitForFunction(
    (slug) => Boolean(localStorage.getItem(`theorem:publication-thread:${slug}`)),
    SLUG,
    { timeout: 120_000 },
  )
  const guestThreadId = await page.evaluate(
    (slug) => localStorage.getItem(`theorem:publication-thread:${slug}`),
    SLUG,
  )

  // Wait for assistant reply to settle and update the scene.
  await frame.waitForFunction(
    () =>
      /answer/.test(document.querySelector('#ending-text')?.textContent ?? ''),
    null,
    { timeout: 180_000, polling: 500 },
  )
  await page.waitForTimeout(1500)
  await page.screenshot({ path: join(shots, '04-guest-replied.png') })

  // The guest's standing (allowance, expiry, keep) rides under the floating composer.
  const bannerText = await composer.locator('[role="status"]').first().innerText()
  check(
    'guest banner: displays Guest workspace allowance and Keep what you started CTA',
    bannerText.includes('Guest workspace') &&
      /of \$10\.00 left/.test(bannerText) &&
      bannerText.includes('Keep what you started'),
    bannerText,
  )

  // Guest Xanadu expansion: drag user message onto "Expand here".
  await dragMessageToExpand(
    page,
    frame,
    thread,
    userMessages,
    join(shots, '05-guest-dragging.png'),
  )
  const rail = page.locator(
    '[data-surface-kind="xanadu-branch"] [data-slot="xanadu-side-rail"]',
  )
  await rail.waitFor({ timeout: 120_000 }).catch(() => {})
  check(
    'guest xanadu: branch opens in the page region for an anonymous guest',
    await rail.isVisible().catch(() => false),
  )
  await page.waitForTimeout(3000)
  await page.screenshot({ path: join(shots, '06-guest-branch.png') })

  await goToBeat(frame, 'follow')
  const followNote = await frame.locator('#follow-note').innerText()
  check(
    'guest xanadu: scene draws the branch from its event',
    /a branch|\d+ branches/.test(followNote),
    followNote,
  )

  // Wait for any branch run to finish before reload / claim.
  await page.waitForTimeout(2500)

  // Reload as guest: retains the same guest workspace and conversation.
  await page.reload({ waitUntil: 'domcontentloaded' })
  const reloadedFrame = await appFrame(page)
  await page
    .locator('[data-surface-kind="thread"] [data-role="user"]')
    .first()
    .waitFor({ timeout: 120_000 })
  const guestThreadAfterReload = await page.evaluate(
    (slug) => localStorage.getItem(`theorem:publication-thread:${slug}`),
    SLUG,
  )
  check(
    'guest reload: reopens the same guest conversation',
    Boolean(guestThreadId) && guestThreadId === guestThreadAfterReload,
  )

  // -------------------------------------------------------------------------
  // Cross-guest isolation: a second browser context cannot read Guest 1's work.
  // -------------------------------------------------------------------------
  {
    const context2 = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    })
    const unauthRead = await context2.request.get(
      `${UI}/api/chat/v1/threads/${guestThreadId}`,
    )
    check(
      'isolation: passive visitor without cookie cannot read Guest 1 thread (401)',
      unauthRead.status() === 401,
      `status ${unauthRead.status()}`,
    )
    const start2 = await context2.request.post(`${UI}/api/guest/v1/session`, {
      headers: {
        origin: UI,
        'content-type': 'application/json',
      },
      data: '{}',
    })
    check(
      'isolation: second visitor starts an independent guest workspace',
      start2.status() === 201,
      `status ${start2.status()}`,
    )
    const crossRead = await context2.request.get(
      `${UI}/api/chat/v1/threads/${guestThreadId}`,
    )
    check(
      'isolation: Guest 2 gets 404 when requesting Guest 1 thread in shared guests tenant',
      crossRead.status() === 404,
      `status ${crossRead.status()}`,
    )
    await context2.close()
  }

  // -------------------------------------------------------------------------
  // Account Continuation: "Keep what you started — Create account"
  // -------------------------------------------------------------------------
  await goToBeat(reloadedFrame, 'work')
  const claimLink = page.getByRole('link', {
    name: /Keep what you started/i,
  })
  await claimLink.waitFor({ timeout: 30_000 })
  await claimLink.click()

  // Complete host sign-in (`/login` -> `/auth/sign-in` -> OIDC -> `/auth/callback` -> `/p/${SLUG}`)
  await page
    .getByRole('button', { name: /sign in|continue/i })
    .first()
    .click()
  await page.locator('input[name="login"]').waitFor({ timeout: 60_000 })
  await page.locator('input[name="login"]').fill(ACCOUNT)
  await page
    .locator('input[name="password"]')
    .fill(randomBytes(12).toString('hex'))
  await page.getByRole('button', { name: 'Sign-in' }).click()
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(
    (url) => url.href.startsWith(UI) && url.pathname === `/p/${SLUG}`,
    { timeout: 120_000 },
  )

  const claimedFrame = await appFrame(page)
  await page
    .locator('[data-surface-kind="thread"] [data-role="user"]')
    .first()
    .waitFor({ timeout: 120_000 })

  const postClaimSession = await (
    await context1.request.get(`${UI}/api/guest/v1/session`)
  ).json()
  check(
    'claim: guest cookie is cleared, user is signed in, and claim bijection is recorded',
    postClaimSession.guest === null &&
      postClaimSession.signedIn === true &&
      typeof postClaimSession.claimed?.primaryThreadId === 'string',
    JSON.stringify(postClaimSession),
  )

  const postClaimBoot = await (
    await context1.request.get(`${UI}/api/chat/v1/bootstrap`)
  ).json()
  check(
    `claim: workspace now runs in authenticated account tenant (${ACCOUNT})`,
    postClaimBoot.tenantId === ACCOUNT,
    JSON.stringify({
      tenantId: postClaimBoot.tenantId,
      principalId: postClaimBoot.principalId,
    }),
  )

  // Wait for LiveWorkspace effect to remap stored publication thread id.
  await page.waitForFunction(
    ([slug, oldId]) => {
      const current = localStorage.getItem(`theorem:publication-thread:${slug}`)
      return Boolean(current && current !== oldId)
    },
    [SLUG, guestThreadId],
    { timeout: 30_000 },
  )
  const claimedThreadId = await page.evaluate(
    (slug) => localStorage.getItem(`theorem:publication-thread:${slug}`),
    SLUG,
  )
  check(
    'claim: publication thread remapped via 1-to-1 bijection to claimed account thread',
    claimedThreadId === postClaimSession.claimed?.mapping?.[guestThreadId],
    `${guestThreadId} -> ${claimedThreadId}`,
  )

  // Verify both the root conversation thread and the expanded Xanadu discussion
  // thread (plus their Xanadu lineage assertions) transferred into `claude-e2e`!
  const mappingEntries = Object.entries(postClaimSession.claimed?.mapping ?? {})
  const mappedThreadIds = mappingEntries
    .filter(([src]) => src.startsWith('chatthread_'))
    .map(([, dst]) => dst)
  const mappedLineageIds = mappingEntries
    .filter(([src]) => src.startsWith('xanlin_'))
    .map(([, dst]) => dst)

  const claimedThreadChecks = await Promise.all(
    mappedThreadIds.map(async (tid) => {
      const res = await context1.request.get(`${UI}/api/chat/v1/threads/${tid}`)
      return { tid, ok: res.ok() }
    }),
  )
  check(
    'claim: both root thread and expanded Xanadu discussion thread (+ lineage) transferred into account tenant',
    mappedThreadIds.length >= 2 &&
      mappedLineageIds.length >= 1 &&
      claimedThreadChecks.every((c) => c.ok),
    `threads=${mappedThreadIds.length}, lineage=${mappedLineageIds.length}`,
  )

  await goToBeat(claimedFrame, 'work')
  await page.waitForTimeout(1500)
  const claimedText = await page
    .locator('[data-surface-kind="thread"]')
    .innerText()
  check(
    'claim: guest prompt is retained inside the authenticated account workspace',
    claimedText.includes(PROMPT.slice(0, 40)),
  )
  const claimedComposerText = await page
    .locator('[data-surface-kind="composer"]')
    .innerText()
  check(
    'claim: guest banner disappears after account continuation',
    claimedComposerText.length > 0 &&
      !claimedComposerText.includes('Guest workspace'),
    claimedComposerText.slice(0, 160),
  )
  await page.screenshot({ path: join(shots, '07-claimed-account-workspace.png') })

  await goToBeat(claimedFrame, 'ending')
  await page.waitForTimeout(1500)
  await page.screenshot({ path: join(shots, '08-claimed-account-ending.png') })

  check(
    'guest-to-account journey: zero unexpected page or API errors',
    seen1.length === 0,
    seen1.join(' | '),
  )

  step('account continuation complete', {
    guestThreadId,
    claimedThreadId,
    targetProjectId: postClaimSession.claimed?.targetProjectId,
    transferredThreadCount: mappedThreadIds.length,
    transferredLineageCount: mappedLineageIds.length,
  })

  writeFileSync(
    join(DATA_DIR, 'immersive-publication-evidence.json'),
    JSON.stringify(evidence, null, 2),
  )
  await finish({ browser, problems: seen1 })
}

// ---------------------------------------------------------------------------
// Fallback M1 journey when guest workspaces are disabled on the stack.
// ---------------------------------------------------------------------------
{
  const browser = await chromium.launch({ channel: 'chromium' })
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  const page = await context.newPage()
  const seen = watch(page, 'anonymous', [
    /^\/api\/chat\/v1\/(bootstrap|projects)/,
    /^\/api\/guest\/v1\/session$/,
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
  const frame = await appFrame(page)
  await page.waitForTimeout(4000)
  await verifyInspectWithoutMouseFollower(page, frame, '01-anonymous')
  await goToBeat(frame, 'work')
  await page.waitForTimeout(1500)
  const invite = page.getByRole('link', { name: 'Sign in to try it' })
  check(
    'anonymous: the workspace invites sign-in when guests are disabled',
    await invite.isVisible().catch(() => false),
  )
  check(
    'anonymous: no unexpected page or API errors',
    seen.length === 0,
    seen.join(' | '),
  )
  await browser.close()
}

const session = await open(`/p/${SLUG}`)
await finish(session)
