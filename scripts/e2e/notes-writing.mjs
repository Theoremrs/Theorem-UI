// Notes writing workspace evidence (design amendment 1.2): the owner's
// reference prototype and the signed-in app, at one viewport, light and dark.
//
//   node scripts/e2e/notes-writing.mjs [before|after]
//
// The reference renders from docs/plans/notes-redesign/reference.html with a
// REFERENCE label drawn on each image, so no capture of it reads as app UI.
// The app captures open the page named in NOTE (a page in the test account)
// and the library, and carry an APP label with the source revision.
import { execSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { finish, log, open } from './lib.mjs'

const stage = process.argv[2] ?? 'after'
const OUT = resolve('docs/plans/evidence/notes-writing')
const NOTE = process.env.NOTE_TITLE ?? 'Leverage points in practice'
const VIEWPORT = { width: 1440, height: 900 }
const revision = execSync('git rev-parse --short HEAD').toString().trim()
mkdirSync(join(OUT, 'refs'), { recursive: true })

const label = (page, text) =>
  page.evaluate((text) => {
    const tag = document.createElement('div')
    tag.textContent = text
    Object.assign(tag.style, {
      position: 'fixed',
      left: '50%',
      bottom: '10px',
      transform: 'translateX(-50%)',
      zIndex: '2147483647',
      padding: '4px 10px',
      borderRadius: '6px',
      font: '600 12px/1.4 -apple-system, system-ui, sans-serif',
      letterSpacing: '0.04em',
      color: '#fff',
      background: '#b4232c',
      pointerEvents: 'none',
    })
    tag.dataset.evidenceLabel = ''
    document.body.append(tag)
  }, text)

const unlabel = (page) =>
  page.evaluate(() =>
    document
      .querySelectorAll('[data-evidence-label]')
      .forEach((n) => n.remove()),
  )

async function references() {
  const browser = await chromium.launch({ channel: 'chromium' })
  const page = await browser.newPage({ viewport: VIEWPORT })
  const url = pathToFileURL(
    resolve('docs/plans/notes-redesign/reference.html'),
  ).href
  await page.goto(url)
  const shot = async (name) => {
    await label(page, `REFERENCE · reference.html · ${name}`)
    await page.screenshot({ path: join(OUT, 'refs', `${name}.png`) })
    await unlabel(page)
  }
  await shot('writing')
  await page.click('#mode-library')
  await shot('library')
  await page.click('#mode-writing')
  await page.click('[data-block="intro"] p', { button: 'right' })
  await shot('context-actions')
  await page.keyboard.press('Escape')
  await page.click('#theme')
  await shot('writing-dark')
  await browser.close()
}

async function app() {
  const session = await open('/notes')
  const { page } = session
  await page.setViewportSize(VIEWPORT)
  const shot = async (name) => {
    await page.waitForTimeout(800)
    await label(page, `APP · ${stage} · ${revision} · ${name}`)
    await page.screenshot({ path: join(OUT, `${stage}-${name}.png`) })
    await unlabel(page)
  }
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto(page.url().replace(/\/notes.*$/, '/notes'))
    await page
      .getByRole('navigation', { name: 'Notes' })
      .getByText(NOTE, { exact: true })
      .first()
      .click({ timeout: 90_000 })
    await page
      .locator('.codex-editor:visible')
      .first()
      .waitFor({ timeout: 90_000 })
    await shot(`writing-${scheme}`)
    await page
      .getByRole('navigation', { name: 'Objects' })
      .getByRole('button', { name: 'All objects' })
      .click()
    await shot(`library-${scheme}`)
  }
  await finish(session)
}

await references()
log('references captured in', join(OUT, 'refs'))
await app()
log('app captured in', OUT)
