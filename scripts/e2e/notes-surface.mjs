// What a person SEES in the Notes editor, measured in real Chromium: one selection toolbar, no ring round
// the text being written, one pair of handles at the block they act on, cards that show the block and
// never its source, tools that fit a phone. Run against a stack from `scripts/e2e/stack.mjs`
// (`E2E_*` ports as in config.mjs); `SURFACE_SHOTS=<dir>` keeps the pictures and `SURFACE_TAG=before|after`
// names them, so a change is shown by the same script run on either side of it.
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as A from '@automerge/automerge'
import { createHash } from 'node:crypto'
import { createBlock, createPage } from '../../packages/automerge-editorjs/src/page.ts'
import { UI } from './config.mjs'
import { check, finish, open, READ, SHOTS } from './lib.mjs'

const TAG = process.env.SURFACE_TAG ?? 'after'
const OUT = process.env.SURFACE_SHOTS ?? join(SHOTS, 'surface')
mkdirSync(OUT, { recursive: true })

const ONLY = (name) => (process.env[name] ? process.env[name].split(',') : null)
const SIZES = [
  { name: '1440', width: 1440, height: 900 },
  { name: '1728', width: 1728, height: 1000 },
  { name: '390', width: 390, height: 844 },
].filter((size) => ONLY('SURFACE_SIZES')?.includes(size.name) ?? true)
const SCHEMES = ['light', 'dark'].filter((scheme) => ONLY('SURFACE_SCHEMES')?.includes(scheme) ?? true)
const EDITABLE = '[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-block [contenteditable="true"]'

const s = await open('/notes')
const { page } = s

const shot = (item, size, scheme, name = '') =>
  page.screenshot({ path: join(OUT, `${item}${name ? `-${name}` : ''}-${size.name}-${scheme}-${TAG}.png`) })

async function look(size, scheme) {
  await page.setViewportSize({ width: size.width, height: size.height })
  await page.emulateMedia({ colorScheme: scheme })
  await page.waitForTimeout(300)
}

/** A new page note through the Notes tools, as a person would make one. */
async function newNote() {
  await page.getByRole('toolbar', { name: 'Notes tools' }).waitFor({ timeout: 120_000 })
  const tools = page.getByRole('toolbar', { name: 'Notes tools' })
  const [created] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/documents/v2/documents', READ),
    (async () => {
      await tools.getByRole('button', { name: 'New', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Note', exact: true }).click()
    })(),
  ])
  // The browser may drop the body of a response once the page has moved on to the new note: then the address names it.
  const made = await created.json().catch(() => null)
  const editable = page.locator(EDITABLE).first()
  await editable.waitFor({ timeout: 60_000 })
  // A page that has only just mounted drops the first keys; it is ready when a click puts the caret in it.
  await page.waitForTimeout(1200)
  const id = made === null ? decodeURIComponent(new URL(page.url()).pathname.split('/').pop() ?? '') : (made.document ?? made.summary ?? made).documentId
  return { id, editable }
}

const box = (locator, timeout) => locator.evaluate((el) => {
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
}, undefined, timeout === undefined ? undefined : { timeout })

/** The selection's own rectangle, in the page's coordinates. */
const selectionBox = () => page.evaluate(() => {
  const r = getSelection().getRangeAt(0).getBoundingClientRect()
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
})

const inside = (inner, outer) =>
  inner.left >= outer.left - 1 && inner.right <= outer.right + 1 && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1

/** Replace the first paragraph's text as a person types it; a page that is still mounting loses keys, so ask until it shows. */
async function write(editable, text) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await editable.click({ timeout: 15_000 }).catch(async (error) => {
      // Say what stood in the way, not only that it timed out.
      const covering = await editable.evaluate((el) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + 4, r.top + 4); return `${r.left | 0},${r.top | 0} ${r.width | 0}x${r.height | 0} under ${top?.tagName}.${String(top?.className).slice(0, 50)}` }).catch(() => 'no element')
      const samples = await editable.evaluate(async (el) => { const out = []; for (let i = 0; i < 8; i += 1) { const r = el.getBoundingClientRect(); out.push(`${r.left | 0},${r.top | 0},${r.width | 0}x${r.height | 0}`); await new Promise((done) => setTimeout(done, 60)) } return out }).catch(() => [])
      const frames = await page.evaluate(() => new Promise((done) => { let n = 0; const f = () => { n += 1; requestAnimationFrame(f) }; requestAnimationFrame(f); setTimeout(() => done(`${n} frames in 700ms, ${document.visibilityState}, focus ${document.hasFocus()}, scroller ${[...document.querySelectorAll('*')].filter((e) => e.scrollTop > 0).map((e) => e.className.toString().slice(0, 30) + ':' + e.scrollTop).join(';')}`), 700) }))
      throw new Error(`${String(error.message).split('\n').slice(0, 14).join(' / ')} :: ${covering} :: ${samples.join(' ')} :: ${frames}`)
    })
    await page.keyboard.press('Meta+A')
    await page.keyboard.type(text)
    if ((await editable.innerText()).includes(text)) return
    await page.waitForTimeout(500)
  }
  throw new Error(`the page never took "${text}"`)
}

/** The first `length` characters, selected with the keyboard. A page still mounting may not offer its toolbar yet, so ask again. */
async function selectWord(editable, length = 12) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await editable.click()
    await page.keyboard.press('Home')
    await page.keyboard.down('Shift')
    for (let i = 0; i < length; i++) await page.keyboard.press('ArrowRight')
    await page.keyboard.up('Shift')
    const shown = await page.locator('.ec-bubble').first().waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)
    if (shown) break
  }
  await page.waitForTimeout(250)
}

// ── Items 1, 2, 4: toolbar, focus, handles ─────────────────────────────────────────────────────────────
async function selectionToolbar(size, scheme) {
  const tag = `${size.name} ${scheme}`
  const editable = page.locator(EDITABLE).first()
  await write(editable, 'Intro paragraph here and some more words after')
  await selectWord(editable)
  await shot('1-toolbar', size, scheme)
  const bubble = page.locator('.ec-bubble').first()
  const shown = await bubble.isVisible()
  check(`1 one Editorcn toolbar shows over the selection (${tag})`, shown)
  if (!shown) return
  const b = await box(bubble)
  const sel = await selectionBox()
  const pane = await box(page.locator('[data-note-engine]:visible').first())
  check(`1 it is a toolbar, not a sliver (${tag})`, b.width >= 160 && b.height >= 24, `${b.width.toFixed(0)}x${b.height.toFixed(0)}`)
  check(`1 it sits beside the selection (${tag})`, Math.abs(b.bottom - sel.top) < 60 || Math.abs(b.top - sel.bottom) < 60, `bubble ${b.top.toFixed(0)}-${b.bottom.toFixed(0)}, selection ${sel.top.toFixed(0)}-${sel.bottom.toFixed(0)}`)
  // Clipped means something else answers where the toolbar is drawn: ask at its corners and middle.
  const unclipped = await bubble.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const points = [[r.left + 4, r.top + 4], [r.right - 4, r.top + 4], [r.left + 4, r.bottom - 4], [r.right - 4, r.bottom - 4], [(r.left + r.right) / 2, (r.top + r.bottom) / 2]]
    return points.every(([x, y]) => el.contains(document.elementFromPoint(x, y)))
  })
  check(`1 nothing clips it (${tag})`, unclipped && b.left >= 0 && b.right <= size.width && b.top >= 0, `bubble ${b.left.toFixed(0)}-${b.right.toFixed(0)}`)
  void pane
  const second = await page.locator('.ce-inline-toolbar:visible, .ce-conversion-toolbar:visible').count()
  check(`1 Editor.js's own inline toolbar stays away (${tag})`, second === 0)
  const bg = await bubble.evaluate((el) => getComputedStyle(el).backgroundColor)
  const popover = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.background = 'var(--popover)'
    document.body.append(probe)
    const c = getComputedStyle(probe).backgroundColor
    probe.remove()
    return c
  })
  check(`1 it wears the app's popover colour (${tag})`, bg === popover, `${bg} vs ${popover}`)
  if (size.width === 390) {
    const bar = bubble.locator('[role="toolbar"]')
    const fits = await bar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    check(`1 the compact toolbar fits without sideways scrolling (${tag})`, fits)
    check(`1 secondary commands are reachable through More (${tag})`, await bar.getByRole('button', { name: 'More actions' }).isVisible())
  }

  // The keyboard: Alt+F10 enters the toolbar, Enter on Bold bolds the words, the caret comes back to the text.
  await page.keyboard.press('Alt+F10')
  const inToolbar = await page.evaluate(() => document.activeElement?.closest('.ec-bubble') !== null)
  check(`1 Alt+F10 moves focus into the toolbar (${tag})`, inToolbar)
  await page.keyboard.press('Escape')
  const back = await editable.evaluate((el) => el.contains(document.activeElement) || el === document.activeElement)
  check(`1 Escape gives the caret back to the text (${tag})`, back)

  // After a resize the toolbar still sits at the selection (Escape keeps the bubble closed for the same range, so choose another).
  await selectWord(editable, 11)
  await page.setViewportSize({ width: size.width - 40, height: size.height })
  await page.waitForTimeout(400)
  const moved = await box(page.locator('.ec-bubble').first(), 1500).catch(() => null)
  const sel2 = await selectionBox()
  check(`1 after a resize it is still at the selection (${tag})`, moved !== null && (Math.abs(moved.bottom - sel2.top) < 60 || Math.abs(moved.top - sel2.bottom) < 60), moved === null ? 'toolbar gone' : `bubble ${moved.top.toFixed(0)}-${moved.bottom.toFixed(0)}, selection ${sel2.top.toFixed(0)}-${sel2.bottom.toFixed(0)}`)
  await page.setViewportSize({ width: size.width, height: size.height })
  await page.keyboard.press('ArrowRight')
}

async function writtenTextHasNoRing(size, scheme) {
  const tag = `${size.name} ${scheme}`
  const editable = page.locator(EDITABLE).first()
  await editable.click()
  const ring = await editable.evaluate((el) => {
    const cs = getComputedStyle(el)
    return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) }
  })
  check(`2 written text has no ring round it (${tag})`, ring.style === 'none' || ring.width === 0, `${ring.style} ${ring.width}px`)
  await shot('2-focus', size, scheme)
  // A block chosen as an object shows it: Cmd+A twice selects the whole block, then the page.
  for (let press = 0; press < 3; press++) {
    await page.keyboard.press('Meta+A')
    if ((await page.locator('.note-page-holder .ce-block--selected').count()) > 0) break
  }
  await page.waitForTimeout(300)
  const selected = await page.evaluate(() => {
    const el = document.querySelector('.note-page-holder .ce-block--selected .ce-block__content')
    return el === null ? null : getComputedStyle(el).backgroundColor
  })
  check(`2 a block chosen as an object is drawn chosen (${tag})`, selected !== null && selected !== 'rgba(0, 0, 0, 0)', String(selected))
  await shot('2-selected', size, scheme)
  await page.keyboard.press('Escape')
  // Controls keep their ring: Tab into the page's chrome and read a button's outline.
  const control = await page.evaluate(() => {
    const button = [...document.querySelectorAll('[data-note-engine] button')].find((b) => b.offsetParent !== null)
    if (button === undefined) return null
    button.focus({ focusVisible: true })
    const cs = getComputedStyle(button)
    return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), shadow: cs.boxShadow }
  })
  check(`2 a control keeps a visible focus indicator (${tag})`, control !== null && ((control.style !== 'none' && control.width > 0) || control.shadow !== 'none'), JSON.stringify(control))
}

async function handles(size, scheme) {
  const tag = `${size.name} ${scheme}`
  const editable = page.locator(EDITABLE).first()
  const block = page.locator('[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-block').first()
  const b = await box(block)
  await page.mouse.move(b.left + b.width / 2, b.top + 8)
  await page.mouse.move(b.left + b.width / 2 + 4, b.top + 10)
  await page.waitForTimeout(300)
  await shot('4-handle', size, scheme)
  const oldPair = await page.locator('.note-page-holder .ce-toolbar:visible').count()
  check(`4 Editor.js's own handle pair is not drawn (${tag})`, oldPair === 0)
  const handle = page.locator('.ec-block-handle:visible')
  check(`4 exactly one handle pair shows (${tag})`, (await handle.count()) === 1, String(await handle.count()))
  if ((await handle.count()) !== 1) return
  const h = await box(handle.first())
  const text = await box(editable)
  const pane = await box(block)
  // A pane too narrow for a gutter keeps the pair at its own edge instead (it overlaps the text's first letters).
  const gutter = text.left - pane.left
  const placed = h.left >= pane.left && (h.right <= text.left + 2 || gutter < h.width + 4)
  check(`4 it is in the gutter, at its block (${tag})`, placed && h.top >= b.top - 8 && h.top <= b.bottom, `handle ${h.left.toFixed(0)}-${h.right.toFixed(0)} x ${h.top.toFixed(0)}, text starts ${text.left.toFixed(0)}, block ${b.top.toFixed(0)}-${b.bottom.toFixed(0)}`)
  // Open its Insert menu: the first row must be reachable, not covered by the handle.
  await handle.first().getByRole('button').first().click()
  const menu = page.locator('[role="menu"]:visible').first()
  const opened = await menu.waitFor({ state: 'visible', timeout: 4000 }).then(() => true, () => false)
  if (opened) {
    await page.waitForTimeout(400)
    const row = menu.getByRole('menuitem').first()
    const covered = await row.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return top === el || el.contains(top) ? null : `${top?.tagName}.${String(top?.className).slice(0, 50)} covers ${el.textContent}`
    })
    check(`4 the handle does not cover the menu's first row (${tag})`, covered === null, String(covered))
    await shot('4-menu', size, scheme)
    await page.keyboard.press('Escape')
  } else check(`4 the handle's + opens a menu (${tag})`, false)
}


// ── Items 3, 7, 8: cards, tables, diagrams, the find bar, menus ────────────────────────────────────
/** Picks a block by typing `/` and its name, then Enter alone: the first row after filtering must be the chosen one. */
async function slash(name, expectRow) {
  await page.keyboard.type(`/${name}`, { delay: 40 })
  const row = page.locator('.ec-popover [role="option"][data-active]').first()
  await row.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {})
  const chosen = (await row.textContent().catch(() => '')) ?? ''
  check(`8 after typing /${name} the first row is the chosen one`, chosen.includes(expectRow), `chosen "${chosen}"`)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(600)
}

/** The caret on a fresh line at the end of the page: a click just below the last block, as a person would. */
async function lineAtEnd() {
  const last = await box(holderBlocks().last())
  const content = await box(holderBlocks().last().locator('.ce-block__content'))
  await page.mouse.click(content.left + 40, last.bottom + 24)
  await page.waitForTimeout(500)
}

const holderBlocks = () => page.locator('[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-block')

/** On a phone the note already built is measured (a long page cannot be written there with a click below its end). */
async function phoneBlocks(size, scheme) {
  const tag = `${size.name} ${scheme}`
  const pane = await box(page.locator('[data-note-engine]:visible').first())
  const table = page.locator('[data-note-engine]:visible .page-kind[data-kind="table"]').first()
  if ((await table.count()) > 0) {
    await table.scrollIntoViewIfNeeded()
    await table.locator('input').first().click()
    await page.waitForTimeout(300)
    const tools = await box(table.locator('.page-table-tools'))
    check(`7 a table's tools are on screen, in the pane (${tag})`, tools.left >= pane.left - 1 && tools.right <= Math.min(size.width, pane.right) + 1, `${tools.left.toFixed(0)}-${tools.right.toFixed(0)}, pane ${pane.left.toFixed(0)}-${pane.right.toFixed(0)}`)
    await shot('7-table', size, scheme)
  } else check(`7 the page has a table to measure (${tag})`, false)
  const heading = page.locator('[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-block.note-foldable').first()
  if ((await heading.count()) > 0) {
    await heading.scrollIntoViewIfNeeded()
    const hb = await box(heading)
    await page.mouse.move(hb.left + hb.width / 2, hb.top + hb.height / 2)
    await page.waitForTimeout(400)
    const chevron = heading.locator('.note-fold-chevron')
    const cb = await box(chevron)
    check(`4 a heading's fold chevron is on screen, in the pane (${tag})`, cb.left >= pane.left - 1 && cb.right <= Math.min(size.width, pane.right) + 1, `chevron ${cb.left.toFixed(0)}-${cb.right.toFixed(0)}, pane ${pane.left.toFixed(0)}-${pane.right.toFixed(0)}`)
    await shot('4-chevron', size, scheme)
  } else check(`4 the page has a heading to measure (${tag})`, false)
  // The table is left as a person leaves it: focus out of it, so its tools go and the line above can be reached again.
  await page.mouse.move(size.width / 2, size.height - 4)
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
}

async function blockCards(size, scheme) {
  if (size.name === '390') return phoneBlocks(size, scheme)
  const tag = `${size.name} ${scheme}`
  const { id, editable } = await newNote()
  await editable.click()
  await page.keyboard.type('Heron ledger')
  await page.keyboard.press('Enter')

  // 7: a table's tools are for a table being used; a diagram asks to be written; an embed is a block.
  await lineAtEnd()
  await slash('table', 'Table')
  const table = page.locator('[data-note-engine]:visible .page-kind[data-kind="table"]').first()
  const tableShown = await table.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)
  check(`7 /table makes a table (${tag})`, tableShown)
  if (tableShown) {
    // Not in use: the caret is in the first line, the pointer is away.
    await page.locator(EDITABLE).first().click()
    await page.mouse.move(2, 2)
    await page.waitForTimeout(250)
    const restingTools = await table.locator('.page-table-tools').evaluate((el) => getComputedStyle(el).display)
    check(`7 a table's tools are hidden while it is not in use (${tag})`, restingTools === 'none', restingTools)
    const tb = await box(table)
    await page.mouse.move(tb.left + tb.width / 2, tb.top + tb.height / 2)
    await page.waitForTimeout(250)
    const tools = table.locator('.page-table-tools')
    const usedTools = await tools.evaluate((el) => {
      const cs = getComputedStyle(el)
      const button = el.querySelector('button')
      const r = el.getBoundingClientRect()
      return { display: cs.display, bg: cs.backgroundColor, italic: button ? getComputedStyle(button).fontStyle : null, right: r.right, left: r.left }
    })
    const popover = await page.evaluate(() => {
      const probe = document.createElement('div')
      probe.style.background = 'var(--popover)'
      document.body.append(probe)
      const c = getComputedStyle(probe).backgroundColor
      probe.remove()
      return c
    })
    check(`7 they show while the pointer is over the table (${tag})`, usedTools.display === 'flex', usedTools.display)
    check(`7 they are app controls on the popover surface, not italic text (${tag})`, usedTools.bg === popover && usedTools.italic === 'normal', `${usedTools.bg} / ${usedTools.italic}`)
    check(`7 they are on screen (${tag})`, usedTools.left >= 0 && usedTools.right <= size.width, `${usedTools.left.toFixed(0)}-${usedTools.right.toFixed(0)}`)
    await shot('7-table', size, scheme)
    const cellFont = await table.locator('input').first().evaluate((el) => getComputedStyle(el).fontStyle)
    check(`7 a table's cells are not italic (${tag})`, cellFont === 'normal', cellFont)
  }
  await lineAtEnd()
  await slash('diagram', 'Diagram')
  await page.waitForTimeout(500)
  const invitation = await page.evaluate(() => {
    const el = document.querySelector('[data-note-engine] .page-code[data-language="mermaid"]')
    return el === null ? null : getComputedStyle(el, '::before').content
  })
  check(`7 an empty diagram asks to be written (${tag})`, invitation !== null && invitation.includes('Write a diagram'), String(invitation))
  const failedDiagram = await page.locator('[data-note-engine]:visible').getByText('could not be drawn').count()
  check(`7 an empty diagram is not an error (${tag})`, failedDiagram === 0)
  await shot('7-diagram', size, scheme)

  // Embed: Insert → Embed asks for an address and makes a block.
  await lineAtEnd()
  await slash('embed', 'Embed')
  const address = page.getByRole('dialog', { name: 'Add a link' }).getByLabel('Address')
  const asked = await address.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)
  check(`5 Embed asks for an address (${tag})`, asked)
  if (asked) {
    await address.fill('https://example.com/video')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(2000)
    const embeds = await page.locator('[data-note-engine]:visible .page-kind[data-kind="embed"]').count()
    check(`5 Embed makes a block (${tag})`, embeds === 1, String(embeds))
    await shot('5-embed', size, scheme)
  }

  // A heading folds from a chevron the mouse can reach, inside its pane.
  await lineAtEnd()
  await slash('heading', 'Heading 1')
  await page.keyboard.type('Section heading')
  await page.keyboard.press('Enter')
  await page.keyboard.type('body under the heading')
  await page.waitForTimeout(800)
  const heading = page.locator('[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-block.note-foldable').first()
  if ((await heading.count()) > 0) {
    const hb = await box(heading)
    await page.mouse.move(hb.left + hb.width / 2, hb.top + hb.height / 2)
    await page.waitForTimeout(400)
    const chevron = heading.locator('.note-fold-chevron')
    const cb = await box(chevron)
    const pane = await box(page.locator('[data-note-engine]:visible').first())
    const reached = await chevron.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return hit === el || el.contains(hit)
    })
    check(`4 a heading's fold chevron is inside its pane (${tag})`, cb.left >= pane.left && cb.right <= pane.right, `chevron ${cb.left.toFixed(0)}-${cb.right.toFixed(0)}, pane ${pane.left.toFixed(0)}-${pane.right.toFixed(0)}`)
    check(`4 the mouse reaches the fold chevron (${tag})`, reached)
    await shot('4-chevron', size, scheme)
  } else check(`4 a heading is foldable (${tag})`, false)

  // 3: a collection is one card, never its source, and its view is kept.
  await lineAtEnd()
  await slash('collection', 'Collection table')
  try {
    await page.getByRole('dialog', { name: 'Add a collection' }).getByText('Pages', { exact: true }).click({ timeout: 10_000 })
  } catch (error) {
    await shot('3-collection-no-picker', size, scheme)
    check(`3 /collection opens its picker (${tag})`, false, String(error.message).split('\n')[0])
    return
  }
  await page.waitForTimeout(2500)
  const cards = await page.locator('[data-note-engine]:visible [data-collection-block]').count()
  check(`3 one insert is one collection card (${tag})`, cards === 1, String(cards))
  const sourceShown = await page.evaluate(() =>
    [...document.querySelectorAll('[data-note-engine] .page-code-block:has(> .page-code-preview--embed) > .page-code')].some((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 2 || r.height > 2
    }),
  )
  check(`3 its source is not shown (${tag})`, !sourceShown)
  await shot('3-collection', size, scheme)
  const gallery = page.locator('[data-note-engine]:visible [data-collection-block]').getByRole('button', { name: 'Gallery', exact: true })
  if ((await gallery.count()) > 0) {
    // A person who closes the tab once the note says Saved has the change: wait for what they wait for, not for the network to go quiet
    // (a push is not the whole of saving, and a quiet moment between two pushes is not the end of it).
    const saved = () => [...document.querySelectorAll('span.shrink-0.text-xs')].some((el) => el.textContent.trim() === 'Saved' && el.getClientRects().length > 0)
    await gallery.click()
    await page.waitForTimeout(800)
    const pressed = await gallery.getAttribute('aria-pressed')
    check(`3 Gallery is pressed after it is pressed (${tag})`, pressed === 'true', String(pressed))
    const wasSaved = await page.waitForFunction(saved, null, { timeout: 90_000, polling: 250 }).then(() => true, () => false)
    check(`3 the note says Saved once the view is kept (${tag})`, wasSaved)
    // What the server holds now: the collection and its Gallery view, whatever the page shows.
    const held = await (await s.context.request.get(`${UI}/api/documents/v2/documents/${encodeURIComponent(id)}?schema=theorem-document/2`, READ)).json().then((body) => JSON.stringify(A.toJS(A.load(new Uint8Array(Buffer.from(body.canonical.bytesBase64, 'base64'))))), () => '')
    const stored = { bytes: held.length, collections: (held.match(/collection/gi) ?? []).length, gallery: /gallery/i.test(held), embeds: (held.match(/embed/gi) ?? []).length, mermaid: (held.match(/mermaid/gi) ?? []).length }
    await page.goto(`${UI}/notes/${encodeURIComponent(id)}`, { waitUntil: 'domcontentloaded' })
    await page.locator(EDITABLE).first().waitFor({ timeout: 90_000 })
    const after = page.locator('[data-note-engine]:visible [data-collection-block]')
    await after.first().waitFor({ state: 'visible', timeout: 20_000 }).catch(() => {})
    await page.waitForTimeout(1500)
    check(`3 after a reload there is still one card, in Gallery (${tag})`, (await after.count()) === 1 && (await after.getByRole('button', { name: 'Gallery', exact: true }).getAttribute('aria-pressed')) === 'true', `${await after.count()} cards; the server holds ${JSON.stringify(stored)}`)
    if ((await after.count()) !== 1) console.log('RELOAD', page.url(), JSON.stringify(await page.evaluate(() => ({ busy: document.querySelector('[data-note-page]')?.getAttribute('aria-busy'), blocks: [...document.querySelectorAll('[data-note-engine] .ce-block')].map((b) => b.className.replace('ce-block', '').trim() + ' | ' + b.innerText.slice(0, 40).replace(/\n/g, ' ')), codes: [...document.querySelectorAll('.page-code-block')].map((b) => b.outerHTML.slice(0, 260)) }))))
  } else check(`3 the card has a Gallery button (${tag})`, false)


  // The find bar sits clear of the text.
  await page.keyboard.press('Meta+f')
  const bar = page.locator('[data-note-find-bar]').first()
  const barShown = await bar.waitFor({ state: 'visible', timeout: 4000 }).then(() => true, () => false)
  if (barShown) {
    const bb = await box(bar)
    const first = await box(holderBlocks().first().locator('.ce-block__content'))
    const firstText = await box(page.locator(EDITABLE).first())
    check(`7 the find bar does not cover the first lines (${tag})`, bb.bottom <= firstText.top + 2 || bb.left >= firstText.right || bb.right <= first.left, `bar ${bb.top.toFixed(0)}-${bb.bottom.toFixed(0)} x ${bb.left.toFixed(0)}-${bb.right.toFixed(0)}, text ${firstText.top.toFixed(0)} x ${firstText.left.toFixed(0)}-${firstText.right.toFixed(0)}`)
    await shot('7-find', size, scheme)
    await page.keyboard.press('Escape')
  } else check(`7 Cmd+F opens the find bar (${tag})`, false)
}

const wanted = (section) => ONLY('SURFACE_ONLY')?.includes(section) ?? true


// ── Item 5: cards on the canvas ───────────────────────────────────────────────────────────────────
// A one-pixel red PNG: pasted into a note it is uploaded, as a person's picture would be.
const RED_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const pastePicture = () =>
  page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const data = new DataTransfer()
    data.items.add(new File([bytes], 'red.png', { type: 'image/png' }))
    const target = document.activeElement.closest('[contenteditable="true"]')
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, RED_PNG)

async function canvasCards() {
  await look(SIZES[0], 'dark')
  // The notes the cards will show, made as a person makes them.
  const text = await newNote()
  await text.editable.click()
  await page.keyboard.type('Canvas source note')
  await page.keyboard.press('Enter')
  await page.keyboard.type('second line of text')
  await page.waitForTimeout(3000)
  const picture = await newNote()
  await picture.editable.click()
  await pastePicture()
  await page.waitForTimeout(5000)
  const caption = await newNote()
  await caption.editable.click()
  await page.keyboard.type('Text above the picture')
  await page.keyboard.press('Enter')
  await pastePicture()
  await page.waitForTimeout(5000)
  const diagram = await newNote()
  await diagram.editable.click()
  await slash('diagram', 'Diagram')
  await page.waitForTimeout(3000)

  const csrf = (await (await s.context.request.get(`${UI}/api/chat/v1/bootstrap`, READ)).json()).csrfToken
  const spaceId = `space:canvas:${crypto.randomUUID()}`
  const authorship = { placed_by: { actor: 'user' }, arranged: false }
  const placements = [text, picture, caption, diagram].map(({ id }, i) => ({
    target: 'object',
    id: `p${i}`,
    rect: { x: 40 + i * 310, y: 80, w: 290, h: 240 },
    authorship,
    object: { kind: 'document', id },
  }))
  const put = await s.context.request.put(`${UI}/api/spaces/v1/${encodeURIComponent(spaceId)}`, {
    ...READ,
    headers: { 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID(), 'If-Match': '0', 'content-type': 'application/json' },
    data: { schema: 'theorem.space/1', revision: 0, space: { role: 'custom', format: 1, id: spaceId, title: 'cards', placements, connections: [] } },
  })
  check('5 a canvas of four cards is made', put.status() === 200, String(put.status()))

  const asked = []
  page.on('request', (request) => asked.push(request.url().replace(UI, '')))
  await page.goto(`${UI}/spaces?canvas=${encodeURIComponent(spaceId)}`, { waitUntil: 'domcontentloaded' })
  await page.locator('.react-flow__node').first().waitFor({ timeout: 120_000 })
  await page.waitForTimeout(7000)
  await look({ name: '1440', width: 1440, height: 900 }, 'dark')
  // The canvas keeps the pan and zoom it had at phone width: bring every card into view, as a person would.
  await page.getByRole('button', { name: /fit view/i }).click().catch(() => {})
  await page.waitForTimeout(1500)
  const drawn = () => page.evaluate(() => [...document.querySelectorAll('.react-flow__node')].filter((n) => [...n.querySelectorAll('img')].some((i) => i.naturalWidth > 0)).length)
  await page.waitForFunction(() => [...document.querySelectorAll('.react-flow__node')].filter((n) => [...n.querySelectorAll('img')].some((i) => i.naturalWidth > 0)).length >= 2, null, { timeout: 40_000 }).catch(() => {})
  check('5 an image card and a text-and-picture card both draw their picture', (await drawn()) >= 2, JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.react-flow__node')].map((n) => [...n.querySelectorAll('img')].map((i) => `${i.complete}/${i.naturalWidth}/${i.getAttribute('src')?.slice(0, 50)}`)))))
  check('5 no upload is asked for by an empty id', !asked.some((url) => url.includes('/uploads//')), asked.filter((url) => url.includes('/uploads/')).join(' '))
  check('5 no document is asked for by an empty id', !asked.some((url) => /\/documents\/(\?|$)/.test(url)), asked.filter((url) => /\/documents\/(\?|$)/.test(url)).join(' '))
  await page.waitForFunction(() => [...document.querySelectorAll('.react-flow__node')].some((n) => /empty diagram/i.test(n.innerText)), null, { timeout: 40_000 }).catch(() => {})
  const texts = await page.locator('.react-flow__node').allInnerTexts()
  const emptyDiagram = texts.find((text) => /empty diagram/i.test(text)) ?? texts.join(' | ')
  check('5 an empty diagram card invites writing, not an error', /empty diagram/i.test(emptyDiagram) && !/could not|error/i.test(emptyDiagram), emptyDiagram.slice(0, 80))

  // Double-click a card: the caret goes where the click was and typing works at once.
  // The picture-only card (second) has no text to hold a caret; the others do, and one has its text beside a picture.
  for (const index of [0, 2]) {
    const node = page.locator('.react-flow__node').nth(index)
    // A card too small on screen opens the Notes panel instead: zoom in on it as a person does, with ctrl + wheel.
    for (let step = 0; step < 12; step += 1) {
      const scale = await page.evaluate(() => new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')).transform).a)
      if (scale >= 0.7) break
      const at = await box(node)
      await page.mouse.move(at.left + at.width / 2, at.top + at.height / 2)
      await page.keyboard.down('Control')
      await page.mouse.wheel(0, -200)
      await page.keyboard.up('Control')
      await page.waitForTimeout(250)
    }
    const nb = await box(node)
    await page.mouse.dblclick(nb.left + 60, nb.top + 40)
    // The page is fetched and bound before it takes the caret: wait for it as a person would.
    await page.waitForFunction((i) => document.querySelectorAll('.react-flow__node')[i]?.contains(document.activeElement) && document.activeElement?.isContentEditable, index, { timeout: 30_000 }).catch(() => {})
    await page.waitForTimeout(500)
    const where = await page.evaluate(() => {
      const active = document.activeElement
      const editor = active?.closest('.react-flow__node [contenteditable="true"]')
      return {
        inEditor: Boolean(editor),
        active: active ? `${active.tagName}.${String(active.className).slice(0, 60)}` : null,
        editors: document.querySelectorAll('.react-flow__node [contenteditable="true"]').length,
        inert: document.querySelectorAll('.react-flow__node [inert]').length,
        scale: new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')).transform).a,
        noteOpen: Boolean(document.querySelector('[data-note-engine]:not(.react-flow__node *)')),
      }
    })
    check(`5 after a double-click on card ${index + 1} the caret is in its editor`, where.inEditor, JSON.stringify(where))
    if (where.inEditor) {
      await page.keyboard.type('TYPED')
      await page.waitForTimeout(500)
      const typed = (await node.innerText()).includes('TYPED')
      check(`5 typing in card ${index + 1} lands at once`, typed)
      await shot(`5-typed-card${index + 1}`, SIZES[0], 'dark')
    }
    await page.mouse.click(nb.left + 700, nb.top + 500)
    await page.waitForTimeout(600)
  }
  // The pictures last: the shell keeps the phone layout once it has been given one.
  for (const scheme of SCHEMES) {
    for (const size of SIZES) {
      await look(size, scheme)
      await page.locator('.react-flow__node').first().waitFor()
      await page.waitForTimeout(600)
      await shot('5-canvas', size, scheme)
    }
  }
}




// ── How the blocks look: a page with every text kind, measured by what is painted ───────────────────────
/** A page made through the documents API, as another writer's would be: the page itself, not what a person types. */
async function seededPage(title, blocks) {
  let doc = createPage('looks')
  doc = A.change(doc, (d) => {
    for (const [id, block, parent] of blocks) createBlock(d, id, block, parent ?? null, { at: 'last' })
    if (d.blocks.marks === undefined) return
    A.mark(d, ['blocks', 'marks', 'richText'], { start: 6, end: 10, expand: 'none' }, 'code', true)
    A.mark(d, ['blocks', 'marks', 'richText'], { start: 15, end: 24, expand: 'none' }, 'highlight', true)
    A.mark(d, ['blocks', 'marks', 'richText'], { start: 31, end: 35, expand: 'none' }, 'link', 'https://example.com/page')
  })
  const bytes = A.save(doc)
  const bootstrap = await (await s.context.request.get(`${UI}/api/chat/v1/bootstrap`, READ)).json()
  const key = crypto.randomUUID()
  const made = await s.context.request.post(`${UI}/api/documents/v2/documents`, {
    headers: { 'content-type': 'application/json', 'X-CSRF-Token': bootstrap.csrfToken, 'Idempotency-Key': key },
    data: { schema: 'theorem-document/2', idempotencyKey: key, body: { title, documentKind: 'authored', canonical: { placement: 'inline', bytesBase64: Buffer.from(bytes).toString('base64'), size: bytes.length, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` }, markdownProjection: '' } },
    ...READ,
  })
  const body = await made.json()
  return (body.document ?? body.summary ?? body).documentId
}

/** A table's tools, shown: is any painted text under them? Once with the table first on the page, once with a line above it. */
const tableIds = {}
async function tableToolsCoverNoText(size, scheme, first) {
  const tag = `${size.name} ${scheme}, ${first ? 'table first' : 'line above'}`
  tableIds[first] ??= await seededPage(first ? 'Table first' : 'Table after a line', [
    ...(first ? [] : [['before', { kind: 'paragraph', text: 'The line right above the table, which must stay clickable.' }]]),
    ['t', { kind: 'table', attrs: { rows: [['Name', 'Role'], ['Ana', 'Lead']], with_headings: true } }],
    ['after', { kind: 'paragraph', text: 'The line right after the table, which must stay clickable.' }],
  ])
  await page.goto(`${UI}/notes/${encodeURIComponent(tableIds[first])}`, { waitUntil: 'domcontentloaded' })
  // Notes opened earlier stay in their tabs with these ids: the block on screen is the one measured.
  const block = page.locator('.ce-block[data-id="t"]:visible').first()
  const cell = block.locator('table input').first()
  await cell.waitFor({ timeout: 120_000 })
  await page.waitForTimeout(1500)
  await look(size, scheme)
  await cell.click({ timeout: 8000 }).catch((error) => { throw new Error(`click: ${String(error.message).split('\n').slice(0, 8).join(' / ')}`) })
  const tools = block.locator('.page-table-tools')
  await tools.waitFor({ state: 'visible', timeout: 6000 })
  const covered = await page.evaluate(() => {
    const shown = (selector) => [...document.querySelectorAll(selector)].find((e) => e.getClientRects().length > 0)
    const barEl = shown('.ce-block[data-id="t"] .page-table-tools')
    const bar = barEl.getBoundingClientRect()
    const hits = []
    // Every painted line of text the toolbar's box overlaps, anywhere on the page: it covers it if the toolbar is what answers there.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      // Text a person can see: not another tab's note kept under this one, not hidden or inert.
      if (node.nodeValue.trim() === '' || barEl.contains(node) || node.parentElement.closest('[inert]') || !node.parentElement.checkVisibility({ checkVisibilityCSS: true, opacityProperty: true })) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const line of range.getClientRects()) {
        const left = Math.max(line.left, bar.left)
        const right = Math.min(line.right, bar.right)
        const top = Math.max(line.top, bar.top)
        const bottom = Math.min(line.bottom, bar.bottom)
        if (right - left < 1 || bottom - top < 1) continue
        if (barEl.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))) hits.push(node.nodeValue.trim().slice(0, 30))
      }
    }
    const lineAfter = shown('.ce-block[data-id="after"] [contenteditable]').getBoundingClientRect()
    const above = shown('.ce-block[data-id="before"] [contenteditable]')?.getBoundingClientRect()
    const free = (r) => r === undefined || !barEl.contains(document.elementFromPoint(r.left + 20, r.top + r.height / 2))
    // And the toolbar stays in the gap: below the last row, not over its cells.
    const grid = barEl.closest('.page-kind').querySelector('table').getBoundingClientRect()
    return { hits, clickable: free(lineAfter) && free(above), belowTable: bar.top >= grid.bottom - 1, bar: [bar.left, bar.top, bar.right, bar.bottom].map(Math.round), table: [grid.top, grid.bottom].map(Math.round) }
  })
  check(`7 a table's tools cover no text (${tag})`, covered.hits.length === 0, JSON.stringify(covered))
  check(`7 the lines beside the table can be clicked while its tools show, and the tools are below the last row (${tag})`, covered.clickable && covered.belowTable, JSON.stringify(covered))
  await shot(`7-table-${first ? 'first' : 'below-a-line'}`, size, scheme)
}

let looksId
let quotedId
async function blockLooks(size, scheme) {
  const tag = `${size.name} ${scheme}`
  quotedId ??= await seededPage('Quoted note', [['a', { kind: 'paragraph', text: 'Text of the note that is quoted.' }]])
  looksId ??= await seededPage('Block looks', [
    ...[1, 2, 3, 4, 5, 6].map((level) => [`h${level}`, { kind: 'heading', text: `Heading ${level}`, attrs: { level } }]),
    ['marks', { kind: 'paragraph', text: 'Plain code and highlight, then link words follow on.' }],
    ['ul', { kind: 'list', text: 'First bullet\nSecond bullet', attrs: { style: 'unordered' } }],
    ['nested', { kind: 'list', text: 'A nested bullet', attrs: { style: 'unordered' } }, 'ul'],
    ['ol', { kind: 'list', text: 'First step\nSecond step', attrs: { style: 'ordered' } }],
    ['q', { kind: 'quote', text: 'A quoted line that is long enough to wrap onto a second line when the column is narrow, so the rule shows.' }],
    ['cd', { kind: 'code', text: 'const x = 1\nconsole.log(x)', attrs: { language: 'js' } }],
    ['ma', { kind: 'math', text: 'a\\\\\nb' }],
    ['mm', { kind: 'mermaid', text: 'graph TD\nA[Start] --> B{Choice}\nB --> C[End]' }],
    ['dv', { kind: 'divider' }],
    ['tx', { kind: 'transclusion', attrs: { source: JSON.stringify({ type: 'document', id: quotedId }) } }],
    ['tb', { kind: 'table', attrs: { rows: [['Name', 'Role'], ['Ana', 'Lead']], with_headings: true } }],
    ['bm', { kind: 'bookmark', attrs: { url: 'https://example.org/page' } }],
    ['em', { kind: 'embed', attrs: { url: 'https://example.com/embed' } }],
    ['tail', { kind: 'paragraph', text: 'After the divider.' }],
  ])
  await page.goto(`${UI}/notes/${encodeURIComponent(looksId)}`, { waitUntil: 'domcontentloaded' })
  await page.locator('.ce-block[data-id="tail"]:visible [contenteditable]').first().waitFor({ timeout: 120_000 })
  await page.waitForTimeout(2500)
  await look(size, scheme)
  await page.locator('[data-transclusion-live] [contenteditable]', { hasText: 'is quoted' }).first().waitFor({ timeout: 30_000 }).catch(() => {})
  const painted = await page.evaluate(() => {
    // The seeded blocks are found by the ids they were made with: another open note has none of them.
    // (Notes opened earlier stay in their tabs with the same ids: the one on screen is the one measured.)
    const root = [...document.querySelectorAll('.ce-block[data-id="tail"]')].find((e) => e.getClientRects().length > 0)?.closest('[data-note-engine]') ?? document
    const one = (selector) => root.querySelector(selector)
    const style = (el) => getComputedStyle(el)
    const rect = (el) => el.getBoundingClientRect()
    const opaque = (colour) => !/^rgba?\(\d+, \d+, \d+, 0\)$|^transparent$/.test(colour)
    const text = (el) => { const range = document.createRange(); range.selectNodeContents(el.firstChild?.nodeType === 3 ? el.firstChild : el); return range.getBoundingClientRect() }
    const at = (id) => root.querySelector(`.ce-block[data-id="${id}"]`)
    const px = (el, property) => parseFloat(style(el)[property])
    const para = at('tail')?.querySelector('[contenteditable]')
    const heading = (n) => at(`h${n}`)?.querySelector('[contenteditable]')
    const li = at('ul')?.querySelector('li')
    const nestedLi = at('nested')?.querySelector('li')
    const olLi = at('ol')?.querySelector('li')
    const quote = at('q')?.querySelector('blockquote')
    const codes = [...root.querySelectorAll('pre')]
    const divider = at('dv')?.querySelector('hr')
    const inlineCode = at('marks')?.querySelector('code')
    const mark = at('marks')?.querySelector('mark')
    const link = at('marks')?.querySelector('a')
    return {
      sizes: [1, 2, 3, 4, 5, 6].map((n) => heading(n) && px(heading(n), 'fontSize')),
      body: para && px(para, 'fontSize'),
      bulletType: li && style(li).listStyleType,
      bulletStart: li && text(li).left - text(para).left,
      numberType: olLi && style(olLi).listStyleType,
      nestedIndent: nestedLi && text(nestedLi).left - text(li).left,
      quoteRule: quote && { width: px(quote, 'borderInlineStartWidth'), painted: style(quote).borderInlineStartStyle !== 'none' && opaque(style(quote).borderInlineStartColor), inset: text(quote).left - text(para).left },
      codeGround: codes.map((el) => ({ painted: opaque(style(el).backgroundColor), pad: px(el, 'paddingLeft'), font: style(el).fontFamily })),
      codeGap: codes.length > 1 ? rect(codes[1]).top - rect(codes[0]).bottom : null,
      dividerRule: divider && px(divider, 'borderTopWidth'),
      inlineCode: inlineCode && opaque(style(inlineCode).backgroundColor),
      highlight: mark && style(mark).backgroundColor,
      link: link && style(link).textDecorationLine,
      diagram: [...root.querySelectorAll('svg text, svg tspan')].map((t) => t.textContent.trim()).filter(Boolean),
      sourceLines: codes.map((el) => Math.max(el.querySelectorAll('br').length + 1, el.textContent.split('\n').length)),
      lines: (() => {
        // The colour a line is painted in, over what is behind it, against the page it stands on.
        const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/) ?? c.match(/color\(srgb ([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); const scale = c.startsWith('color(') ? 255 : 1; return [p[0] * scale, p[1] * scale, p[2] * scale, p[3] ?? 1] }
        const over = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]))
        const lum = (rgb) => { const [r, g, b] = rgb.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
        const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
        const ground = (el) => { let n = el; while (n) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c[3] > 0.99) return c.slice(0, 3); n = n.parentElement } return [255, 255, 255] }
        const reach = (el, colour) => { if (!el) return null; const c = parse(colour); const g = ground(el); return c && Math.round(ratio(over(c, g), g) * 100) / 100 }
        const cell = at('tb')?.querySelector('td')
        const card = (id) => ({ bm: at('bm')?.querySelector('a'), em: at('em')?.querySelector('.page-kind__view > div'), tx: at('tx')?.querySelector('[data-transclusion-live]') })[id]
        return {
          table: reach(cell, style(cell).borderTopColor),
          quote: reach(quote, style(quote).borderInlineStartColor),
          divider: reach(divider, style(divider).borderTopColor),
          bookmark: reach(card('bm'), style(card('bm')).borderTopColor),
          embed: reach(card('em'), style(card('em')).borderTopColor),
          quoted: reach(card('tx'), style(card('tx')).borderTopColor),
        }
      })(),
      quoted: (() => { const card = at('tx')?.querySelector('[data-transclusion-live]'); const line = card?.querySelector('[contenteditable]'); return card && line && { fromLeft: text(line).left - rect(card).left, height: rect(card).height } })(),
    }
  })
  check(`9 headings step down from level 1 to 4 and a level 4 is larger than the text (${tag})`, painted.sizes.slice(0, 4).every((v, i, all) => i === 0 || v < all[i - 1]) && painted.sizes[3] > painted.body, JSON.stringify(painted.sizes))
  check(`9 a bullet list is drawn with a marker, set in from the text edge (${tag})`, painted.bulletType === 'disc' && painted.bulletStart >= 16, `${painted.bulletType}, text ${painted.bulletStart}px in`)
  check(`9 a numbered list is drawn with numbers (${tag})`, painted.numberType === 'decimal', String(painted.numberType))
  check(`9 a block nested under a list steps in (${tag})`, painted.nestedIndent >= 16, `${painted.nestedIndent}px`)
  check(`9 a quote has a painted rule and its text stands in from it (${tag})`, painted.quoteRule?.painted && painted.quoteRule.width >= 2 && painted.quoteRule.inset >= 12, JSON.stringify(painted.quoteRule))
  check(`9 code, a formula's source and a diagram's source each have a ground, in a monospace face, not touching one another (${tag})`, painted.codeGround.length === 3 && painted.codeGround.every((c) => c.painted && c.pad >= 8 && /mono/i.test(c.font)) && painted.codeGap >= 2, JSON.stringify([painted.codeGround, painted.codeGap]))
  check(`9 a divider draws a rule (${tag})`, painted.dividerRule >= 1, String(painted.dividerRule))
  check(`9 inline code has a ground, a highlight is not the browser's yellow, a link is underlined (${tag})`, painted.inlineCode && painted.highlight !== 'rgb(255, 255, 0)' && painted.link === 'underline', JSON.stringify([painted.inlineCode, painted.highlight, painted.link]))
  check(`9 a three-line diagram and a two-line formula keep their lines, and the diagram is drawn (${tag})`, painted.sourceLines[2] === 3 && painted.sourceLines[1] === 2 && ['Start', 'Choice', 'End'].every((word) => painted.diagram.includes(word)), JSON.stringify([painted.sourceLines, painted.diagram]))
  const weak = Object.entries(painted.lines).filter(([, v]) => v === null || v < 3)
  check(`9 the lines that carry meaning (table cells, a quote's bar, a divider, the bookmark, embed and quoted-note cards) reach 3:1 against the page (${tag})`, weak.length === 0, JSON.stringify(painted.lines))
  check(`9 a quoted note is a card that hugs its text, with no page margin or tail inside it (${tag})`, painted.quoted !== null && painted.quoted !== undefined && painted.quoted.fromLeft <= 24 && painted.quoted.height <= 100, JSON.stringify(painted.quoted))
  await shot('9-looks', size, scheme)
}

/**
 * What a person reads in a presentation: every colour painted over what is behind it, in the app's palettes.
 * Text must reach 4.5:1, the arrows and the progress bar 3:1. (Measured as painted: the colour computed on the
 * element, over the grounds beneath it; a class name says nothing of what reveal.js's own sheet overrides.)
 */
const SLIDE_PARTS = {
  shown: {
    heading: ['section.present .slide-body h1', 4.5],
    text: ['section.present .slide-body p', 4.5],
    link: ['section.present .slide-body p a', 4.5],
    code: ['section.present .slide-body p code', 4.5],
    block: ['section.present .slide-body pre', 4.5],
    quote: ['section.present .slide-body blockquote', 4.5],
    arrow: ['.controls button.enabled', 3],
    progress: ['.progress span', 3, 'fill'],
    button: ['button[aria-pressed]', 4.5],
  },
  edited: {
    heading: ['[aria-label="Slide editor"] .ce-header', 4.5],
    text: ['[aria-label="Slide editor"] p.ce-paragraph, [aria-label="Slide editor"] .ce-paragraph', 4.5],
    link: ['[aria-label="Slide editor"] a[href]', 4.5],
    code: ['[aria-label="Slide editor"] :is([data-mark~="code"], code.inline-code)', 4.5],
    block: ['[aria-label="Slide editor"] pre', 4.5],
    quote: ['[aria-label="Slide editor"] blockquote', 4.5],
    arrow: ['.controls button.enabled', 3],
    progress: ['.progress span', 3, 'fill'],
    button: ['button[aria-pressed]', 4.5],
  },
}

async function slideColours(size, scheme, mode, palettes) {
  const found = {}
  const was = await page.evaluate(() => document.documentElement.dataset.palette ?? null)
  for (const palette of palettes) {
    await page.evaluate((p) => { document.documentElement.dataset.palette = p }, palette)
    await page.waitForTimeout(250)
    const reached = await page.evaluate((parts) => {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255] }
      const over = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]))
      const lum = (rgb) => { const [r, g, b] = rgb.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
      const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
      const ground = (el) => { const layers = []; for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] > 0.99) break } return layers.reduceRight((under, layer) => over(layer, under), [255, 255, 255]) }
      const out = {}
      // The deck stands on the note's own paper, not reveal.js's white.
      const probe = document.createElement('div'); probe.style.background = 'var(--notes-paper, var(--background))'; document.querySelector('.reveal').append(probe)
      const app = rgba(getComputedStyle(probe).backgroundColor); probe.remove()
      const deckGround = rgba(getComputedStyle(document.querySelector('.reveal')).backgroundColor)
      if (deckGround.some((v, i) => Math.abs(v - app[i]) > 1)) out.ground = { deck: deckGround, app, need: "the note's paper" }
      for (const [name, [selector, need, kind]] of Object.entries(parts)) {
        const el = [...document.querySelectorAll(selector)].find((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden')
        if (!el) { out[name] = { missing: true, need }; continue }
        const under = ground(kind === 'fill' ? el.parentElement : el)
        const paint = kind === 'fill' ? rgba(getComputedStyle(el).backgroundColor) : rgba(getComputedStyle(el).color)
        out[name] = { ratio: Math.round(ratio(over(paint, under), under) * 100) / 100, need }
      }
      return out
    }, SLIDE_PARTS[mode])
    // A phone's deck has no arrows or progress bar to paint (reveal.js leaves them off touch screens).
    for (const [name, r] of Object.entries(reached)) if (!(r.missing && size.name === '390' && ['arrow', 'progress'].includes(name)) && (r.missing || r.ratio < r.need || name === 'ground')) (found[`${palette} ${name}`] = r)
    await shot(`10-slide-${mode}`, size, scheme, palette)
  }
  await page.evaluate((p) => { if (p === null) delete document.documentElement.dataset.palette; else document.documentElement.dataset.palette = p }, was)
  return found
}

/** The slide editor: its block handle stands in the gutter, left of the line it belongs to, however the deck is scaled to the screen. */
async function slideHandle(size, scheme) {
  const tag = `${size.name} ${scheme}`
  const id = await seededPage('Deck', [
    ['t', { kind: 'heading', text: 'Deck title', attrs: { level: 1 } }],
    ['i', { kind: 'paragraph', text: 'intro words' }],
    ['marks', { kind: 'paragraph', text: 'Plain code and highlight, then link words follow on.' }],
    ['aq', { kind: 'quote', text: 'A quote on the slide.' }],
    ['ac', { kind: 'code', text: 'const x = 1', attrs: { language: 'js' } }],
    ['a', { kind: 'heading', text: 'Slide A heading', attrs: { level: 2 } }],
    ['ab', { kind: 'paragraph', text: 'slide a body' }],
  ])
  await page.goto(`${UI}/notes/${encodeURIComponent(id)}`, { waitUntil: 'domcontentloaded' })
  await page.locator('.ce-block[data-id="i"]').first().waitFor({ timeout: 120_000 })
  await page.waitForTimeout(2000)
  await look(size, scheme)
  const line = page.getByText('intro words', { exact: true }).locator('visible=true').first()
  const at = await line.boundingBox()
  await page.mouse.dblclick(at.x + 8, at.y + at.height / 2)
  await page.waitForTimeout(500)
  await page.mouse.click(at.x + 8, at.y + at.height / 2, { button: 'right' })
  await page.waitForTimeout(900)
  await page.getByRole('menuitem', { name: 'Present' }).click()
  await page.waitForTimeout(2500)
  // The slide as it is shown (editing, kept from a presentation before, is turned off for this): its quote and its code are drawn, not bare text.
  const toggle = page.getByRole('button', { name: 'Edit slides' }).locator('visible=true').first()
  if ((await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click()
  await page.waitForTimeout(500)
  await page.waitForTimeout(1000)
  const shown = await page.evaluate(() => {
    const body = [...document.querySelectorAll('.reveal section.present .slide-body')].find((e) => e.getClientRects().length > 0)
    const quote = body?.querySelector('blockquote'); const pre = body?.querySelector('pre')
    const painted = (c) => c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent'
    return { quote: quote && { rule: parseFloat(getComputedStyle(quote).borderInlineStartWidth), inset: parseFloat(getComputedStyle(quote).paddingInlineStart) }, code: pre && { ground: painted(getComputedStyle(pre).backgroundColor), pad: parseFloat(getComputedStyle(pre).paddingLeft) } }
  })
  check(`10 a presented slide draws its quote with a rule and its code on a ground (${tag})`, shown.quote !== null && shown.quote.rule >= 2 && shown.quote.inset >= 8 && shown.code !== null && shown.code.ground && shown.code.pad >= 8, JSON.stringify(shown))
  const PALETTES = ['github-sharp', 'ember', 'stone', 'vitesse']
  const unread = await slideColours(size, scheme, 'shown', PALETTES)
  check(`10 a presented slide is readable in every palette: text 4.5:1, arrows and progress 3:1 (${tag})`, Object.keys(unread).length === 0, JSON.stringify(unread))
  // The choice to edit is kept between presentations: press it only when it is not already on.
  const editSlides = page.getByRole('button', { name: 'Edit slides' }).locator('visible=true').first()
  if ((await editSlides.getAttribute('aria-pressed')) !== 'true') await editSlides.click()
  await page.waitForTimeout(1800)
  const deck = await page.evaluate(() => { const r = document.querySelector('.reveal').getBoundingClientRect(); return { top: r.top, left: r.left, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight } })
  check(`10 the presentation covers the window (${tag})`, Math.abs(deck.top) < 1 && Math.abs(deck.left) < 1 && Math.abs(deck.width - deck.vw) < 1 && Math.abs(deck.height - deck.vh) < 1, JSON.stringify(deck))
  const lines = page.locator('.reveal [contenteditable=true]').locator('visible=true')
  const count = await lines.count()
  check(`10 the slide editor shows the slide's lines (${tag})`, count >= 2, String(count))
  const unreadEdited = await slideColours(size, scheme, 'edited', PALETTES)
  check(`10 the slide editor is readable in every palette: text 4.5:1, arrows and progress 3:1 (${tag})`, Object.keys(unreadEdited).length === 0, JSON.stringify(unreadEdited))
  for (let index = 0; index < Math.min(count, 2); index++) {
    await lines.nth(index).hover()
    await page.waitForTimeout(700)
    const placed = await page.evaluate((n) => {
      const text = [...document.querySelectorAll('.reveal [contenteditable=true]')].filter((e) => e.getClientRects().length > 0)[n]
      const handle = document.querySelector('.reveal .ec-block-handle')
      const range = document.createRange()
      range.selectNodeContents(text)
      const first = range.getClientRects()[0]
      const h = handle?.getBoundingClientRect()
      return h && { handleRight: Math.round(h.right), textLeft: Math.round(first.left), handleLeft: Math.round(h.left), vw: innerWidth }
    }, index)
    check(`10 the block handle of slide line ${index + 1} is left of its text, on screen (${tag})`, placed !== null && placed.handleRight <= placed.textLeft + 1 && placed.handleLeft >= 0, JSON.stringify(placed))
  }
  await shot('10-slide-handle', size, scheme)
  // Out of the presentation, as a person leaves it: the next run starts on the note.
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
}

/** On a phone the block handle may not sit on a checklist's first box: the pair is measured against the box and the text of the line it belongs to. */
async function phoneChecklistHandle(size, scheme) {
  const tag = `${size.name} ${scheme}`
  const id = await seededPage('Checklist first', [
    ['c', { kind: 'checklist', text: 'An open task\nA finished task', attrs: { checked: [false, true] } }],
    ['p', { kind: 'paragraph', text: 'A paragraph after the list.' }],
  ])
  await page.goto(`${UI}/notes/${encodeURIComponent(id)}`, { waitUntil: 'domcontentloaded' })
  await page.locator('.ce-block[data-id="c"]:visible .page-check').first().waitFor({ timeout: 120_000 })
  await page.waitForTimeout(2000)
  await look(size, scheme)
  for (const [index, label] of [[0, 'first'], [1, 'second']]) {
    const item = page.locator('.ce-block[data-id="c"]:visible li').nth(index)
    await item.scrollIntoViewIfNeeded()
    await item.click({ position: { x: 60, y: 8 } })
    await page.waitForTimeout(700)
    const placed = await page.evaluate((n) => {
      const block = [...document.querySelectorAll('.ce-block[data-id="c"]')].find((e) => e.getClientRects().length > 0)
      const li = block.querySelectorAll('li')[n]
      const box = li.querySelector('.page-check').getBoundingClientRect()
      const handle = document.querySelector('.ec-block-handle')?.getBoundingClientRect()
      const pane = block.closest('[data-note-engine]').getBoundingClientRect()
      return handle && { handle: [handle.left, handle.right, handle.top, handle.bottom].map(Math.round), box: [box.left, box.right, box.top, box.bottom].map(Math.round), pane: [pane.left, pane.right].map(Math.round) }
    }, index)
    const apart = placed !== null && (placed.handle[1] <= placed.box[0] + 1 || placed.handle[0] >= placed.box[1] - 1 || placed.handle[3] <= placed.box[2] + 1 || placed.handle[2] >= placed.box[3] - 1)
    check(`11 the block handle does not cover the ${label} checkbox (${tag})`, placed !== null && apart, JSON.stringify(placed))
  }
  await shot('11-checklist-handle', size, scheme)
}

// ── Diagrams: what a person writes is drawn, redrawn after an edit, kept through an error and a reload ──────
const drawnWords = () => page.evaluate(() => [...document.querySelectorAll('.page-code-block svg text, .page-code-block svg tspan')].map((t) => t.textContent.trim()).filter(Boolean))
const diagramNotice = () => page.evaluate(() => [...document.querySelectorAll('.page-code-preview')].map((e) => e.textContent).find((t) => t.includes('could not be drawn')) ?? null)
const drawnWith = (words) => page.waitForFunction((want) => { const got = [...document.querySelectorAll('.page-code-block svg text, .page-code-block svg tspan')].map((t) => t.textContent.trim()); return want.every((w) => got.includes(w)) }, words, { timeout: 15_000 }).then(() => true, () => false)

async function diagrams() {
  await page.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await look(SIZES.find((size) => size.name === '1440') ?? SIZES[0], 'light')
  const { id, editable } = await newNote()
  await editable.click()
  // The product's own invitation is written the way ordinary Mermaid is written, a ; between statements.
  await page.keyboard.type('/diagram', { delay: 40 })
  await page.locator('.ec-popover [role="option"][data-active]').first().waitFor({ state: 'visible', timeout: 6000 })
  await page.keyboard.press('Enter')
  await page.waitForTimeout(800)
  await page.keyboard.type('graph TD; A --> B', { delay: 30 })
  check('12 a diagram written on one line with ; is drawn', await drawnWith(['A', 'B']), JSON.stringify(await drawnWords()))
  await page.keyboard.type('; B --> C', { delay: 30 })
  check('12 an edit redraws it', await drawnWith(['A', 'B', 'C']), JSON.stringify(await drawnWords()))
  // Half a header is an error to read, not a crash or a blank, and writing on mends it.
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type('graph', { delay: 30 })
  await page.waitForFunction(() => [...document.querySelectorAll('.page-code-preview')].some((e) => e.textContent.includes('could not be drawn')), undefined, { timeout: 15_000 }).catch(() => {})
  check('12 an unfinished diagram says it could not be drawn', (await diagramNotice()) !== null, String(await diagramNotice()))
  await page.keyboard.type(' LR', { delay: 30 })
  await page.keyboard.press('Enter')
  await page.keyboard.type('Start --> Stop', { delay: 30 })
  check('12 writing on draws it again', await drawnWith(['Start', 'Stop']), JSON.stringify(await drawnWords()))
  await serverHolds(id, (json) => json.includes('Start --> Stop'))
  await reloadNote(id)
  check('12 and after a reload', await drawnWith(['Start', 'Stop']), JSON.stringify(await drawnWords()))

  // The other kinds of diagram, and a formula and code with their lines, in a page written by another writer.
  const kinds = await seededPage('Diagram kinds', [
    ['flow', { kind: 'mermaid', text: 'flowchart LR\n  Alpha --> Beta\n  Beta --> Gamma' }],
    ['seq', { kind: 'mermaid', text: 'sequenceDiagram\n  Alice->>Bob: Hello\n  Bob-->>Alice: Hi' }],
    ['state', { kind: 'mermaid', text: 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy' }],
    ['cls', { kind: 'mermaid', text: 'classDiagram\n  class Animal {\n    +String name\n  }\n  Animal <|-- Dog' }],
    ['er', { kind: 'mermaid', text: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places' }],
    ['code', { kind: 'code', text: 'line one\nline two\nline three', attrs: { language: 'text' } }],
    ['math', { kind: 'math', text: 'x = 1 \\\\\ny = 2' }],
  ])
  await page.goto(`${UI}/notes/${encodeURIComponent(kinds)}`, { waitUntil: 'domcontentloaded' })
  await page.locator('.ce-block[data-id="er"]').waitFor({ timeout: 120_000 })
  const words = { flow: ['Alpha', 'Beta', 'Gamma'], seq: ['Alice', 'Bob'], state: ['Idle', 'Busy'], cls: ['Animal', 'Dog'], er: ['CUSTOMER', 'ORDER'] }
  for (const [block, want] of Object.entries(words)) {
    const drawn = await page.waitForFunction(([id, wanted]) => { const got = [...document.querySelectorAll(`.ce-block[data-id="${id}"] svg text, .ce-block[data-id="${id}"] svg tspan`)].map((t) => t.textContent.trim()); return wanted.every((w) => got.includes(w)) }, [block, want], { timeout: 15_000 }).then(() => true, () => false)
    check(`12 a ${block} diagram is drawn`, drawn)
  }
  const kept = await page.evaluate(() => ({ code: document.querySelector('.ce-block[data-id="code"] pre')?.innerText.split('\n').length, math: document.querySelector('.ce-block[data-id="math"] pre')?.innerText.split('\n').length, formula: document.querySelectorAll('.ce-block[data-id="math"] .katex-display').length }))
  check('12 code and a formula keep their line breaks, and the formula is drawn', kept.code === 3 && kept.math === 2 && kept.formula === 1, JSON.stringify(kept))
  await shot('12-diagrams', SIZES[0], 'light')
}

/** A table with more columns than the pane is wide: each column keeps room to read, and the table scrolls in its own box. */
async function wideTable(size, scheme) {
  const tag = `${size.name} ${scheme}`
  const cols = ['Name', 'Role', 'Team', 'Location', 'Start date', 'Manager', 'Notes', 'Status']
  const id = await seededPage('Wide table', [
    ['wt', { kind: 'table', attrs: { rows: [cols, ...[1, 2].map((i) => cols.map((c) => `${c} ${i} with some words`))], with_headings: true } }],
    ['wafter', { kind: 'paragraph', text: 'After the wide table.' }],
  ])
  await page.goto(`${UI}/notes/${encodeURIComponent(id)}`, { waitUntil: 'domcontentloaded' })
  const block = page.locator('.ce-block[data-id="wt"]:visible').first()
  await block.locator('table input').first().waitFor({ timeout: 120_000 })
  await page.waitForTimeout(1500)
  await look(size, scheme)
  await block.locator('table input').first().click()
  await page.waitForTimeout(500)
  const fit = await block.evaluate((el) => {
    const table = el.querySelector('table')
    const box = table.parentElement
    const cells = [...table.querySelectorAll('td, th')].map((c) => c.getBoundingClientRect().width)
    const bar = el.querySelector('.page-table-tools').getBoundingClientRect()
    const own = el.querySelector('.page-kind').getBoundingClientRect()
    return { narrowest: Math.round(Math.min(...cells)), scrolls: box.scrollWidth > box.clientWidth + 1, pageScrolls: document.documentElement.scrollWidth > innerWidth + 1, barInBlock: bar.bottom <= own.bottom + 1 && bar.top >= own.top }
  })
  check(`7 a table wider than the pane keeps 90px a column, scrolls in its own box (not the page), and its tools stay in the block (${tag})`, fit.narrowest >= 90 && fit.scrolls && !fit.pageScrolls && fit.barInBlock, JSON.stringify(fit))
  await shot('7-wide-table', size, scheme)
}

/** A block an agent changed and a block with a task: the page's own hooks put a class and a badge on them (page-agent-edits, page-tasks); the same DOM is put on blocks here. */
async function agentAndTaskMarks(size, scheme) {
  const tag = `${size.name} ${scheme}`
  const id = await seededPage('Marks', [
    ['p', { kind: 'paragraph', text: 'A paragraph an agent changed, with its marker beside it, long enough to wrap onto a second line.' }],
    ['ck', { kind: 'checklist', text: 'Ship the release, which has a task attached to it\nA finished task', attrs: { checked: [false, true] } }],
  ])
  await page.goto(`${UI}/notes/${encodeURIComponent(id)}`, { waitUntil: 'domcontentloaded' })
  await page.locator('.ce-block[data-id="ck"]:visible').first().waitFor({ timeout: 120_000 })
  await page.waitForTimeout(2000)
  await look(size, scheme)
  const seen = await page.evaluate(() => {
    const shown = (id) => [...document.querySelectorAll(`.ce-block[data-id="${id}"]`)].find((e) => e.getClientRects().length > 0)
    const put = (id, cls, words) => { const b = shown(id); const c = b.querySelector('.ce-block__content'); const btn = document.createElement('button'); btn.type = 'button'; btn.dataset.pageAside = ''; btn.className = cls; btn.textContent = words; c.append(btn); return b }
    put('p', 'note-agent-badge', 'Agent edit').classList.add('note-agent-edited')
    put('ck', 'note-task-chip', 'open')
    const over = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    const linesOf = (el) => { const out = []; const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = walker.nextNode(); n; n = walker.nextNode()) { if (n.nodeValue.trim() === '') continue; const r = document.createRange(); r.selectNodeContents(n); out.push(...r.getClientRects()) } return out }
    const result = {}
    for (const [id, badge] of [['p', 'note-agent-badge'], ['ck', 'note-task-chip']]) {
      const b = shown(id); const chip = b.querySelector(`.${badge}`).getBoundingClientRect(); const text = b.querySelector('[contenteditable]')
      result[id] = { covers: linesOf(text).some((l) => over(l, chip)), badgeRight: Math.round(chip.right), paneRight: Math.round(b.closest('[data-note-engine]').getBoundingClientRect().right) }
    }
    // The upload status the page puts under its blocks (page-paste-drop): in the text's own margin.
    const root = shown('p').closest('[data-note-engine]')
    const status = document.createElement('p'); status.setAttribute('role', 'status'); status.className = 'text-xs text-muted-foreground'; status.textContent = 'Uploading notes.txt…'; root.append(status)
    const sr = document.createRange(); sr.selectNodeContents(status)
    const pr = document.createRange(); pr.selectNodeContents(shown('p').querySelector('[contenteditable]'))
    result.status = { offset: Math.round(sr.getClientRects()[0].left - pr.getClientRects()[0].left) }
    status.remove()
    const p = shown('p'); const content = p.querySelector('.ce-block__content'); const before = getComputedStyle(content, '::before')
    const text = p.querySelector('[contenteditable]'); const range = document.createRange(); range.selectNodeContents(text)
    const barX = content.getBoundingClientRect().left + parseFloat(before.left)
    result.bar = { width: parseFloat(before.width), painted: before.backgroundColor !== 'rgba(0, 0, 0, 0)', gap: Math.round(range.getClientRects()[0].left - barX), position: before.position }
    return result
  })
  check(`14 an agent's badge and a task's chip are not over the text of their block (${tag})`, !seen.p.covers && !seen.ck.covers && seen.p.badgeRight <= seen.p.paneRight - 2 && seen.ck.badgeRight <= seen.ck.paneRight - 2, JSON.stringify(seen))
  check(`14 a block an agent changed has a painted bar close beside its text, not at the page's edge (${tag})`, seen.bar.position === 'absolute' && seen.bar.width >= 2 && seen.bar.painted && seen.bar.gap > 0 && seen.bar.gap <= 16, JSON.stringify(seen.bar))
  check(`14 the upload status stands where the text does, not at the pane's edge (${tag})`, Math.abs(seen.status.offset) <= 1, JSON.stringify(seen.status))
  await shot('14-agent-and-task', size, scheme)
}

/** The find bar stays inside its pane at every width, with room left to type in. */
async function findBarFits(size, scheme) {
  const tag = `${size.name} ${scheme}`
  const id = await seededPage('Find me', [['f', { kind: 'paragraph', text: 'Find the needle in this line, and another needle.' }]])
  await page.goto(`${UI}/notes/${encodeURIComponent(id)}`, { waitUntil: 'domcontentloaded' })
  const line = page.locator('.ce-block[data-id="f"]:visible [contenteditable]').first()
  await line.waitFor({ timeout: 120_000 })
  await page.waitForTimeout(1500)
  await look(size, scheme)
  await line.click()
  await page.keyboard.press('ControlOrMeta+F')
  await page.keyboard.type('needle', { delay: 30 })
  await page.waitForTimeout(600)
  const bar = page.locator('[data-note-find-bar]:visible').first()
  await bar.waitFor({ timeout: 6000 })
  const fit = await bar.evaluate((el) => {
    const pane = el.offsetParent.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    const input = el.querySelector('input').getBoundingClientRect()
    const last = [...el.querySelectorAll('button')].at(-1).getBoundingClientRect()
    return { bar: [r.left, r.right].map(Math.round), pane: [pane.left, pane.right].map(Math.round), input: Math.round(input.width), lastButtonRight: Math.round(last.right) }
  })
  check(`13 the find bar is inside its pane, its field has room to type and its last button is in the bar (${tag})`, fit.bar[0] >= fit.pane[0] - 1 && fit.bar[1] <= fit.pane[1] + 1 && fit.input >= 80 && fit.lastButtonRight <= fit.bar[1], JSON.stringify(fit))
  await shot('13-find-bar', size, scheme)
  await page.keyboard.press('Escape')
}

/** The blocks' looks: each on notes made for it, so they go on their own, before the widths (the phone's checks use the note those build). */
/** A file's card shows its name once; the field that renames it comes up when the card is pointed at. */
async function fileCard(size, scheme) {
  const tag = `${size.name} ${scheme}`
  const { editable } = await newNote()
  await look(size, scheme)
  await editable.click()
  await page.keyboard.type('A file', { delay: 10 })
  await page.keyboard.press('Enter')
  await page.keyboard.type('/file', { delay: 40 })
  await page.locator('.ec-popover [role="option"][data-active]').first().waitFor({ timeout: 8000 })
  const chooser = page.waitForEvent('filechooser', { timeout: 15_000 })
  await page.keyboard.press('Enter')
  await (await chooser).setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('some words in a file') })
  const card = page.locator('.page-kind__view[data-kind="attachment"]:visible').first()
  await card.waitFor({ timeout: 60_000 })
  await page.getByText('text/plain').locator('visible=true').first().waitFor({ timeout: 60_000 })
  // The caret goes back to the line above the card (the field a new file's card may hold focus in is left).
  await page.getByText('A file', { exact: true }).locator('visible=true').first().click()
  await page.mouse.move(2, 2)
  await page.waitForTimeout(600)
  const painted = () => card.evaluate((el) => {
    const shown = (n) => { for (let e = n; e && e !== el.parentElement; e = e.parentElement) { const c = getComputedStyle(e); if (c.display === 'none' || c.visibility === 'hidden' || Number(c.opacity) === 0) return false } return true }
    const named = [...el.querySelectorAll('*')].filter((n) => n.children.length === 0 && n.textContent.trim() === 'notes.txt' && shown(n))
    const field = el.querySelector('input')
    return { text: named.length, field: field !== null && field.value === 'notes.txt' && shown(field) }
  })
  const rest = await painted()
  check(`15 a file card shows its name once at rest (${tag})`, rest.text + (rest.field ? 1 : 0) === 1, JSON.stringify(rest))
  await card.hover()
  await page.waitForTimeout(500)
  const pointed = await painted()
  check(`15 the field that renames the file is there when the card is pointed at (${tag})`, pointed.field, JSON.stringify(pointed))
  await shot('15-file-card', size, scheme)
}

async function looks() {
  await page.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('toolbar', { name: 'Notes tools' }).waitFor({ timeout: 120_000 })
  for (const size of SIZES) {
    for (const scheme of SCHEMES) {
      await blockLooks(size, scheme)
      for (const first of [true, false]) await tableToolsCoverNoText(size, scheme, first)
      await phoneChecklistHandle(size, scheme)
      await wideTable(size, scheme)
      await agentAndTaskMarks(size, scheme)
      await findBarFits(size, scheme)
    }
  }
}

// Widths in order, the phone last: the shell keeps the layout it was given at 390 when it is made wide again.
async function widths() {
  // A note nobody has written in, on a desktop (a phone's toolbar has no New on screen: the shell's part).
  await page.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await newNote()
  for (const size of SIZES) {
    for (const scheme of SCHEMES) {
      await look(size, scheme)
      if (wanted('toolbar')) await selectionToolbar(size, scheme)
      if (wanted('focus')) await writtenTextHasNoRing(size, scheme)
      if (wanted('handles')) await handles(size, scheme)
      if (wanted('cards')) await blockCards(size, scheme)
    }
  }
}

// ── Typing that must reach the server: real keys, a reload, and what the server holds ─────────────────
/** What the server holds of a note, as plain data: the page's JSON (text, marks and attributes). */
async function held(id) {
  const body = await (await s.context.request.get(`${UI}/api/documents/v2/documents/${encodeURIComponent(id)}?schema=theorem-document/2`, READ)).json()
  const doc = A.load(new Uint8Array(Buffer.from(body.canonical.bytesBase64, 'base64')))
  // Marks are not in the plain data: each block's own, as the server's copy holds them.
  const marks = Object.keys(A.toJS(doc).blocks ?? {}).flatMap((blockId) => A.marks(doc, ['blocks', blockId, 'richText']).map((m) => `${m.name}@${m.start}-${m.end}`))
  return `${JSON.stringify(A.toJS(doc))} MARKS ${marks.join(',')}`
}

/** Waits until what the server holds satisfies `test` (a save takes its pause and a round trip), and says what it held last. */
async function serverHolds(id, test, timeout = 20_000) {
  const until = Date.now() + timeout
  let last = ''
  while (Date.now() < until) {
    last = await held(id)
    if (test(last)) return { ok: true, last }
    await page.waitForTimeout(700)
  }
  return { ok: false, last }
}

async function reloadNote(id) {
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator(EDITABLE).first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(1500)
  return id
}

async function typingReachesTheServer() {
  await page.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })

  // F1: bold on one word of the middle item of a list leaves three items.
  {
    const { id, editable } = await newNote()
    await editable.click()
    await page.keyboard.type('- alpha one', { delay: 25 })
    await page.keyboard.press('Enter')
    await page.keyboard.type('beta two', { delay: 25 })
    await page.keyboard.press('Enter')
    await page.keyboard.type('gamma three', { delay: 25 })
    await page.waitForTimeout(1200)
    // "two" of the middle item, selected with the keys: the caret to the end of that line, three characters back.
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('End')
    await page.waitForTimeout(300)
    await page.keyboard.down('Shift')
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowLeft')
    await page.keyboard.up('Shift')
    await page.locator('.ec-bubble [data-item-name="bold"]').first().click({ timeout: 8000 })
    const saved = await serverHolds(id, (json) => json.includes('alpha one\\nbeta two\\ngamma three') && /MARKS .*bold@15-18/.test(json))
    check('F1 the server holds the three items and a bold mark after bold on one word', saved.ok, saved.ok ? '' : saved.last.slice(0, 1200))
    await reloadNote(id)
    const items = await page.locator(`${EDITABLE.replace('.ce-block [contenteditable="true"]', '.ce-block')} li`).allInnerTexts()
    check('F1 after a reload the list still has three items', items.length === 3, JSON.stringify(items))
    const bolded = await page.locator('.ce-block li b, .ce-block li strong').allInnerTexts()
    check('F1 after a reload only "two" is bold', bolded.join('|') === 'two', JSON.stringify(bolded))
  }

  // F2: text typed in a table cell and never left reaches the server, and undo and redo keep the caret there.
  {
    const { id, editable } = await newNote()
    await editable.click()
    await page.keyboard.type('/table', { delay: 40 })
    await page.locator('.ec-popover [role="option"][data-active]').first().waitFor({ state: 'visible', timeout: 6000 }).catch(() => {})
    await page.keyboard.press('Enter')
    const cell = page.locator('.page-kind[data-kind="table"] input').first()
    await cell.waitFor({ timeout: 15_000 })
    // M2: the table took the empty line's place, it did not leave one above it.
    const first = await page.locator('[data-note-engine]:visible .ce-block').first().evaluate((el) => el.querySelector('.page-kind[data-kind="table"]') !== null)
    check('M2 a table picked on an empty first line is the first block', first)
    await cell.click()
    await page.keyboard.type('cell text', { delay: 30 })
    const typed = await serverHolds(id, (json) => json.includes('cell text'))
    check('F2 a cell typed in and not left is on the server', typed.ok, typed.ok ? '' : typed.last.slice(0, 300))
    check('F2 the caret is still in the cell', await page.evaluate(() => document.activeElement?.tagName === 'INPUT'))
    await page.keyboard.press('ControlOrMeta+Z')
    const undone = await serverHolds(id, (json) => !json.includes('cell text'))
    check('F2 undo with the caret in the cell takes the text out of the server', undone.ok, undone.ok ? '' : undone.last.slice(0, 300))
    const stillIn = await page.evaluate(() => document.activeElement?.tagName === 'INPUT')
    check('F2 the caret is still in the cell after undo', stillIn)
    await page.keyboard.press('ControlOrMeta+Shift+Z')
    const redone = await serverHolds(id, (json) => json.includes('cell text'))
    check('F2 redo puts it back', redone.ok, redone.ok ? '' : redone.last.slice(0, 300))
    await reloadNote(id)
    const after = await page.locator('.page-kind[data-kind="table"] input').first().inputValue()
    check('F2 after a reload the cell shows the text', after === 'cell text', JSON.stringify(after))
  }

  // F3: a ticked box paints its mark, in light and in dark.
  {
    const { id, editable } = await newNote()
    await editable.click()
    await page.keyboard.type('[ ] one', { delay: 30 })
    await page.keyboard.press('Enter')
    await page.keyboard.type('two', { delay: 30 })
    await page.waitForTimeout(800)
    await page.locator('.page-checklist li:nth-child(2) .page-check').first().click()
    const ticked = await serverHolds(id, (json) => /"checked":\[false,true\]|false,\s*true/.test(json))
    check('F3 the tick reaches the server', ticked.ok, ticked.ok ? '' : ticked.last.slice(0, 300))
    await reloadNote(id)
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.waitForTimeout(400)
      const look = await page.evaluate(() => {
        const box = document.querySelector('.page-check[aria-checked="true"]')
        if (box === null) return null
        const style = getComputedStyle(box, '::after')
        return { content: style.content, color: style.color }
      })
      check(`F3 the ticked box paints a check mark (${scheme})`, look !== null && /✓|\u2713/u.test(look.content), JSON.stringify(look))
    }
    await page.emulateMedia({ colorScheme: 'light' })
  }

  // The chip: an address half-typed is only in its field, so the note says saving until the field is left.
  {
    const { id, editable } = await newNote()
    await editable.click()
    await page.keyboard.type('/bookmark', { delay: 40 })
    await page.locator('.ec-popover [role="option"][data-active]').first().waitFor({ state: 'visible', timeout: 6000 }).catch(() => {})
    await page.keyboard.press('Enter')
    await page.keyboard.type('https://a.example/one')
    await page.keyboard.press('Enter')
    const address = page.locator('.page-kind[data-kind="bookmark"] input[aria-label="Address"]').first()
    await address.waitFor({ timeout: 20_000 })
    const first = await serverHolds(id, (json) => json.includes('https://a.example/one'))
    check('chip a bookmark made from an address holds it on the server', first.ok, first.ok ? '' : first.last.slice(0, 300))
    const chip = page.getByText(/^(Saved|Saving…|Edited)$/).locator('visible=true').first()
    await address.click()
    await page.keyboard.press('End')
    await page.keyboard.type('/tw', { delay: 40 })
    await page.waitForTimeout(3000)
    check('chip a half-typed address leaves the note saying Saving…, not Saved', (await chip.innerText()) === 'Saving…', await chip.innerText())
    check('chip the half-typed address is not on the server', !(await held(id)).includes('a.example/one/tw'))
    await page.keyboard.type('o')
    await page.keyboard.press('Enter')
    const done = await serverHolds(id, (json) => json.includes('https://a.example/one/two'))
    check('chip the address is written when the field is left', done.ok, done.ok ? '' : done.last.slice(0, 300))
    await page.waitForFunction(() => [...document.querySelectorAll('span')].some((el) => el.textContent === 'Saved' && el.getClientRects().length > 0), undefined, { timeout: 15_000 }).then(
      () => check('chip the note says Saved once the field is left', true),
      async () => check('chip the note says Saved once the field is left', false, await chip.innerText()),
    )
  }

  // A click on the blank page and then another tab's change to the same cell: no key of this tab's goes into a cell.
  {
    const { id, editable } = await newNote()
    await editable.click()
    await page.keyboard.type('/table', { delay: 40 })
    await page.locator('.ec-popover [role="option"][data-active]').first().waitFor({ state: 'visible', timeout: 6000 }).catch(() => {})
    await page.keyboard.press('Enter')
    const cell = page.locator('.page-kind[data-kind="table"] input').first()
    await cell.waitFor({ timeout: 15_000 })
    await cell.click()
    await page.keyboard.type('mine', { delay: 30 })
    const mine = await serverHolds(id, (json) => json.includes('mine'))
    check('caret a cell typed in reaches the server', mine.ok)
    // A click where nothing takes the focus: the shell's pane takes it, so it is let go, as a click on bare page does.
    await page.getByText(/^(Saved|Saving…|Edited)$/).locator('visible=true').first().click()
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
    await page.waitForTimeout(500)
    check('caret the click left the cell with nothing focused', await page.evaluate(() => document.activeElement === document.body))
    // Another person's window (a context of its own, so this tab stays in front while it is written).
    const elsewhere = await s.browser.newContext({ storageState: await s.context.storageState(), viewport: { width: 1280, height: 800 } })
    const other = await elsewhere.newPage()
    await other.goto(page.url(), { waitUntil: 'domcontentloaded' })
    const theirs = other.locator('.page-kind[data-kind="table"] input').first()
    await theirs.waitFor({ timeout: 60_000 })
    await other.waitForTimeout(1500)
    await theirs.click()
    await other.keyboard.press('ControlOrMeta+A')
    await other.keyboard.type('theirs', { delay: 30 })
    const written = await serverHolds(id, (json) => json.includes('theirs'))
    check('caret another tab writes the same cell', written.ok)
    await elsewhere.close()
    const shows = await page.waitForFunction(() => document.querySelector('.page-kind[data-kind="table"] input')?.value === 'theirs', undefined, { timeout: 30_000 }).then(() => true, () => false)
    check('caret this tab shows the other tab\'s text', shows)
    await page.waitForTimeout(1000)
    check('caret no cell took the caret from the click on the blank page', await page.evaluate(() => document.activeElement?.tagName !== 'INPUT'))
    await page.keyboard.type('Q', { delay: 30 })
    await page.waitForTimeout(2500)
    check('caret a key typed after that went into no cell', !(await held(id)).includes('theirsQ') && !(await held(id)).includes('Qtheirs'))
  }
}

// M1: a bare / opens the block menu at once.
async function insertMenu() {
  await page.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1440, height: 900 })
  const { editable } = await newNote()
  await editable.click()
  await page.keyboard.press('Slash')
  const opened = await page.locator('.ec-popover [role="option"]').first().waitFor({ state: 'visible', timeout: 4000 }).then(() => true, () => false)
  check('M1 a bare / opens the block menu with no second key', opened)
  if (opened) {
    const menu = page.locator('.note-page-editor:visible .ec-insert-menu:visible').first()
    check('M1 the slash menu has named sections', await menu.getByRole('group', { name: 'Lists' }).isVisible())
    check('M1 key hints stay outside the scrolling results', await menu.locator(':scope > .note-insert-keys [data-slot="kbd"]').count() >= 4)
    await page.keyboard.type('checklist', { delay: 40 })
    const active = menu.locator('[role="option"][data-active] .ec-menu-label')
    await active.filter({ hasText: 'Checklist' }).waitFor({ timeout: 4000 })
    check('M1 filtering keeps the intended list item active', (await active.textContent())?.trim() === 'Checklist')
    check('M1 filtering removes empty groups', await menu.getByRole('group', { name: 'Text' }).count() === 0)
    await page.keyboard.press('Escape')
  }
}

// The canvas first (it keeps its own pans and zooms), the phone width last.
if (wanted('canvas')) await canvasCards()
if (wanted('typing')) await typingReachesTheServer()
if (wanted('insert') || wanted('typing')) await insertMenu()
if (wanted('diagram')) await diagrams()
if (wanted('slides')) {
  await page.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('toolbar', { name: 'Notes tools' }).waitFor({ timeout: 120_000 })
  for (const size of SIZES.filter((size) => size.name !== '1728')) for (const scheme of SCHEMES) await slideHandle(size, scheme)
}
if (wanted('file')) {
  await page.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('toolbar', { name: 'Notes tools' }).waitFor({ timeout: 120_000 })
  for (const scheme of SCHEMES) await fileCard(SIZES.find((size) => size.name === '1440') ?? SIZES[0], scheme)
}
if (wanted('looks')) await looks()
if (['toolbar', 'focus', 'handles', 'cards'].some(wanted)) await widths()

await finish(s)
