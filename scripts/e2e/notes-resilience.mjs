// Notes across a restart, at every width and in both schemes (OC-15, OC-05).
//
//   node scripts/e2e/notes-resilience.mjs before   # makes what the restart must keep
//   (restart the stack)
//   node scripts/e2e/notes-resilience.mjs after    # reads it back
//
// `before` adds an object with a very long name to CLASS (Specimens by default)
// and saves a view of that class's library. Both phases then check that the
// view and the object are there, that the library and the object read at
// desktop, tablet and phone widths in dark and light without the page scrolling
// sideways, that a long name stays inside its card and row, that the sidebar,
// library and object open from the keyboard alone, and that a preview or note
// Theorem cannot read says so where it would be.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { UI } from './config.mjs'
import { SHOTS, check, finish, log, open } from './lib.mjs'

const stage = process.argv[2] ?? 'after'
const CLASS = process.env.CLASS ?? 'Specimens'
const VIEW = `${CLASS} by title, as a list`
const SETTLE = 90_000
const STATE = join(SHOTS, 'resilience.json')
const LONG =
  'Crustose lichen on the north-facing bark of a pedunculate oak beside the ' +
  'lower ride in Wytham Woods, collected after three days of rain'
const WIDTHS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'phone', width: 390, height: 844 },
]

const session = await open('/notes')
const { page } = session
const objects = page.getByRole('navigation', { name: 'Objects' })
await objects.getByRole('button', { name: 'Manage object types' }).waitFor({ timeout: SETTLE })

const inPage = (body, arg) =>
  page.evaluate(
    async ([source, arg]) => {
      const api = await import('/src/components/records/api.ts')
      try {
        return await (0, eval)(source)(api, arg)
      } catch (error) {
        return { error: String(error?.message ?? error) }
      }
    },
    [body.toString(), arg],
  )

const carried = (
  await inPage(async (api) => {
    const { objectTypes } = await api.readDataModel(false)
    return objectTypes.map((t) => ({
      id: t.object_type_id,
      plural: t.label_plural,
      name: t.label_identifier_field,
    }))
  })
).find((t) => t.plural === CLASS)
check(`the test account has ${CLASS}`, !!carried)
if (!carried) await finish(session)

// A class row reads its count beside its name: "3 Specimens".
const classRow = new RegExp(`^(\\d+\\s*)?${CLASS}(\\s*\\d+)?$`)
// The class's library is a region named for it; other panes may hold libraries too.
const library = page.getByRole('region', { name: CLASS, exact: true }).last()
const openLibrary = async () => {
  await objects.getByRole('button', { name: classRow }).first().click()
  await library.waitFor({ timeout: SETTLE })
}

if (stage === 'before') {
  const made = await inPage(
    async (api, { id, name, title }) => {
      // One such object, however often this phase runs.
      const found = await api.findRecords(id, { search: title, limit: 5 })
      return found.rows[0] ?? api.createRecord(id, { [name]: title })
    },
    { id: carried.id, name: carried.name, title: LONG },
  )
  check('an object with a long name is made', !!made?.id && !made.error, JSON.stringify(made).slice(0, 300))
  await openLibrary()
  await library.getByRole('button', { name: 'Sort' }).click()
  await page.getByRole('menuitemradio', { name: 'Title' }).click()
  // A radio item keeps its menu open.
  await page.keyboard.press('Escape')
  await library.getByRole('button', { name: 'List', exact: true }).click()
  await library.getByRole('button', { name: 'Views' }).click()
  await page.getByRole('menuitem', { name: 'Save this view…' }).click()
  const naming = library.getByLabel('View name')
  // Typed, as a person does: Firefox's fill does not reach React's onChange here.
  await naming.pressSequentially(VIEW)
  await naming.press('Enter')
  await library.getByRole('button', { name: 'Views' }).waitFor()
  writeFileSync(STATE, JSON.stringify({ object: made.id, view: VIEW }))
  await page.goto(`${UI}/notes`)
  await objects.getByRole('button', { name: 'Manage object types' }).waitFor({ timeout: SETTLE })
}

const kept = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}
const row = await inPage(async (api, id) => api.readRecord(id), kept.object)
check(
  `the long-named object is there ${stage === 'after' ? 'after the restart' : ''}`,
  !!row && !row.error && Object.values(row.values ?? {}).includes(LONG),
  JSON.stringify(row).slice(0, 200),
)

// The saved view, from the library's Views menu, over a different shape.
await openLibrary()
await library.getByRole('button', { name: 'Gallery', exact: true }).click()
await library.getByRole('button', { name: 'Sort' }).click()
await page.getByRole('menuitemradio', { name: 'Last updated' }).click()
await page.keyboard.press('Escape')
await library.getByRole('button', { name: 'Views' }).click()
const listed = page.getByRole('menuitem', { name: VIEW })
check(`the saved view "${VIEW}" is listed`, (await listed.count()) > 0)
if (await listed.count()) await listed.first().click()
else await page.keyboard.press('Escape')
const pressed = await page
  .getByRole('button', { name: 'List', exact: true })
  .getAttribute('aria-pressed')
const sorted = (await library.getByRole('button', { name: 'Sort' }).innerText()).trim()
check('the view opens as it was saved: a list, by title', pressed === 'true' && sorted === 'Title', `${pressed} ${sorted}`)

/** Whether the page or any pane scrolls sideways, and where a long name ends. */
const geometry = () =>
  page.evaluate((long) => {
    const doc = document.scrollingElement
    const wide = doc.scrollWidth > doc.clientWidth + 1
    const holders = [...document.querySelectorAll('*')].filter(
      (el) => el.childElementCount === 0 && el.textContent?.trim().startsWith(long.slice(0, 40)),
    )
    const escapes = holders
      .map((el) => {
        const box = el.getBoundingClientRect()
        // The nearest ancestor that clips: the card, row or pane it sits in.
        let clip = el.parentElement
        while (clip && getComputedStyle(clip).overflow === 'visible') clip = clip.parentElement
        const edge = clip?.getBoundingClientRect()
        const style = getComputedStyle(el)
        const cut = style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none'
        return {
          right: Math.round(box.right),
          edge: edge ? Math.round(edge.right) : innerWidth,
          wraps: style.whiteSpace !== 'nowrap',
          cut,
        }
      })
      .filter((h) => h.right > h.edge + 1 || h.right > innerWidth + 1)
    // The list's column headings: each on one line, none running into the next.
    const heads = [...document.querySelectorAll('section[aria-label] thead th')]
      .filter((th) => th.offsetParent !== null)
      .map((th) => {
        const box = th.getBoundingClientRect()
        const style = getComputedStyle(th)
        const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5
        const pad = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
        return {
          text: th.textContent.trim(),
          lines: Math.round((box.height - pad) / line),
          spills: th.scrollWidth > th.clientWidth + 1 && style.textOverflow !== 'ellipsis',
        }
      })
    const crowded = heads.filter((h) => h.lines > 1 || h.spills)
    return { wide, holders: holders.length, escapes, heads: heads.length, crowded }
  }, LONG)

for (const scheme of ['dark', 'light']) {
  await page.emulateMedia({ colorScheme: scheme })
  for (const size of WIDTHS) {
    await page.setViewportSize(size)
    await page.waitForTimeout(700)
    const at = `${size.name} ${scheme}`
    const g = await geometry()
    await page.screenshot({ path: join(SHOTS, `resilience-${stage}-library-${size.name}-${scheme}.png`) })
    check(`the library does not scroll sideways (${at})`, !g.wide)
    check(
      `the long name stays inside its row (${at})`,
      g.holders > 0 && g.escapes.length === 0,
      JSON.stringify(g),
    )
    check(
      `the list's headings each keep to one line (${at})`,
      g.heads > 0 && g.crowded.length === 0,
      JSON.stringify(g.crowded),
    )
  }
}
await page.setViewportSize(WIDTHS[0])
await page.emulateMedia({ colorScheme: 'dark' })

// Keyboard alone: from the sidebar to the class, then to the object.
await page.goto(`${UI}/notes`)
await objects.getByRole('button', { name: classRow }).first().waitFor({ timeout: SETTLE })
await page.locator('body').focus()
let reached = false
let ring = 'none'
let ringShown = false
const walked = []
for (let i = 0; i < 80 && !reached; i++) {
  await page.keyboard.press('Tab')
  const focus = await page.evaluate(() => {
    const el = document.activeElement
    const style = el ? getComputedStyle(el) : undefined
    const outlined =
      !!style && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0
    return {
      text: (el?.getAttribute('aria-label') || el?.textContent || '').trim().slice(0, 40),
      ring: style ? `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor} / ${style.boxShadow}` : 'none',
      visible: outlined || (!!style && style.boxShadow !== 'none'),
    }
  })
  walked.push(focus.text)
  if (classRow.test(focus.text)) {
    reached = true
    ring = focus.ring
    ringShown = focus.visible
    await page.screenshot({ path: join(SHOTS, `resilience-${stage}-sidebar-focus.png`) })
  }
}
check(`Tab reaches ${CLASS} in the sidebar`, reached, reached ? '' : walked.join(' | ').slice(0, 900))
check('the focused row shows where focus is', ringShown, ring)
if (reached) {
  await page.keyboard.press('Enter')
  await library.waitFor({ timeout: SETTLE })
  check('Enter opens its library', true)
  await library.getByText(LONG.slice(0, 40), { exact: false }).first().waitFor({ timeout: SETTLE })
  let onObject = false
  const walkedLibrary = []
  for (let i = 0; i < 60 && !onObject; i++) {
    await page.keyboard.press('Tab')
    const at = await page.evaluate(() => {
      const el = document.activeElement
      return (el?.getAttribute('aria-label') || el?.textContent || '').trim().slice(0, 60)
    })
    walkedLibrary.push(at)
    onObject = at.includes(LONG.slice(0, 40))
  }
  check(
    'Tab reaches the long-named object in the library',
    onObject,
    onObject ? '' : walkedLibrary.join(' | ').slice(0, 900),
  )
  if (onObject) {
    await page.keyboard.press('Enter')
    const title = page.getByRole('textbox', { name: 'Name', exact: true }).last()
    const opened = await title
      .waitFor({ timeout: 20_000 })
      .then(async () => (await title.inputValue()) === LONG)
      .catch(() => false)
    check('Enter opens the object', opened)
    // The whole name reads on the object's page: it wraps, nothing runs past the pane.
    const fits = await title.evaluate((el) => ({
      // Glyph overhang can add a pixel or two of scroll height; a hidden line is a whole line.
      wraps: el.scrollWidth <= el.clientWidth + 1 &&
        el.scrollHeight - el.clientHeight < parseFloat(getComputedStyle(el).lineHeight) / 2,
      lines: Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)),
      overflow: el.scrollHeight - el.clientHeight,
    }))
    check('the long name reads whole on its page', opened && fits.wraps && fits.lines > 1, JSON.stringify(fits))
    await page.screenshot({ path: join(SHOTS, `resilience-${stage}-object-keyboard.png`) })
  }
}

// What Theorem cannot read says so where it would be.
await page.goto(`${UI}/notes/${encodeURIComponent('note:never-written-' + Date.now())}`)
const missing = await page
  .getByText('This note is unavailable.')
  .first()
  .waitFor({ timeout: SETTLE })
  .then(() => true)
  .catch(() => false)
check('a note Theorem does not have says it is unavailable', missing)
await page.screenshot({ path: join(SHOTS, `resilience-${stage}-missing-note.png`) })

// Saved documents Theorem cannot read: the Apps library's previews, and a
// page opened from the sidebar, each say so where they would be.
const UNREADABLE = '**/api/documents/v2/documents/*'
await page.route(UNREADABLE, (route) =>
  route.request().method() === 'GET'
    ? route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: '{"title":"The document store is not answering."}',
      })
    : route.continue(),
)
await page.goto(`${UI}/notes`)
await objects.getByRole('button', { name: /^(\d+\s*)?Apps(\s*\d+)?$/ }).first().click({ timeout: SETTLE })
const apps = page.getByRole('region', { name: 'Apps', exact: true }).last()
await apps.waitFor({ timeout: SETTLE })
// Theorem's reads are retried before they fail.
const said = await apps
  .locator('.text-error-ink')
  .first()
  .waitFor({ timeout: 30_000 })
  .then(() => apps.locator('.text-error-ink').allInnerTexts())
  .catch(() => [])
log('with documents unreadable, the Apps library says:', JSON.stringify(said.slice(0, 4)))
check('an unreadable preview says so in place', said.length > 0, JSON.stringify(said.slice(0, 4)))
await page.screenshot({ path: join(SHOTS, `resilience-${stage}-unreadable-previews.png`) })
await page
  .getByRole('navigation', { name: 'Notes' })
  .getByText('Leverage points in practice', { exact: true })
  .first()
  .click()
const unread = await page
  .getByText('This note could not be read.', { exact: false })
  .first()
  .waitFor({ timeout: 30_000 })
  .then(() => true)
  .catch(() => false)
check('a page Theorem cannot read says why, with a way to ask again', unread &&
  (await page.getByRole('button', { name: 'Try again' }).count()) > 0)
await page.screenshot({ path: join(SHOTS, `resilience-${stage}-unreadable-note.png`) })
await page.unroute(UNREADABLE)
// The refusals this scenario made on purpose are not the page's own errors.
session.problems.splice(
  0,
  session.problems.length,
  ...session.problems.filter((p) => !/^503 GET \/api\/documents\/v2\/documents\/[^?/]+/.test(p)),
)

await finish(session)
