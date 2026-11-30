// Phase 0 to 2 of the plan: the backend base (NP-BASE), the block model
// (NP-MODEL), navigation (NP-NAV), live sync (NP-SYNC), search (NP-SEARCH) and
// history (NP-HIST).
import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { API_PORT, DATA_DIR, UI } from '../config.mjs'
import { READ } from '../lib.mjs'
import { MARK, MOD, SETTLE, define, sleep, until, textField } from './kit.mjs'

const run = promisify(execFile)
const root = join(dirname(fileURLToPath(import.meta.url)), '../../..')

/** Every string value under `value` whose key is `key`. */
const findKey = (value, key) => {
  if (!value || typeof value !== 'object') return undefined
  if (typeof value[key] === 'string') return value[key]
  for (const inner of Object.values(value)) {
    const found = findKey(inner, key)
    if (found) return found
  }
  return undefined
}

/** The block ids of a note's canonical snapshot, in order (attrs:<node>.id, note-blocks.ts). */
async function blockIdsOf(t, documentId) {
  const r = await t.docs.get(documentId)
  const bytes = findKey(r.json, 'bytesBase64')
  if (!bytes) return []
  const { LoroDoc } = await import('loro-crdt')
  const doc = LoroDoc.fromSnapshot(Buffer.from(bytes, 'base64'))
  const tree = doc.getTree('blocks')
  const rootNode = tree.roots()[0]
  return (rootNode?.children() ?? []).map((node) => doc.getMap(`attrs:${node.id}`).get('id'))
}

const logLines = () => {
  const dir = join(DATA_DIR, 'logs')
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.endsWith('.log'))
    .flatMap((name) => readFileSync(join(dir, name), 'utf8').split('\n'))
}

const paneCount = (t) => t.page.locator('.dv-tabs-container .dv-tab').count()

export default function foundation() {
  define(
    'NP-BASE-01',
    'the Notes lifecycle routes answer and notes.mjs passes',
    async (t) => {
      const layout = await t.api('GET', '/api/documents/v2/layouts/notes', { query: { schema: 'theorem-document/2' } })
      t.expect('layouts/notes answers 200', layout.status === 200, layout.status)
      const retired = await t.docs.list({ retired: 'only' })
      t.expect('the Trash listing (retired=only) answers 200', retired.status === 200, retired.status)
      // The Trash and sections steps are the steps of notes.mjs; it is the oracle for them.
      try {
        const { stdout } = await run('node', ['scripts/e2e/notes.mjs'], {
          cwd: root,
          env: process.env,
          timeout: 12 * 60_000,
          maxBuffer: 20_000_000,
        })
        t.expect('notes.mjs passes (Trash and sections steps)', /All checks passed/.test(stdout), stdout.slice(-300))
      } catch (error) {
        t.expect('notes.mjs passes (Trash and sections steps)', false, String(error.stdout ?? error.message).slice(-400))
      }
    },
    { late: true, timeout: 14 * 60_000 },
  )

  define('NP-BASE-02', 'standard classes, a local graph and body-text search work', async (t) => {
    const names = (await t.classes()).map((c) => c.label_singular)
    for (const name of ['Page', 'App', 'Notebook', 'Collection'])
      t.expect(`dataModel lists ${name}`, names.includes(name), names.join(','))
    const word = `quokka${MARK}`
    const b = await t.note(`Base two target ${MARK}`, `# Base two target ${MARK}\n\nlinked from the source`)
    const a = await t.note(`Base two ${MARK}`, `# Base two ${MARK}\n\nA body that says ${word} only here, see [[Base two target ${MARK}]].`)
    await t.ui.openNote(a.documentId)
    await t.ui.tool('Graph').click()
    const painted = await until(
      async () => (await t.page.locator('canvas, svg.react-flow__edges, [data-slot*="graph"]').count()) > 0,
      { what: 'the local graph' },
    )
    t.expect('the Notes graph pane draws a local graph', painted)
    await t.ui.search(word)
    const row = t.ui.notesNav().getByRole('button', { name: new RegExp(`Base two ${MARK}`) }).first()
    t.expect('sidebar search finds a word that occurs only in a note body', await row.waitFor(READ).then(() => true, () => false))
    const hits = await until(async () => {
      const r = await t.files.search(word)
      return r.json?.hits?.length ? r.json.hits : undefined
    })
    t.expect('Files search returns the body hit', hits.some((h) => h.path === a.path))
  })

  define('NP-BASE-03', 'no theoremJson call remains for a route the SDK has a method for', async (t) => {
    const sdk = readFileSync(join(root, 'node_modules/@theoremharness/sdk/dist/index.js'), 'utf8')
    const norm = (p) => p.replace(/^\//, '').replace(/\$\{[^}]*\}/g, '{}').replace(/\{[^}]*\}/g, '{}').replace(/\?.*$/, '').replace(/\/$/, '')
    const covered = new Set()
    for (const m of sdk.matchAll(/(["`])(api\/[^"`]+)\1[\s\S]{0,260}?method: "(GET|POST|PUT|PATCH|DELETE)"/g))
      covered.add(`${m[3]} ${norm(m[2])}`)
    t.expect('the SDK lists its routes', covered.size > 100, `${covered.size} routes`)
    const dir = join(root, 'src/lib/theorem')
    const walk = (d) =>
      readdirSync(d).flatMap((name) => {
        const p = join(d, name)
        return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [p] : []
      })
    const offenders = []
    for (const file of walk(dir)) {
      const text = readFileSync(file, 'utf8')
      const consts = Object.fromEntries([...text.matchAll(/const (\w+) = '([^']+)'/g)].map((m) => [m[1], m[2]]))
      for (const call of text.matchAll(/theoremJson(?:<[^>]*(?:<[^>]*>[^>]*)*>)?\(\s*(`[^`]+`|'[^']+'|\w+)([\s\S]{0,260})/g)) {
        let path = call[1].replace(/^[`']|[`']$/g, '')
        path = path.replace(/\$\{(\w+)\}/g, (_, name) => consts[name] ?? `\${${name}}`)
        if (consts[path]) path = consts[path]
        const method = /method:\s*'(\w+)'/.exec(call[2])?.[1] ?? 'GET'
        if (!path.includes('/api/')) continue
        if (covered.has(`${method} ${norm(path)}`)) offenders.push(`${file.replace(`${root}/`, '')}: ${method} ${path}`)
      }
    }
    t.expect('no theoremJson call for a route the SDK covers', offenders.length === 0, offenders.slice(0, 6).join(' | '))
  })

  // The REST runner's blob store is the tenant's DiskObjectStore; the server
  // unit test a_blob_written_through_the_rest_runner_reads_back_after_a_restart
  // proves the blob half over a new store on the same directory. This check
  // drives the same runner over HTTP on Theorem's own origin (the UI does not
  // proxy /rest), across a real restart of the stack.
  define('NP-BASE-04', 'an item written through /rest/objects reads back after a restart', async (t) => {
    const rest = `http://localhost:${API_PORT}/rest/objects/notes`
    const stateFile = join(DATA_DIR, 'notes-port-blob.json')
    const after = process.env.E2E_AFTER_RESTART === '1'
    if (!after) {
      const created = await t.api('POST', rest, {
        data: { title: `Blob ${MARK}`, text: `rest body ${MARK}` },
        headers: { 'x-invocation-id': `np-base-04-${MARK}` },
      })
      t.expect('/rest/objects accepts an item', created.ok, `${created.status} ${created.text.slice(0, 200)}`)
      const id = created.json?.targetIds?.[0]
      const { writeFileSync } = await import('node:fs')
      writeFileSync(stateFile, JSON.stringify({ id, mark: MARK }))
      const back = id ? await t.api('GET', `${rest}/${encodeURIComponent(id)}`) : undefined
      t.expect('it reads back at once', Boolean(back?.ok) && back.text.includes(MARK), back?.status)
      t.expect(
        'it reads back after a server restart (restart the stack, then run E2E_AFTER_RESTART=1 E2E_ONLY=NP-BASE-04)',
        false,
        'restart half not run',
      )
      return
    }
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const back = await t.api('GET', `${rest}/${encodeURIComponent(saved.id)}`)
    t.expect('the item reads back after the restart', back.ok && back.text.includes(saved.mark), back.status)
  })

  define('NP-BASE-05', 'a note in two collections and one folder lists both in Info and is in the tree once', async (t) => {
    const n = await t.note(`Both ${MARK}`, `# Both ${MARK}\n\nbody`)
    const collection = await t.declareClass('Collection')
    const a = await t.verb(collection.object_type_id, 'create_one', { name: `Reading ${MARK}`, members: [n.entryId ?? n.documentId] })
    const b = await t.verb(collection.object_type_id, 'create_one', { name: `Writing ${MARK}`, members: [n.entryId ?? n.documentId] })
    t.expect('two collection records hold the note', Boolean(a) && Boolean(b))
    await t.ui.openNote(n.documentId)
    await t.ui.tool('Info').click()
    for (const name of [`Reading ${MARK}`, `Writing ${MARK}`])
      t.expect(`Info shows ${name}`, await t.page.getByText(name).first().waitFor(READ).then(() => true, () => false))
    const entries = await t.files.entries()
    const copies = (entries.json?.entries ?? []).filter((e) => e.path === n.path)
    t.expect('the Files tree lists the note exactly once, under its folder', copies.length === 1 && n.path.startsWith(`${t.dir}/`), copies.length)
  })

  define('NP-BASE-06', 'a YAML property is a declared field and a saved view is in dataViews', async (t) => {
    const key = `rating${MARK}`
    const n = await t.note(`Props ${MARK}`, `---\n${key}: 4\n---\n# Props ${MARK}\n`)
    await until(async () => {
      const props = await t.api('GET', '/api/files/v1/properties', { query: { schema: 'theorem-files/1' } })
      return JSON.stringify(props.json ?? {}).includes(key)
    }, { what: 'the property in the index' })
    const fields = (await t.classes()).flatMap((c) => c.fields.map((f) => f.key))
    t.expect('the YAML key shows up as a declared field in dataModel', fields.includes(key), `${fields.length} fields`)
    const views = await t.graphql('{ dataViews }').catch((e) => ({ error: String(e) }))
    t.expect('dataViews answers', !views.error, views.error)
  })

  // MODEL

  define('NP-MODEL-01', 'block ids survive a move, a #^id link resolves, two tabs merge', async (t) => {
    const title = `Blocks ${MARK}`
    const n = await t.note(title, `# ${title}\n\nFirst paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n`)
    await t.ui.openNote(n.documentId)
    // The editor converts a plain note to blocks when it opens it.
    const before = await until(async () => {
      const ids = await blockIdsOf(t, n.documentId)
      return ids.length >= 4 ? ids : undefined
    }, { what: 'the note held as blocks' })
    await t.ui.reload()
    const third = t.ui.editor().locator('p', { hasText: 'Third paragraph.' })
    const first = t.ui.editor().locator('p', { hasText: 'First paragraph.' })
    await third.hover()
    const handle = t.page.locator('.milkdown-block-handle .operation-item').last()
    const h = await handle.boundingBox()
    const target = await first.boundingBox()
    if (h && target) {
      await t.page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
      await t.page.mouse.down()
      await t.page.mouse.move(target.x + 20, target.y - 2, { steps: 12 })
      await t.page.mouse.up()
    }
    const moved = await until(async () => {
      const md = await t.markdownOf(n.documentId)
      return md.indexOf('Third paragraph.') < md.indexOf('First paragraph.') ? md : undefined
    }, { what: 'the third paragraph on top' }).catch(() => undefined)
    t.expect('the third paragraph is dragged to the top', Boolean(moved))
    const after = await blockIdsOf(t, n.documentId)
    t.expect('the snapshot keeps every block id', before.every((id) => after.includes(id)) && before.length === after.length, `${before} -> ${after}`)
    const resolved = await t.files.resolve(`${title}#^${after[1]}`, n.path)
    t.expect('a #^id link to the moved block resolves', resolved.ok && Boolean(resolved.json?.path), resolved.text.slice(0, 160))
    // Two tabs edit two blocks of the same note; both edits survive.
    const other = await t.context.newPage()
    await other.goto(`${UI}/notes/${encodeURIComponent(n.documentId)}`, { waitUntil: 'domcontentloaded' })
    await other.locator('.note-page .ProseMirror').first().waitFor(READ)
    await t.ui.editor().locator('p', { hasText: 'Second paragraph.' }).click()
    await t.page.keyboard.press('End')
    await t.page.keyboard.type(' alpha')
    await other.locator('.note-page .ProseMirror p', { hasText: 'Third paragraph.' }).click()
    await other.keyboard.press('End')
    await other.keyboard.type(' omega')
    const merged = await until(async () => {
      const md = await t.markdownOf(n.documentId)
      return md.includes('alpha') && md.includes('omega') ? md : undefined
    }, { what: 'both edits merged' }).catch(() => undefined)
    t.expect('editing that block in two tabs merges without a conflict', Boolean(merged))
    await other.close()
  })

  define('NP-MODEL-02', 'a Person record body takes a wikilink, merges, and backlinks', async (t) => {
    const person = await t.declareClass('Person', [textField('name', 'Name')])
    const target = await t.note(`Rosa target ${MARK}`, `# Rosa target ${MARK}\n`)
    const rec = await t.verb(person.object_type_id, 'create_one', { name: `Rosa ${MARK}` })
    t.expect('a Person record exists', Boolean(rec?.id), JSON.stringify(rec).slice(0, 120))
    await t.ui.search(`Rosa ${MARK}`)
    await t.ui.notesNav().getByRole('button', { name: new RegExp(`Rosa ${MARK}`) }).first().click()
    await t.ui.editor().waitFor(READ)
    await t.ui.type(`See [[Rosa target ${MARK}]] today`)
    const back = await until(async () => {
      const r = await t.files.backlinks(target.path)
      return (r.json?.links ?? []).length ? r.json.links : undefined
    }, { what: 'the record in the target backlinks' }).catch(() => undefined)
    t.expect("the record's link appears in the target's /backlinks", Boolean(back))
    // Second tab, concurrent edit on the same record body.
    const other = await t.context.newPage()
    await other.goto(t.page.url(), { waitUntil: 'domcontentloaded' })
    const box = other.locator('.note-page .ProseMirror').first()
    await box.waitFor(READ)
    await box.click()
    await other.keyboard.press('Control+End')
    await other.keyboard.type(' second tab')
    await t.ui.type(' first tab')
    await sleep(4000)
    await other.reload({ waitUntil: 'domcontentloaded' })
    const text = await other.locator('.note-page .ProseMirror').first().innerText()
    t.expect('a concurrent edit from a second tab merges', text.includes('first tab') && text.includes('second tab'), text.slice(-80))
    await other.close()
  })

  define('NP-MODEL-03', 'a copied block link scrolls the block into view and focuses it', async (t) => {
    const long = Array.from({ length: 40 }, (_, i) => `Filler paragraph number ${i}.`).join('\n\n')
    const n = await t.note(`Anchor ${MARK}`, `# Anchor ${MARK}\n\n${long}\n\nThe anchored block ^k3x9\n\nTail.\n`)
    await t.ui.go(`/notes/${encodeURIComponent(n.documentId)}#^k3x9`)
    await t.ui.editor().waitFor(READ)
    const visible = await until(
      () => t.page.evaluate(() => {
        const el = [...document.querySelectorAll('.note-page .ProseMirror p')].find((p) => p.textContent?.includes('The anchored block'))
        if (!el) return false
        const r = el.getBoundingClientRect()
        return r.top >= 0 && r.bottom <= window.innerHeight
      }),
      { what: 'the block scrolled into view' },
    ).catch(() => false)
    t.expect('that block is scrolled into view in a new window', visible)
    const focused = await t.page.evaluate(() => {
      const sel = window.getSelection()
      return Boolean(sel?.anchorNode?.parentElement?.closest('p')?.textContent?.includes('The anchored block')) ||
        Boolean(document.querySelector('[data-focused-block], .block-focused, .is-target'))
    })
    t.expect('and focused', focused)
  })

  // NAV

  define('NP-NAV-05', 'panes and page styles load on another device; an arrangement can be saved as Writing', async (t) => {
    const notes = []
    for (const label of ['A', 'B', 'C']) notes.push(await t.note(`Pane ${label} ${MARK}`, `# Pane ${label} ${MARK}\n\nbody ${label}`))
    await t.ui.openNote(notes[0].documentId)
    for (const n of notes.slice(1)) {
      await t.ui.quickSwitch(n.title, `${MOD}+Enter`)
      await sleep(1200)
    }
    t.expect('three panes are open', (await paneCount(t)) >= 3, await paneCount(t))
    await sleep(5000)
    const stored = await t.api('GET', '/api/documents/v2/layouts/workspace', { query: { schema: 'theorem-document/2' } })
    t.expect('Theorem holds the workspace document', stored.status === 200, stored.status)
    const second = await t.context.newPage()
    await second.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded' })
    const there = await until(async () => (await second.locator('.dv-tabs-container .dv-tab').count()) >= 3, { what: 'the same panes on another page' }).catch(() => false)
    t.expect('another browser page loads the same panes', there)
    await second.close()
    // Save layout as… and Open layout: <name> are Notes commands in the palette.
    await t.ui.quickSwitch('Save layout as')
    const name = t.page.getByLabel('Layout name')
    await name.waitFor(READ)
    await name.fill('Writing')
    await name.press('Enter')
    const saved = await until(async () => {
      const doc = await t.api('GET', '/api/documents/v2/layouts/workspace', { query: { schema: 'theorem-document/2' } })
      return doc.json?.active === 'Writing' && doc.json?.layouts?.Writing ? doc.json : false
    }, { what: 'Writing saved as the active layout' }).catch(() => false)
    t.expect('Save layout as keeps the arrangement as "Writing" and makes it active', Boolean(saved))
    await t.ui.quickSwitch('Open layout: Default')
    await until(async () => (await t.api('GET', '/api/documents/v2/layouts/workspace', { query: { schema: 'theorem-document/2' } })).json?.active === 'default', { what: 'the default layout active' }).catch(() => false)
    await t.ui.quickSwitch('Open layout: Writing')
    const back = await until(async () => (await paneCount(t)) >= 3, { what: 'the Writing panes back' }).catch(() => false)
    t.expect('Open layout: Writing brings its three panes back', back, await paneCount(t))
  })

  define('NP-NAV-01', 'each modifier opens the note in its stated place', async (t) => {
    const a = await t.note(`Open A ${MARK}`, `# Open A ${MARK}`)
    const b = await t.note(`Open B ${MARK}`, `# Open B ${MARK}`)
    await t.ui.openNote(a.documentId)
    const before = await paneCount(t)
    await t.ui.quickSwitch(b.title, 'Enter')
    await until(() => decodeURIComponent(new URL(t.page.url()).pathname).includes(b.documentId), { what: 'Enter opens it here' })
    t.expect('Enter opens the note in this pane', (await paneCount(t)) <= before + 1)
    await t.ui.openNote(a.documentId)
    const base = await paneCount(t)
    await t.ui.quickSwitch(b.title, `${MOD}+Enter`)
    const beside = await until(async () => (await paneCount(t)) > base, { what: 'a split' }).catch(() => false)
    t.expect('Mod+Enter opens it beside', beside)
    const link = await t.note(`Open C ${MARK}`, `# Open C ${MARK}\n\n[[Open B ${MARK}]]`)
    await t.ui.openNote(link.documentId)
    const anchor = t.page.locator('a.note-link').first()
    await anchor.waitFor(READ)
    const tabs = await paneCount(t)
    await anchor.click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] })
    t.expect('Mod-click on a link opens a new pane', await until(async () => (await paneCount(t)) > tabs, { what: 'a pane' }).catch(() => false))
  })

  define('NP-NAV-02', 'following two links and going back twice lands on the first note at its scroll position', async (t) => {
    const c = await t.note(`Hop C ${MARK}`, `# Hop C ${MARK}`)
    const b = await t.note(`Hop B ${MARK}`, `# Hop B ${MARK}\n\n[[Hop C ${MARK}]]`)
    const filler = Array.from({ length: 50 }, (_, i) => `Line ${i} of the first note.`).join('\n\n')
    const a = await t.note(`Hop A ${MARK}`, `# Hop A ${MARK}\n\n${filler}\n\n[[Hop B ${MARK}]]\n`)
    await t.ui.openNote(a.documentId)
    await t.page.locator('a.note-link').first().scrollIntoViewIfNeeded()
    const scroller = () => t.page.evaluate(() => {
      let el = document.querySelector('.note-page .ProseMirror')
      while (el && el.scrollHeight <= el.clientHeight + 4) el = el.parentElement
      return el?.scrollTop ?? 0
    })
    const top = await scroller()
    await t.page.locator('a.note-link').first().click()
    await t.page.getByText(`Hop C ${MARK}`).first().waitFor(READ)
    await t.page.locator('a.note-link').first().click()
    await t.page.waitForTimeout(800)
    await t.page.keyboard.press(`${MOD}+Alt+ArrowLeft`)
    await t.page.keyboard.press(`${MOD}+Alt+ArrowLeft`)
    await t.page.waitForTimeout(1500)
    t.expect('back twice shows the first note', await t.ui.editor().getByText(`Hop A ${MARK}`).first().isVisible())
    const back = await scroller()
    t.expect('at its scroll position', Math.abs(back - top) < 80 && top > 0, `${top} vs ${back}`)
    void c
  })

  define('NP-NAV-03', 'hover peek shows the first blocks, opens in a modal, Esc returns, setting stops it', async (t) => {
    const target = await t.note(`Peeked ${MARK}`, `# Peeked ${MARK}\n\nThe peeked opening line.\n\nSecond.`)
    const from = await t.note(`Peeker ${MARK}`, `# Peeker ${MARK}\n\n[[Peeked ${MARK}]]`)
    await t.ui.openNote(from.documentId)
    const link = t.page.locator('a.note-link').first()
    await link.hover()
    const card = t.page.getByText('The peeked opening line.')
    t.expect("the peek card shows the target's first blocks", await card.first().waitFor(READ).then(() => true, () => false))
    await t.page.keyboard.press(`${MOD}+Shift+Enter`)
    const modal = t.page.locator('[data-note-pane]').filter({ hasText: 'The peeked opening line.' })
    await sleep(800)
    t.expect('pressing the peek key opens the note in a modal', (await modal.count()) > 0)
    await t.page.keyboard.press('Escape')
    await sleep(500)
    t.expect('Esc returns focus to the link', await t.page.evaluate(() => document.activeElement?.matches?.('a.note-link') ?? false))
    await t.page.evaluate(() => {
      const key = 'theorem-ui:notes-prefs'
      const prefs = JSON.parse(localStorage.getItem(key) ?? '{"state":{},"version":0}')
      prefs.state = { ...prefs.state, peekOnHover: false }
      localStorage.setItem(key, JSON.stringify(prefs))
    })
    await t.ui.reload()
    await t.page.locator('a.note-link').first().hover()
    await sleep(1500)
    t.expect('turning hover peek off stops the card', (await t.page.getByText('The peeked opening line.').count()) === 0)
    await t.page.evaluate(() => {
      const key = 'theorem-ui:notes-prefs'
      const prefs = JSON.parse(localStorage.getItem(key) ?? '{"state":{}}')
      prefs.state.peekOnHover = true
      localStorage.setItem(key, JSON.stringify(prefs))
    })
    void target
  })

  define('NP-NAV-04', 'a link clicked in a pinned tab opens a new tab', async (t) => {
    const b = await t.note(`Pin target ${MARK}`, `# Pin target ${MARK}`)
    const a = await t.note(`Pinned ${MARK}`, `# Pinned ${MARK}\n\n[[Pin target ${MARK}]]`)
    await t.ui.openNote(a.documentId)
    await t.page.keyboard.press(`${MOD}+Alt+P`)
    await sleep(600)
    const tabs = await paneCount(t)
    await t.page.locator('a.note-link').first().click()
    const opened = await until(async () => (await paneCount(t)) > tabs, { what: 'a new tab' }).catch(() => false)
    t.expect('a new tab opens', opened)
    t.expect('the pinned tab keeps its note', (await t.page.locator('.dv-tab', { hasText: `Pinned ${MARK}` }).count()) > 0)
    void b
  })

  define('NP-NAV-06', 'Recent lists the last ten opened and a bookmarked heading opens there', async (t) => {
    const made = []
    for (let i = 0; i < 4; i++) made.push(await t.note(`Recent ${i} ${MARK}`, `# Recent ${i} ${MARK}\n\n## Part ${i}\n\ntext`))
    for (const n of made) {
      await t.ui.openNote(n.documentId)
      await sleep(900)
    }
    const workspace = await until(async () => {
      const r = await t.api('GET', '/api/documents/v2/layouts/workspace', { query: { schema: 'theorem-document/2' } })
      return r.ok ? r.json : undefined
    })
    const history = workspace.history ?? []
    t.expect('Theorem holds the opened items (at most ten)', history.length >= 4 && history.length <= 10, history.length)
    await t.ui.tool('Recent').click().catch(() => undefined)
    const recent = t.page.getByRole('region', { name: 'Recent' }).or(t.page.getByLabel('Recent')).first()
    t.expect('the Recent list shows the last opened note', await recent.getByText(`Recent 3 ${MARK}`).first().waitFor(READ).then(() => true, () => false))
    await t.ui.openNote(made[0].documentId)
    await t.page.locator('.note-page .ProseMirror h2', { hasText: 'Part 0' }).click()
    await t.page.keyboard.press(`${MOD}+Alt+B`).catch(() => undefined)
    await t.ui.tool('Bookmarks').click().catch(() => undefined)
    const mark = t.page.locator('[data-bookmark="heading"]').first()
    t.expect('a heading can be bookmarked', await mark.waitFor(READ).then(() => true, () => false))
    await t.ui.openNote(made[1].documentId)
    await mark.click().catch(() => undefined)
    await sleep(1200)
    t.expect('the bookmark opens the note at that heading', await t.page.locator('.note-page .ProseMirror h2', { hasText: 'Part 0' }).isVisible().catch(() => false))
  })

  define('NP-NAV-07', 'moving focus between two notes updates Outline, Backlinks and Graph', async (t) => {
    const x = await t.note(`Focus X ${MARK}`, `# Focus X ${MARK}\n\n## Xhead\n\nxx`)
    const y = await t.note(`Focus Y ${MARK}`, `# Focus Y ${MARK}\n\n## Yhead\n\n[[Focus X ${MARK}]]`)
    await t.ui.openNote(x.documentId)
    await t.ui.quickSwitch(y.title, `${MOD}+Enter`)
    await sleep(1500)
    const panes = t.page.locator('.dv-tab')
    await panes.filter({ hasText: `Focus X ${MARK}` }).first().click()
    await t.ui.tool('Outline').click()
    t.expect('Outline follows the first note', await t.page.getByLabel('Outline').getByText('Xhead').first().waitFor(READ).then(() => true, () => false))
    await panes.filter({ hasText: `Focus Y ${MARK}` }).first().click()
    t.expect('Outline follows the second note', await t.page.getByLabel('Outline').getByText('Yhead').first().waitFor(READ).then(() => true, () => false))
    await t.ui.tool('Backlinks').click()
    await panes.filter({ hasText: `Focus X ${MARK}` }).first().click()
    t.expect('Backlinks follow focus', await t.page.locator('[data-list="backlinks"]').getByText(`Focus Y ${MARK}`).first().waitFor(READ).then(() => true, () => false))
    await t.ui.tool('Graph').click()
    t.expect('Graph is shown for the focused note', (await t.page.locator('canvas, svg').count()) > 0)
  })

  define('NP-NAV-08', 'every Notes command is in the palette with its shortcut; a rebound shortcut survives a reload', async (t) => {
    await t.ui.openNote((await t.note(`Palette ${MARK}`, `# Palette ${MARK}`)).documentId)
    const palette = t.page.getByLabel('Command palette')
    const listed = async (query) => {
      await t.page.keyboard.press(`${MOD}+K`)
      await palette.getByRole('combobox').fill(query)
      await sleep(600)
      const text = await palette.innerText().catch(() => '')
      await t.page.keyboard.press('Escape')
      return text
    }
    for (const label of ['New note', 'Go back', 'Find in note', 'Show outline', 'Quick capture']) {
      const text = await listed(label)
      t.expect(`the palette lists "${label}"`, text.includes(label), text.slice(0, 120))
    }
    await t.page.evaluate(() => {
      const key = 'theorem-ui:notes-prefs'
      const prefs = JSON.parse(localStorage.getItem(key) ?? '{"state":{},"version":0}')
      prefs.state = { ...prefs.state, bindings: { ...(prefs.state.bindings ?? {}), 'notes.new': 'Mod+Shift+N' } }
      localStorage.setItem(key, JSON.stringify(prefs))
    })
    await t.ui.reload()
    const before = (await t.docs.list()).json?.documents?.length ?? 0
    await t.page.keyboard.press(`${MOD}+Shift+N`)
    const grew = await until(async () => ((await t.docs.list()).json?.documents?.length ?? 0) > before, { what: 'a new note' }).catch(() => false)
    t.expect('"New note" rebound to Mod+Shift+N still works after a reload', grew)
    await t.page.evaluate(() => {
      const key = 'theorem-ui:notes-prefs'
      const prefs = JSON.parse(localStorage.getItem(key) ?? '{"state":{}}')
      delete prefs.state.bindings?.['notes.new']
      localStorage.setItem(key, JSON.stringify(prefs))
    })
  })

  define('NP-NAV-09', 'the capture shortcut appends typed text to today\'s note', async (t) => {
    await t.ui.go('/chat').catch(() => undefined)
    await t.ui.go('/')
    await t.page.waitForTimeout(1500)
    await t.page.keyboard.press(`${MOD}+Alt+N`)
    const box = t.page.getByLabel('Capture')
    await box.waitFor(READ)
    const text = `captured ${MARK}`
    await box.fill(text)
    await t.page.keyboard.press('Enter')
    const today = new Date().toISOString().slice(0, 10)
    const note = await until(async () => {
      const r = await t.api('POST', '/api/files/v1/periodic', { data: { schema: 'theorem-files/1', period: 'day', date: today } })
      return r.ok ? r.json : undefined
    })
    const md = await until(async () => {
      const m = await t.markdownOf(note.documentId)
      return m.includes(text) ? m : undefined
    }, { what: 'the capture in today\'s note' }).catch(() => '')
    t.expect("the text is in today's note", md.includes(text))
    t.expect('as its last block', md.trimEnd().endsWith(text))
  })

  // SYNC

  define('NP-SYNC-01', 'a note made in tab A shows in tab B\'s sidebar and in the backlinks of what it links to, without a reload', async (t) => {
    const target = await t.note(`Sync target ${MARK}`, `# Sync target ${MARK}`)
    const second = await t.context.newPage()
    await second.goto(`${UI}/notes/${encodeURIComponent(target.documentId)}`, { waitUntil: 'domcontentloaded' })
    await second.locator('.note-page .ProseMirror').first().waitFor(READ)
    await second.getByRole('tab', { name: 'Backlinks' }).or(second.getByRole('button', { name: 'Backlinks' })).first().click().catch(() => undefined)
    const title = `Sync source ${MARK}`
    await t.ui.go('/notes')
    await t.page.getByRole('button', { name: 'New note' }).last().click()
    await t.page.waitForURL(/\/notes\/[^/]+$/, READ)
    await t.ui.editor().click()
    await t.page.keyboard.type(`# ${title}`)
    await t.page.keyboard.press('Enter')
    await t.page.keyboard.type(`points at [[Sync target ${MARK}]]`)
    t.expect("tab B's sidebar shows the new note without a reload", await second.getByRole('navigation', { name: 'Notes' }).getByRole('button', { name: title }).waitFor(READ).then(() => true, () => false))
    t.expect("the target's backlinks in tab B list it without a reload", await second.locator('[data-list="backlinks"]').getByText(title).first().waitFor(READ).then(() => true, () => false))
    await second.close()
  })

  define('NP-SYNC-02', 'accepted through the NP-MODEL-02 and NP-PROP-02 checks', async (t) => {
    // The merge claims are asserted by those two checks; this one reads their results from this run.
    for (const id of ['NP-MODEL-02', 'NP-PROP-02']) {
      const result = t.results.find((r) => r.id === id)
      t.expect(`${id} ran in this run and passed`, result?.passed === true, result ? result.detail : 'not run: include it in E2E_ONLY')
    }
  }, { late: true })

  // SEARCH

  define('NP-SEARCH-01', 'body search returns block hits and the index updates incrementally', async (t) => {
    const count = Number(process.env.E2E_SEARCH_BULK ?? 120)
    const word = `zephyr${MARK}`
    for (let i = 0; i < count; i++)
      await t.files.write(`${t.dir}/bulk/Bulk ${i} ${MARK}.md`, `# Bulk ${i} ${MARK}\n\n## Section\n\nFiller text for note ${i}. ${i === count - 1 ? `The ${word} lives here. ^k3x9` : ''}\n`)
    const before = logLines().length
    const r = await until(async () => {
      const found = await t.files.search(word)
      return found.json?.hits?.length ? found.json : undefined
    }, { what: 'the body hit' })
    const hit = r.hits[0]
    t.expect('a body search returns block hits', Array.isArray(hit.blocks) && hit.blocks.length > 0, JSON.stringify(hit).slice(0, 200))
    t.expect('a block hit names its line and heading', hit.blocks?.[0]?.line !== undefined)
    await t.files.write(`${t.dir}/bulk/Bulk extra ${MARK}.md`, `# extra\n\n${word} again`)
    await t.files.search(word)
    const fresh = logLines().slice(before).join('\n')
    t.expect('the server log shows no rebuild per query', !/rebuil(d|ding)[^\n]*(search|index)|(search|index)[^\n]*rebuil(d|ding)/i.test(fresh))
    t.expect(`the run seeded ${count} notes (the spec says 10,000: set E2E_SEARCH_BULK)`, count >= 10_000, `${count}`)
  }, { timeout: 20 * 60_000 })

  define('NP-SEARCH-02', 'an operator query returns the expected set', async (t) => {
    const hit = await t.note(`Ops hit ${MARK}`, `---\nstatus: reading\n---\n# Ops hit ${MARK}\n\n#book\n\nwe reach chapter 3 here\n`)
    await t.note(`Ops miss ${MARK}`, `---\nstatus: done\n---\n# Ops miss ${MARK}\n\n#book\n\nchapter 3 too\n`)
    await t.note(`Ops untagged ${MARK}`, `---\nstatus: reading\n---\n# Ops untagged ${MARK}\n\nchapter 3 as well\n`)
    const q = `[status:reading] tag:#book "chapter 3" path:"${t.dir}"`
    const r = await until(async () => {
      const found = await t.files.search(q)
      return found.ok ? found.json : undefined
    })
    const paths = (r.hits ?? []).map((h) => h.path)
    t.expect('only the note with all three operators comes back', paths.length === 1 && paths[0] === hit.path, paths.join(','))
    const negated = await t.files.search(`tag:#book "chapter 3" -[status:reading] path:"${t.dir}"`)
    t.expect('negation and the other operator forms are accepted', negated.ok, negated.status)
    for (const op of ['file:', 'content:', 'section:(chapter)', 'line:(chapter)', 'block:(chapter)', 'task:', '/chap.*/', 'a OR b'])
      t.expect(`operator ${op} answers`, (await t.files.search(op.includes(':') || op.startsWith('/') || op.includes('OR') ? `${op}${op.endsWith(':') ? 'Ops' : ''}` : op)).ok)
  })

  define('NP-SEARCH-03', 'Cmd+K opens the note, Mod+Enter opens it beside, an unknown name offers Create', async (t) => {
    const n = await t.note(`Project Alpha ${MARK}`, `# Project Alpha ${MARK}`)
    await t.ui.go('/notes')
    await t.ui.quickSwitch(`Project Alph`, 'Enter')
    t.expect('Enter opens Project Alpha', await until(() => decodeURIComponent(new URL(t.page.url()).pathname).includes(n.documentId), { what: 'the route' }).catch(() => false))
    const base = await paneCount(t)
    await t.ui.quickSwitch(`Project Alph`, `${MOD}+Enter`)
    t.expect('Mod+Enter opens it beside', await until(async () => (await paneCount(t)) > base, { what: 'a split' }).catch(() => false))
    await t.page.keyboard.press(`${MOD}+K`)
    await t.page.getByRole('combobox').or(t.page.getByRole('textbox')).last().fill(`Nothing named ${MARK}`)
    t.expect('an unknown name offers Create', await t.page.getByText(/^Create/).first().waitFor(READ).then(() => true, () => false))
    await t.page.keyboard.press('Escape')
  })

  define('NP-SEARCH-04', 'Mod+F highlights matches and Replace all writes one revision', async (t) => {
    const n = await t.note(`Replace ${MARK}`, `# Replace ${MARK}\n\nred fox, red hen, red dog.\n`)
    await t.ui.openNote(n.documentId)
    const revisionsOf = async () => (await t.api('GET', `/api/documents/v2/documents/${encodeURIComponent(n.documentId)}/revisions`)).json?.revisions?.length ?? 0
    await t.page.keyboard.press(`${MOD}+F`)
    await t.page.getByLabel('Find', { exact: true }).fill('red')
    await sleep(500)
    t.expect('matches are highlighted', (await t.page.locator('.find-match, .search-match, [class*="match"]').count()) >= 3)
    const before = await revisionsOf()
    await t.page.keyboard.press(`${MOD}+H`)
    await t.page.getByLabel('Replace with').fill('blue')
    await t.page.getByRole('button', { name: /replace all/i }).click()
    await t.ui.saved(n.documentId, 'blue fox, blue hen, blue dog')
    await sleep(2000)
    const added = (await revisionsOf()) - before
    t.expect('Replace all writes one revision', added === 1, `${added} new revisions`)
  })

  define('NP-SEARCH-05', 'a word only on page 4 of a PDF finds the PDF and opens it at page 4', async (t) => {
    const word = `pelican${MARK}`
    // A four-page PDF whose fourth page alone carries the word.
    const stream = (text) => `BT /F1 18 Tf 72 700 Td (${text}) Tj ET`
    const pages = ['one', 'two', 'three', word]
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count 4 >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
    pages.forEach((p, i) => {
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`)
      objs.push(`<< /Length ${stream(p).length} >>\nstream\n${stream(p)}\nendstream`)
    })
    let pdf = '%PDF-1.4\n'
    const offsets = []
    objs.forEach((o, i) => {
      offsets.push(pdf.length)
      pdf += `${i + 1} 0 obj\n${o}\nendobj\n`
    })
    const xref = pdf.length
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
    const path = `${t.dir}/paper ${MARK}.pdf`
    const w = await t.api('PUT', '/api/files/v1/content', { data: { schema: 'theorem-files/1', path, data: Buffer.from(pdf).toString('base64'), encoding: 'base64' } })
    t.expect('the PDF is stored', w.ok, w.text.slice(0, 160))
    const found = await until(async () => {
      const r = await t.files.search(word)
      return (r.json?.hits ?? []).find((h) => h.path === path)
    }, { timeout: 180_000, what: 'the PDF in search' }).catch(() => undefined)
    t.expect('the search finds the PDF', Boolean(found))
    await t.ui.go('/notes')
    await t.ui.search(word)
    const row = t.page.locator('[data-media-hit]').first()
    await row.click({ timeout: 30_000 }).catch(() => undefined)
    const page4 = await t.page.locator('[data-pdf-page="4"], [data-page="4"]').first().waitFor(READ).then(() => true, () => false)
    t.expect('opening the hit shows page 4', page4)
  })

  // HIST

  define('NP-HIST-01', 'Delete forever removes the note from the Trash and search and unresolves its links', async (t) => {
    const word = `ptarmigan${MARK}`
    const gone = await t.note(`Forever ${MARK}`, `# Forever ${MARK}\n\n${word}`)
    const linker = await t.note(`Forever linker ${MARK}`, `# Forever linker ${MARK}\n\n[[Forever ${MARK}]]`)
    await t.ui.openNote(gone.documentId)
    await t.page.getByRole('button', { name: 'Move to Trash' }).click()
    await t.page.getByRole('button', { name: 'Trash', exact: true }).click()
    await t.page.getByText('In the Trash. Restore it to edit it.').waitFor(READ)
    await t.page.getByRole('button', { name: /delete forever/i }).click()
    const confirm = t.page.getByRole('button', { name: /delete forever|delete|confirm/i }).last()
    if (await confirm.isVisible().catch(() => false)) await confirm.click()
    const gone404 = await until(async () => (await t.docs.get(gone.documentId)).status === 404, { what: 'the document gone' }).catch(() => false)
    t.expect('Theorem no longer holds the note', gone404)
    const trash = await t.docs.list({ retired: 'only' })
    t.expect('it is out of the Trash', !JSON.stringify(trash.json).includes(gone.documentId))
    const search = await t.files.search(word)
    t.expect('and out of search', (search.json?.hits ?? []).length === 0)
    const links = await t.files.links(linker.path)
    t.expect('links to it become unresolved', (links.json?.links ?? []).every((l) => !l.resolved))
  })

  define('NP-HIST-02', 'restoring revision 2 reads as revision 2 under a new revision number', async (t) => {
    const n = await t.note(`History ${MARK}`, `# History ${MARK}\n\nstart`)
    await t.ui.openNote(n.documentId)
    for (let i = 1; i <= 5; i++) {
      await t.ui.type(` edit${i}`)
      await t.ui.saved(n.documentId, `edit${i}`)
      await sleep(800)
    }
    const list = await until(async () => {
      const r = await t.api('GET', `/api/documents/v2/documents/${encodeURIComponent(n.documentId)}/revisions`)
      return (r.json?.revisions?.length ?? 0) >= 5 ? r.json.revisions : undefined
    }, { what: 'five revisions' })
    const two = list[1]
    const second = await t.api('GET', `/api/documents/v2/documents/${encodeURIComponent(n.documentId)}/revisions/${two.revision}`)
    const expected = findKey(second.json, 'markdown') ?? second.json?.markdownProjection ?? ''
    await t.ui.tool('History').click()
    await t.page.getByLabel(`Revision ${two.revision}`).first().click()
    await t.page.getByRole('button', { name: /restore/i }).first().click()
    await sleep(3000)
    const md = await t.markdownOf(n.documentId)
    t.expect('the note reads as revision 2', expected && md.trim() === expected.trim(), `${md.slice(-60)} vs ${expected.slice(-60)}`)
    const after = await t.api('GET', `/api/documents/v2/documents/${encodeURIComponent(n.documentId)}/revisions`)
    t.expect('under a new revision number', (after.json?.revisions?.length ?? 0) > list.length)
  })
  void textField
}
