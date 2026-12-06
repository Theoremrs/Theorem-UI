// The Notes port, live: one check per acceptance ID of
// docs/plans/2026-11-29-notes-capacities-obsidian-port.checklist.json, run as
// the test account against a real Theorem (bun run e2e:stack first, with the
// server that serves the new Files, Documents, Publishing and Canvas routes).
//
//   E2E_ONLY=NP-LINK-12,NP-TYPE    runs those IDs (a prefix matches); an unknown ID fails loudly
//   E2E_DRY=1                      lists the checks per ID and exits without a browser
//   E2E_CHROMIUM=<path>            a Chromium already on this machine
//
// Each check is isolated: a failure is recorded and the run goes on. Model
// checks run last. Results go to <DATA_DIR>/notes-port-results.json as
// [{ id, passed, detail }].
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATA_DIR } from './config.mjs'
import { check, finish, log } from './lib.mjs'
import { registry, startSession } from './notes-port/kit.mjs'
import foundation from './notes-port/foundation.mjs'
import links from './notes-port/links.mjs'
import objects from './notes-port/objects.mjs'
import work from './notes-port/work.mjs'
import sharing from './notes-port/sharing.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const CHECKLIST = join(
  here,
  '../../docs/plans/2026-11-29-notes-capacities-obsidian-port.checklist.json',
)
const items = JSON.parse(readFileSync(CHECKLIST, 'utf8')).items
const live = items.filter((item) => item.status !== 'deferred')
const deferred = new Set(items.filter((i) => i.status === 'deferred').map((i) => i.id))

for (const phase of [foundation, links, objects, work, sharing]) phase()

const byId = new Map()
for (const entry of registry) {
  if (byId.has(entry.id)) throw new Error(`two checks for ${entry.id}`)
  byId.set(entry.id, entry)
}
const unknown = [...byId.keys()].filter((id) => !items.some((item) => item.id === id))
if (unknown.length) throw new Error(`checks for IDs the checklist lacks: ${unknown.join(', ')}`)

// E2E_ONLY: a comma list; an entry matches an ID exactly or as a prefix.
const only = (process.env.E2E_ONLY ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
for (const wanted of only) {
  if (!items.some((item) => item.id.startsWith(wanted)))
    throw new Error(`E2E_ONLY names ${wanted}, which is no acceptance ID of the checklist`)
}
const wanted = (id) => !only.length || only.some((w) => id.startsWith(w))

const without = live.filter((item) => !byId.has(item.id)).map((item) => item.id)

if (process.env.E2E_DRY) {
  for (const item of live) {
    const entry = byId.get(item.id)
    console.log(
      `${item.id.padEnd(12)} ${entry ? `${entry.model ? '[model] ' : entry.late ? '[late] ' : ''}${entry.claim}` : 'NO CHECK'}`,
    )
  }
  for (const id of deferred) console.log(`${id.padEnd(12)} deferred, no check`)
  console.log(`\n${live.length - without.length} of ${live.length} live IDs have a check`)
  console.log(`IDs without a check: ${without.length}${without.length ? ` (${without.join(', ')})` : ''}`)
  process.exit(0)
}

const plan = [...byId.values()]
  .filter((entry) => wanted(entry.id))
  .sort((a, b) => Number(a.late) - Number(b.late) || Number(a.model ?? 0) - Number(b.model ?? 0))
if (!plan.length) throw new Error('no check selected')

const t = await startSession()
const results = []
t.results = results
const TIMEOUT = 4 * 60_000
const MODEL_TIMEOUT = 15 * 60_000

for (const entry of plan) {
  const name = `${entry.id}: ${entry.claim}`
  t.steps.length = 0
  log('running', entry.id)
  let thrown
  let timer
  try {
    // Nothing a previous check left open is in the way.
    await t.page.keyboard.press('Escape').catch(() => undefined)
    const limit = entry.timeout ?? (entry.model ? MODEL_TIMEOUT : TIMEOUT)
    await Promise.race([
      entry.fn(t),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${limit / 1000}s`)), limit)
      }),
    ])
  } catch (error) {
    thrown = error
  } finally {
    clearTimeout(timer)
  }
  const failing = t.steps.filter((step) => !step.passed)
  const passed = !thrown && t.steps.length > 0 && failing.length === 0
  const detail = thrown
    ? `threw: ${String(thrown?.message ?? thrown).split('\n')[0].slice(0, 300)}${failing.length ? `; failed: ${failing.map((s) => s.label).join(', ')}` : ''}`
    : t.steps.length === 0
      ? 'the check asserted nothing'
      : failing.length
        ? failing.map((s) => `${s.label}${s.detail ? ` (${s.detail})` : ''}`).join('; ')
        : `${t.steps.length} steps`
  check(name, passed, detail)
  results.push({ id: entry.id, passed, detail })
}

mkdirSync(DATA_DIR, { recursive: true })
writeFileSync(join(DATA_DIR, 'notes-port-results.json'), JSON.stringify(results, null, 2))
log(`wrote ${results.length} results to ${join(DATA_DIR, 'notes-port-results.json')}`)
await finish(t)
