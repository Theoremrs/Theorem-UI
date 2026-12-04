// Sharing, publishing and the agent: NP-SHARE, NP-AI, NP-API. The AI and API
// checks are real model calls through Theorem's catalog and run last.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { UI } from '../config.mjs'
import { READ } from '../lib.mjs'
import { turns } from '../turns.mjs'
import { MARK, MOD, define, field, sleep, textField, until } from './kit.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const FIXTURES = join(here, '../../../test/fixtures/handlers')
const yes = (promise) => promise.then(() => true, () => false)
const entryOf = (documentId) => (String(documentId).startsWith('doc:') ? documentId : `doc:${documentId}`)
const MODEL = { model: true, timeout: 15 * 60_000 }

/** A public read as a browser nobody is signed in to makes it. */
async function publicRead(ctx, path) {
  const r = await ctx.request.get(`${UI}/api/publish/v1/public/${path}`, { ...READ, headers: { Accept: 'application/json' } })
  let json
  try {
    json = await r.json()
  } catch {
    json = undefined
  }
  return { status: r.status(), json, text: JSON.stringify(json ?? {}) }
}

/** Start a thread in plain words and wait for the run to end. */
async function ask(t, text) {
  await t.ui.go('/')
  const tr = turns(t)
  await tr.send(text)
  const run = await tr.ended({ looks: 200 })
  const steps = run?.runId ? await tr.steps(run.runId) : []
  return { tr, run, steps, reply: await tr.lastReply().catch(() => '') }
}

export default function sharing() {
  // SHARE

  define('NP-SHARE-01', 'a share lists B, a signed-out browser sees A and B but not C, and revoking hides B', async (t) => {
    const c = await t.note(`Share C ${MARK}`, `# Share C ${MARK}\n\nsecret ${MARK}\n`)
    const b = await t.note(`Share B ${MARK}`, `# Share B ${MARK}\n\nlinked body\n`)
    const a = await t.note(`Share A ${MARK}`, `# Share A ${MARK}\n\n[[Share B ${MARK}]]\n`)
    // The dialog, from the note.
    await t.ui.openNote(a.documentId)
    await t.page.getByRole('button', { name: /^share/i }).first().click()
    const dialog = t.page.getByRole('dialog', { name: new RegExp(`Share Share A ${MARK}`) }).or(t.page.getByRole('dialog').filter({ hasText: 'Share' })).first()
    t.expect('the Share dialog opens', await yes(dialog.waitFor(READ)))
    t.expect('it lists B among the linked notes', await yes(dialog.getByLabel('Linked from here').getByText(`Share B ${MARK}`).first().waitFor(READ)))
    const link = await dialog.getByLabel('Share link').inputValue().catch(() => '')
    t.expect('it shows a share link', /\/s\//.test(link), link)
    await t.page.keyboard.press('Escape')
    // The share itself, made as the dialog makes it: A with B included.
    const share = await t.api('POST', '/api/publish/v1/shares', { data: { object_ids: [entryOf(a.documentId)], include: [entryOf(b.documentId)] } })
    t.expect('the share is made', share.ok, share.text.slice(0, 200))
    const shareId = share.json?.shareId
    const { ctx, page } = await t.ui.stranger()
    const seeA = await publicRead(ctx, `shares/${encodeURIComponent(shareId)}/${encodeURIComponent(entryOf(a.documentId))}`)
    const seeB = await publicRead(ctx, `shares/${encodeURIComponent(shareId)}/${encodeURIComponent(entryOf(b.documentId))}`)
    const seeC = await publicRead(ctx, `shares/${encodeURIComponent(shareId)}/${encodeURIComponent(entryOf(c.documentId))}`)
    t.expect('a signed-out browser sees A', seeA.status === 200 && seeA.text.includes(`Share A ${MARK}`), String(seeA.status))
    t.expect('and B', seeB.status === 200 && seeB.text.includes('linked body'), String(seeB.status))
    t.expect('but not C', seeC.status >= 400 && !seeC.text.includes(`secret ${MARK}`), String(seeC.status))
    await page.goto(`${UI}/s/${encodeURIComponent(shareId)}/${encodeURIComponent(entryOf(a.documentId))}`, { waitUntil: 'domcontentloaded' })
    t.expect('the public page renders A in the browser', await yes(page.getByText(`Share A ${MARK}`).first().waitFor(READ)))
    const revoke = await t.api('DELETE', `/api/publish/v1/shares/${encodeURIComponent(shareId)}`)
    t.expect('revoking is accepted', revoke.ok, String(revoke.status))
    const goneA = await publicRead(ctx, `shares/${encodeURIComponent(shareId)}/${encodeURIComponent(entryOf(a.documentId))}`)
    const goneB = await publicRead(ctx, `shares/${encodeURIComponent(shareId)}/${encodeURIComponent(entryOf(b.documentId))}`)
    t.expect('A is hidden', goneA.status >= 400, String(goneA.status))
    t.expect('B is hidden unless shared another way', goneB.status >= 400, String(goneB.status))
    await ctx.close()
  })

  define('NP-SHARE-02', 'a published folder of three notes opens signed out, links between them work, and edits wait for Publish', async (t) => {
    const folder = `${t.dir}/Site`
    const slug = `np-${MARK}`
    const hidden = await t.note(`Hidden ${MARK}`, `# Hidden ${MARK}\n\nprivate ${MARK}\n`)
    const one = await t.note(`Home ${MARK}`, `# Home ${MARK}\n\n[[Two ${MARK}]] and [[Hidden ${MARK}]]\n`, { folder })
    const two = await t.note(`Two ${MARK}`, `# Two ${MARK}\n\n[[Three ${MARK}]]\n`, { folder })
    const three = await t.note(`Three ${MARK}`, `# Three ${MARK}\n\nback to [[Home ${MARK}]]\n`, { folder })
    const put = await t.api('PUT', '/api/publish/v1/site', { data: { title: `Site ${MARK}`, slug, home: one.path, entries: [`${folder}/`], navigation: 'folders', search: true, graph: true } })
    t.expect('the site settings are saved', put.ok, put.text.slice(0, 200))
    const plan = await t.api('POST', '/api/publish/v1/site/plans')
    t.expect('the plan adds the three notes', plan.ok && (plan.json?.added?.length ?? 0) >= 3, plan.text.slice(0, 200))
    t.expect('and nothing outside the folder', !JSON.stringify(plan.json).includes(`Hidden ${MARK}`))
    const pub = await t.api('POST', '/api/publish/v1/site/publications', { data: { plan_id: plan.json.planId } })
    t.expect('publishing the shown plan works', pub.ok, pub.text.slice(0, 200))
    const { ctx, page } = await t.ui.stranger()
    await page.goto(`${UI}/site/${slug}/`, { waitUntil: 'domcontentloaded' })
    t.expect('a signed-out browser opens the site home', await yes(page.getByText(`Home ${MARK}`).first().waitFor(READ)))
    await page.getByRole('link', { name: `Two ${MARK}` }).first().click()
    t.expect('it follows a link to the second note', await yes(page.getByText(`Two ${MARK}`).first().waitFor(READ)))
    await page.getByRole('link', { name: `Three ${MARK}` }).first().click()
    t.expect('and on to the third', await yes(page.getByText(`Three ${MARK}`).first().waitFor(READ)))
    await page.goto(`${UI}/site/${slug}/`, { waitUntil: 'domcontentloaded' })
    await page.getByText(`Home ${MARK}`).first().waitFor(READ)
    const unpublished = page.getByRole('link', { name: `Hidden ${MARK}` })
    t.expect("an unpublished note's link reads as plain text", (await unpublished.count()) === 0 && (await page.getByText(`Hidden ${MARK}`).count()) > 0)
    // An edit changes nothing on the site until Publish lists it as changed.
    await t.files.write(two.path, `# Two ${MARK}\n\nedited after publishing ${MARK}\n\n[[Three ${MARK}]]\n`, two.hash)
    const before = await publicRead(ctx, `sites/${slug}/${encodeURIComponent(`${folder}/Two ${MARK}.md`).replace(/%2F/g, '/')}`)
    t.expect('the site still shows the earlier page', !before.text.includes('edited after publishing'), String(before.status))
    const next = await t.api('POST', '/api/publish/v1/site/plans')
    t.expect('the next plan lists it as changed', JSON.stringify(next.json?.changed ?? []).includes(`Two ${MARK}`), JSON.stringify(next.json?.changed ?? []).slice(0, 160))
    await t.api('POST', '/api/publish/v1/site/publications', { data: { plan_id: next.json.planId } })
    const after = await until(async () => {
      const r = await publicRead(ctx, `sites/${slug}/${encodeURIComponent(`${folder}/Two ${MARK}.md`).replace(/%2F/g, '/')}`)
      return r.text.includes('edited after publishing') ? r : undefined
    }, { what: 'the republished page' }).catch(() => undefined)
    t.expect('after Publish the site shows the edit', Boolean(after))
    await ctx.close()
    void three; void hidden
  })

  // AI

  define('NP-AI-01', 'asking to tighten paragraph 2 changes it, and Undo restores that block alone', async (t) => {
    const p = ['First paragraph stays exactly as it is.', 'The second paragraph is rather long and it rambles on and on, saying the same thing over and over again in a loose way that could be much shorter.', 'Third paragraph also stays exactly as it is.']
    const n = await t.note(`Tighten ${MARK}`, `# Tighten ${MARK}\n\n${p.join('\n\n')}\n`)
    await t.ui.openNote(n.documentId)
    await ask(t, `In my note "Tighten ${MARK}", tighten paragraph 2. Change only that paragraph.`)
    const md = await t.markdownOf(n.documentId)
    t.expect('paragraph 2 changed', !md.includes(p[1]) && /second paragraph/i.test(md), md.slice(0, 300))
    t.expect('the others did not', md.includes(p[0]) && md.includes(p[2]))
    await t.ui.openNote(n.documentId)
    const review = t.page.getByLabel('Agent edit').first()
    t.expect('the note shows the agent edit', await yes(review.waitFor(READ)))
    await review.getByRole('button', { name: 'Undo' }).click()
    const restored = await until(async () => (await t.markdownOf(n.documentId)).includes(p[1]), { what: 'the block restored' }).then(() => true, () => false)
    t.expect('Undo restores that block', restored)
    const after = await t.markdownOf(n.documentId)
    t.expect('and no other', after.includes(p[0]) && after.includes(p[2]))
  }, MODEL)

  define('NP-AI-02', 'a thread asked with @Project Alpha attached lists Alpha in its context', async (t) => {
    const alpha = await t.note(`Project Alpha ${MARK}`, `# Project Alpha ${MARK}\n\nThe alpha plan.\n`)
    await t.ui.go('/')
    const box = t.page.getByRole('textbox').first()
    await box.click()
    await t.page.keyboard.type(`@Project Alpha ${MARK}`)
    const option = t.page.getByRole('option').filter({ hasText: `Project Alpha ${MARK}` }).first()
    t.expect('the @ list offers Alpha', await yes(option.waitFor(READ)))
    await option.click()
    const tr = turns(t)
    await tr.send(`${await box.innerText().catch(() => '')} What is the plan?`.trim(), { box })
    await tr.ended({ looks: 200 })
    const thread = await tr.json(`/threads/${encodeURIComponent(tr.threadId())}`)
    const text = JSON.stringify(thread)
    t.expect("the thread's context lists Alpha", text.includes(alpha.entryId ?? 'x') || text.includes(`Project Alpha ${MARK}`) && /context|attach|mention|reference/i.test(text))
    t.expect('as a context entry, not only typed text', /"(context|attachments?|mentions?|references)"/i.test(text), text.slice(0, 200))
  }, MODEL)

  define('NP-AI-03', 'a Book with "summary: agent fills" gets a summary from the agent, and History has the receipt', async (t) => {
    const summary = { ...textField('summary', 'Summary'), agent_fills: { instructions: 'Summarise the book in one sentence.' } }
    const cls = await t.declareClass(`AiBook${MARK}`, [textField('name', 'Title'), field('about', 'About', 'text'), summary], { replace: true })
    const rec = await t.verb(cls.object_type_id, 'create_one', { name: `Dune ${MARK}`, about: 'A desert planet, a spice, and a family at war.' })
    const filled = await until(async () => {
      const r = (await t.graphql('query($id:String!){ dataRecord(id:$id) }', { id: rec.id })).dataRecord
      const s = r?.fields?.summary ?? r?.properties?.summary ?? r?.record?.fields?.summary
      return s ? r : undefined
    }, { timeout: 8 * 60_000, every: 5000, what: 'the agent to fill the summary' }).catch(() => undefined)
    t.expect('the agent fills the summary', Boolean(filled))
    await t.ui.go('/notes')
    await t.page.getByRole('navigation', { name: 'Objects' }).getByRole('button', { name: new RegExp(`AiBook${MARK}`) }).first().click()
    await t.page.getByText(`Dune ${MARK}`).first().click()
    t.expect('the field says it was filled by the agent', await yes(t.page.locator('[data-filled-by="agent"]').first().waitFor({ timeout: 30_000 })))
    await t.page.getByRole('tab', { name: 'History' }).or(t.page.getByRole('button', { name: 'History' })).first().click().catch(() => undefined)
    t.expect('History holds the receipt', await yes(t.page.getByText(/agent/i).first().waitFor(READ)))
  }, MODEL)

  define('NP-AI-04', 'a chat that used note A appears in A\'s backlinks as a Conversation', async (t) => {
    const a = await t.note(`Chat source ${MARK}`, `# Chat source ${MARK}\n\nThe launch code word is heron-${MARK}.\n`)
    const out = await ask(t, `Read my note "Chat source ${MARK}" and tell me the launch code word.`)
    t.expect('the chat answered', Boolean(out.reply))
    const convo = await until(async () => {
      const rows = (await t.files.backlinks(a.path)).json?.links ?? []
      return rows.find((l) => l.conversation)
    }, { timeout: 3 * 60_000, every: 4000, what: 'the conversation backlink' }).catch(() => undefined)
    t.expect("A's backlinks hold a Conversation", Boolean(convo), JSON.stringify(convo ?? {}).slice(0, 160))
    await t.ui.openNote(a.documentId)
    await t.ui.tool('Backlinks').click()
    t.expect('the pane shows it as a Conversation', await yes(t.page.locator('[data-conversation]').first().waitFor(READ)))
  }, MODEL)

  define('NP-AI-05', 'Related lists a similar note, Accept writes the link, Reject hides it', async (t) => {
    const words = `quokkas${MARK} on rottnest island eat leaves and rest through the hot afternoon`
    const a = await t.note(`Related source ${MARK}`, `# Related source ${MARK}\n\n${words}\n`)
    const b = await t.note(`Related kin ${MARK}`, `# Related kin ${MARK}\n\n${words} near the settlement\n`)
    const c = await t.note(`Related other ${MARK}`, `# Related other ${MARK}\n\n${words} in the dunes\n`)
    await t.ui.openNote(a.documentId)
    await t.ui.tool('Related').click()
    const list = t.page.locator('[data-list="related"]')
    await list.waitFor({ timeout: 120_000 })
    const kin = list.getByText(`Related kin ${MARK}`).first()
    t.expect('Related lists a similar note', await yes(kin.waitFor({ timeout: 120_000 })))
    await t.page.getByLabel(`Accept Related kin ${MARK}`).click()
    t.expect('Accept writes a link to it', await t.ui.saved(a.documentId, `[[Related kin ${MARK}`).then(() => true, () => false))
    const decisions = t.page.waitForResponse((r) => /suggestions\/.+\/decisions/.test(r.url()), { timeout: 60_000 }).catch(() => undefined)
    await t.page.getByLabel(`Reject Related other ${MARK}`).click()
    t.expect('Reject posts a decision', Boolean(await decisions))
    t.expect('and hides it', await until(async () => (await list.getByText(`Related other ${MARK}`).count()) === 0, { what: 'it hidden' }).then(() => true, () => false))
    void b; void c
  }, MODEL)

  define('NP-AI-06', 'an uploaded image gains OCR text and a search for that text finds it', async (t) => {
    const up = await t.api('POST', '/api/media/v1/objects', { multipart: { file: { name: `receipt-${MARK}.png`, mimeType: 'image/png', buffer: readFileSync(join(FIXTURES, 'page.png')) } } })
    t.expect('the image becomes an object', up.ok && up.json?.class === 'Image', up.text.slice(0, 160))
    const path = /^!\[\[(.+?)(?:[|#].*)?\]\]$/.exec(up.json?.embed ?? '')?.[1]
    const props = await until(async () => {
      const p = (await t.api('GET', '/api/files/v1/properties', { query: { schema: 'theorem-files/1', path } })).json?.properties ?? {}
      return p.extracted_text ? p : undefined
    }, { timeout: 5 * 60_000, every: 5000, what: 'OCR text' }).catch(() => undefined)
    t.expect('it gains OCR text', Boolean(props))
    const text = typeof props?.extracted_text === 'string' ? props.extracted_text : JSON.stringify(props?.extracted_text ?? '')
    const word = (text.match(/[A-Za-z]{6,}/) ?? [])[0]
    const hits = word ? (await t.files.search(word)).json?.hits ?? [] : []
    t.expect('a search for its text finds the object', hits.some((h) => h.path === path), `${word}: ${hits.length} hits`)
  }, MODEL)

  // API

  define('NP-API-01', 'in plain words the agent appends bullets to today\'s note and links Alpha, leaving a receipt', async (t) => {
    const alpha = await t.note(`Project Alpha ${MARK}`, `# Project Alpha ${MARK}\n`)
    const today = await t.api('POST', '/api/files/v1/periodic', { data: { schema: 'theorem-files/1', period: 'day', date: new Date().toISOString().slice(0, 10) } })
    t.expect("today's note exists", today.ok && Boolean(today.json?.documentId), today.text.slice(0, 120))
    const found = await ask(t, `Look through my notes for the one called "Project Alpha ${MARK}" and tell me what its first block says.`)
    const looked = found.steps.join('\n')
    t.expect('a plain-words ask runs a Files search or a block read found by code-mode search', /search|block|read|files/i.test(looked) && found.steps.some((s) => /program:/.test(s)), looked.slice(0, 300))
    const out = await ask(t, `Add these bullets to today's note and link Project Alpha ${MARK}: ship the draft, call Rosa, review the budget ${MARK}.`)
    const md = await t.markdownOf(today.json.documentId)
    t.expect('the note has the bullets', /ship the draft/i.test(md) && /call Rosa/i.test(md) && md.includes(`review the budget ${MARK}`), md.slice(-240))
    t.expect('and the link to Alpha', md.includes(`[[Project Alpha ${MARK}`), md.slice(-240))
    const used = out.steps.join('\n')
    t.expect('its calls include a Files search or a block read found through code mode', /files|search|block|read/i.test(used) && out.steps.some((s) => /program:/.test(s)), used.slice(0, 300))
    t.expect('the run left a receipt', Boolean(out.run?.runId) && out.run?.outcome !== 'failed', JSON.stringify(out.run ?? {}).slice(0, 160))
    const back = (await t.files.backlinks(alpha.path)).json?.links ?? []
    t.expect("Alpha's backlinks list today's note", back.length > 0, JSON.stringify(back).slice(0, 120))
    void sleep; void MOD
  }, MODEL)
}
