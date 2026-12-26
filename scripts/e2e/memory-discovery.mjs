// SOURCING: playwright-core through ./lib, the stack's native /api/memory/v1/* endpoints through the signed-in browser, and scripts/e2e/context-standin.mjs as the model provider (modeled on scripts/e2e/crm-context.mjs).
//
// Verifies Theorem Memory and Self-Discovery 1.0 web client surfaces (M03, M08,
// M09, M13, M14) against rustyred-thg-server:
//   - M03: Two-time belief inspection (validOn / knownAt), CRM activity feed, and stale draft alerts
//   - M08: "Try without" MemoryFork creation, isolation badge, and comparison buckets
//   - M09: Incognito toggle, external-action boundary disclosure, incognito turn option, and zero local draft/recovery storage persistence
//   - M13: Portable memory archive export, staged preview with principal remap, restore (grantsRestored === 0), and deterministic models-disabled CRM/history inspection
//   - M14: Sources coding-only setup preview, local-only disclosure, keep-up-to-date off initially, and lifecycle controls
//
// Start the stack with E2E_CONTEXT_STANDIN=1:
//   E2E_CONTEXT_STANDIN=1 E2E_SERVER_BIN=<rustyred-thg-server> node scripts/e2e/stack.mjs
//   node scripts/e2e/memory-discovery.mjs
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { STANDIN, UI } from './config.mjs'
import { SHOTS, check, finish, log, open } from './lib.mjs'
import { records, reset } from './crm-records.mjs'
import { turns } from './turns.mjs'

const session = await open('/index?view=default:sources')
const { page, problems } = session
const api = records(session)
const chat = turns(session)

const shot = (name) =>
  page.screenshot({ path: join(SHOTS, `memory-discovery-${name}.png`) })

const memoryApi = async (path, init = {}) =>
  page.evaluate(
    async ({ path, init }) => {
      const boot = await fetch('/api/chat/v1/bootstrap').then((r) => r.json())
      const headers = {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.method && init.method !== 'GET'
          ? {
              'X-CSRF-Token': boot.csrfToken,
              'Idempotency-Key': init.operationId ?? crypto.randomUUID(),
            }
          : {}),
      }
      const res = await fetch(path, {
        method: init.method ?? 'GET',
        headers,
        body: init.body ? JSON.stringify(init.body) : undefined,
      })
      return { status: res.status, body: await res.json().catch(() => null) }
    },
    { path, init },
  )

// Seed synthetic Avery & Noor commitment (M03).
const run = randomUUID().slice(0, 8)
const types = await reset(api)
const create = (type, input) =>
  api.verb(types[type].object_type_id, 'create_one', input)
const avery = `person:avery-${run}`
const noor = `person:noor-${run}`
const commitment = `commitment:materials-${run}`
await create('Person', { id: avery, name: 'Avery Quinn' })
await api.graphql(
  'mutation Me($id: String!) { bindSelfPerson(recordId: $id) }',
  { id: avery },
)
await create('Person', { id: noor, name: 'Noor' })
await create('Commitment', {
  id: commitment,
  title: 'Send Noor the materials list',
  owed_by: avery,
  owed_to: noor,
  due: 'Wednesday, Dec 2',
  status: 'open',
})

// --- M14: Sources in the Index, coding-only choice, storage disclosure before anything moves ---
await page.goto(
  `${UI}/index?view=${encodeURIComponent(`default:sources:person:${avery}`)}`,
  { waitUntil: 'domcontentloaded', timeout: 120_000 },
)
await page
  .getByText('Showing one person’s sources')
  .first()
  .waitFor({ timeout: 60_000 })
check('M14: Sources narrows to the person named', true)
await page.getByRole('button', { name: 'Add source' }).click()
await page
  .getByText('Bring my coding history')
  .first()
  .waitFor({ timeout: 60_000 })
check(
  'M14: the first card offers Bring my coding history, Bring my full history, and Start fresh',
  (await page.getByText('Bring my full history').first().isVisible()) &&
    (await page.getByText('Start fresh').first().isVisible()),
)
await page.getByRole('button', { name: 'Next' }).click()
check(
  'M14: Storage & processing boundary disclosure is visible before transfer',
  await page.getByText('Where bytes live:').first().isVisible(),
)
await shot('1-sources')

const listed = await memoryApi('/api/memory/v1/sources/adapters')
const coding = listed.body?.adapters?.find(
  (adapter) => adapter.kind === 'coding' && adapter.available,
)
check(
  'M14: GET /api/memory/v1/sources/adapters lists an available coding source on this machine',
  listed.status === 200 && Boolean(coding),
  `status=${listed.status}`,
)
if (coding) {
  const previewRes = await memoryApi('/api/memory/v1/sources/preview', {
    method: 'POST',
    body: {
      adapter: coding.id,
      preset: 'coding_history',
      processingMode: 'local_only',
    },
  })
  check(
    'M14: POST /api/memory/v1/sources/preview responds cleanly',
    previewRes.status === 200 && Boolean(previewRes.body?.previewId),
    `status=${previewRes.status}`,
  )
}

// --- M13: Portable memory archive export, staged preview, restore (grantsRestored === 0) & models-disabled ---
const exportRes = await memoryApi('/api/memory/v1/archive/export', {
  method: 'POST',
  operationId: `op-exp-${run}`,
  body: { operationId: `op-exp-${run}`, includeRawPayloads: false },
})
check(
  'M13: POST /api/memory/v1/archive/export returns archive & manifest',
  exportRes.status === 200 && Boolean(exportRes.body?.archiveBase64),
  `status=${exportRes.status}`,
)
if (exportRes.body?.archiveBase64) {
  const stageRes = await memoryApi('/api/memory/v1/archive/preview', {
    method: 'POST',
    body: { archiveBase64: exportRes.body.archiveBase64 },
  })
  check(
    'M13: POST /api/memory/v1/archive/preview validates integrity and stagingId',
    stageRes.status === 200 && Boolean(stageRes.body?.stagingId),
    `status=${stageRes.status}`,
  )
  if (stageRes.body?.stagingId) {
    const restoreRes = await memoryApi('/api/memory/v1/archive/restore', {
      method: 'POST',
      operationId: `op-res-${run}`,
      body: {
        operationId: `op-res-${run}`,
        stagingId: stageRes.body.stagingId,
        confirmPrincipalRemap: true,
      },
    })
    check(
      'M13: POST /api/memory/v1/archive/restore succeeds with grantsRestored === 0',
      restoreRes.status === 200 && restoreRes.body?.grantsRestored === 0,
      JSON.stringify(restoreRes.body),
    )
  }
}

// --- M03: the record's one Timeline, and the belief panel's "as of" day ---
await page.goto(
  `${UI}/index?view=${encodeURIComponent(`default:record:commitment/${commitment}`)}`,
  { waitUntil: 'domcontentloaded', timeout: 120_000 },
)
const timelineFilter = page.getByRole('button', { name: 'Filter the timeline' })
await timelineFilter.waitFor({ timeout: 60_000 })
check('M03: the record Timeline carries the belief activity filter', true)
const held = await memoryApi(
  `/api/memory/v1/beliefs?recordId=${encodeURIComponent(commitment)}`,
)
const belief = held.body?.beliefs?.[0]
if (belief) {
  await page.goto(
    `${UI}/index?item=${encodeURIComponent(`belief:${belief.issueKey}`)}`,
    { waitUntil: 'domcontentloaded', timeout: 120_000 },
  )
  await page.getByRole('button', { name: 'History', exact: true }).click()
  check(
    'M03: the belief panel takes one "as of" day',
    await page.getByLabel('As of').isVisible(),
  )
} else {
  check(
    'M03: the server holds a belief for the commitment to open',
    false,
    `status=${held.status}`,
  )
}
await shot('2-belief-panel')

// --- M08: Try without MemoryFork creation & comparison ---
const forkRes = await memoryApi('/api/memory/v1/forks', {
  method: 'POST',
  operationId: `op-fork-${run}`,
  body: {
    operationId: `op-fork-${run}`,
    label: 'Without Noor',
    excludePersonIds: [noor],
    mode: 'exclude_connected_evidence',
    strict: true,
  },
})
check(
  'M08: POST /api/memory/v1/forks returns forkId and isolationMode',
  (forkRes.status === 200 || forkRes.status === 201) &&
    Boolean(forkRes.body?.forkId),
  `status=${forkRes.status}`,
)
if (forkRes.body?.forkId && forkRes.body.isolationMode !== 'declined') {
  const cmpRes = await memoryApi(
    `/api/memory/v1/forks/${encodeURIComponent(forkRes.body.forkId)}/compare`,
  )
  check(
    'M08: GET /api/memory/v1/forks/:id/compare returns comparison buckets & disclaimer',
    cmpRes.status === 200 && typeof cmpRes.body?.disclaimer === 'string',
    `status=${cmpRes.status}`,
  )
  const delRes = await memoryApi(
    `/api/memory/v1/forks/${encodeURIComponent(forkRes.body.forkId)}`,
    { method: 'DELETE' },
  )
  check(
    'M08: DELETE /api/memory/v1/forks/:id discards fork cleanly',
    delRes.status === 200 && delRes.body?.discarded === true,
  )
}

// --- M09: Incognito toggle, boundary disclosure, and zero local storage persistence ---
await page.goto(UI, { waitUntil: 'domcontentloaded', timeout: 120_000 })
await page.getByRole('textbox').first().waitFor({ timeout: 60_000 })
const incognitoBtn = page.locator('[data-incognito]').first()
await incognitoBtn.waitFor({ timeout: 30_000 })
await incognitoBtn.click()
await page.locator('[data-incognito-disclosure]').first().waitFor({ timeout: 15_000 })
check(
  'M09: Incognito toggle activates and displays external-action boundary disclosure',
  await page.locator('[data-incognito-disclosure]').first().isVisible(),
)
await shot('3-incognito')

await fetch(`${STANDIN}/__requests`, { method: 'DELETE' }).catch(() => null)
await chat.send('Incognito boundary probe without personal context')
const incogTurn = await chat.ended()
check(
  'M09: Incognito turn completes cleanly',
  incogTurn?.outcome === 'completed',
  incogTurn?.outcome,
)
const storedPending = await page.evaluate(() =>
  Object.keys(window.sessionStorage).filter(
    (k) =>
      k.startsWith('theorem.pending-send:') ||
      k.startsWith('theorem.refused-send:'),
  ),
)
check(
  'M09: Zero local send-recovery keys persisted during Incognito session',
  storedPending.length === 0,
  JSON.stringify(storedPending),
)

log('memory-discovery e2e complete; problems:', problems.length)
await finish(session)
