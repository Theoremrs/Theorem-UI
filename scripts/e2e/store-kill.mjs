// Does a page killed while it commits leave the account's device store unreadable? The same store, directory
// and writes as the notes use, in a page that is closed or reloaded at a random moment, many times in a row,
// the device never emptied in between. Each next page reports what its first read and write answered.
//
//   node scripts/e2e/store-kill.mjs [--built] [--runs 200] [--how close|reload] [--slow 1|4] [--chains 3] [--size 2000,30000]
import { chromium } from 'playwright-core'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { servePage } from './harness.mjs'

const argument = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? fallback : process.argv[at + 1]
}
const RUNS = Number(argument('runs', 200))
const HOW = argument('how', 'close')
const SLOW = Number(argument('slow', 1))
const CHAINS = Number(argument('chains', 3))
const [LOW, HIGH] = argument('size', '2000,30000').split(',').map(Number)
const BASE = argument('directory', 'store-kill-probe')
let generation = 0
let kills = 0
const DIRECTORY = () => `${BASE}-${generation}`
const REPAIR = argument('repair', '0') === '1'
const RETRIES = Number(argument('retries', 12))
const DELAY = argument('delay', '40,700').split(',').map(Number)

const served = await servePage('store-kill')
const profile = mkdtempSync(join(tmpdir(), 'store-kill-profile-'))
const context = await chromium.launchPersistentContext(profile, {
  executablePath: process.env.E2E_CHROMIUM || undefined,
  headless: true,
  channel: process.env.E2E_CHROMIUM ? undefined : 'chromium',
})

let told = []
const tally = {}
const lifetimes = []
const rows = []
let page = await context.newPage()
for (let run = 0; run < RUNS; run += 1) {
  if (run > 0 && HOW === 'close') page = await context.newPage()
  const entry = { run }
  try {
    await page.goto(REPAIR ? `${served.url}?repair` : served.url, { waitUntil: 'load' })
    if (SLOW > 1) {
      const cdp = await context.newCDPSession(page)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOW })
    }
    let health = await page.evaluate(async (directory) => window.probe.open(directory), DIRECTORY())
    const good = (h) => h.read.outcome === 'accepted' && h.write.outcome === 'accepted'
    const why = (h) => (h.read.outcome !== 'accepted' ? `read:${h.read.code ?? ''}:${h.read.reason}` : `write:${h.write.code ?? ''}:${h.write.reason}`).replace(/sha256:[0-9a-f]+/g, 'sha256:..').slice(0, 140)
    const ok = good(health)
    entry.state = ok ? 'ok' : why(health)
    // A store that was only busy answers later; one that is damaged answers the same every time.
    for (let attempt = 1; !good(health) && attempt <= RETRIES; attempt += 1) {
      await page.waitForTimeout(300)
      health = await page.evaluate(() => window.probe.health())
      if (good(health)) entry.state = `healed after ${attempt} (${entry.state})`
      else if (attempt === RETRIES) entry.state = `PERSISTENT ${why(health)}`
    }
    entry.health = health
    if (good(health) && told.length > 0) {
      const lost = await page.evaluate((acked) => window.probe.check(acked), told)
      if (lost.length > 0) entry.state = `LOST ACKNOWLEDGED WRITES ${lost.join('; ')}`
    }
    entry.replaced = await page.evaluate(() => window.probe.replaced()).catch(() => [])
    if (entry.replaced.length > 0 && entry.state === 'ok') entry.state = `ok after replacing the store ${JSON.stringify(entry.replaced)}`
    if (good(health)) {
      await page.evaluate(({ chains, sizes }) => window.probe.chains(chains, sizes), { chains: CHAINS, sizes: [LOW, HIGH] })
      await page.waitForTimeout(DELAY[0] + Math.random() * (DELAY[1] - DELAY[0]))
      entry.stats = await page.evaluate(() => window.probe.stats()).catch(() => null)
      told = entry.stats?.acked ?? []
    }
  } catch (error) {
    entry.state = `driver:${String(error).slice(0, 160)}`
  }
  kills += 1
  if (entry.state.startsWith('PERSISTENT')) {
    // Damaged: say what it still answers, then carry on in a fresh directory.
    entry.diagnosis = await page.evaluate((directory) => window.probe.diagnose(directory), DIRECTORY()).catch((error) => String(error))
    console.log('DAMAGED after', kills, 'kills in', DIRECTORY(), JSON.stringify(entry.diagnosis).slice(0, 1500))
    lifetimes.push(kills)
    kills = 0
    generation += 1
    entry.state = 'PERSISTENT (first)'
  }
  tally[entry.state] = (tally[entry.state] ?? 0) + 1
  rows.push(entry)
  console.log(JSON.stringify({ run, state: entry.state, writes: entry.stats?.writes, refusals: entry.stats?.first ?? undefined }))
  if (HOW === 'close') await page.close({ runBeforeUnload: false }).catch(() => {})
}
console.log('\nSUMMARY', JSON.stringify(tally, null, 1), 'kills survived by each store before it was damaged:', JSON.stringify(lifetimes), 'then', kills, 'kills undamaged')
await context.close()
await served.close()
