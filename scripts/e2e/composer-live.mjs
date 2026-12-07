// SOURCING: the running local test stack (UI/API/OIDC/scripted model from
// ./config.mjs), the real Theorem chat form and message editor
// (`components/chat`), the profile's own gate (`?composer=engine`, the URL
// switch the composer remembers in this tab only), the thread and
// run records the UI's own endpoints serve (./turns.mjs) and the browser
// session ./lib.mjs signs in.
//
// The Document Engine composer through the product, not a page of fixtures: a
// draft that carries a typed mark and a real code block, sent once through the
// chat form to the SCRIPTED provider, is exactly the Markdown the thread stores;
// the stored message renders again after reopening the thread; and the existing
// message editor -- which renders the same `ComposerEditor` -- is the profile too
// and resubmits an edited message exactly. Nothing here is mocked, nothing here
// changes a default, and no real provider is called: the model is the scripted
// one the stack serves, chosen for the test account only, and the account's
// preferences are put back as they were.
//
//   E2E_UI_PORT=3115 E2E_API_PORT=8415 E2E_IDENTITY_PORT=8416 \
//   E2E_SCRIPTED_PORT=8417 E2E_DATA_DIR=/tmp/theorem-composer-live \
//   E2E_CHROMIUM=<Chrome> node scripts/e2e/composer-live.mjs
import {
  ACCOUNT,
  API,
  DATA_DIR,
  IDENTITY,
  SCRIPTED,
  SCRIPTED_MODEL,
  UI,
} from './config.mjs'
import { check, finish, log, open } from './lib.mjs'
import { actingPayload, turns } from './turns.mjs'

/** The gate's own switch: the profile is asked for by name, never by default. */
const ENGINE = '?composer=engine'

/** The draft this run types: a typed mark in prose, then a real code block. */
const DRAFT = 'Repair **parser**'
const CODE = 'const parserRepair = `a / b`'
const FORMAT = 'ts'
const SENT = `Repair **parser**\n\n\`\`\`${FORMAT}\n${CODE}\n\`\`\``
const EDIT = `${CODE} // edited`
const RESENT = `Repair **parser**\n\n\`\`\`${FORMAT}\n${EDIT}\n\`\`\``

/**
 * What this oracle expects this stack to answer, and nothing else.
 *
 * A line `lib.mjs` records is `<status> <method> <path>` plus the refusal's own
 * body. These are the stack's gaps, not the composer's, and are matched
 * exactly: a different status, method or endpoint is an error of the run.
 */
const EXPECTED = [
  // No dictation service is mounted here, so the status probe is a 404.
  (line) => /^404 GET \/api\/chat\/v1\/dictation\/status$/.test(line),
  // No terminal host is bound here, so the workspace's terminal probe is a
  // 503 for that workspace (the id is the only wildcard).
  (line) =>
    /^503 GET \/api\/environment\/v1\/workspaces\/[^/]+\/terminals$/.test(line),
  // Browsers can load the artifact sidebar at app startup. This fixture
  // deployment does not expose those two read endpoints.
  (line) =>
    /^404 GET \/api\/artifacts\/v1\/(?:capabilities|libraries\/theorem-artifacts)$/.test(
      line,
    ),
]

/** A case this stack cannot answer. Reported, never counted as a pass. */
const blocked = (name, why) => console.log(`--   ${name} (blocked: ${why})`)

// The guards this oracle runs under, stated before anything is typed: a scripted
// stand-in on this machine, the account whose tenant is disposable, and a store
// of the run's own. A run that is not under all three stops here rather than
// writing to a real workspace, calling a real provider, or leaving records in
// another scenario's store.
const loopback = [UI, API, IDENTITY, SCRIPTED].every((url) =>
  /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(url),
)
const disposableAccount = ACCOUNT === 'claude-e2e'
const disposableStore =
  DATA_DIR.startsWith('/tmp/') || DATA_DIR.includes('composer-live')
check(
  'every address is this machine (loopback stack)',
  loopback,
  [UI, API, IDENTITY, SCRIPTED].join(' '),
)
check('the session is the disposable test account', disposableAccount, ACCOUNT)
check('the data directory is the run\u2019s own', disposableStore, DATA_DIR)
if (!(loopback && disposableAccount && disposableStore)) {
  console.error(
    'refusing to run: this is not the local scripted stack, the test account, and a run of its own',
  )
  process.exit(2)
}

const session = await open(`/${ENGINE}`)
const { page, context, browser } = session
const { ended, json, lastReply, setPreferences } = turns(session)
const composer = page.getByRole('textbox', {
  name: 'Message input',
  exact: true,
})
const editor = page.locator('[data-note-engine]')
const readyEditor = editor
  .locator('[data-block-id][contenteditable=true]')
  .first()
const firstParagraph = editor
  .locator('[data-kind="paragraph"][contenteditable=true]')
  .first()
const menu = page.locator('[data-slot="composer-trigger-popover"]:visible')
const code = editor.locator('.cm-content')

/**
 * What the composer states before a send: the model's own name in the picker.
 *
 * Asserted exactly, and treated as a precondition rather than a result: the
 * scenario stops before typing if the composer would send with anything else,
 * so no other provider can be reached at all -- the run record is then read as
 * confirmation, not as the first warning.
 */
const SCRIPTED_LABEL = 'Model: scripted'
const picker = page.locator('[data-model-picker-trigger]').first()

/** Aborts the run, before anything is sent, unless this is the scripted model. */
const scriptedPicked = async (label) => {
  // The built app can paint its default label before preferences and the
  // model catalog finish loading. Wait for the exact choice, not just paint.
  await page
    .getByRole('button', { name: SCRIPTED_LABEL, exact: true })
    .first()
    .waitFor({ state: 'visible', timeout: 30_000 })
    .catch(() => undefined)
  const says =
    (await picker.getAttribute('aria-label', { timeout: 5000 })) ?? ''
  const picked = says === SCRIPTED_LABEL
  check(`${label} sends with the scripted model`, picked, JSON.stringify(says))
  if (!picked)
    throw new Error(
      `${label} states ${JSON.stringify(says)}, not ${JSON.stringify(SCRIPTED_LABEL)}: nothing was sent`,
    )
}

/** What the input is: the profile's holder, or the Markdown editor's document. */
const mounted = async (scope) => ({
  engine: await scope.locator('[data-note-engine]').count(),
  milkdown: await scope.locator('.milkdown').count(),
})
const profileMounted = async (scope = page, label = 'the input') => {
  const found = await mounted(scope)
  check(
    `${label} is the Document Engine profile`,
    found.engine === 1 && found.milkdown === 0,
    JSON.stringify(found),
  )
  return found
}

const storedUserText = (data) =>
  [...(data.messages ?? [])]
    .reverse()
    .find((message) => message.role === 'user')
    ?.parts?.find((part) => part.type === 'text')?.payload?.text

let restore = null
try {
  await composer.waitFor({ state: 'visible', timeout: 60_000 })
  await profileMounted()

  // The first native keystroke in an untouched block is a different path from
  // editing a populated block or inserting a soft line first. Click the actual
  // visible input without waiting for its internal binding to be ready.
  for (const [label, keys, result] of [
    [
      'the third backtick on the first line opens a code block',
      ['Backquote', 'Backquote', 'Backquote'],
      code,
    ],
    [
      'slash as the first character opens the command menu',
      ['Slash'],
      menu.getByText('output-settings', { exact: true }),
    ],
    ['@ as the first character opens the mention menu', ['Shift+Digit2'], menu],
    [
      'typing on the first line enables Send',
      ['a'],
      page
        .getByRole('button', { name: /^send\b/i })
        .and(page.locator(':enabled')),
    ],
  ]) {
    await page.goto(`${UI}/${ENGINE}`, {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    })
    await firstParagraph.click()
    check(
      `${label}: only one editor is visible`,
      (await editor.locator('.codex-editor:visible').count()) === 1,
    )
    check(
      `${label}: starts with an empty draft`,
      !(await firstParagraph.textContent()),
    )
    for (const key of keys) await page.keyboard.press(key)
    const opened = await result
      .waitFor({ state: 'visible', timeout: 5_000 })
      .then(
        () => true,
        () => false,
      )
    check(
      label,
      opened &&
        (result !== code ||
          (await code.evaluate((node) => node === document.activeElement))),
    )
    if (result === code && opened) {
      const block = await code.evaluate((node) =>
        node.closest('[data-block-id]')?.getAttribute('data-block-id'),
      )
      await page.keyboard.press('Backspace')
      const returnedToProse =
        (await code.count()) === 0 &&
        (await firstParagraph.evaluate(
          (node, id) =>
            node === document.activeElement &&
            node.getAttribute('data-block-id') === id,
          block,
        ))
      check(
        'Backspace on an empty code block returns to prose',
        returnedToProse,
      )
    }
  }

  // Use the same picker as a person trying the preview, not an API write.
  // Wait until the preference is saved before testing navigation and restore
  // the original value at the end.
  await page.goto(`${UI}/${ENGINE}`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  })
  const expectedModel = `${SCRIPTED_MODEL.provider}/${SCRIPTED_MODEL.model}`
  const catalog = await json('/models')
  check(
    'the deployment defaults to its scripted model',
    catalog.defaultRef === expectedModel && !catalog.defaultError,
    catalog.defaultRef ?? catalog.defaultError?.code,
  )
  const preferences = await json('/preferences')
  restore = preferences
  await picker.click()
  await page.getByRole('option', { name: /^scripted\b/i }).click()
  await scriptedPicked('the picker')
  await page.waitForFunction(async (ref) => {
    const response = await fetch('/api/chat/v1/preferences')
    return response.ok && (await response.json()).defaultModel === ref
  }, expectedModel)
  // Real chat routes drop the opt-in query. The explicit choice must still
  // hold in this tab, including after a reload.
  await page.goto(`${UI}/`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await composer.waitFor({ state: 'visible', timeout: 60_000 })
  await readyEditor.waitFor({ timeout: 30_000 })
  await profileMounted(page, 'the composer without the URL flag')
  await scriptedPicked('the composer')

  // Dictation is the composer's microphone: a live sign-off needs the backend's
  // own endpoint, and a stub would prove nothing.
  const dictation = await context.request.get(
    `${UI}/api/chat/v1/dictation/status`,
  )
  if (dictation.status() === 404)
    blocked(
      'dictation through the new editor',
      `the backend does not expose /api/chat/v1/dictation/status on this stack (${dictation.status()})`,
    )
  else
    blocked(
      'dictation through the new editor',
      `not exercised by this run (status endpoint answered ${dictation.status()})`,
    )

  // ---- one draft, sent once --------------------------------------------
  const paragraph = editor
    .locator('[data-block-id][contenteditable=true]')
    .first()
  await paragraph.click()
  await paragraph.hover()
  const chrome = editor.locator(
    ':is(.ce-toolbar__plus, .ce-toolbar__settings-btn):visible',
  )
  const emptyChrome = await chrome.count()
  const focus = await paragraph.evaluate((element) => ({
    editing: element === document.activeElement,
    outline: getComputedStyle(element).outlineStyle,
  }))
  check(
    'clicking the composer focuses the text without a block outline',
    focus.editing && focus.outline === 'none',
    JSON.stringify(focus),
  )

  const commandRows = menu.locator(
    '[data-slot="composer-trigger-popover-item"]',
  )
  const outputStyle = menu.getByText('output-style', { exact: true })
  const outputSettings = menu.getByText('output-settings', { exact: true })
  await page.keyboard.type('/')
  await outputSettings.waitFor()
  await page.keyboard.type('output-style')
  await outputSettings.waitFor({ state: 'hidden' })
  await outputStyle.waitFor()
  check(
    'slash opens and filters the existing command menu',
    (await paragraph.textContent()) === '/output-style',
  )
  const highlightedStyle = commandRows
    .filter({ has: page.getByText('output-style', { exact: true }) })
    .and(menu.locator('[data-highlighted]'))
  const rows = await commandRows.count()
  for (let i = 0; i < rows && !(await highlightedStyle.count()); i++)
    await page.keyboard.press('ArrowDown')
  await highlightedStyle.waitFor()
  await page.keyboard.press('Enter')
  const settings = page.getByRole('dialog', { name: 'Output style' })
  await settings.waitFor()
  check(
    'Enter runs the slash command without sending a message',
    new URL(page.url()).pathname === '/' &&
      (await paragraph.textContent()).trim() === '',
  )
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'hidden' })

  await paragraph.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Home')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('Ask @')
  await menu.waitFor()
  check(
    'an @ in prose opens the mention menu',
    (await paragraph.textContent()) === 'Ask @',
  )
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await page.keyboard.press('Shift+Home')
  await page.keyboard.press('Backspace')

  await page.keyboard.type(DRAFT)
  const mark = editor.locator('[data-mark="bold"]').first()
  check(
    'a typed mark pair becomes one mark over the words',
    (await mark.textContent()) === 'parser',
    JSON.stringify(await mark.textContent()),
  )
  await paragraph.hover()
  const typedChrome = await chrome.count()
  check(
    'no document block controls appear on empty or populated blocks',
    emptyChrome === 0 && typedChrome === 0,
    JSON.stringify({ emptyChrome, typedChrome }),
  )
  await page.keyboard.press('Shift+Home')
  await page.locator('.composer-selection').waitFor({ state: 'visible' })
  const selection = await mark.evaluate((element) => {
    const colors = (node) => {
      const style = getComputedStyle(node, '::selection')
      return [style.backgroundColor, style.color]
    }
    return {
      actual: colors(element),
      theme: colors(document.documentElement),
    }
  })
  check(
    'the composer selection uses the app palette, not Editor.js blue',
    selection.actual.every((color, index) => color === selection.theme[index]),
    JSON.stringify(selection),
  )
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('ControlOrMeta+a')
  const selected = editor.locator('.ce-block--selected .ce-block__content')
  await selected.waitFor()
  await page.waitForFunction(() => {
    const block = document.querySelector(
      '.theorem-composer-engine .ce-block--selected .ce-block__content',
    )
    if (!block) return false
    const style = getComputedStyle(block)
    const theme = getComputedStyle(document.documentElement, '::selection')
    return (
      style.backgroundColor === theme.backgroundColor &&
      style.color === theme.color
    )
  })
  check('selecting the whole block also uses the app palette', true)
  await paragraph.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('```')
  await code.waitFor({ state: 'visible', timeout: 30_000 })
  check(
    'the third backtick opens and focuses a code block without Enter',
    await code.evaluate((element) => element === document.activeElement),
  )
  check(
    'the focused code editor has no extra outline',
    await code.evaluate(
      (element) =>
        getComputedStyle(element).outlineStyle === 'none' &&
        getComputedStyle(element.closest('.cm-editor')).outlineStyle === 'none',
    ),
  )
  await page.keyboard.type(FORMAT)
  await page.keyboard.press('Enter')
  await page.keyboard.insertText(`${CODE}!`)
  await page.keyboard.press('Backspace')
  check(
    'Backspace edits nonempty code without leaving the block',
    (await code.textContent()) === CODE &&
      (await editor.locator('[data-kind="code"]').count()) === 1,
    JSON.stringify(await code.textContent()),
  )
  await page.keyboard.press('ControlOrMeta+Enter')
  await page.waitForURL(/\/c\//, { timeout: 60_000 })
  const threadId = decodeURIComponent(
    new URL(page.url()).pathname.split('/').at(-1),
  )
  log('thread', threadId)
  const snapshot = () =>
    json(`/threads/${encodeURIComponent(threadId)}`).catch(() => ({}))
  const run = await ended({ looks: 20 })

  const first = await snapshot()
  check(
    'the thread holds exactly one message from this run',
    (first.messages ?? []).filter((message) => message.role === 'user')
      .length === 1,
    String(
      (first.messages ?? []).filter((message) => message.role === 'user')
        .length,
    ),
  )
  check(
    'the stored message is the draft, exactly',
    storedUserText(first) === SENT,
    JSON.stringify(storedUserText(first)),
  )
  const runSnapshot = run?.runId
    ? await json(`/runs/${encodeURIComponent(run.runId)}`)
    : {}
  const acting = actingPayload(runSnapshot.events) ?? {}
  check(
    'the run was the scripted provider, not a real one',
    acting.provider === SCRIPTED_MODEL.provider &&
      acting.model === SCRIPTED_MODEL.model,
    `${acting.provider ?? '?'}/${acting.model ?? '?'} (${acting.model_source ?? '?'})`,
  )
  const reply = await lastReply()
  check(
    'the first send completes and stores the scripted reply',
    run?.outcome === 'completed' && reply === 'ok',
    JSON.stringify({ outcome: run?.outcome, reply }),
  )

  // ---- the same message, read back --------------------------------------
  // The API can report completion before the browser finishes loading the
  // settled reply. Exercise reopening after the user could read it.
  await page
    .locator('[data-slot="aui_assistant-message-root"]')
    .getByText('ok', { exact: true })
    .waitFor()
  await page.goto(`${UI}/c/${encodeURIComponent(threadId)}`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  })
  await composer.waitFor({ state: 'visible', timeout: 60_000 })
  await readyEditor.waitFor({ timeout: 30_000 })
  await profileMounted(page, 'the reopened composer')
  await scriptedPicked('the reopened composer')
  const fence = page.locator('pre').filter({ hasText: 'parserRepair' }).first()
  const bold = page.locator('strong').filter({ hasText: 'parser' }).first()
  await fence.waitFor({ state: 'visible', timeout: 30_000 })
  await bold.waitFor({ state: 'visible', timeout: 30_000 })
  // The renderer closes a code block with a line break of its own; the words
  // inside it are the stored ones.
  check(
    'reopening renders the code block and the mark from durable history',
    (await fence.textContent()).trimEnd() === CODE &&
      (await bold.textContent()) === 'parser',
    JSON.stringify({
      fence: await fence.textContent(),
      bold: await bold.textContent(),
    }),
  )
  check(
    'the stored message is unchanged by reading it back',
    storedUserText(await snapshot()) === SENT,
  )

  // ---- the existing message editor -------------------------------------
  await fence.hover()
  await page.locator('.aui-user-action-edit').last().click()
  const editForm = page.locator('.aui-edit-composer-input')
  await editForm.waitFor({ state: 'visible', timeout: 30_000 })
  await profileMounted(editForm, 'the message editor')
  const editCode = editForm.locator('.cm-content')
  await editCode.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' // edited')
  // The resubmission is a second send: it needs the same statement, from the
  // same composer, that it leaves with the scripted model.
  await scriptedPicked('the composer before resubmitting')
  check(
    'the edited text is in CodeMirror and ready for keyboard submit',
    await editCode.evaluate(
      (element, expected) =>
        element === document.activeElement && element.textContent === expected,
      EDIT,
    ),
  )
  const [editResponse] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname.endsWith('/edit'),
      { timeout: 30_000 },
    ),
    page.keyboard.press('ControlOrMeta+Enter'),
  ])
  check(
    'the API accepts the edit submission',
    editResponse.ok(),
    String(editResponse.status()),
  )
  await editForm.waitFor({ state: 'hidden', timeout: 60_000 })
  let resent = storedUserText(await snapshot())
  for (let attempt = 0; resent !== RESENT && attempt < 30; attempt++) {
    await page.waitForTimeout(200)
    resent = storedUserText(await snapshot())
  }
  check(
    'resubmitting the edit stores the edited draft, exactly',
    resent === RESENT,
    JSON.stringify(resent),
  )
  const editedRun = await ended({ looks: 20, afterRunId: run?.runId })
  const editedReply = await lastReply()
  check(
    'resubmitting the edit starts a new run and stores its reply',
    !!editedRun?.runId &&
      editedRun.runId !== run?.runId &&
      editedRun.outcome === 'completed' &&
      editedReply === 'ok',
    JSON.stringify({ outcome: editedRun?.outcome, reply: editedReply }),
  )

  const unexpected = session.problems.filter(
    (line) => !EXPECTED.some((expected) => expected(line)),
  )
  check(
    'no page or API errors beyond the fixture stack’s known missing endpoints',
    unexpected.length === 0,
    unexpected.slice(0, 3).join('; '),
  )

  if (restore !== null)
    await setPreferences(
      restore.starredModels ?? [],
      restore.defaultModel ?? null,
    )
  await finish(session)
} catch (error) {
  console.error(error)
  if (restore !== null)
    await setPreferences(
      restore.starredModels ?? [],
      restore.defaultModel ?? null,
    ).catch(() => undefined)
  check('the scenario ran to its end', false, String(error).slice(0, 400))
  await finish(session)
}
