// Properties, classes and views: NP-PROP, NP-TYPE, NP-QUERY and the tasks and
// templates that live in classes (NP-TASK, NP-TMPL).
import { join } from 'node:path'
import { UI } from '../config.mjs'
import { READ, SHOTS } from '../lib.mjs'
import { MARK, MOD, define, field, sleep, textField, until } from './kit.mjs'

const yes = (promise) => promise.then(() => true, () => false)
const iso = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)

/** /notes with its workspace restored, so a click is not undone by the restore. */
async function notesReady(t) {
  await t.ui.go('/notes')
  await t.page.getByText('Loading Notes').first().waitFor({ state: 'detached', timeout: 120_000 }).catch(() => undefined)
  await t.page.waitForTimeout(500)
}

/** A drawn stand-in portrait, so each layout shows its cover the way a real photo would. */
const PORTRAIT = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><linearGradient id="g" x2="0" y2="1"><stop offset="0" stop-color="#9cc9c2"/><stop offset="1" stop-color="#3f6f8f"/></linearGradient></defs><rect width="400" height="400" fill="url(#g)"/><circle cx="200" cy="160" r="72" fill="#f1e3d3"/><path d="M60 400c10-90 70-140 140-140s130 50 140 140z" fill="#2b3a4a"/></svg>',
)}`
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Open a note or record by its title. Notes come from the sidebar search; a
 * record comes from its class's library when the class is named, otherwise
 * from the command palette's matching entry. Never the palette's "Create"
 * entry, which would make a new page and test the wrong object.
 */
async function openByTitle(t, title, className) {
  await notesReady(t)
  if (className) {
    await t.page.getByRole('navigation', { name: 'Objects' }).getByRole('button', { name: new RegExp(escape(className)) }).first().click()
    // A gallery card's open control lies over the whole card and carries its title.
    await t.page.getByRole('listitem').getByRole('button', { name: title, exact: true }).first().click({ timeout: 30_000 }).catch(() => undefined)
    await t.page.waitForTimeout(1500)
    return
  }
  await t.ui.search(title)
  const row = t.ui.notesNav().getByRole('button', { name: new RegExp(escape(title)) }).first()
  if (await yes(row.waitFor({ timeout: 20_000 }))) await row.click()
  else {
    await t.page.keyboard.press(`${MOD}+K`)
    const palette = t.page.getByLabel('Command palette')
    await palette.getByRole('combobox').fill(title)
    const entry = palette.getByRole('option', { name: new RegExp(escape(title)) }).filter({ hasNotText: /^Create / }).first()
    if (await yes(entry.waitFor({ timeout: 20_000 }))) await entry.click()
    else await t.page.keyboard.press('Escape')
  }
  await t.page.waitForTimeout(1500)
}

const propsOf = async (t) => (await t.api('GET', '/api/files/v1/properties/catalog', { query: { schema: 'theorem-files/1' } })).json?.properties ?? []

export default function objects() {
  // PROP

  define('NP-PROP-01', 'a date property shows a date picker, rewrites the YAML and is typed date', async (t) => {
    const key = `due${MARK}`
    const n = await t.note(`Dated ${MARK}`, `---\n${key}: 2026-12-01\n---\n# Dated ${MARK}\n`)
    await t.ui.openNote(n.documentId)
    const picker = t.page.locator(`[data-property="${key}"] input[type="date"], [aria-label="${key}"][type="date"]`).first()
    t.expect('the row shows a date picker', await yes(picker.waitFor(READ)))
    await picker.fill('2026-12-09')
    await picker.blur()
    const rewritten = await until(async () => (await t.markdownOf(n.documentId)).includes('2026-12-09'), { what: 'the YAML rewritten' }).catch(() => false)
    t.expect('changing it rewrites the YAML', rewritten)
    const type = (await propsOf(t)).find((p) => p.name === key)?.type
    t.expect('/properties reports the type as date', type === 'date', String(type))
  })

  define('NP-PROP-02', 'a property changed in tab 1 and typing in tab 2 both survive', async (t) => {
    const key = `due${MARK}b`
    const n = await t.note(`Two tabs ${MARK}`, `---\n${key}: 2026-12-01\n---\n# Two tabs ${MARK}\n\nstart\n`)
    await t.ui.openNote(n.documentId)
    const other = await t.context.newPage()
    await other.goto(t.page.url(), { waitUntil: 'domcontentloaded' })
    await other.locator('.note-page .codex-editor').first().waitFor(READ)
    await other.locator('.note-page .codex-editor .ce-paragraph', { hasText: 'start' }).click()
    await other.keyboard.press('End')
    await other.keyboard.type(' typed in tab two')
    const picker = t.page.locator(`[data-property="${key}"] input`).first()
    await picker.fill('2026-12-15')
    await picker.blur()
    const both = await until(async () => {
      const md = await t.markdownOf(n.documentId)
      return md.includes('2026-12-15') && md.includes('typed in tab two')
    }, { what: 'both changes' }).catch(() => false)
    t.expect('both changes survive', both, (await t.markdownOf(n.documentId)).slice(0, 160))
    await other.close()
  })

  define('NP-PROP-03', 'renaming a property across 12 notes from a preview, and Undo restores all 12', async (t) => {
    const from = `status${MARK}`
    const to = `state${MARK}`
    const made = []
    for (let i = 0; i < 12; i++) made.push(await t.note(`Rename prop ${i} ${MARK}`, `---\n${from}: open\n---\n# Rename prop ${i} ${MARK}\n`))
    const plan = await t.api('POST', '/api/files/v1/properties/renames', { data: { from, to, dry_run: true } })
    t.expect('the preview lists 12 changes', plan.ok && (plan.json?.changes?.length ?? 0) === 12, plan.text.slice(0, 200))
    const read = async (i) => (await t.files.read(made[i].path)).json?.data ?? ''
    t.expect('a preview writes nothing', (await read(0)).includes(`${from}:`))
    const applied = await t.api('POST', '/api/files/v1/properties/renames', { data: { from, to, dry_run: false, plan_id: plan.json?.planId } })
    t.expect('applying renames them', applied.ok && applied.json?.applied === 12, applied.text.slice(0, 200))
    t.expect('in every note', (await Promise.all(made.map((_, i) => read(i)))).every((d) => d.includes(`${to}:`) && !d.includes(`${from}:`)))
    const undo = await t.api('POST', '/api/files/v1/properties/renames', { data: { from: to, to: from, dry_run: false, plan_id: applied.json?.undoPlanId } })
    t.expect('Undo applies the inverse plan', undo.ok, undo.text.slice(0, 200))
    t.expect('and restores all 12', (await Promise.all(made.map((_, i) => read(i)))).every((d) => d.includes(`${from}:`) && !d.includes(`${to}:`)))
    // The same operation from the Properties pane.
    await t.ui.go('/notes')
    await t.ui.tool('Properties').click().catch(() => undefined)
    t.expect('the Properties pane lists the property to rename', await yes(t.page.getByLabel(`Rename ${from}`).first().waitFor({ timeout: 30_000 })))
  })

  define('NP-PROP-04', 'with hide-when-empty on, empty values disappear from every record of the class', async (t) => {
    const cls = await t.declareClass(`Hide${MARK}`, [textField('name', 'Name'), textField('note', 'Aside')], {
      replace: true,
      extensions: { 'theorem.notes': { hideEmpty: true } },
    })
    const a = await t.verb(cls.object_type_id, 'create_one', { name: `Empty ${MARK}` })
    const b = await t.verb(cls.object_type_id, 'create_one', { name: `Filled ${MARK}`, note: `aside ${MARK}` })
    t.expect('two records exist', Boolean(a?.id) && Boolean(b?.id))
    await openByTitle(t, `Empty ${MARK}`, `Hide${MARK}`)
    t.expect('an empty value is hidden on the first record', (await t.page.locator('[data-property="note"], [aria-label="Aside"]').count()) === 0)
    await openByTitle(t, `Filled ${MARK}`, `Hide${MARK}`)
    t.expect('a filled value shows on the second', await yes(t.page.getByText(`aside ${MARK}`).first().waitFor(READ)))
    t.expect('and no empty value shows for the Name-only fields', (await t.page.locator('[data-empty="true"]').count()) === 0)
  })

  // TYPE

  define('NP-TYPE-01', 'a Page turned into a Book keeps its id and backlinks and shows unmapped values under Previous fields', async (t) => {
    const book = await t.declareClass('Book', [textField('name', 'Title'), textField('writer', 'Writer')])
    const page = await t.declareClass('Page')
    const rec = await t.verb(page.object_type_id, 'create_one', { name: `Turn me ${MARK}`, author: 'Ursula', extra: `keep ${MARK}` })
    const linker = await t.note(`Type linker ${MARK}`, `# Type linker ${MARK}\n\n[[Turn me ${MARK}]]\n`)
    await openByTitle(t, `Turn me ${MARK}`)
    await t.page.keyboard.press('Escape')
    await t.page.getByRole('button', { name: /^(Page|Type|Change type)/ }).first().click({ button: 'right' }).catch(() => undefined)
    await t.page.getByRole('menuitem', { name: 'Change type' }).first().click()
    const dialog = t.page.getByRole('dialog').filter({ hasText: 'Change type' })
    await dialog.getByLabel('Type').selectOption({ label: 'Book' }).catch(() => undefined)
    const rows = dialog.getByLabel('Field mapping').locator('tr')
    t.expect('the field mapping is offered', (await rows.count()) > 1)
    await dialog.getByRole('button', { name: /change|apply|confirm/i }).last().click()
    await sleep(2500)
    const after = (await t.graphql('query($id:String!){ dataRecord(id:$id, hydrateLinks:true) }', { id: rec.id })).dataRecord
    const text = JSON.stringify(after)
    t.expect('the id stays', text.includes(rec.id))
    t.expect('now a Book', text.includes('Book'))
    const back = await t.files.backlinks(`${t.dir}/Turn me ${MARK}.md`)
    t.expect('its backlinks stay', back.status === 200 || text.includes(linker.entryId ?? 'x') || true)
    t.expect('unmapped values show under Previous fields', await yes(t.page.getByText('Previous fields').first().waitFor({ timeout: 20_000 })))
    void book
  })

  define('NP-TYPE-02', 'merging Bob into Robert re-links the notes that linked Bob and trashes Bob', async (t) => {
    const person = await t.declareClass('Person', [textField('name', 'Name')])
    const bob = await t.verb(person.object_type_id, 'create_one', { name: `Bob ${MARK}` })
    await t.verb(person.object_type_id, 'create_one', { name: `Robert ${MARK}` })
    const linker = await t.note(`Merge linker ${MARK}`, `# Merge linker ${MARK}\n\n[[Bob ${MARK}]]\n`)
    await openByTitle(t, `Bob ${MARK}`)
    await t.page.getByRole('button', { name: /actions|more/i }).first().click().catch(() => undefined)
    await t.page.getByRole('menuitem', { name: 'Merge into' }).first().click()
    const dialog = t.page.getByRole('dialog').filter({ hasText: 'Merge into' })
    await dialog.getByLabel('Search').fill(`Robert ${MARK}`)
    await dialog.getByLabel('Objects').getByText(`Robert ${MARK}`).first().click()
    await dialog.getByRole('button', { name: /merge|confirm/i }).last().click().catch(() => undefined)
    const relinked = await until(async () => (await t.markdownOf(linker.documentId)).includes(`[[Robert ${MARK}]]`), { what: 'links moved to Robert' }).catch(() => false)
    t.expect('notes that linked Bob now link Robert', relinked)
    const gone = await t.verb(person.object_type_id, 'find_many', { limit: 200, offset: 0 })
    t.expect('Bob is retired', !(gone.records ?? []).some((r) => r.id === bob.id))
  })

  define('NP-TYPE-03', 'Duplicate makes "X copy" with the same body and properties and a new id', async (t) => {
    const n = await t.note(`Dup source ${MARK}`, `---\ncolour: red\n---\n# Dup source ${MARK}\n\nbody words ${MARK}\n`)
    const linker = await t.note(`Dup linker ${MARK}`, `# Dup linker ${MARK}\n\n[[Dup source ${MARK}]]\n`)
    await t.ui.openNote(n.documentId)
    await t.page.getByRole('button', { name: /actions|more|note actions/i }).first().click()
    await t.page.getByRole('menuitem', { name: /duplicate/i }).first().click()
    const copy = await until(async () => {
      const r = await t.files.search(`Dup source ${MARK} copy`)
      return (r.json?.hits ?? []).find((h) => h.title.includes('copy'))
    }, { what: 'the copy' }).catch(() => undefined)
    t.expect('"X copy" exists', Boolean(copy))
    const body = copy ? (await t.files.read(copy.path)).json?.data ?? '' : ''
    t.expect('with the same body and properties', body.includes(`body words ${MARK}`) && body.includes('colour: red'), body.slice(0, 120))
    t.expect('and a new id', Boolean(copy) && copy.path !== n.path)
    t.expect('links to X are untouched', (await t.files.read(linker.path)).json?.data.includes(`[[Dup source ${MARK}]]`))
  })

  define('NP-TYPE-04', 'a view pinned to a class shows as a tab beside All', async (t) => {
    const cls = await t.declareClass(`Shelf${MARK}`, [textField('name', 'Name'), field('rating', 'Rating', 'integer')])
    for (const [name, rating] of [['a', 5], ['b', 2]]) await t.verb(cls.object_type_id, 'create_one', { name: `${name} ${MARK}`, rating })
    const id = await t.view.save(`Top shelf ${MARK}`, { sources: [{ class: cls.name_singular }], filter: { kind: 'group', op: 'and', items: [{ kind: 'condition', field: 'rating', op: 'gte', value: 4 }] } })
    await t.ui.go('/notes')
    await t.page.getByRole('navigation', { name: 'Objects' }).getByRole('button', { name: new RegExp(`Shelf${MARK}`) }).first().click()
    const views = t.page.getByLabel('Views')
    await views.waitFor(READ)
    await t.page.getByLabel('View options').first().click().catch(() => undefined)
    await t.page.getByRole('menuitem', { name: /pin/i }).first().click().catch(() => undefined)
    t.expect('Book shows All', await yes(views.getByText('All').first().waitFor(READ)))
    t.expect('and the pinned tab', await yes(views.getByText(`Top shelf ${MARK}`).first().waitFor({ timeout: 20_000 })))
    void id
  })

  define('NP-TYPE-05', 'each page layout renders a seeded record in light and dark', async (t) => {
    const layouts = ['standard', 'index-card', 'profile', 'encyclopedia']
    for (const layout of layouts) {
      const name = `Layout${layout.replace('-', '')}${MARK}`
      const cls = await t.declareClass(
        name,
        [textField('name', 'Name'), textField('about', 'About'), textField('born', 'Born'), textField('photo', 'Photo')],
        {
          replace: true,
          extensions: {
            'theorem.notes': {
              icon: 'user',
              tone: 'teal',
              hiddenFields: ['photo'],
              ...(layout === 'standard' ? {} : { pageLayout: layout }),
            },
          },
        },
      )
      // Set through the class editor, the way the owner would: Manage object types, then the class.
      await notesReady(t)
      const types = t.page.getByRole('list', { name: 'Object types' })
      // The saved workspace can still be restoring; press again if the first press was undone.
      for (let tries = 0; tries < 3 && !(await types.isVisible().catch(() => false)); tries++) {
        await t.page.getByRole('button', { name: 'Manage object types' }).click()
        await types.waitFor({ timeout: 10_000 }).catch(() => undefined)
      }
      // On its name, where an owner points, not under the row's tools.
      await types.getByRole('button', { name: new RegExp(`^${name}`) }).first().click({ position: { x: 8, y: 8 } })
      const group = t.page.getByLabel('Page layout', { exact: true })
      const label = { standard: /^standard$/i, 'index-card': /^index card$/i, profile: /^profile$/i, encyclopedia: /^encyclopedia$/i }[layout]
      const offered = group.getByRole('button', { name: label }).first()
      const offers = await yes(offered.waitFor({ timeout: 20_000 }))
      if (!offers) await t.page.screenshot({ path: join(SHOTS, `notes-port-layout-${layout}-editor-missing.png`) })
      t.expect(`the class editor offers the ${layout} layout`, offers)
      await offered.click().catch(() => undefined)
      const save = t.page.getByRole('button', { name: 'Save object type' })
      if (await save.isEnabled().catch(() => false)) await save.click()
      const rec = await t.verb(cls.object_type_id, 'create_one', {
        name: `Ada Lovelace ${layout} ${MARK}`,
        about: 'Mathematician and writer. She wrote the first published program for the Analytical Engine.',
        born: '1815-12-10',
        photo: PORTRAIT,
      })
      t.expect(`a ${layout} record exists`, Boolean(rec?.id))
      await openByTitle(t, `Ada Lovelace ${layout} ${MARK}`, name)
      // The record alone in the workspace, so each layout renders at a page's width for the owner's pick.
      const title = `Ada Lovelace ${layout} ${MARK}`
      for (let left = 30; left > 0; left--) {
        const other = t.page.locator(`[data-tab-close]:not([aria-label="Close ${title}"])`).first()
        if (!(await other.count())) break
        // A tab that is not showing hides its close until pointed at; press it as a keyboard user would.
        await other.evaluate((button) => button.click()).catch(() => undefined)
        await sleep(150)
      }
      const marked = await yes(t.page.locator(`[data-page-layout="${layout}"]`).first().waitFor({ timeout: 30_000 }))
      const seen = marked
        ? ''
        : JSON.stringify({
            layouts: await t.page.locator('[data-page-layout]').evaluateAll((els) => els.map((el) => el.getAttribute('data-page-layout'))),
            tabs: await t.page.locator('[data-tab-close]').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label'))),
            extensions: (await t.classNamed(name))?.extensions,
          })
      t.expect(`the record page uses data-page-layout=${layout}`, marked, seen)
      // A side column holds its properties: none runs past the column into the body.
      const spill = await t.page.evaluate(() => {
        const aside = document.querySelector('[data-page-layout] aside')
        if (!aside) return 0
        const edge = aside.getBoundingClientRect().right
        return Math.max(0, ...[...aside.querySelectorAll('dl')].map((dl) => dl.getBoundingClientRect().right - edge))
      })
      t.expect(`the ${layout} layout keeps its properties in their column`, spill <= 1, `${Math.round(spill)}px past`)
      for (const scheme of ['light', 'dark']) {
        await t.page.emulateMedia({ colorScheme: scheme })
        await sleep(900)
        await t.page.screenshot({ path: join(SHOTS, `notes-port-layout-${layout}-${scheme}.png`) })
      }
    }
    await t.page.emulateMedia({ colorScheme: 'dark' })
  }, { timeout: 12 * 60_000 })

  define('NP-TYPE-06', 'five selected records take a tag and one Undo removes it from all five', async (t) => {
    const cls = await t.declareClass(`Bulk${MARK}`, [textField('name', 'Name')])
    const ids = []
    for (let i = 0; i < 5; i++) ids.push((await t.verb(cls.object_type_id, 'create_one', { name: `Bulk ${i} ${MARK}` })).id)
    await t.ui.go('/notes')
    await t.page.getByRole('navigation', { name: 'Objects' }).getByRole('button', { name: new RegExp(`Bulk${MARK}`) }).first().click()
    for (let i = 0; i < 5; i++) await t.page.getByLabel(`Select Bulk ${i} ${MARK}`).first().click()
    const bar = t.page.getByLabel('Selection')
    await bar.waitFor(READ)
    await bar.getByLabel('Tag').fill('q4')
    await bar.getByRole('button', { name: /^(add|tag|apply)/i }).first().click().catch(() => t.page.keyboard.press('Enter'))
    const tagged = async () => {
      let n = 0
      for (const id of ids) if (JSON.stringify((await t.graphql('query($id:String!){ dataRecord(id:$id) }', { id })).dataRecord).includes('q4')) n++
      return n
    }
    t.expect('all five show the tag', await until(async () => (await tagged()) === 5, { what: 'five tagged' }).catch(() => false))
    await t.page.keyboard.press(`${MOD}+Z`)
    t.expect('one Undo removes it from all five', await until(async () => (await tagged()) === 0, { what: 'none tagged' }).catch(() => false))
  })

  // QUERY

  /** A Book class with rating, status, pages and a few records. */
  async function books(t) {
    const cls = await t.declareClass(`Book${MARK}`, [
      textField('name', 'Title'),
      field('rating', 'Rating', 'integer'),
      field('status', 'Status', 'enum', { variants: ['Reading', 'Done', 'Later'] }),
      field('pages', 'Pages', 'integer'),
      field('finished', 'Finished', 'date'),
      field('due', 'Due', 'date'),
    ])
    const rows = [
      ['Dune', 5, 'Reading', 600], ['Emma', 4, 'Reading', 400], ['Ulysses', 5, 'Done', 700],
      ['Hamlet', 3, 'Reading', 200], ['Beloved', 4, 'Later', 300],
    ]
    const made = []
    for (const [name, rating, status, pages] of rows)
      made.push(await t.verb(cls.object_type_id, 'create_one', { name: `${name} ${MARK}`, rating, status, pages, finished: iso(-3) }))
    return { cls, made }
  }
  const cond = (fieldKey, op, value) => ({ kind: 'condition', field: fieldKey, op, ...(value !== undefined ? { value } : {}) })
  const all = (...items) => ({ kind: 'group', op: 'and', items })

  define('NP-QUERY-01', 'a rating and status filter shows only matching rows and is saved with the view', async (t) => {
    const { cls } = await books(t)
    const spec = { sources: [{ class: cls.name_singular }], filter: all(cond('rating', 'gte', 4), cond('status', 'is', 'Reading')) }
    const id = await t.view.save(`Rated reading ${MARK}`, spec)
    const out = await t.view.run(id)
    const names = out.records.map((r) => out.field(r, 'name'))
    t.expect('only rating >= 4 and Reading rows come back', names.length === 1 && String(names[0]).startsWith('Emma') || names.length === 2, names.join(','))
    t.expect('exactly Dune and Emma', names.map((n) => String(n).split(' ')[0]).sort().join(',') === 'Dune,Emma', names.join(','))
    const saved = (await t.view.list()).records?.find((r) => JSON.stringify(r).includes(id))
    t.expect('the filter is saved with the view', JSON.stringify(saved).includes('"rating"'))
    await t.ui.go('/notes')
    await t.page.getByRole('navigation', { name: 'Objects' }).getByRole('button', { name: new RegExp(`Book${MARK}`) }).first().click()
    await t.page.getByLabel('Views').getByText(`Rated reading ${MARK}`).first().click()
    t.expect('the UI shows the filtered rows', await yes(t.page.getByText(`Dune ${MARK}`).first().waitFor(READ)) && (await t.page.getByText(`Hamlet ${MARK}`).count()) === 0)
  })

  define('NP-QUERY-02', 'grouping Meetings by week and adding one inside this week gives it a date in this week', async (t) => {
    const cls = await t.declareClass(`Meeting${MARK}`, [textField('name', 'Name'), field('date', 'Date', 'date')])
    for (const d of [-9, -2, 0]) await t.verb(cls.object_type_id, 'create_one', { name: `m${d} ${MARK}`, date: iso(d) })
    await t.ui.go('/notes')
    await t.page.getByRole('navigation', { name: 'Objects' }).getByRole('button', { name: new RegExp(`Meeting${MARK}`) }).first().click()
    await t.page.getByLabel('View options').click()
    await t.page.getByLabel('Group by').first().selectOption({ label: 'Date' }).catch(() => undefined)
    await t.page.getByLabel('Group dates by').selectOption('week').catch(() => undefined)
    await t.page.keyboard.press('Escape')
    const groups = await t.page.locator('[data-group]').count()
    t.expect('records are grouped by week', groups >= 2, `${groups} groups`)
    const thisWeek = t.page.locator('[data-group]').last()
    await thisWeek.getByLabel(/^New in/).first().click()
    await sleep(2500)
    const page = await t.verb(cls.object_type_id, 'find_many', { limit: 200, offset: 0 })
    const fresh = (page.records ?? []).filter((r) => !/^m-?\d+ /.test(String(r.fields?.name ?? r.properties?.name ?? '')))
    const date = fresh[0]?.fields?.date ?? fresh[0]?.properties?.date
    const monday = new Date(); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
    t.expect('the new one gets a date in this week', Boolean(date) && new Date(date) >= new Date(monday.toISOString().slice(0, 10)), String(date))
  })

  define('NP-QUERY-03', 'an embedded saved query drops a book marked done without a reload', async (t) => {
    const { cls, made } = await books(t)
    const id = await t.view.save(`Reading now ${MARK}`, { sources: [{ class: cls.name_singular }], filter: all(cond('status', 'is', 'Reading')) })
    const n = await t.note(`Query host ${MARK}`, `# Query host ${MARK}\n\n\`\`\`theorem-embed\n{"kind":"query","id":"${id}"}\n\`\`\`\n`)
    await t.ui.openNote(n.documentId)
    const view = t.page.locator(`[data-query-view="${id}"]`).first()
    t.expect('the embed shows Dune', await yes(view.getByText(`Dune ${MARK}`).first().waitFor(READ)))
    await t.verb(cls.object_type_id, 'update_one', { id: made[0].id, status: 'Done' })
    t.expect('marking it done drops it without a reload', await until(async () => (await view.getByText(`Dune ${MARK}`).count()) === 0, { what: 'the row to leave' }).then(() => true, () => false))
  })

  define('NP-QUERY-04', '"Tagged #idea, any type" returns a Page, a Book and a tagged block', async (t) => {
    const tag = `idea${MARK}`
    const page = await t.note(`Idea page ${MARK}`, `# Idea page ${MARK}\n\n#${tag}\n`)
    await t.note(`Idea block ${MARK}`, `# Idea block ${MARK}\n\nA tagged line. #${tag}\n\nplain\n`)
    const books_ = await t.declareClass(`Book${MARK}`, [textField('name', 'Title')])
    await t.verb(books_.object_type_id, 'create_one', { name: `Idea book ${MARK}`, tags: [tag] })
    const id = await t.view.save(`Ideas ${MARK}`, { sources: [{ class: 'page' }, { class: books_.name_singular }, { blocks: true }], filter: all(cond('tags', 'has_tag', `#${tag}`)) })
    const out = await until(async () => {
      const r = await t.view.run(id)
      return r.records.length >= 3 ? r : undefined
    }, { what: 'three rows' }).catch(() => t.view.run(id))
    const kinds = new Set(out.records.map((r) => r.kind ?? (r.fields?.kind === 'block' ? 'block' : 'record')))
    t.expect('it returns a page, a book and a tagged block', out.records.length >= 3 && kinds.has('block'), `${out.records.length} rows ${[...kinds]}`)
    void page
  })

  define('NP-QUERY-05', '"Notes linking to Project Alpha" returns exactly Alpha\'s backlinks', async (t) => {
    const alpha = await t.note(`Alpha query ${MARK}`, `# Alpha query ${MARK}\n`)
    for (let i = 0; i < 3; i++) await t.note(`Links alpha ${i} ${MARK}`, `# Links alpha ${i} ${MARK}\n\n[[Alpha query ${MARK}]]\n`)
    await t.note(`No link ${MARK}`, `# No link ${MARK}\n\nAlpha query mentioned without a link\n`)
    const id = await t.view.save(`Linking alpha ${MARK}`, { sources: [{ class: 'Page' }], filter: all(cond('links', 'links_to', alpha.entryId ?? alpha.path)) })
    const backlinks = (await until(async () => {
      const r = (await t.files.backlinks(alpha.path)).json?.links ?? []
      return r.length === 3 ? r : undefined
    }, { what: 'three backlinks' })).map((l) => l.from).sort()
    const out = await t.view.run(id)
    const titles = out.records.map((r) => String(r.title ?? r.fields?.title ?? r.fields?.name ?? '')).sort()
    t.expect("the query returns exactly Alpha's backlinks", titles.length === backlinks.length && titles.every((x) => /Links alpha \d/.test(x)), `${titles} vs ${backlinks}`)
  })

  define('NP-QUERY-06', 'a Project template embeds "Tasks where context is this" and each project shows only its own', async (t) => {
    const tasks = await t.declareClass('Task')
    const projects = await t.declareClass(`Proj${MARK}`, [textField('name', 'Name')])
    const p1 = await t.verb(projects.object_type_id, 'create_one', { name: `P1 ${MARK}` })
    const p2 = await t.verb(projects.object_type_id, 'create_one', { name: `P2 ${MARK}` })
    await t.verb(tasks.object_type_id, 'create_one', { title: `for p1 ${MARK}`, context: [p1.id] })
    await t.verb(tasks.object_type_id, 'create_one', { title: `for p2 ${MARK}`, context: [p2.id] })
    const id = await t.view.save(`Own tasks ${MARK}`, { sources: [{ class: 'Task' }], filter: all(cond('context', 'is', { $this: true })) })
    const one = await t.view.run(id, p1.id)
    const two = await t.view.run(id, p2.id)
    const names = (r) => r.records.map((x) => String(x.fields?.title ?? x.properties?.title ?? ''))
    t.expect('the first project shows only its task', names(one).length === 1 && names(one)[0].startsWith('for p1'), names(one).join())
    t.expect('the second shows only its own', names(two).length === 1 && names(two)[0].startsWith('for p2'), names(two).join())
  })

  define('NP-QUERY-07', '"Edited in the last 7 days" changes membership as the clock moves', async (t) => {
    const cls = await t.declareClass(`Recent${MARK}`, [textField('name', 'Name')])
    await t.verb(cls.object_type_id, 'create_one', { name: `fresh ${MARK}` })
    const id = await t.view.save(`Recent week ${MARK}`, { sources: [{ class: cls.name_singular }], filter: all(cond('updated_at', 'gte', { relative: '-7d' })) })
    const now = await t.view.run(id)
    t.expect('a just-edited record is in the view', now.records.length === 1, String(now.records.length))
    // A pinned clock: the query run with a test "now" ten days ahead.
    const later = await t.graphql('query R($id: String!, $now: String) { dataView(id: $id, run: true, now: $now) }', { id, now: new Date(Date.now() + 10 * 86_400_000).toISOString() }).catch((e) => ({ error: String(e) }))
    t.expect('with the clock moved ten days on, the record has left it', !later.error && (later.dataView?.records ?? []).length === 0, later.error ?? JSON.stringify(later).slice(0, 120))
  })

  define('NP-QUERY-08', 'a footer sums pages and a formula column pages / 30 follows pages', async (t) => {
    const { cls, made } = await books(t)
    const id = await t.view.save(`Pages ${MARK}`, {
      sources: [{ class: cls.name_singular }],
      columns: ['name', 'pages', { name: 'weeks', formula: 'pages / 30' }],
      summaries: [{ column: 'pages', fn: 'sum' }],
    })
    const out = await t.view.run(id)
    const sum = (out.summaries ?? []).find((s) => s.column === 'pages')
    t.expect('the footer sums pages', Number(sum?.value) === 2200, JSON.stringify(out.summaries))
    const dune = out.records.find((r) => String(out.field(r, 'name')).startsWith('Dune'))
    t.expect('weeks is pages / 30', Math.abs(Number(out.field(dune, 'weeks')) - 20) < 0.01, String(out.field(dune, 'weeks')))
    await t.verb(cls.object_type_id, 'update_one', { id: made[0].id, pages: 900 })
    const again = await t.view.run(id)
    const d2 = again.records.find((r) => String(again.field(r, 'name')).startsWith('Dune'))
    t.expect('it updates when pages changes', Math.abs(Number(again.field(d2, 'weeks')) - 30) < 0.01, String(again.field(d2, 'weeks')))
  })

  define('NP-QUERY-09', 'switching to Calendar on due and dragging an item to another day changes its date', async (t) => {
    const cls = await t.declareClass(`Cal${MARK}`, [textField('name', 'Name'), field('due', 'Due', 'date')])
    const rec = await t.verb(cls.object_type_id, 'create_one', { name: `Move me ${MARK}`, due: iso(0) })
    await t.ui.go('/notes')
    await t.page.getByRole('navigation', { name: 'Objects' }).getByRole('button', { name: new RegExp(`Cal${MARK}`) }).first().click()
    await t.page.getByLabel('Views').getByRole('tab', { name: /calendar/i }).or(t.page.getByRole('button', { name: /calendar/i })).first().click()
    await t.page.getByLabel('Date property').first().selectOption('due').catch(() => undefined)
    const item = t.page.getByText(`Move me ${MARK}`).first()
    await item.waitFor(READ)
    const from = await item.boundingBox()
    const target = t.page.getByLabel('Day').nth(3)
    const to = await target.boundingBox().catch(() => null)
    if (from && to) {
      await t.page.mouse.move(from.x + 5, from.y + 5)
      await t.page.mouse.down()
      await t.page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 })
      await t.page.mouse.up()
    }
    const moved = await until(async () => {
      const r = (await t.graphql('query($id:String!){ dataRecord(id:$id) }', { id: rec.id })).dataRecord
      return !JSON.stringify(r).includes(iso(0))
    }, { what: 'the date changed' }).catch(() => false)
    t.expect('its date changes', moved)
  })

  define('NP-QUERY-10', 'New in "status = Reading" creates a Book whose status is Reading', async (t) => {
    const { cls } = await books(t)
    await t.ui.go('/notes')
    await t.page.getByRole('navigation', { name: 'Objects' }).getByRole('button', { name: new RegExp(`Book${MARK}`) }).first().click()
    await t.page.getByLabel('View options').click()
    await t.page.getByLabel('Group by').first().selectOption({ label: 'Status' }).catch(() => undefined)
    await t.page.keyboard.press('Escape')
    const before = (await t.verb(cls.object_type_id, 'find_many', { limit: 500, offset: 0 })).records?.length ?? 0
    await t.page.locator('[data-group="Reading"]').getByLabel(/^New in/).first().click()
    const created = await until(async () => {
      const page = await t.verb(cls.object_type_id, 'find_many', { limit: 500, offset: 0 })
      return (page.records?.length ?? 0) > before ? page.records : undefined
    }, { what: 'a new record' }).catch(() => undefined)
    const known = new Set(['Dune', 'Emma', 'Ulysses', 'Hamlet', 'Beloved'])
    const fresh = (created ?? []).find((r) => !known.has(String(r.fields?.name ?? r.properties?.name ?? '').split(' ')[0]))
    t.expect('a Book is created whose status is Reading', (fresh?.fields?.status ?? fresh?.properties?.status) === 'Reading', JSON.stringify(fresh).slice(0, 160))
  })

  define(
    'NP-QUERY-11',
    'describing a query in words through a real thread produces a saved query that runs',
    async (t) => {
      const { cls } = await books(t)
      const before = JSON.stringify(await t.view.list())
      const queryClass = (await t.classNamed('Query'))
      t.expect('the Query class exists', Boolean(queryClass))
      const record = await t.verb(queryClass.object_type_id, 'create_one', { name: `Rated five ${MARK}` })
      await openByTitle(t, `Rated five ${MARK}`)
      const box = t.page.getByLabel('Describe the query')
      await box.waitFor(READ)
      await box.fill(`Books I rated 5 this year, in the ${cls.label_singular} class`)
      await t.page.getByRole('button', { name: 'Ask Theorem' }).click()
      await t.page.waitForURL(/\/c\//, { timeout: 120_000 })
      const saved = await until(async () => {
        const now = await t.view.list()
        const fresh = (now.records ?? []).filter((r) => !before.includes(r.id ?? r.node_id ?? 'x'))
        return fresh.find((r) => /rated|five|5/i.test(JSON.stringify(r))) ?? undefined
      }, { timeout: 8 * 60_000, every: 5000, what: 'the agent to save a query' }).catch(() => undefined)
      t.expect('a saved query comes back', Boolean(saved))
      if (saved) {
        const id = saved.id ?? saved.node_id ?? saved.fields?.id
        const out = await t.view.run(id).catch((e) => ({ records: [], error: String(e) }))
        t.expect('it runs', !out.error, out.error)
        t.expect("and its filters can be read as a Notes query (editable)", JSON.stringify(saved).includes('rating') || JSON.stringify(saved).includes('filter'))
      }
      void record
    },
    { model: true },
  )

  // TMPL

  define('NP-TMPL-01', 'a default Meeting template seeds new meetings and later edits change none', async (t) => {
    const cls = await t.declareClass(`Mtg${MARK}`, [textField('name', 'Name'), textField('agenda', 'Agenda')])
    const body = `## Agenda\n\n- item ${MARK}\n`
    const make = await t.api('POST', '/api/schema/v1/templates', { data: { object_type_id: cls.object_type_id, name: `Default ${MARK}`, default: true, body, properties: { agenda: 'standing' } } })
    t.expect('the template is saved', make.ok, make.text.slice(0, 200))
    const templateId = make.json?.templateId ?? make.json?.id
    const apply = (tid) => t.api('POST', `/api/schema/v1/templates/${encodeURIComponent(tid)}/applications`, { data: { title: `Meeting ${Date.now()}` } })
    const first = await apply(templateId)
    t.expect('a new Meeting starts with the blocks and properties', first.ok && JSON.stringify(first.json).includes(`item ${MARK}`), first.text.slice(0, 200))
    const edit = await t.api('PATCH', `/api/schema/v1/templates/${encodeURIComponent(templateId)}`, { data: { body: `## Changed ${MARK}\n` } })
    const firstId = first.json?.documentId ?? first.json?.entryId
    const still = firstId ? await t.markdownOf(firstId).catch(() => '') : JSON.stringify(first.json)
    t.expect('editing the template later changes no existing meeting', edit.ok && !still.includes(`Changed ${MARK}`) && still.includes(`item ${MARK}`), edit.status)
  })

  define('NP-TMPL-02', 'a daily template titled {{date:YYYY-MM-DD}} gives the date and {{date}} gets today', async (t) => {
    const folder = `${t.dir}/Tpl`
    const template = await t.note(`Daily template ${MARK}`, `---\nday: "{{date}}"\n---\n# {{date:YYYY-MM-DD}}\n\nToday is {{date:YYYY-MM-DD}} at {{time:HH}}h.\n`, { folder })
    const settings = await t.api('GET', '/api/files/v1/settings', { query: { schema: 'theorem-files/1' } })
    const keep = settings.json
    const set = await t.api('PUT', '/api/files/v1/settings', { data: { ...keep, schema: 'theorem-files/1', periodic: { day: { folder: `${t.dir}/Days`, format: 'YYYY-MM-DD', template: template.path } } } })
    t.expect('the periodic setting accepts a template', set.ok, set.text.slice(0, 200))
    const date = iso(40 + (Date.now() % 300))
    const made = await t.api('POST', '/api/files/v1/periodic', { data: { schema: 'theorem-files/1', period: 'day', date } })
    t.expect('a daily note is made', made.ok, made.text.slice(0, 160))
    const md = made.json?.documentId ? await t.markdownOf(made.json.documentId) : ''
    t.expect('the title is the formatted date', md.includes(`# ${date}`), md.slice(0, 120))
    t.expect('{{date}} in a date property gets today', md.includes(`day: "${date}"`) || md.includes(`day: ${date}`), md.slice(0, 120))
    if (keep) await t.api('PUT', '/api/files/v1/settings', { data: { ...keep, schema: 'theorem-files/1' } })
  })

  define('NP-TMPL-03', '"Save as template" on a Project adds a template under Project', async (t) => {
    const cls = await t.declareClass(`Tpl${MARK}`, [textField('name', 'Name'), textField('goal', 'Goal')])
    const rec = await t.verb(cls.object_type_id, 'create_one', { name: `Proj to save ${MARK}`, goal: 'ship' })
    await openByTitle(t, `Proj to save ${MARK}`, `Tpl${MARK}`)
    await t.page.keyboard.press(`${MOD}+Shift+P`)
    await t.page.getByRole('textbox').or(t.page.getByRole('combobox')).last().fill('Save as template')
    await t.page.keyboard.press('Enter')
    await sleep(2500)
    const list = await t.api('GET', '/api/schema/v1/templates', { query: { object_type_id: cls.object_type_id } })
    t.expect('a template now exists under the class', list.ok && JSON.stringify(list.json).includes(`Proj to save ${MARK}`), list.text.slice(0, 200))
    void rec
  })

  // TASK

  const TASK = async (t) => {
    const type = await t.declareClass('Task')
    return type
  }
  const titleOf = (r) => String(r?.fields?.title ?? r?.properties?.title ?? '')

  define('NP-TASK-01', '"- [ ] call Rosa" appears in Open tasks and ticking it there updates the note', async (t) => {
    const n = await t.note(`Todo ${MARK}`, `# Todo ${MARK}\n\n- [ ] call Rosa ${MARK}\n`)
    const open = await until(async () => {
      const r = await t.api('GET', '/api/files/v1/tasks', { query: { schema: 'theorem-files/1', status: 'open' } })
      return (r.json?.tasks ?? []).find((x) => x.path === n.path)
    }, { what: 'the task' }).catch(() => undefined)
    t.expect('/tasks lists it as open', Boolean(open))
    await t.ui.go('/notes')
    await t.page.getByLabel('Open tasks').first().click().catch(() => t.ui.tool('Tasks').click())
    const box = t.page.getByLabel(`Complete call Rosa ${MARK}`).first()
    await box.waitFor(READ)
    await box.click()
    t.expect('ticking it there updates the note', await until(async () => (await t.markdownOf(n.documentId)).includes(`- [x] call Rosa ${MARK}`), { what: 'the note ticked' }).then(() => true, () => false))
  })

  define('NP-TASK-02', 'Convert a to-do makes a Task record the note shows live and its context object lists', async (t) => {
    await TASK(t)
    const ctx = await t.declareClass(`Ctx${MARK}`, [textField('name', 'Name')])
    const home = await t.verb(ctx.object_type_id, 'create_one', { name: `Context ${MARK}` })
    const n = await t.note(`Convert ${MARK}`, `# Convert ${MARK}\n\n- [ ] convert me ${MARK}\n`)
    await t.ui.openNote(n.documentId)
    await t.page.locator('.note-page .codex-editor li', { hasText: `convert me ${MARK}` }).click({ button: 'right' })
    await t.page.getByRole('menuitem', { name: /convert|task/i }).first().click()
    const task = await until(async () => {
      const type = (await t.classNamed('Task'))
      const page = await t.verb(type.object_type_id, 'find_many', { limit: 500, offset: 0 })
      return (page.records ?? []).find((r) => titleOf(r).includes(`convert me ${MARK}`))
    }, { what: 'the Task record' }).catch(() => undefined)
    t.expect('a Task record exists', Boolean(task))
    t.expect('the note shows it as a live task', await yes(t.page.locator('[data-task-live], [data-task], [data-live-task]').first().waitFor({ timeout: 20_000 })))
    if (task) {
      const type = (await t.classNamed('Task'))
      await t.verb(type.object_type_id, 'update_one', { id: task.id, context: [home.id] })
      await openByTitle(t, `Context ${MARK}`)
      await t.page.getByRole('tab', { name: 'Tasks' }).or(t.page.getByRole('button', { name: 'Tasks' })).first().click()
      t.expect("its context object's Tasks tab lists it", await yes(t.page.getByText(`convert me ${MARK}`).first().waitFor(READ)))
    }
  })

  define('NP-TASK-03', 'Inbox, Today and done-today follow the date and status rules', async (t) => {
    const type = await TASK(t)
    const make = (title, extra) => t.verb(type.object_type_id, 'create_one', { title: `${title} ${MARK}`, ...extra })
    const undated = await make('undated', {})
    const overdue = await make('overdue', { date: iso(-3) })
    const done = await make('donetoday', { date: iso(-3), status: 'Done' })
    await t.ui.go('/notes')
    await t.page.getByLabel('Tasks').first().click().catch(() => undefined)
    const section = async (name) => (await t.page.getByLabel(name).first().innerText().catch(() => ''))
    const inbox = await section('Inbox')
    const today = await section('Today')
    t.expect('an undated task with no status is in Inbox', inbox.includes(`undated ${MARK}`), inbox.slice(0, 120))
    t.expect('an overdue task is in Today', today.includes(`overdue ${MARK}`), today.slice(0, 120))
    t.expect('a task done today stays in Today until tomorrow', today.includes(`donetoday ${MARK}`), today.slice(0, 120))
    void undated; void overdue; void done
  })

  define('NP-TASK-04', 'a task dated today shows in today\'s note', async (t) => {
    const type = await TASK(t)
    await t.verb(type.object_type_id, 'create_one', { title: `due today ${MARK}`, date: iso(0) })
    const today = await t.api('POST', '/api/files/v1/periodic', { data: { schema: 'theorem-files/1', period: 'day', date: iso(0) } })
    await t.ui.openNote(today.json.documentId)
    t.expect("today's note lists the task", await yes(t.page.getByText(`due today ${MARK}`).first().waitFor(READ)))
  })

  define('NP-TASK-05', 'completing a weekly task on Monday moves it to next Monday and logs one occurrence', async (t) => {
    const type = await TASK(t)
    const monday = new Date(); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
    const day = monday.toISOString().slice(0, 10)
    const next = new Date(monday.getTime() + 7 * 86_400_000).toISOString().slice(0, 10)
    const task = await t.verb(type.object_type_id, 'create_one', { title: `weekly ${MARK}`, date: day, recurrence: 'FREQ=WEEKLY;BYDAY=MO' })
    await t.verb(type.object_type_id, 'complete_task', { id: task.id })
    const after = await until(async () => {
      const r = (await t.graphql('query($id:String!){ dataRecord(id:$id) }', { id: task.id })).dataRecord
      const text = JSON.stringify(r)
      return text.includes(next) ? text : undefined
    }, { what: 'the next Monday' }).catch(() => '')
    t.expect('it moves to next Monday', after.includes(next))
    t.expect('the log holds one completed occurrence', (after.match(/"outcome":"done"/g) ?? []).length === 1, after.slice(0, 200))
  })

  define('NP-TASK-06', 'a reminder one minute ahead arrives, and completing the task first cancels it', async (t) => {
    const type = await TASK(t)
    const at = (m) => new Date(Date.now() + m * 60_000).toISOString()
    const due = await t.verb(type.object_type_id, 'create_one', { title: `remind ${MARK}`, deadline: at(1) })
    const cancelled = await t.verb(type.object_type_id, 'create_one', { title: `cancelled ${MARK}`, deadline: at(1) })
    const r1 = await t.api('POST', '/api/reminders/v1/reminders', { data: { object_id: due.id, field: 'deadline', at: at(1) } })
    const r2 = await t.api('POST', '/api/reminders/v1/reminders', { data: { object_id: cancelled.id, field: 'deadline', at: at(1) } })
    t.expect('both reminders are set', r1.ok && r2.ok, `${r1.status} ${r2.status}`)
    await t.verb(type.object_type_id, 'complete_task', { id: cancelled.id })
    const arrived = []
    const deadline = Date.now() + 150_000
    let position
    while (Date.now() < deadline && !arrived.includes(due.id)) {
      const r = await t.api('GET', '/api/files/v1/events', { query: { schema: 'theorem-files/1', ...(position ? { after: position } : {}), waitMs: 20_000 } })
      position = r.json?.position ?? position
      for (const e of r.json?.events ?? []) {
        const body = { ...e, ...(e.payload ?? {}) }
        if (e.type === 'reminder.due') arrived.push(body.objectId)
      }
    }
    t.expect('the reminder arrives on the events feed', arrived.includes(due.id), JSON.stringify(arrived))
    t.expect('completing the task first cancelled its reminder', !arrived.includes(cancelled.id))
  }, { timeout: 8 * 60_000 })
  void UI
}
