// SOURCING: the running local test stack (UI/API/OIDC/scripted model from
// ./config.mjs), the real sign-in page and chat form ./lib.mjs drives, the chat
// v1 records the UI's own endpoints serve (./turns.mjs), and the two disposable
// test people in ./config.mjs.
//
// Two people, two OAuth subjects, one Theorem deployment and one OAuth client.
// Each signs in on their own, through the real issuer and the local identity
// provider, and each sends one message from the app's own composer to the
// scripted model. Both sends must be saved and answered.
//
// The regression: the OAuth client's connector binding id is the same for every
// subject. The first subject materializes it; the second subject's send is
// saved and its run is then refused with `principal_binding_not_materialized`.
// The second person is not a variant of the first: another disposable subject,
// its own browser session and its own tenant.
//
// Start the stack with E2E_TWO_WORKSPACES=1, which admits both test people:
//
//   E2E_UI_PORT=3125 E2E_API_PORT=8425 E2E_IDENTITY_PORT=8426 \
//   E2E_SCRIPTED_PORT=8427 E2E_TWO_WORKSPACES=1 E2E_SCRIPTED_MODEL=1 \
//   E2E_DATA_DIR=<fresh directory> E2E_SERVER_BIN=<rustyred-thg-server> \
//   node scripts/e2e/stack.mjs
//
// then, against that stack:
//
//   E2E_UI_PORT=3125 E2E_API_PORT=8425 E2E_IDENTITY_PORT=8426 \
//   E2E_SCRIPTED_PORT=8427 E2E_DATA_DIR=<the same directory> \
//   E2E_CHROMIUM=<installed Chrome> node scripts/e2e/two-subjects.mjs
import { tmpdir } from 'node:os'
import {
  ACCOUNT,
  API,
  API_PORT,
  DATA_DIR,
  IDENTITY,
  IDENTITY_PORT,
  OTHER_ACCOUNT,
  SCRIPTED,
  SCRIPTED_MODEL,
  SCRIPTED_PORT,
  UI,
  UI_PORT,
} from './config.mjs'
import { check, finish, log, open } from './lib.mjs'
import { actingPayload, turns } from './turns.mjs'

/** The second disposable person: another OIDC subject, not another account name. */
const SECOND = OTHER_ACCOUNT
/** The composer's exact statement that a send will use the stack's scripted model. */
const SCRIPTED_LABEL = 'Model: scripted'
const SCRIPTED_REF = `${SCRIPTED_MODEL.provider}/${SCRIPTED_MODEL.model}`
/** One synthetic line per person, so each stored send is attributable. */
const SENT = {
  first: 'Synthetic first-subject saved send',
  second: 'Synthetic second-subject saved send',
}

// The guards this run needs, stated before anyone signs in: a loopback stack on
// ports of its own, the two disposable test people, and a data directory of the
// run's own. Anything else would write to a real workspace, reach a real
// provider, or mix this run's binding with another's.
//
// These guards cover what this process can see: the addresses it calls and the
// browser state and logs it writes. They cannot prove which store the server
// writes. The stack start command in the header owns that: one fresh
// E2E_DATA_DIR, which stack.mjs alone points RUSTY_RED_DATA_DIR at.
const LIVE_PORTS = new Set([
  // The Theorem Dev UI and API, the operator's running preview pair, and the
  // preview pair another agent may be holding open.
  3102, 8392, 3115, 8415, 3147, 8455, 8456, 8457,
])
const PORTS = [UI_PORT, API_PORT, IDENTITY_PORT, SCRIPTED_PORT]
const loopback = [UI, API, IDENTITY, SCRIPTED].every((url) =>
  /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(url),
)
const ownPorts =
  new Set(PORTS).size === PORTS.length &&
  PORTS.every((port) => !LIVE_PORTS.has(port))
const disposablePeople =
  ACCOUNT === 'claude-e2e' && SECOND === 'claude-e2e-other'
const ownState =
  DATA_DIR.includes('two-subjects') || DATA_DIR.startsWith(tmpdir())
check(
  'every address is this machine (loopback stack)',
  loopback,
  [UI, API, IDENTITY, SCRIPTED].join(' '),
)
check(
  'the stack is on its own ports, not the live UI or API',
  ownPorts,
  PORTS.join(' '),
)
check(
  'both people are the disposable test accounts',
  disposablePeople,
  `${ACCOUNT}, ${SECOND}`,
)
check(
  'the data directory is the run\u2019s own browser state and logs',
  ownState,
  DATA_DIR,
)
if (!(loopback && ownPorts && disposablePeople && ownState)) {
  console.error(
    'refusing to run: this is not the local scripted stack on its own ports, the two test people, and a run of its own',
  )
  process.exit(2)
}

/** A message's stored text, from the parts Theorem keeps. */
const textOf = (message) =>
  (message?.parts ?? [])
    .filter((part) => part.type === 'text')
    .map((part) => part.payload?.text ?? '')
    .join('')

/** Aborts before anything is sent unless the composer states the scripted model. */
async function scriptedPicked({ page }, label) {
  const picker = page.locator('[data-model-picker-trigger]').first()
  // The app can paint its default label before preferences and the model catalog
  // finish loading. Wait for the exact choice, not just a label.
  await page
    .getByRole('button', { name: SCRIPTED_LABEL, exact: true })
    .first()
    .waitFor({ state: 'visible', timeout: 30_000 })
    .catch(() => undefined)
  const says =
    (await picker.getAttribute('aria-label', { timeout: 5_000 })) ?? ''
  const picked = says === SCRIPTED_LABEL
  check(`${label} sends with the scripted model`, picked, JSON.stringify(says))
  if (!picked)
    throw new Error(
      `${label} states ${JSON.stringify(says)}, not ${JSON.stringify(SCRIPTED_LABEL)}: nothing was sent`,
    )
}

/**
 * One person's own send: choose the scripted model for this account, type one
 * message into the real composer, and read back what Theorem saved and ran.
 */
async function sendOnce(session, label, message, preferences) {
  const { page } = session
  const thread = turns(session)
  await thread.setPreferences(preferences.starredModels ?? [], SCRIPTED_REF)
  // Real chat routes drop the opt-in query; the account's saved model is read
  // again on a fresh load, so the composer has to state it before typing.
  await page.goto(`${UI}/`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const box = page.getByRole('textbox').first()
  await box.waitFor({ state: 'visible', timeout: 60_000 })
  await scriptedPicked(session, label)

  // The one send under test, with its own answer kept for the report.
  const answered = page
    .waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        /\/api\/chat\/v1\/threads\/[^/]+\/messages$/.test(
          new URL(response.url()).pathname,
        ),
      { timeout: 90_000 },
    )
    .catch(() => undefined)
  await box.click()
  await box.fill(message)
  await page.keyboard.press('Enter')
  const response = await answered
  if (response && !response.ok()) {
    const refusal = await response.json().catch(() => ({}))
    log(
      `${label}: the saved send was answered ${response.status()}`,
      `${refusal.code ?? ''} ${refusal.detail ?? refusal.message ?? ''}`.trim(),
    )
  }

  await page.waitForURL(/\/c\//, { timeout: 60_000 }).catch(() => undefined)
  const onThread = new URL(page.url()).pathname.startsWith('/c/')
  check(
    `${label} reached the conversation the send belongs to`,
    onThread,
    new URL(page.url()).pathname,
  )
  if (!onThread) return

  const threadId = thread.threadId()
  log(`${label}: thread`, threadId)
  const snapshot = await thread
    .json(`/threads/${encodeURIComponent(threadId)}`)
    .catch(() => ({}))
  const saved = (snapshot.messages ?? [])
    .filter((stored) => stored.role === 'user')
    .map(textOf)
  // A saved send is one message. A second copy would be a different defect, and
  // is what the operator is told not to send when diagnosing this one.
  check(
    `${label} saved the send exactly once`,
    saved.length === 1 && saved[0] === message,
    JSON.stringify(saved),
  )

  const run = await thread.ended({ looks: 20 })
  const reply = await thread.lastReply().catch(() => '')
  check(
    `${label} got the scripted reply`,
    run?.outcome === 'completed' && reply === 'ok',
    JSON.stringify({ outcome: run?.outcome ?? 'no run', reply }),
  )
  const runSnapshot = run?.runId
    ? await thread.json(`/runs/${encodeURIComponent(run.runId)}`)
    : {}
  const acting = actingPayload(runSnapshot.events) ?? {}
  check(
    `${label}'s run was the scripted model`,
    acting.provider === SCRIPTED_MODEL.provider &&
      acting.model === SCRIPTED_MODEL.model,
    `${acting.provider ?? '?'}/${acting.model ?? '?'}`,
  )
}

const first = await open('/')
const second = await open('/', { account: SECOND })
const firstThread = turns(first)
const secondThread = turns(second)
const saved = []

/** Put each account's model preference back before leaving. */
async function restore() {
  for (const { thread, preferences } of saved)
    await thread
      .setPreferences(
        preferences.starredModels ?? [],
        preferences.defaultModel ?? null,
      )
      .catch(() => undefined)
}

/** Report both browsers, then this run's own exit code. */
async function settle(error) {
  if (error)
    check('the scenario ran to its end', false, String(error).slice(0, 400))
  await restore()
  second.problems.forEach((problem) =>
    first.problems.push(`(second) ${problem}`),
  )
  await second.browser.close()
  await finish(first)
}

try {
  // The fixture model is served by this deployment only when stack.mjs was
  // started with E2E_SCRIPTED_MODEL. Together with the picker's exact statement
  // below, this is what makes "the scripted model" the deployment's answer, not
  // this script's assumption.
  const catalog = await firstThread.json('/models')
  const refs = (catalog.models ?? []).map((model) => model.ref)
  check(
    'the deployment serves the scripted fixture model',
    refs.includes(SCRIPTED_REF),
    refs.slice(0, 8).join(', '),
  )
  if (!refs.includes(SCRIPTED_REF))
    throw new Error(
      `this deployment does not list ${SCRIPTED_REF}: nothing was sent`,
    )

  // Two independent people: different subjects, therefore different tenants and
  // chat principals, signed in through the same OAuth client.
  const asFirst = await firstThread.json('/bootstrap')
  const asSecond = await secondThread.json('/bootstrap')
  check(
    'the two people are different OAuth subjects',
    asFirst.principalId !== asSecond.principalId &&
      asFirst.tenantId !== asSecond.tenantId,
    JSON.stringify({
      first: { tenant: asFirst.tenantId },
      second: { tenant: asSecond.tenantId },
    }),
  )

  // Capture each account's preference before it is changed, so a run that stops
  // partway still puts it back.
  const firstPreferences = await firstThread.json('/preferences')
  saved.push({ thread: firstThread, preferences: firstPreferences })
  await sendOnce(first, 'the first person', SENT.first, firstPreferences)
  const secondPreferences = await secondThread.json('/preferences')
  saved.push({ thread: secondThread, preferences: secondPreferences })
  await sendOnce(second, 'the second person', SENT.second, secondPreferences)

  // The known failure, named so a red run says which defect it saw rather than
  // only that a reply was missing. lib.mjs records the refusal's body.
  const unmaterialized = second.problems.find((line) =>
    line.includes('principal_binding_not_materialized'),
  )
  check(
    "the second person's saved send was not refused an unmaterialized binding",
    !unmaterialized,
    unmaterialized?.slice(0, 240) ?? '',
  )

  // A page that threw while signing in or sending would make the checks above
  // less trustworthy, so say so separately from the stack's known 404/503 gaps.
  const pageError = (session) =>
    session.problems.find(
      (line) => !/^\d{3} (GET|POST|PUT|PATCH|DELETE) /.test(line),
    )
  check(
    'no page error while either person sent',
    !pageError(first) && !pageError(second),
    pageError(first) ?? pageError(second) ?? '',
  )

  await settle()
} catch (error) {
  console.error(error)
  await settle(error)
}
