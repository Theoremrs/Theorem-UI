// The story mode substitutes only the anonymous discovery read. It proves
// local editing and the bridge, never admission, model execution or storage.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
const story = process.argv.includes('--story')
const base = story
  ? 'http://127.0.0.1:3131'
  : (process.env.OBS_HOST ?? 'http://localhost:3122')
const path = story ? '/story/landing-publication' : '/p/join'
const out = process.env.OBS_SHOTS ?? '/tmp/obs-review'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chromium' })
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 568],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion: 'reduce',
    })
    const errors = [],
      posts = []
    if (story)
      await page.route('**/api/chat/v1/dictation/status', (r) =>
        r.fulfill({ json: { available: false } }),
      )
    page.setDefaultTimeout(18000)
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
    page.on('response', (r) => {
      if (r.status() >= 400)
        errors.push([r.status(), new URL(r.url()).pathname])
    })
    page.on('request', (r) => {
      if (r.method() === 'POST') posts.push(new URL(r.url()).pathname)
    })
    try {
      await page.goto(base + path + '#study=v1,7,300,30', {
        waitUntil: 'domcontentloaded',
        timeout: 120000,
      })
      const app = page.frameLocator(
        'section[aria-label$="interactive version"] iframe',
      )
      const value = app.locator('#estimate')
      await value.waitFor({ timeout: 90000 })
      await page.screenshot({ path: out + '/' + width + '-first.png' })
      assert.match(await value.innerText(), /409\/1024/)
      await app.locator('#reset-study').click()
      assert.match(await value.innerText(), /880\/1024/)
      await app.locator('#lower').click()
      assert.match(await value.innerText(), /289\/1024/)
      await app.locator('#undo').click()
      assert.match(await value.innerText(), /880\/1024/)
      await app.locator('#redo').click()
      assert.match(await value.innerText(), /289\/1024/)
      if (width === 1440) {
        await app.locator('#reseed').click()
        assert.match(await value.innerText(), /Seed 8.*100\/1024/)
        await app.locator('#lower').click()
        assert.match(await value.innerText(), /Seed 8.*tower lowered/)
        const inspector = app
          .locator('summary')
          .filter({ hasText: 'Light and calculation' })
        await inspector.click()
        await app.locator('#compare-revision').selectOption('2')
        await app.locator('#ask-revision').click()
        await inspector.click()
      } else await app.locator('#question').click()
      const field = page.locator('textarea[name="prompt"]').first()
      await page.waitForFunction(() =>
        document
          .querySelector('textarea[name="prompt"]')
          ?.value.includes('289/1024'),
      )
      assert.match(await field.inputValue(), /880\/1024/)
      await page.screenshot({ path: out + '/' + width + '.png' })
      await app.locator('#switch').click()
      await page
        .getByRole('button', { name: 'Parameters', exact: true })
        .click()
      const diameter = page.getByRole('spinbutton', { name: /Diameter/i })
      await page.getByText(/solved in/).waitFor({ timeout: 40000 })
      const volume = page.locator('figure span[aria-live="polite"]')
      const before = await volume.innerText()
      await diameter.fill('163')
      await diameter.press('Enter')
      await page.getByText(/solved in/).waitFor()
      await page.waitForFunction(
        (prev) =>
          document.querySelector('figure span[aria-live="polite"]')
            ?.textContent !== prev,
        before,
      )
      assert.equal(await diameter.inputValue(), '163')
      await page.screenshot({ path: out + '/' + width + '-cad.png' })
      await page
        .getByRole('button', { name: 'Parameters', exact: true })
        .click()
      await page.getByRole('button', { name: 'Undo part edit' }).click()
      await page.waitForFunction(
        (prev) =>
          document.querySelector('figure span[aria-live="polite"]')
            ?.textContent === prev,
        before,
      )
      await page.screenshot({ path: out + '/' + width + '-solid.png' })
      console.log('CADrs', width, before)
      if (width === 390) {
        await page.goto(base + path + '?open=tour#tour=v1', {
          waitUntil: 'domcontentloaded',
        })
        await app
          .locator('.beat[data-current][data-beat="arrival"]')
          .waitFor({ state: 'attached' })
        await app.locator('#skip').focus()
        await page.keyboard.press('Enter')
        await value.waitFor()
        assert.match(await value.innerText(), /880\/1024/)
        await app
          .locator('summary')
          .filter({ hasText: 'Light and calculation' })
          .click()
        await app.locator('#long-light').click()
        assert.match(await value.innerText(), /409\/1024/)
        console.log('PASS guided arrival, keyboard skip and preset')
      }
      assert.deepEqual(
        posts.filter((p) => p.startsWith('/api/')),
        [],
      )
      assert.deepEqual(errors, [])
      console.log(
        'PASS',
        width,
        height,
        story ? 'isolated story' : 'local publication',
      )
    } catch (e) {
      console.error(
        width,
        errors,
        posts,
        await page
          .locator('body')
          .innerText()
          .then((t) => t.slice(0, 450)),
      )
      await page.screenshot({ path: out + '/failure.png' })
      throw e
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
