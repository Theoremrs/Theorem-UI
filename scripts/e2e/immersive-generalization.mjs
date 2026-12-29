// A REAL Theorem agent authors an artifact on an unfamiliar subject through the
// ordinary authoring route — the framework's generalization test. No scripted
// model, no tailored fixture: the running stack's real catalog, the real
// composer, the real write_app path. It captures the model-facing request (to
// prove the capability contract arrived) and the resulting artifact.
//
// Run against the RUNNING turnkey stack (3108): set E2E_UI_PORT=3108
// E2E_API_PORT=8402 E2E_IDENTITY_PORT=8408 E2E_NEON_PORT=8407 E2E_STANDIN_PORT=8409
// E2E_SCRIPTED_PORT=8406 E2E_IDE_HOST_PORT=8410 E2E_DATA_DIR="$HOME/.theorem/e2e-release-live"
// E2E_CHROMIUM="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
import { join } from 'node:path'
import { open, check, SHOTS } from './lib.mjs'
import { turns } from './turns.mjs'
import { composerInput } from './composer-input.mjs'

const PROMPT =
  process.env.GEN_PROMPT ??
  'I want to understand how Hopfield networks work, can you create an artifact to help me understand them'

const session = await open('/')
const { page } = session
const pause = (ms) => page.waitForTimeout(ms)
const thread = turns(session)
const composer = () => composerInput(page)

// Pick a REAL model from the live catalog (never the scripted fixture).
const catalog = await thread.json('/models').catch(() => ({}))
const models = catalog.models ?? catalog.catalog ?? []
const real = models.filter((m) => (m.provider ?? m.id?.split('/')[0]) !== 'fixture')
const pref = await thread.json('/preferences').catch(() => ({}))
const wanted =
  real.find((m) => `${m.provider}/${m.model ?? m.id}` === pref.defaultModel) ??
  real.find((m) => /claude|gpt|gemini|grok/i.test(`${m.provider}/${m.model ?? m.id}`)) ??
  real[0]
if (!wanted) {
  console.error('NO REAL MODEL in catalog:', JSON.stringify(catalog).slice(0, 300))
  process.exit(2)
}
const name = `${wanted.provider}/${wanted.model ?? wanted.id}`
console.log('REAL MODEL:', name)
await thread.setPreferences([name], name)

// Send the unfamiliar-subject prompt through the real composer.
const sent = await thread.send(PROMPT, { box: composer(), keys: 'ControlOrMeta+Enter' })
console.log('SENT, run:', sent.run?.runId, 'acting:', JSON.stringify(sent.acting))
const outcome = await thread.ended({ looks: 120 }) // up to 6 min for a real turn
console.log('TURN OUTCOME:', JSON.stringify(outcome?.outcome ?? outcome))
console.log('RAN ON:', thread.ranOn(sent))

// Open the workspace if the artifact did not auto-focus.
const focused = page.locator('[data-slot="artifact-runtime-focused"]').first()
if (!(await focused.isVisible().catch(() => false))) {
  const expand = page.getByRole('button', { name: 'Expand' }).first()
  if (await expand.isVisible().catch(() => false)) {
    await expand.focus()
    await expand.press('Enter')
    await focused.waitFor({ state: 'visible', timeout: 30_000 }).catch(() => {})
  }
}
await pause(2500)
await page.screenshot({ path: join(SHOTS, 'generalization-real-agent.png'), fullPage: false })

// Capture the model-facing request: did the capability contract arrive?
const runId = outcome?.runId ?? sent.run?.runId
let modelRequest
if (runId) {
  modelRequest = await thread.json(`/runs/${encodeURIComponent(runId)}/model-requests`).catch((e) => ({ error: String(e) }))
}
const surface = await page.evaluate(() => {
  const el = document.querySelector('[data-slot="artifact-runtime"]')
  return el ? { present: true, dataset: { ...el.dataset } } : { present: false }
})
console.log('ARTIFACT SURFACE:', JSON.stringify(surface))
console.log('MODEL-REQUESTS:', JSON.stringify(modelRequest).slice(0, 1200))
if (modelRequest) {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(join(SHOTS, 'generalization-model-request.json'), JSON.stringify(modelRequest, null, 2))
  const blob = JSON.stringify(modelRequest)
  console.log('CONTRACT MARKERS:', JSON.stringify({
    capabilities: blob.includes('capabilities'),
    investigate: blob.includes('investigate the claim'),
    explorable: blob.includes('explorable'),
    clientSurface: blob.includes('clientSurface'),
    write_app: blob.includes('write_app'),
  }))
}
check('a real agent authored an artifact on the unfamiliar subject', surface.present, JSON.stringify(surface.dataset ?? {}))
await session.browser.close()
process.exit(surface.present ? 0 : 1)
