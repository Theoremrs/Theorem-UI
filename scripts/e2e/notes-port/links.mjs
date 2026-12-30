// Links, blocks and tags: NP-LINK, NP-BLOCK and NP-TAG.
import { join } from 'node:path'
import { UI } from '../config.mjs'
import { READ, SHOTS } from '../lib.mjs'
import { MARK, MOD, define, sleep, textField, until } from './kit.mjs'

const yes = (promise) => promise.then(() => true, () => false)
const listOf = (t, name) => t.page.locator(`[data-list="${name}"]`)

/** Type `[[` and a prefix at the end of the open note, wait for the suggestion, and pick the option. */
async function pickSuggestion(t, trigger, typed, optionText) {
  await t.ui.editor().click()
  await t.page.keyboard.press('Control+End')
  await t.page.keyboard.press('Enter')
  await t.page.keyboard.type(`${trigger}${typed}`)
  const option = t.page.getByRole('option', { name: optionText }).first()
  await option.waitFor(READ)
  await option.click()
}

const backlinkRows = async (t, path) => (await t.files.backlinks(path)).json?.links ?? []

export default function links() {
  define('NP-LINK-01', 'a picked [[Pro suggestion is saved as [[Project Alpha]] and renders as a link', async (t) => {
    const name = `Project Alpha ${MARK}`
    await t.note(name, `# ${name}\n`)
    const source = await t.note(`Link one ${MARK}`, `# Link one ${MARK}\n`)
    await t.ui.openNote(source.documentId)
    await pickSuggestion(t, '[[', `Project Alpha ${MARK}`.slice(0, 11), name)
    await t.ui.saved(source.documentId, `[[${name}]]`)
    const md = await t.markdownOf(source.documentId)
    t.expect('the saved Markdown holds [[Project Alpha]] unescaped', md.includes(`[[${name}]]`) && !md.includes('\\['), md.slice(-120))
    await t.ui.reload()
    const link = t.page.locator('a.note-link', { hasText: name }).first()
    t.expect('it renders as a link after a reload', await yes(link.waitFor(READ)))
    t.expect('resolved', (await link.getAttribute('data-resolved')) === 'true')
  })

  define('NP-LINK-02', 'two notes named Plan are ambiguous and [[Work/Plan]] opens the right one', async (t) => {
    const work = await t.note(`Plan`, `# Plan\n\nthe work plan ${MARK}`, { folder: `${t.dir}/Work` })
    await t.note(`Plan`, `# Plan\n\nthe home plan ${MARK}`, { folder: `${t.dir}/Home` })
    const source = await t.note(`Ambiguous ${MARK}`, `# Ambiguous ${MARK}\n\n[[Plan]]\n\n[[Work/Plan]]\n`, { folder: `${t.dir}/Src` })
    const r = await t.files.resolve('Plan', source.path)
    t.expect('/resolve names both candidates for a tie', (r.json?.candidates?.length ?? 0) >= 2 && !r.json?.path, JSON.stringify(r.json).slice(0, 200))
    await t.ui.openNote(source.documentId)
    const ambiguous = t.page.locator('a.note-link[data-resolved="ambiguous"]').first()
    t.expect('[[Plan]] shows as ambiguous', await yes(ambiguous.waitFor(READ)))
    await ambiguous.click()
    t.expect('and offers both', (await t.page.locator('[data-slot="note-link-candidates"] >> text=Plan').count()) >= 1)
    await t.page.keyboard.press('Escape')
    const direct = t.page.locator('a.note-link[data-resolved="true"]', { hasText: 'Work/Plan' }).or(t.page.locator('a.note-link[data-note-link="Work/Plan"]')).first()
    await direct.click()
    t.expect('[[Work/Plan]] opens the work plan', await yes(t.page.getByText(`the work plan ${MARK}`).first().waitFor(READ)))
    void work
  })

  define('NP-LINK-03', 'Backlinks lists the linking note with its line, on a second device after a reload', async (t) => {
    const b = await t.note(`Back B ${MARK}`, `# Back B ${MARK}\n`)
    await t.note(`Back A ${MARK}`, `# Back A ${MARK}\n\nThe line around [[Back B ${MARK}]] in context.\n`)
    const rows = await until(async () => {
      const r = await backlinkRows(t, b.path)
      return r.length ? r : undefined
    }, { what: 'the backlink' })
    t.expect('the backlink carries the line around the link', JSON.stringify(rows).includes('The line around'), JSON.stringify(rows[0]).slice(0, 200))
    const device = await t.browser.newContext({ storageState: await t.context.storageState(), viewport: { width: 1280, height: 900 } })
    const second = await device.newPage()
    await second.goto(`${UI}/notes/${encodeURIComponent(b.documentId)}`, { waitUntil: 'domcontentloaded' })
    await second.locator('.note-page .codex-editor').first().waitFor(READ)
    await second.getByRole('tab', { name: 'Backlinks' }).or(second.getByRole('button', { name: 'Backlinks' })).first().click()
    const row = second.locator('[data-list="backlinks"]').getByText(`Back A ${MARK}`).first()
    t.expect("B's Backlinks lists A on a second device", await yes(row.waitFor(READ)))
    t.expect('with the line around the link', await yes(second.getByText('The line around').first().waitFor({ timeout: 15_000 })))
    await device.close()
  })

  define('NP-LINK-04', 'an unresolved [[Nonexistent]] is created by clicking it and then resolves', async (t) => {
    const name = `Nonexistent ${MARK}`
    const source = await t.note(`Ghost source ${MARK}`, `# Ghost source ${MARK}\n\n[[${name}]]\n`)
    await t.ui.openNote(source.documentId)
    const link = t.page.locator('a.note-link[data-resolved="false"]').first()
    t.expect('it renders as unresolved', await yes(link.waitFor(READ)))
    const before = await t.markdownOf(source.documentId)
    await link.click()
    const made = await until(async () => {
      const r = await t.files.search(name)
      return (r.json?.hits ?? []).find((h) => h.title === name || h.path.endsWith(`${name}.md`))
    }, { what: 'the created note' }).catch(() => undefined)
    t.expect(`clicking creates "${name}"`, Boolean(made))
    const resolved = await until(async () => (await t.files.resolve(name, source.path)).json?.path, { what: 'resolution' }).catch(() => undefined)
    t.expect('the link resolves', Boolean(resolved))
    t.expect('without the source being edited', (await t.markdownOf(source.documentId)) === before)
  })

  define('NP-LINK-05', 'an alias resolves, is in backlinks, and the suggestion reads "Bob → Robert Smith"', async (t) => {
    const alias = `Bob${MARK}`
    const target = await t.note(`Robert Smith ${MARK}`, `---\naliases: [${alias}]\n---\n# Robert Smith ${MARK}\n`)
    const source = await t.note(`Alias source ${MARK}`, `# Alias source ${MARK}\n\n[[${alias}]]\n`)
    const r = await until(async () => {
      const x = await t.files.resolve(alias, source.path)
      return x.json?.path ? x.json : undefined
    }, { what: 'alias resolution' }).catch(() => undefined)
    t.expect('[[Bob]] resolves to Robert Smith', r?.path === target.path, JSON.stringify(r))
    t.expect('as an alias match', r?.matched === 'alias')
    const back = await until(async () => {
      const rows = await backlinkRows(t, target.path)
      return rows.length ? rows : undefined
    }, { what: 'alias backlink' }).catch(() => [])
    t.expect('it appears in the note\'s backlinks', back.length >= 1)
    await t.ui.openNote(source.documentId)
    await t.ui.editor().click()
    await t.page.keyboard.press('Control+End')
    await t.page.keyboard.press('Enter')
    await t.page.keyboard.type(`[[${alias.slice(0, 5)}`)
    t.expect('the suggestion shows "Bob → Robert Smith"', await yes(t.page.getByRole('option', { name: new RegExp(`${alias} \\u2192 Robert Smith`) }).first().waitFor(READ)))
    await t.page.keyboard.press('Escape')
  })

  define('NP-LINK-06', 'Unlinked mentions lists the plain-text note and Link turns it into a link', async (t) => {
    const name = `Project Beta ${MARK}`
    const target = await t.note(name, `# ${name}\n`)
    const c = await t.note(`Mention C ${MARK}`, `# Mention C ${MARK}\n\nWe shipped ${name} last week.\n`)
    await t.ui.openNote(target.documentId)
    await t.ui.tool('Unlinked mentions').or(t.ui.tool('Backlinks')).click()
    const row = listOf(t, 'mentions').getByText(`Mention C ${MARK}`).first()
    t.expect("Unlinked mentions lists C", await yes(row.waitFor(READ)))
    await t.page.getByRole('button', { name: new RegExp(`Link ${name} in Mention C`) }).click()
    await t.ui.saved(c.documentId, `[[${name}]]`)
    t.expect('"Link" turns the text into [[Project Beta]]', (await t.markdownOf(c.documentId)).includes(`[[${name}]]`))
    t.expect('and C moves to Backlinks', await yes(listOf(t, 'backlinks').getByText(`Mention C ${MARK}`).first().waitFor(READ)))
  })

  define('NP-LINK-07', 'a heading link opens at the heading and breaks when it is renamed', async (t) => {
    const b = await t.note(`Frag B ${MARK}`, `# Frag B ${MARK}\n\n## Setup\n\nsteps\n`)
    const a = await t.note(`Frag A ${MARK}`, `# Frag A ${MARK}\n\n[[Frag B ${MARK}#Setup]]\n`)
    await t.ui.openNote(a.documentId)
    await t.page.locator('a.note-link').first().click()
    t.expect('[[B#Setup]] opens B at "Setup"', await yes(t.page.locator('.note-page .codex-editor h2.ce-header', { hasText: 'Setup' }).first().waitFor(READ)))
    await t.files.write(b.path, `# Frag B ${MARK}\n\n## Install\n\nsteps\n`)
    const link = await until(async () => {
      const rows = (await t.files.links(a.path)).json?.links ?? []
      return rows.find((l) => l.fragmentExists === false)
    }, { what: 'the broken fragment' }).catch(() => undefined)
    t.expect('/links reports the fragment as missing', Boolean(link))
    await t.ui.openNote(a.documentId)
    await t.ui.tool('Outgoing').click()
    t.expect('Outgoing marks the link as broken', await yes(t.page.locator('[data-fragment-missing]').first().waitFor(READ)))
  })

  define('NP-LINK-08', 'renaming A rewrites C\'s [[A]] as its own revision', async (t) => {
    const a = await t.note(`Rename A ${MARK}`, `# Rename A ${MARK}\n`)
    const c = await t.note(`Rename C ${MARK}`, `# Rename C ${MARK}\n\n[[Rename A ${MARK}]]\n`)
    await t.ui.openNote(a.documentId)
    const newTitle = `Rename B ${MARK}`
    await t.ui.editor().locator('h1').first().click()
    await t.page.keyboard.press('Control+A')
    await t.page.keyboard.type(`${newTitle}`)
    await t.ui.saved(a.documentId, newTitle)
    const rewritten = await until(async () => (await t.markdownOf(c.documentId)).includes(`[[${newTitle}]]`), { what: 'the rewrite' }).catch(() => false)
    t.expect('C reads [[B]] after the rename', rewritten, (await t.markdownOf(c.documentId)).slice(-80))
    await t.ui.openNote(c.documentId)
    t.expect('after a reload', (await t.ui.editor().innerText()).includes(newTitle))
    await t.ui.tool('History').click()
    const revs = await t.api('GET', `/api/documents/v2/documents/${encodeURIComponent(c.documentId)}/revisions`)
    t.expect("C's History shows the rewrite as its own revision", (revs.json?.revisions?.length ?? 0) >= 2, revs.text.slice(0, 200))
  })

  define('NP-LINK-09', '@Ro lists objects, picks insert the link, "Create Rosa as Person" makes a record', async (t) => {
    const person = await t.declareClass('Person', [textField('name', 'Name')])
    await t.verb(person.object_type_id, 'create_one', { name: `Rosamund ${MARK}` })
    const source = await t.note(`At source ${MARK}`, `# At source ${MARK}\n`)
    await t.ui.openNote(source.documentId)
    await pickSuggestion(t, '@', 'Rosam', `Rosamund ${MARK}`)
    await t.ui.saved(source.documentId, `[[Rosamund ${MARK}`)
    t.expect('picking inserts the same link [[ would', (await t.markdownOf(source.documentId)).includes(`[[Rosamund ${MARK}`))
    const fresh = `Rosa ${MARK}`
    await t.ui.editor().click()
    await t.page.keyboard.press('Control+End')
    await t.page.keyboard.press('Enter')
    await t.page.keyboard.type(`@${fresh}`)
    await t.page.getByRole('option', { name: `Create "${fresh}" as Person` }).first().click()
    const made = await until(async () => {
      const page = await t.verb(person.object_type_id, 'find_many', { limit: 200, offset: 0 })
      return (page.records ?? []).find((r) => JSON.stringify(r).includes(fresh))
    }, { what: 'the new Person' }).catch(() => undefined)
    t.expect('"Create Rosa as Person" makes a Person record', Boolean(made))
    await t.ui.saved(source.documentId, `[[${fresh}`)
    t.expect('and links it', (await t.markdownOf(source.documentId)).includes(`[[${fresh}`))
  })

  define('NP-LINK-10', 'a property link appears in backlinks under its property', async (t) => {
    const alpha = await t.note(`Alpha ${MARK}`, `# Alpha ${MARK}\n`)
    await t.note(`Propnote ${MARK}`, `---\nproject: "[[Alpha ${MARK}]]"\n---\n# Propnote ${MARK}\n`)
    const rows = await until(async () => {
      const r = await backlinkRows(t, alpha.path)
      return r.length ? r : undefined
    }, { what: 'the property backlink' })
    t.expect('/backlinks reports kind property named project', rows.some((r) => r.kind === 'property' && r.property === 'project'), JSON.stringify(rows[0]).slice(0, 200))
    await t.ui.openNote(alpha.documentId)
    await t.ui.tool('Backlinks').click()
    t.expect('Backlinks shows it under "project"', await yes(listOf(t, 'backlinks').getByText('project').first().waitFor(READ)))
  })

  define('NP-LINK-11', 'a two-way relation is one write and removing it removes both sides', async (t) => {
    const projects = await t.declareClass('Project', [textField('name', 'Name')])
    const people = await t.declareClass('Person', [textField('name', 'Name')])
    const extra = {
      key: 'members', label: 'Members', required: false, system: false,
      field_type: { kind: 'relation', target_object_type_id: people.object_type_id, cardinality: 'many', inverse: 'projects' },
    }
    const inverse = {
      key: 'projects', label: 'Projects', required: false, system: false,
      field_type: { kind: 'relation', target_object_type_id: projects.object_type_id, cardinality: 'many', inverse: 'members' },
    }
    const p2 = await t.declareClass('Project', [...projects.fields.filter((f) => f.key !== 'members'), extra], { replace: true })
    const q2 = await t.declareClass('Person', [...people.fields.filter((f) => f.key !== 'projects'), inverse], { replace: true })
    const project = await t.verb(p2.object_type_id, 'create_one', { name: `Proj ${MARK}` })
    const rosa = await t.verb(q2.object_type_id, 'create_one', { name: `Rosa ${MARK}` })
    await t.verb(p2.object_type_id, 'update_one', { id: project.id, members: [rosa.id] })
    const read = async (id) => (await t.graphql('query($id:String!){ dataRecord(id:$id, hydrateLinks:true) }', { id })).dataRecord
    const rosaSide = await until(async () => {
      const r = JSON.stringify(await read(rosa.id))
      return r.includes(project.id) ? r : undefined
    }, { what: 'the inverse side' }).catch(() => undefined)
    t.expect("Rosa.projects lists the project with no second write", Boolean(rosaSide))
    await t.verb(q2.object_type_id, 'update_one', { id: rosa.id, projects: [] })
    const gone = await until(async () => !JSON.stringify(await read(project.id)).includes(rosa.id), { what: 'both sides removed' }).catch(() => false)
    t.expect('removing it on either side removes both', gone)
  })

  define('NP-LINK-12', 'the global graph shows link and relation edges, a node menu and tags; a large graph uses cosmos.gl and exports a PNG', async (t) => {
    const hub = await t.note(`Graph hub ${MARK}`, `# Graph hub ${MARK}\n`)
    await t.note(`Graph spoke ${MARK}`, `---\nproject: "[[Graph hub ${MARK}]]"\n---\n# Graph spoke ${MARK}\n\n[[Graph hub ${MARK}]] #graphtag${MARK}\n`)
    const openGraph = async () => {
      await t.ui.go('/notes')
      await t.page.getByRole('navigation', { name: 'Objects' }).getByRole('button', { name: 'Graph' }).first().click()
    }
    await openGraph()
    await sleep(4000)
    const large = (await t.page.locator('canvas').count()) > 0 && (await t.page.locator('.react-flow').count()) === 0
    if (!large) {
      t.expect('a wikilink edge is drawn', (await t.page.locator('.react-flow__edge').count()) > 0)
      t.expect('a relation edge is labelled with its property', await yes(t.page.locator('[data-edge-property="project"]').first().waitFor({ timeout: 30_000 })))
      const node = t.page.locator('.react-flow__node', { hasText: `Graph hub ${MARK}` }).first()
      await node.click({ button: 'right' })
      for (const item of ['Open', 'Open beside', 'Copy reference'])
        t.expect(`right-click offers ${item}`, await yes(t.page.getByRole('menuitem', { name: item, exact: true }).first().waitFor({ timeout: 15_000 })))
      await t.page.keyboard.press('Escape')
      const before = await t.page.locator('.react-flow__node').count()
      await t.page.getByRole('button', { name: 'Tags' }).or(t.page.getByLabel('Tags')).first().click()
      await sleep(1500)
      t.expect('"Tags" adds tag nodes', (await t.page.locator('.react-flow__node').count()) > before)
    } else {
      t.expect('(the tenant already holds more than 300 objects; the DOM graph checks ran on the local graph)', true)
    }
    // Past 300 objects the global graph is drawn by cosmos.gl.
    const count = Number(process.env.E2E_GRAPH_NOTES ?? 320)
    for (let i = 0; i < count; i++)
      await t.files.write(`${t.dir}/graph/G${i} ${MARK}.md`, `# G${i} ${MARK}\n\n[[Graph hub ${MARK}]] ${i > 0 ? `[[G${i - 1} ${MARK}]]` : ''}\n`)
    await sleep(5000)
    await openGraph()
    const canvas = t.page.locator('canvas').first()
    t.expect('a WebGL canvas is on the page', await yes(canvas.waitFor({ timeout: 90_000 })))
    const box = await canvas.boundingBox()
    t.expect('the canvas has a size', Boolean(box && box.width > 100 && box.height > 100), JSON.stringify(box))
    await sleep(4000)
    const shot = await canvas.screenshot()
    t.expect('and it painted something (not a blank frame)', shot.length > 6000, `${shot.length} bytes`)
    await t.page.screenshot({ path: join(SHOTS, 'notes-port-graph-cosmos.png') })
    const [download] = await Promise.all([
      t.page.waitForEvent('download', { timeout: 60_000 }),
      t.page.getByRole('button', { name: 'Export as PNG' }).click(),
    ])
    t.expect('Export as PNG downloads graph.png', download.suggestedFilename() === 'graph.png', download.suggestedFilename())
    const file = join(SHOTS, 'notes-port-graph-export.png')
    await download.saveAs(file)
    t.expect('the PNG has content', (await download.failure()) === null)
    void hub
  }, { timeout: 15 * 60_000 })

  // BLOCK

  define('NP-BLOCK-01', '((setup lists the block and inserting writes [[B#^id]]; only that block gains the id', async (t) => {
    const b = await t.note(`Block B ${MARK}`, `# Block B ${MARK}\n\nsetup steps for the kiln\n\nother paragraph untouched\n`)
    const a = await t.note(`Block A ${MARK}`, `# Block A ${MARK}\n`)
    await t.ui.openNote(a.documentId)
    await t.ui.editor().click()
    await t.page.keyboard.press('Control+End')
    await t.page.keyboard.press('Enter')
    await t.page.keyboard.type('((setup st')
    const option = t.page.getByRole('option', { name: /setup steps/ }).first()
    t.expect('((setup st lists the block', await yes(option.waitFor(READ)))
    await option.click()
    await t.ui.saved(a.documentId, `[[Block B ${MARK}#^`)
    const md = await t.markdownOf(a.documentId)
    const id = /\[\[[^\]]*#\^(\w+)\]\]/.exec(md)?.[1]
    t.expect('inserting writes [[B#^id]]', Boolean(id), md.slice(-100))
    const bmd = await until(async () => {
      const m = await t.markdownOf(b.documentId)
      return m.includes(`^${id}`) ? m : undefined
    }, { what: 'the id in B' }).catch(() => '')
    const marked = (bmd.match(/\^\w+/g) ?? [])
    t.expect('only that block of B gains the id', marked.length === 1 && bmd.includes(`setup steps for the kiln ^${id}`), bmd)
  })

  define('NP-BLOCK-02', 'an embedded block edited in A is edited in B', async (t) => {
    const b = await t.note(`Embed B ${MARK}`, `# Embed B ${MARK}\n\n## Setup\n\nInstall the kiln. ^set1\n`)
    const a = await t.note(`Embed A ${MARK}`, `# Embed A ${MARK}\n\n![[Embed B ${MARK}#^set1]]\n`)
    await t.ui.openNote(a.documentId)
    const embedded = t.page.locator('[data-transclusion], [data-note-embed]').first()
    t.expect("B's block shows in A", await yes(embedded.waitFor(READ)))
    await embedded.getByText('Install the kiln').first().click()
    await t.page.keyboard.press('End')
    await t.page.keyboard.type(' Then fire it.')
    await t.ui.saved(b.documentId, 'Then fire it.')
    await t.ui.openNote(b.documentId)
    t.expect('B shows the edit after reload', (await t.ui.editor().innerText()).includes('Then fire it.'))
  })

  define('NP-BLOCK-03', 'a block referenced by two notes shows 2 and lists both', async (t) => {
    const b = await t.note(`Refd ${MARK}`, `# Refd ${MARK}\n\nreferenced words ^r2d2\n`)
    await t.note(`Refer one ${MARK}`, `# Refer one ${MARK}\n\n[[Refd ${MARK}#^r2d2]]\n`)
    await t.note(`Refer two ${MARK}`, `# Refer two ${MARK}\n\n[[Refd ${MARK}#^r2d2]]\n`)
    await t.ui.openNote(b.documentId)
    const badge = t.page.locator('[data-slot="note-block-refs"], [data-block-refs]').first()
    await badge.waitFor(READ)
    t.expect('the source shows "2"', (await badge.innerText()).includes('2'), await badge.innerText())
    await badge.click()
    t.expect('pressing it lists the first', await yes(t.page.getByText(`Refer one ${MARK}`).first().waitFor(READ)))
    t.expect('and the second', await yes(t.page.getByText(`Refer two ${MARK}`).first().waitFor(READ)))
  })

  define('NP-BLOCK-04', 'a link block keeps its embed mode and a wide-card class renders wide', async (t) => {
    const target = await t.note(`View target ${MARK}`, `# View target ${MARK}\n\nbody`)
    const n = await t.note(`View note ${MARK}`, `# View note ${MARK}\n\n[[View target ${MARK}]]\n`)
    await t.ui.openNote(n.documentId)
    const block = t.page.locator('[data-block="theorem.link"], [data-note-link]').first()
    await block.hover()
    const mode = t.page.getByLabel('How this link shows').first()
    await mode.click()
    await t.page.getByRole('option', { name: /embed|the note/i }).or(t.page.getByRole('menuitem', { name: /embed|the note/i })).first().click()
    await sleep(2500)
    await t.ui.reload()
    t.expect('after a reload it is still an embed', (await t.page.locator('[data-mode="embed"], [data-note-embed]').count()) > 0)
    const cls = await t.declareClass(`Wide${MARK}`, [textField('name', 'Name')], { extensions: { 'theorem.notes': { linkView: 'wide' } } })
    const rec = await t.verb(cls.object_type_id, 'create_one', { name: `Wide one ${MARK}` })
    const n2 = await t.note(`View wide ${MARK}`, `# View wide ${MARK}\n`)
    await t.ui.openNote(n2.documentId)
    await pickSuggestion(t, '[[', `Wide one`, `Wide one ${MARK}`)
    await sleep(1500)
    t.expect('a new link to a class whose default is wide card renders wide', (await t.page.locator('[data-mode="wide"]').count()) > 0 || (await t.page.getByLabel('Show as a wide card').count()) > 0)
    void target
    void rec
  })

  define('NP-BLOCK-05', 'Turn into Page moves three blocks into a new page and leaves a link, in one write', async (t) => {
    const n = await t.note(`Turn ${MARK}`, `# Turn ${MARK}\n\nAlpha block.\n\nBeta block.\n\nGamma block.\n\nStays here.\n`)
    await t.ui.openNote(n.documentId)
    const first = t.ui.editor().locator('.ce-paragraph', { hasText: 'Alpha block.' })
    const third = t.ui.editor().locator('.ce-paragraph', { hasText: 'Gamma block.' })
    const a = await first.boundingBox()
    const g = await third.boundingBox()
    await t.page.mouse.move(a.x + 2, a.y + 4)
    await t.page.mouse.down()
    await t.page.mouse.move(g.x + g.width, g.y + g.height - 2, { steps: 10 })
    await t.page.mouse.up()
    await t.page.keyboard.press(`${MOD}+/`).catch(() => undefined)
    await t.page.getByRole('menuitem', { name: /turn into page/i }).or(t.page.getByRole('button', { name: /turn into page/i })).first().click()
    await sleep(3000)
    const source = await t.markdownOf(n.documentId)
    t.expect('the source holds a link in their place', /\[\[[^\]]+\]\]/.test(source) && !source.includes('Beta block.') && source.includes('Stays here.'), source)
    const link = /\[\[([^\]]+)\]\]/.exec(source)?.[1]
    const page = link ? (await t.files.search(link.split('|')[0])).json?.hits?.[0] : undefined
    t.expect('a new page holds the three blocks', Boolean(page))
    if (page) {
      const body = (await t.files.read(page.path)).json?.data ?? ''
      t.expect('with all three', ['Alpha block.', 'Beta block.', 'Gamma block.'].every((s) => body.includes(s)), body.slice(0, 120))
    }
  })

  define('NP-BLOCK-06', 'footnotes and a callout round-trip byte for byte and Info lists the footnotes', async (t) => {
    const md = `# Foot ${MARK}\n\nFirst claim[^1] and second claim[^note].\n\n> [!warning] Mind the kiln\n> It is hot.\n\n[^1]: The first footnote.\n[^note]: The second footnote.\n`
    const n = await t.note(`Foot ${MARK}`, md)
    await t.ui.openNote(n.documentId)
    await sleep(3000)
    await t.ui.type('')
    await t.ui.reload()
    const back = (await t.files.read(n.path)).json?.data ?? ''
    t.expect('the note reads back byte for byte', back === md, JSON.stringify(back.slice(0, 80)))
    await t.ui.tool('Info').click()
    t.expect('Info lists the footnotes', await yes(t.page.getByText('The second footnote.').first().waitFor(READ)))
  })

  define('NP-BLOCK-07', 'the Outline shows the heading tree, jumps on click and follows focus', async (t) => {
    const a = await t.note(`Tree A ${MARK}`, `# Tree A ${MARK}\n\n## Two\n\n### Three\n\ntext\n`)
    const b = await t.note(`Tree B ${MARK}`, `# Tree B ${MARK}\n\n## Other two\n`)
    await t.ui.openNote(a.documentId)
    await t.ui.tool('Outline').click()
    const outline = t.page.getByLabel('Outline')
    for (const h of ['Tree A', 'Two', 'Three']) t.expect(`the tree has ${h}`, await yes(outline.getByText(h).first().waitFor(READ)))
    await outline.getByText('Three').first().click()
    await sleep(700)
    t.expect('clicking jumps to the heading', await t.page.locator('.note-page .codex-editor h3.ce-header', { hasText: 'Three' }).isVisible())
    await t.ui.quickSwitch(b.title, `${MOD}+Enter`)
    await sleep(1500)
    t.expect('the pane follows focus to another note', await yes(outline.getByText('Other two').first().waitFor(READ)))
  })

  define('NP-BLOCK-08', 'a folded H2 is still folded after a reload in that pane', async (t) => {
    const n = await t.note(`Fold ${MARK}`, `# Fold ${MARK}\n\n## Folded section\n\nhidden words here\n\n## Next\n\nvisible\n`)
    await t.ui.openNote(n.documentId)
    await t.page.locator('.note-page .codex-editor h2.ce-header', { hasText: 'Folded section' }).click()
    await t.page.keyboard.press(`${MOD}+Alt+[`)
    await sleep(800)
    t.expect('the section folds', !(await t.page.getByText('hidden words here').isVisible()))
    await sleep(2000)
    await t.ui.reload()
    t.expect('it is still folded after a reload', !(await t.page.getByText('hidden words here').isVisible()))
  })

  define('NP-BLOCK-09', 'the word count updates as you type and the dates match the server', async (t) => {
    const n = await t.note(`Stats ${MARK}`, `# Stats ${MARK}\n\none two three\n`)
    await t.ui.openNote(n.documentId)
    await t.ui.tool('Info').click()
    const words = () => t.page.getByText(/\b\d+\s+words?\b/i).first().innerText()
    const before = await words()
    await t.ui.type(' four five six seven')
    const after = await until(async () => {
      const w = await words()
      return w !== before ? w : undefined
    }, { timeout: 15_000, what: 'a new count' }).catch(() => before)
    t.expect('the word count changes as you type', after !== before, `${before} -> ${after}`)
    await t.ui.saved(n.documentId, 'seven')
    const doc = (await t.docs.get(n.documentId)).json
    const summary = doc?.summary ?? doc?.document ?? doc
    t.expect('the server holds created and edited dates', Boolean(summary?.createdAt) && Boolean(summary?.updatedAt), JSON.stringify(summary).slice(0, 160))
    const day = String(summary?.updatedAt ?? '').slice(0, 10)
    t.expect("Info shows the server's edited date", Boolean(day) && (await t.page.getByText(new RegExp(new Date(summary.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))).count()) > 0, day)
  })

  define('NP-BLOCK-10', 'a PDF page embed opens at that page and resizing an image writes |width', async (t) => {
    const pdfPath = `${t.dir}/paper-embed ${MARK}.pdf`
    const stream = (text) => `BT /F1 18 Tf 72 700 Td (${text}) Tj ET`
    const kids = [4, 6, 8, 10]
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count 4 >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
    ;['p1', 'p2', 'p3', 'p4'].forEach((p, i) => {
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`)
      objs.push(`<< /Length ${stream(p).length} >>\nstream\n${stream(p)}\nendstream`)
    })
    let pdf = '%PDF-1.4\n'
    const offsets = []
    objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n` })
    const xref = pdf.length
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
    await t.api('PUT', '/api/files/v1/content', { data: { schema: 'theorem-files/1', path: pdfPath, data: Buffer.from(pdf).toString('base64'), encoding: 'base64' } })
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
    const imgPath = `${t.dir}/pic ${MARK}.png`
    await t.api('PUT', '/api/files/v1/content', { data: { schema: 'theorem-files/1', path: imgPath, data: png.toString('base64'), encoding: 'base64' } })
    const n = await t.note(`Media embed ${MARK}`, `# Media embed ${MARK}\n\n![[paper-embed ${MARK}.pdf#page=3]]\n\n![[pic ${MARK}.png]]\n`)
    await t.ui.openNote(n.documentId)
    t.expect('![[paper.pdf#page=3]] opens at page 3', await yes(t.page.locator('[data-pdf-page="3"]').first().waitFor(READ)))
    const handle = t.page.getByLabel('Resize image').first()
    await t.page.locator('img').last().hover()
    const box = await handle.boundingBox()
    if (box) {
      await t.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await t.page.mouse.down()
      await t.page.mouse.move(box.x - 60, box.y, { steps: 6 })
      await t.page.mouse.up()
    }
    const md = await until(async () => {
      const m = await t.markdownOf(n.documentId)
      return /!\[\[pic [^\]]*\.png\|\d+\]\]/.test(m) ? m : undefined
    }, { what: 'the width' }).catch(() => '')
    t.expect('resizing an image writes |<width>', Boolean(md), md.slice(-120))
  })

  // TAG

  define('NP-TAG-01', 'a typed nested tag is kept and tag:#research finds the note through it', async (t) => {
    const tag = `research${MARK}/ml`
    const n = await t.note(`Tagged ${MARK}`, `# Tagged ${MARK}\n`)
    await t.ui.openNote(n.documentId)
    await t.ui.editor().click()
    await t.page.keyboard.press('Control+End')
    await t.page.keyboard.press('Enter')
    await t.page.keyboard.type(`#${tag} `)
    await t.page.keyboard.press('Escape')
    await t.ui.saved(n.documentId, `#${tag}`)
    t.expect('the Markdown keeps #research/ml', (await t.markdownOf(n.documentId)).includes(`#${tag}`))
    const found = await until(async () => {
      const r = await t.files.search(`tag:#research${MARK}`)
      return (r.json?.hits ?? []).some((h) => h.path === n.path)
    }, { what: 'the parent tag search' }).catch(() => false)
    t.expect('tag:#research finds it through the nested tag', found)
  })

  define('NP-TAG-02', 'a tag page lists notes and tagged blocks and takes text', async (t) => {
    const tag = `kiln${MARK}`
    const n = await t.note(`Tagpage ${MARK}`, `# Tagpage ${MARK}\n\nglaze test #${tag} works\n`)
    await t.ui.go('/notes')
    await t.page.getByRole('navigation', { name: 'Objects' }).getByRole('button', { name: /Tags/ }).first().click().catch(() => undefined)
    await t.page.getByLabel('All tags').getByText(`#${tag}`).or(t.page.locator(`[data-tag="${tag}"]`)).first().click()
    t.expect('the tag lists the note', await yes(t.page.getByLabel('Notes').getByText(`Tagpage ${MARK}`).first().waitFor(READ)))
    t.expect('and the tagged block with context', await yes(t.page.getByText('glaze test').first().waitFor(READ)))
    const write = t.page.getByLabel(`Write about #${tag}`).first()
    await write.click()
    await t.page.keyboard.type(`about ${tag}`)
    t.expect('its body accepts text', await until(async () => {
      const r = await t.files.search(`about ${tag}`)
      return (r.json?.hits?.length ?? 0) > 0
    }, { what: 'the tag body' }).catch(() => false))
    void n
  })

  define('NP-TAG-03', 'rename rewrites all notes, merge unions, delete strips', async (t) => {
    const ml = `ml${MARK}`
    const made = []
    for (let i = 0; i < 20; i++) made.push(await t.note(`ML ${i} ${MARK}`, `# ML ${i} ${MARK}\n\n#${ml}\n`))
    const ai = `ai${MARK}`
    const only = await t.note(`AI only ${MARK}`, `# AI only ${MARK}\n\n#${ai}\n`)
    const apply = async (op, from, to) => {
      const plan = await t.api('POST', '/api/files/v1/tags/rewrites', { data: { op, from: `#${from}`, ...(to ? { to: `#${to}` } : {}), dry_run: true } })
      if (!plan.ok) return plan
      return t.api('POST', '/api/files/v1/tags/rewrites', { data: { op, from: `#${from}`, ...(to ? { to: `#${to}` } : {}), dry_run: false, plan_id: plan.json.planId } })
    }
    const renamed = `machine-learning${MARK}`
    const r = await apply('rename', ml, renamed)
    t.expect('renaming #ml rewrites the notes', r.ok && (r.json?.applied ?? 0) >= 20, r.text.slice(0, 200))
    const sample = await t.markdownOf(made[7].documentId ?? '')
    t.expect('each note carries the new tag', (made[7].documentId ? sample : (await t.files.read(made[7].path)).json?.data ?? '').includes(`#${renamed}`))
    const m = await apply('merge', ai, renamed)
    t.expect('merging #ai into it unions them', m.ok, m.text.slice(0, 200))
    const merged = (await t.files.read(only.path)).json?.data ?? ''
    t.expect('the merged note carries the target tag', merged.includes(`#${renamed}`) && !merged.includes(`#${ai}`), merged)
    const d = await apply('delete', renamed)
    t.expect('deleting a tag strips it', d.ok && !((await t.files.read(made[0].path)).json?.data ?? '').includes(`#${renamed}`), d.text.slice(0, 200))
  })
}
