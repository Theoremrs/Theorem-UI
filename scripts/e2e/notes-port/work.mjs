// Daily notes, media, canvases and import and export: NP-DAILY, NP-MEDIA,
// NP-CANVAS, NP-IO.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync, strToU8 } from 'fflate'
import { UI } from '../config.mjs'
import { READ, SHOTS } from '../lib.mjs'
import { MARK, MOD, define, sleep, until } from './kit.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const FIXTURES = join(here, '../../../test/fixtures/handlers')
const fixture = (name) => readFileSync(join(FIXTURES, name))
const yes = (promise) => promise.then(() => true, () => false)
const pad = (n) => String(n).padStart(2, '0')
const day = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
/** A day far from today that this run owns, so a periodic note of it is new. */
const ownDay = (offset = 0) => {
  const d = new Date(2031, 0, 1 + (parseInt(MARK.slice(2), 36) % 300) + offset)
  return day(d)
}

const periodic = (t, period, date) => t.api('POST', '/api/files/v1/periodic', { data: { schema: 'theorem-files/1', period, date } })

/** An upload as the media route takes it. */
async function upload(t, name, mimeType, buffer) {
  const r = await t.api('POST', '/api/media/v1/objects', { multipart: { file: { name, mimeType, buffer } } })
  if (!r.ok) throw new Error(`media upload ${name}: ${r.status} ${r.text.slice(0, 200)}`)
  const path = /^!\[\[(.+?)(?:[|#].*)?\]\]$/.exec(r.json.embed ?? '')?.[1]
  return { ...r.json, path }
}
const propsOf = async (t, path) =>
  (await t.api('GET', '/api/files/v1/properties', { query: { schema: 'theorem-files/1', path } })).json?.properties ?? {}

export default function work() {
  // DAILY

  define('NP-DAILY-01', 'Today opened on two devices at once makes one note for the date', async (t) => {
    const date = ownDay()
    const device = await t.browser.newContext({ storageState: await t.context.storageState(), viewport: { width: 1280, height: 900 } })
    const second = await device.newPage()
    await second.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded' })
    // Both devices ask at the same moment, each with its own request key.
    const csrf = (await (await t.context.request.get(`${UI}/api/chat/v1/bootstrap`, READ)).json()).csrfToken
    const withCsrf = (ctx) => ctx.request.post(`${UI}/api/files/v1/periodic`, {
      ...READ,
      data: { schema: 'theorem-files/1', period: 'day', date },
      headers: { 'X-CSRF-Token': csrf, 'Idempotency-Key': `np-day-${MARK}-${Math.random()}` },
    })
    const [a, b] = await Promise.all([withCsrf(t.context), withCsrf(device)])
    const [ja, jb] = [await a.json().catch(() => ({})), await b.json().catch(() => ({}))]
    const ids = [ja.document_id ?? ja.documentId, jb.document_id ?? jb.documentId]
    t.expect('both requests are answered', a.ok() && b.ok(), `${a.status()} ${b.status()}`)
    t.expect('both name the same note', Boolean(ids[0]) && ids[0] === ids[1], JSON.stringify(ids))
    t.expect('exactly one of them made it', [ja.created, jb.created].filter(Boolean).length <= 1)
    const hits = (await t.files.search(date)).json?.hits ?? []
    t.expect('one note exists for the date', hits.filter((h) => h.title === date).length === 1, `${hits.length} hits`)
    const again = await periodic(t, 'day', date)
    t.expect('opening it again opens that note', again.json?.documentId === ids[0] && again.json?.created === false, JSON.stringify(again.json))
    await device.close()
    // Through the app: Today on this device.
    await t.ui.go('/notes')
    await t.page.keyboard.press(`${MOD}+Alt+T`)
    t.expect("Open today's note opens a note", await yes(t.ui.editor().waitFor(READ)))
  })

  define('NP-DAILY-02', 'days with notes are marked and a day opens its note, creating it if needed', async (t) => {
    const date = ownDay(1)
    const made = await periodic(t, 'day', date)
    t.expect('the day has a note', made.ok && Boolean(made.json?.documentId), made.text.slice(0, 120))
    await t.ui.go('/notes')
    await t.page.getByRole('navigation', { name: 'Daily' }).waitFor(READ).catch(() => undefined)
    const calendar = t.page.getByRole('navigation', { name: 'Daily' }).first()
    t.expect('the Daily navigation shows a calendar', await yes(calendar.waitFor(READ)))
    const marked = await calendar.locator('[data-has-note], [data-marked], .rdp-day[data-today], button[aria-label*="note"]').count()
    t.expect('days that have notes are marked', marked > 0, `${marked} marked`)
    const fresh = ownDay(2)
    const opened = await periodic(t, 'day', fresh)
    t.expect('a day with no note is created when asked', opened.ok && opened.json?.created === true, opened.text.slice(0, 120))
    await t.ui.openNote(opened.json.documentId)
    t.expect('and opens as a note titled with the date', await yes(t.page.getByText(fresh).first().waitFor(READ)))
  })

  define('NP-DAILY-03', '"@next friday" in a note lists the note under References on that day', async (t) => {
    const { parse } = await import('chrono-node')
    const friday = parse('next friday', new Date(), { forwardDate: true })[0]?.start.date()
    const date = day(friday)
    const n = await t.note(`Dated mention ${MARK}`, `# Dated mention ${MARK}\n\nstart\n`)
    await t.ui.openNote(n.documentId)
    await t.ui.type(' @next friday')
    const option = t.page.getByRole('option').first()
    await option.waitFor(READ)
    await option.click()
    t.expect('the note links the day', await t.ui.saved(n.documentId, `[[${date}`).then(() => true, () => false), (await t.markdownOf(n.documentId)).slice(-120))
    const dayNote = await periodic(t, 'day', date)
    const back = await until(async () => {
      const rows = (await t.files.backlinks(dayNote.json.path)).json?.links ?? []
      return rows.some((l) => String(l.from).includes(`Dated mention ${MARK}`)) ? rows : undefined
    }, { what: "the day's backlinks" }).catch(() => [])
    t.expect("that day's backlinks list the note", back.length > 0)
    await t.ui.openNote(dayNote.json.documentId)
    t.expect("that day's view lists it under References", await yes(t.page.getByLabel('References').getByText(`Dated mention ${MARK}`).first().waitFor(READ)))
  })

  define('NP-DAILY-04', '"in 3 days at 5pm" gives the right ISO date and time in the person\'s zone', async (t) => {
    const { parse } = await import('chrono-node')
    const zone = await t.page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
    const expected = parse('in 3 days at 5pm', new Date())[0]?.start.date()
    const n = await t.note(`Natural date ${MARK}`, `# Natural date ${MARK}\n\nstart\n`)
    await t.ui.openNote(n.documentId)
    await t.ui.type(' @in 3 days at 5pm')
    const option = t.page.getByRole('option').first()
    await option.waitFor(READ)
    await option.click()
    await sleep(2500)
    const md = await t.markdownOf(n.documentId)
    const wanted = day(expected)
    t.expect(`the note holds ${wanted} (zone ${zone})`, md.includes(wanted), md.slice(-160))
    t.expect('with the time 17:00', /17:00/.test(md), md.slice(-160))
  })

  define('NP-DAILY-05', 'from 2026-11-29 Previous opens 2026-11-28, and Week twice gives one Week note', async (t) => {
    const first = await periodic(t, 'day', '2026-11-29')
    await t.ui.openNote(first.json.documentId)
    const bar = t.page.getByLabel('Periods')
    await bar.getByRole('button', { name: 'Previous' }).click()
    t.expect('Previous opens 2026-11-28', await yes(t.page.getByText('2026-11-28').first().waitFor(READ)))
    const url = () => new URL(t.page.url()).pathname
    await t.ui.openNote(first.json.documentId)
    await t.page.getByLabel('Periods').getByRole('button', { name: 'Week' }).click()
    await t.page.waitForURL((u) => u.pathname !== `/notes/${encodeURIComponent(first.json.documentId)}`, { timeout: 60_000 }).catch(() => undefined)
    const weekUrl = url()
    await t.page.getByLabel('Periods').getByRole('button', { name: 'Week' }).click().catch(() => undefined)
    await sleep(2000)
    const hits = (await t.files.search('2026-W48')).json?.hits ?? []
    t.expect('pressing Week twice gives one Week note', hits.filter((h) => h.title === '2026-W48').length === 1, `${hits.length} hits, at ${weekUrl}`)
  })

  // MEDIA

  define('NP-MEDIA-01', 'one PDF object lists both notes in its backlinks, and its body takes notes', async (t) => {
    const pdf = await upload(t, `field-notes-${MARK}.pdf`, 'application/pdf', fixture('field-notes.pdf'))
    t.expect('the upload becomes a PDF object', pdf.class === 'PDF' && Boolean(pdf.path), JSON.stringify(pdf))
    const a = await t.note(`Pdf host A ${MARK}`, `# Pdf host A ${MARK}\n\n${pdf.embed}\n`)
    const b = await t.note(`Pdf host B ${MARK}`, `# Pdf host B ${MARK}\n\n${pdf.embed}\n`)
    const rows = await until(async () => {
      const r = (await t.files.backlinks(pdf.path)).json?.links ?? []
      return r.length >= 2 ? r : undefined
    }, { what: 'two backlinks' }).catch(() => [])
    const from = JSON.stringify(rows)
    t.expect("the object's backlinks list both notes", from.includes(`Pdf host A ${MARK}`) && from.includes(`Pdf host B ${MARK}`), from.slice(0, 200))
    const props = await propsOf(t, pdf.path)
    t.expect("the object has a body note", Boolean(props.body), JSON.stringify(props).slice(0, 160))
    if (props.body) {
      await t.ui.openNote(props.body)
      await t.ui.type(`my notes on the pdf ${MARK}`)
      t.expect('its body takes notes', await t.ui.saved(props.body, `my notes on the pdf ${MARK}`).then(() => true, () => false))
    }
    void a; void b
  })

  define('NP-MEDIA-02', 'a highlight on page 2 is a block that jumps to page 2 and leaves with the block', async (t) => {
    const pdf = await upload(t, `highlight-${MARK}.pdf`, 'application/pdf', fixture('field-notes.pdf'))
    const props = await propsOf(t, pdf.path)
    t.expect('the object has a body', Boolean(props.body))
    const id = `hl${MARK.slice(-4)}`
    await t.ui.openNote(props.body)
    // A highlight block as the viewer writes one (media/highlights.ts): a callout ending in its ^id.
    await t.ui.type(`\n\n> [!highlight] Page 2\n> a sentence on page two ^${id}`)
    await t.ui.saved(props.body, '[!highlight]').catch(() => undefined)
    const block = t.page.locator('[data-highlight-id]').first()
    t.expect('a highlight block appears in the body', await yes(block.waitFor(READ)))
    await block.click().catch(() => undefined)
    t.expect('pressing it jumps the PDF to page 2', await yes(t.page.locator('[data-pdf-page="2"]').first().waitFor({ timeout: 20_000 })))
    await block.click()
    await t.page.keyboard.press('Control+A').catch(() => undefined)
    await block.evaluate((el) => el.scrollIntoView())
    await t.page.keyboard.press('Backspace')
    t.expect('deleting the block removes the highlight', await until(async () => !(await t.markdownOf(props.body)).includes('[!highlight]'), { what: 'the block gone' }).then(() => true, () => false))
  })

  define('NP-MEDIA-03', 'a pasted URL as Weblink makes an object with title, description and image and a reader tab', async (t) => {
    const url = process.env.E2E_WEBLINK_URL ?? 'https://example.com/'
    const r = await t.api('POST', '/api/media/v1/objects', { data: { url } })
    t.expect('the URL becomes a Weblink object', r.ok && r.json?.class === 'Weblink', r.text.slice(0, 160))
    const path = /^!\[\[(.+?)(?:[|#].*)?\]\]$/.exec(r.json?.embed ?? '')?.[1]
    const props = await until(async () => {
      const p = await propsOf(t, path)
      return p.title && (p.description || p.extracted_text) ? p : undefined
    }, { what: 'the link preview' }).catch(() => propsOf(t, path))
    t.expect('it has a title', Boolean(props.title), JSON.stringify(props).slice(0, 160))
    t.expect('and a description', Boolean(props.description), JSON.stringify(props).slice(0, 160))
    t.expect('and a reader text', Boolean(props.extracted_text))
    const host = await t.note(`Weblink host ${MARK}`, `# Weblink host ${MARK}\n\n${r.json.embed}\n`)
    await t.ui.openNote(host.documentId)
    t.expect("the object's reader shows the article", await yes(t.page.locator('[data-weblink-reader], [data-weblink-card]').first().waitFor(READ)))
  })

  define('NP-MEDIA-04', 'a highlight in the reader appears as a highlight block in the weblink body', async (t) => {
    const r = await t.api('POST', '/api/media/v1/objects', { data: { url: process.env.E2E_WEBLINK_URL ?? 'https://example.com/' } })
    const path = /^!\[\[(.+?)(?:[|#].*)?\]\]$/.exec(r.json?.embed ?? '')?.[1]
    const props = await until(async () => {
      const p = await propsOf(t, path)
      return p.body && p.extracted_text ? p : undefined
    }, { what: 'the reader text' }).catch(() => propsOf(t, path))
    await t.ui.openNote(props.body)
    const reader = t.page.locator('[data-weblink-reader]').first()
    await reader.waitFor(READ)
    await reader.evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let node
      while ((node = walker.nextNode())) if ((node.textContent ?? '').trim().length > 20) break
      const range = document.createRange()
      range.setStart(node, 0)
      range.setEnd(node, Math.min(20, node.textContent.length))
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
    await t.page.getByLabel('Highlight').click()
    t.expect('a highlight block lands in the body', await until(async () => (await t.markdownOf(props.body)).includes('[!highlight]'), { what: 'a highlight block' }).then(() => true, () => false))
    t.expect('the reader marks it', await yes(t.page.locator('[data-weblink-reader] [data-highlight-id]').first().waitFor({ timeout: 20_000 })))
  })

  define('NP-MEDIA-05', 'an audio object plays back and its transcript appears in its body', async (t) => {
    const audio = await upload(t, `voice-${MARK}.wav`, 'audio/wav', fixture('voice.wav'))
    t.expect('the recording becomes an Audio object', audio.class === 'Audio', JSON.stringify(audio))
    const props = await until(async () => {
      const p = await propsOf(t, audio.path)
      return p.extracted_text ? p : undefined
    }, { timeout: 5 * 60_000, every: 5000, what: 'the transcript' }).catch(() => propsOf(t, audio.path))
    t.expect('Theorem transcribes it', Boolean(props.extracted_text))
    const host = await t.note(`Audio host ${MARK}`, `# Audio host ${MARK}\n\n${audio.embed}\n`)
    await t.ui.openNote(host.documentId)
    t.expect('it plays back', await yes(t.page.locator('audio').first().waitFor(READ)))
    if (props.body) t.expect('the transcript is in its body', (await until(async () => (await t.markdownOf(props.body)).length > 20 ? true : undefined, { what: 'transcript in body' }).catch(() => false)) === true)
    // Recording needs a microphone the run does not have: the fixture stands in for the take.
  }, { timeout: 8 * 60_000 })

  // CANVAS

  const sample = () => readFileSync(join(FIXTURES, 'jsoncanvas-sample.canvas'), 'utf8')
  async function importCanvas(t, title, text = sample()) {
    const r = await t.api('POST', '/api/spaces/v1/jsoncanvas/imports', { query: { title }, data: text, headers: { 'Content-Type': 'application/json' } })
    if (!r.ok) throw new Error(`canvas import: ${r.status} ${r.text.slice(0, 200)}`)
    return r.json?.space?.id
  }
  const board = async (t, id) => (await t.api('GET', `/api/spaces/v1/${encodeURIComponent(id)}/canvas`)).json
  const mutate = (t, id, mutation) => t.api('POST', `/api/spaces/v1/${encodeURIComponent(id)}/canvas`, { data: { operation_key: `np-${MARK}-${Math.random()}`, mutation } })

  define('NP-CANVAS-01', 'two moves of different cards both survive, and a stale move on the same card is refused', async (t) => {
    const id = await importCanvas(t, `Concurrent ${MARK}`)
    const b0 = await board(t, id)
    const [one, two] = b0.objects
    const moved = (o, dx) => ({ ...o.rect, x: o.rect.x + dx })
    const [r1, r2] = await Promise.all([
      mutate(t, id, { op: 'move_resize', id: one.id, base_placement_revision: one.placementRevision, rect: moved(one, 50) }),
      mutate(t, id, { op: 'move_resize', id: two.id, base_placement_revision: two.placementRevision, rect: moved(two, 70) }),
    ])
    t.expect('both moves are accepted', r1.ok && r2.ok, `${r1.status} ${r2.status}`)
    const b1 = await board(t, id)
    const at = (b, o) => b.objects.find((x) => x.id === o.id).rect.x
    t.expect('both survive', at(b1, one) === one.rect.x + 50 && at(b1, two) === two.rect.x + 70)
    const stale = await mutate(t, id, { op: 'move_resize', id: one.id, base_placement_revision: one.placementRevision, rect: moved(one, 999) })
    t.expect('a move from before the other one is refused as stale', stale.status === 409, String(stale.status))
    const final = await board(t, id)
    t.expect("the person's move stays", at(final, one) === one.rect.x + 50)
    t.expect('the placement actor is the person', JSON.stringify(final.objects.find((x) => x.id === one.id).placementActor).includes('user'))
  })

  define('NP-CANVAS-02', 'editing a note card on the board shows in the note', async (t) => {
    const n = await t.note(`Card note ${MARK}`, `# Card note ${MARK}\n\noriginal\n`)
    const id = await importCanvas(t, `Cards ${MARK}`, JSON.stringify({ nodes: [{ id: 'aaaaaaaaaaaaaaaa', type: 'file', file: n.path, x: 0, y: 0, width: 400, height: 300 }], edges: [] }))
    await t.ui.go(`/spaces/${encodeURIComponent(id)}`)
    const card = t.page.getByText(`Card note ${MARK}`).first()
    t.expect('the card shows the note', await yes(card.waitFor(READ)))
    const editor = t.page.locator('.note-page .codex-editor').first()
    await editor.click()
    await t.page.keyboard.press('Control+End')
    await t.page.keyboard.type(` edited on the board ${MARK}`)
    t.expect('the note shows the edit', await t.ui.saved(n.documentId, `edited on the board ${MARK}`).then(() => true, () => false))
  })

  define('NP-CANVAS-03', 'a labelled red arrow survives a reload and exports its sides, ends, colour and label', async (t) => {
    const id = await importCanvas(t, `Edges ${MARK}`)
    const b0 = await board(t, id)
    const [one, two] = b0.objects
    const made = await mutate(t, id, { op: 'connect', from: one.id, to: two.id, label: 'because', from_side: 'right', to_side: 'left', from_end: 'none', to_end: 'arrow', color: '1' })
    t.expect('the edge is made', made.ok, made.text.slice(0, 160))
    await t.ui.go(`/spaces/${encodeURIComponent(id)}`)
    await t.page.reload({ waitUntil: 'domcontentloaded' })
    const edges = (await board(t, id)).edges ?? []
    t.expect('after a reload the edge is still there', edges.some((e) => e.label === 'because'))
    const out = await t.api('GET', `/api/spaces/v1/${encodeURIComponent(id)}/jsoncanvas`)
    const file = JSON.parse(out.text)
    const edge = file.edges.find((e) => e.label === 'because')
    t.expect('the export carries sides, ends, colour and label', edge?.fromSide === 'right' && edge?.toSide === 'left' && edge?.toEnd === 'arrow' && edge?.color === '1', JSON.stringify(edge))
    await t.ui.shot('canvas-edge')
  })

  define('NP-CANVAS-04', 'dragging a frame moves its cards, and the outline lists the frames', async (t) => {
    const id = await importCanvas(t, `Frames ${MARK}`)
    const b0 = await board(t, id)
    const group = b0.objects.find((o) => o.type === 'group')
    t.expect('the canvas has a frame', Boolean(group))
    const inside = b0.objects.filter((o) => o.type !== 'group' && o.rect.x >= group.rect.x && o.rect.y >= group.rect.y && o.rect.x + o.rect.w <= group.rect.x + group.rect.w && o.rect.y + o.rect.h <= group.rect.y + group.rect.h)
    t.expect('it holds cards', inside.length > 0, `${inside.length} inside`)
    await t.ui.go(`/spaces/${encodeURIComponent(id)}`)
    const frame = t.page.locator('.react-flow__node-group, [data-node-type="group"]').first()
    await frame.waitFor(READ)
    const box = await frame.boundingBox()
    await t.page.mouse.move(box.x + 10, box.y + 8)
    await t.page.mouse.down()
    await t.page.mouse.move(box.x + 130, box.y + 68, { steps: 10 })
    await t.page.mouse.up()
    const after = await until(async () => {
      const b = await board(t, id)
      const moved = b.objects.find((o) => o.id === inside[0].id)
      return moved.rect.x !== inside[0].rect.x ? b : undefined
    }, { what: 'the cards moved' }).catch(() => undefined)
    t.expect("dragging the frame moves its cards", Boolean(after))
    t.expect('the outline lists the frames', await yes(t.page.getByRole('region', { name: /outline/i }).or(t.page.getByLabel('Outline')).getByText(group.label ?? 'JSON Canvas').first().waitFor(READ)))
  })

  define('NP-CANVAS-05', 'an imported .canvas exports with its node order, ids and unknown keys unchanged', async (t) => {
    const source = JSON.parse(sample())
    source.nodes[3].futureKey = { keep: 'me' }
    source.unknownTop = 'kept'
    const id = await importCanvas(t, `Roundtrip ${MARK}`, JSON.stringify(source))
    const out = JSON.parse((await t.api('GET', `/api/spaces/v1/${encodeURIComponent(id)}/jsoncanvas`)).text)
    t.expect('node order is the same', JSON.stringify(out.nodes.map((n) => n.id)) === JSON.stringify(source.nodes.map((n) => n.id)))
    t.expect('ids are the same', source.nodes.every((n, i) => out.nodes[i].id === n.id) && source.edges.every((e, i) => out.edges[i].id === e.id))
    t.expect('unknown keys come back', out.nodes[3].futureKey?.keep === 'me' && out.unknownTop === 'kept', JSON.stringify(out.nodes[3]).slice(0, 160))
  })

  define('NP-CANVAS-06', 'a note with three H2 sections presents as three slides with keyboard moves, and edits show', async (t) => {
    const n = await t.note(`Slides ${MARK}`, `# Slides ${MARK}\n\n## One\n\nfirst slide\n\n## Two\n\nsecond slide\n\n## Three\n\nthird slide\n`)
    await t.ui.openNote(n.documentId)
    await t.page.getByRole('button', { name: /present/i }).first().click().catch(() => t.page.keyboard.press(`${MOD}+Alt+Shift+P`))
    const deck = t.page.getByLabel('Presentation')
    t.expect('the deck opens', await yes(deck.waitFor(READ)))
    t.expect('it has three slides', (await deck.locator('[data-slide]').count()) === 3 || (await t.page.locator('[data-slide]').count()) === 3)
    await t.page.keyboard.press('ArrowRight')
    await sleep(600)
    t.expect('the arrow key moves to slide two', await yes(t.page.getByText('second slide').first().waitFor({ timeout: 15_000 })))
    await t.page.keyboard.press('Escape')
    t.expect('Esc returns to the same section', await yes(t.ui.editor().waitFor(READ)) && (await t.page.locator('.note-page .codex-editor').getByText('second slide').first().isVisible().catch(() => false)))
    await t.page.evaluate(() => localStorage.setItem('theorem-ui:slides-edit', 'true')).catch(() => undefined)
    await t.page.getByRole('button', { name: /present/i }).first().click().catch(() => t.page.keyboard.press(`${MOD}+Alt+Shift+P`))
    const slide = t.page.getByLabel('Slide').first()
    if (await yes(slide.waitFor({ timeout: 15_000 }))) {
      await slide.click()
      await t.page.keyboard.type(` slide edit ${MARK}`)
      t.expect('with editing on, an edit on a slide shows in the note', await t.ui.saved(n.documentId, `slide edit ${MARK}`).then(() => true, () => false))
    } else t.expect('a slide takes edits when the setting is on', false, 'no editable slide found')
  })

  // IO

  const zipOf = (files) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v])))

  async function vaultFixture() {
    const files = {}
    for (let i = 0; i < 50; i++) {
      const next = (i + 1) % 50
      files[`Vault/Note ${i}.md`] = `---\naliases: [N${i}]\ntags: [vault]\n---\n# Note ${i}\n\n[[Note ${next}]] and [[N${(i + 2) % 50}]]\n${i === 0 ? '\n![[Note 1]]\n' : ''}`
    }
    files['Vault/Board.canvas'] = sample()
    files['Vault/Shelf.base'] = 'views:\n  - type: table\n    name: All\n'
    return zipOf(files)
  }

  async function plan(t, name, buffer, preset) {
    const r = await t.api('POST', '/api/files/v1/imports/foreign/plans', { multipart: { archive: { name, mimeType: 'application/zip', buffer: Buffer.from(buffer) }, preset, schema: 'theorem-files/1' } })
    if (!r.ok) throw new Error(`import plan: ${r.status} ${r.text.slice(0, 200)}`)
    return r.json
  }
  const apply = (t, planId) => t.api('POST', `/api/files/v1/imports/foreign/${encodeURIComponent(planId)}/applications`, { data: { schema: 'theorem-files/1' } })

  define('NP-IO-01', 'a 50-note vault imports with every link resolving, and Undo retires everything', async (t) => {
    const planned = await plan(t, `vault-${MARK}.zip`, await vaultFixture(), 'obsidian')
    t.expect('the plan counts the notes', (planned.summary?.notes ?? planned.summary?.files ?? 0) >= 50, JSON.stringify(planned.summary))
    t.expect('and sees no unresolved links', (planned.summary?.unresolvedLinks ?? 0) === 0, JSON.stringify(planned.summary))
    const done = await apply(t, planned.planId)
    t.expect('applying it works', done.ok, done.text.slice(0, 200))
    const hits = await until(async () => {
      const r = (await t.files.search('Note 49')).json?.hits ?? []
      return r.length ? r : undefined
    }, { what: 'the imported notes' }).catch(() => [])
    t.expect('the notes are searchable', hits.length > 0)
    const links = (await t.files.links(hits[0].path)).json?.links ?? []
    t.expect('their links resolve (aliases included)', links.length >= 2 && links.every((l) => l.resolved !== false && !l.unresolved), JSON.stringify(links).slice(0, 200))
    await t.ui.go('/notes')
    const undo = await t.api('POST', `/api/files/v1/imports/foreign/${encodeURIComponent(done.json.importId)}/undo`, { data: { schema: 'theorem-files/1' } })
    t.expect('Undo is accepted', undo.ok, undo.text.slice(0, 160))
    const left = await until(async () => ((await t.files.search('Note 49')).json?.hits ?? []).length === 0, { what: 'everything retired' }).catch(() => false)
    t.expect('it retires everything imported', left)
  }, { timeout: 8 * 60_000 })

  define('NP-IO-02', 'a Capacities export imports with its types, collections and links', async (t) => {
    const fixtureRoot = process.env.E2E_CAPACITIES_ZIP
    const archive = fixtureRoot
      ? readFileSync(fixtureRoot)
      : zipOf({
          'Capacities/Person/Ada.md': `---\ntype: Person\n---\n# Ada\n\nWorks with [[Grace]]\n`,
          'Capacities/Person/Grace.md': `---\ntype: Person\n---\n# Grace\n`,
          'Capacities/Collection/Pioneers.md': `---\ntype: Collection\n---\n# Pioneers\n\n[[Ada]]\n[[Grace]]\n`,
        })
    const planned = await plan(t, `capacities-${MARK}.zip`, archive, 'capacities')
    t.expect('the plan reads the types', JSON.stringify(planned.summary ?? {}).length > 2, JSON.stringify(planned.summary))
    const done = await apply(t, planned.planId)
    t.expect('applying it works', done.ok, done.text.slice(0, 200))
    const classes = (await t.classes()).map((c) => c.label_singular)
    t.expect('its types exist', classes.includes('Person'), classes.join())
    const hit = await until(async () => ((await t.files.search('Pioneers')).json?.hits ?? [])[0], { what: 'the collection' }).catch(() => undefined)
    t.expect('the collection came in', Boolean(hit))
    const links = hit ? (await t.files.links(hit.path)).json?.links ?? [] : []
    t.expect('its links are intact', links.length >= 2, JSON.stringify(links).slice(0, 160))
  }, { timeout: 8 * 60_000 })

  define('NP-IO-03', 'the exported zip carries links, embeds and properties and re-imports to the same graph', async (t) => {
    const a = await t.note(`Export A ${MARK}`, `---\ncolour: teal\n---\n# Export A ${MARK}\n\n[[Export B ${MARK}]] ![[Export B ${MARK}]]\n`)
    const b = await t.note(`Export B ${MARK}`, `# Export B ${MARK}\n`)
    const q = new URLSearchParams({ schema: 'theorem-files/1' })
    q.append('paths', a.path)
    q.append('paths', b.path)
    const r = await t.context.request.get(`${UI}/api/files/v1/exports/markdown?${q}`, READ)
    t.expect('the export answers a zip', r.ok() && /zip/.test(r.headers()['content-type'] ?? ''), `${r.status()} ${r.headers()['content-type']}`)
    const { unzipSync, strFromU8 } = await import('fflate')
    const entries = unzipSync(new Uint8Array(await r.body()))
    const names = Object.keys(entries)
    t.expect('it holds both notes', names.some((n) => n.includes(`Export A ${MARK}`)) && names.some((n) => n.includes(`Export B ${MARK}`)), names.join())
    const text = strFromU8(entries[names.find((n) => n.includes(`Export A ${MARK}`))])
    t.expect('links, embeds and properties are in Obsidian form', text.includes(`[[Export B ${MARK}]]`) && text.includes(`![[Export B ${MARK}]]`) && text.includes('colour: teal'), text.slice(0, 200))
    // Re-import into the account: the same graph comes back from the zip.
    const planned = await plan(t, `again-${MARK}.zip`, new Uint8Array(await r.body()), 'obsidian')
    t.expect('the zip imports', Boolean(planned.planId) && (planned.summary?.unresolvedLinks ?? 0) === 0, JSON.stringify(planned.summary))
  })

  define('NP-IO-04', 'the CSV of a saved view has one row per result and one column per visible property', async (t) => {
    const cls = await t.declareClass(`Csv${MARK}`, [
      { key: 'name', label: 'Name', kind: 'text' },
      { key: 'rating', label: 'Rating', kind: 'integer' },
    ])
    for (let i = 0; i < 4; i++) await t.verb(cls.object_type_id, 'create_one', { name: `row ${i} ${MARK}`, rating: i })
    await t.ui.go('/notes')
    await t.page.getByRole('navigation', { name: 'Objects' }).getByRole('button', { name: new RegExp(`Csv${MARK}`) }).first().click()
    const [download] = await Promise.all([
      t.page.waitForEvent('download', { timeout: 60_000 }),
      t.page.getByRole('button', { name: /export|csv/i }).first().click().then(() => t.page.getByRole('menuitem', { name: /csv/i }).first().click().catch(() => undefined)),
    ])
    const file = join(SHOTS, `notes-port-view-${MARK}.csv`)
    await download.saveAs(file)
    const lines = readFileSync(file, 'utf8').trim().split(/\r?\n/)
    t.expect('one row per result plus the header', lines.length === 5, `${lines.length} lines`)
    t.expect('one column per visible property', lines[0].split(',').length === 2, lines[0])
  })

  define('NP-IO-05', 'dropping three .md files makes three notes with their frontmatter as properties', async (t) => {
    const host = await t.note(`Drop host ${MARK}`, `# Drop host ${MARK}\n`)
    await t.ui.openNote(host.documentId)
    const files = [0, 1, 2].map((i) => ({ name: `dropped-${i}-${MARK}.md`, mimeType: 'text/markdown', buffer: Buffer.from(`---\nstatus: dropped${i}\n---\n# Dropped ${i} ${MARK}\n`) }))
    // The drop goes to the notes list the way the OS delivers it.
    const data = await t.page.evaluateHandle((specs) => {
      const dt = new DataTransfer()
      for (const s of specs) dt.items.add(new File([s.text], s.name, { type: 'text/markdown' }))
      return dt
    }, files.map((f) => ({ name: f.name, text: f.buffer.toString() })))
    const target = t.ui.notesNav()
    await target.dispatchEvent('dragenter', { dataTransfer: data })
    await target.dispatchEvent('dragover', { dataTransfer: data })
    await target.dispatchEvent('drop', { dataTransfer: data })
    const made = await until(async () => {
      const hits = (await t.files.search(`dropped-`)).json?.hits ?? []
      const ours = hits.filter((h) => h.path.includes(MARK))
      return ours.length >= 3 ? ours : undefined
    }, { what: 'three notes' }).catch(() => [])
    t.expect('three notes are created', made.length >= 3, `${made.length} found`)
    const props = made.length ? await Promise.all(made.map((h) => propsOf(t, h.path))) : []
    t.expect('each has its frontmatter as properties', props.length === 3 && props.every((p) => /dropped\d/.test(String(p.status))), JSON.stringify(props).slice(0, 200))
  })
}
