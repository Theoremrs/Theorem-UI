// SOURCING: playwright-core (already the e2e driver) and the server's own
// OAuth device flow. Probe for files-namespace F5 L3 live_local
// evidence.
//
// Two tokens are issued to the same person by the running server's device
// flow. A directory page is read twice (miss, then hit from Valkey). The first
// token is then revoked through the host's revocation file, which the server
// reads on every signed-token admission. The revoked token must be refused
// while the envelope is still in Valkey and the second token is still served
// from it. Tokens stay in memory and are never printed.
import { createHash, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { chromium } from 'playwright-core'
import { ACCOUNT, API } from '../../../../../scripts/e2e/config.mjs'

const CLIENT_ID = 'theorem-ui-e2e'
const SCHEMA = 'theorem-files%2F1'
const REVOCATIONS = process.env.F5_REVOCATIONS
const VALKEY_PORT = process.env.F5_VALKEY_PORT
const OUT = process.env.F5_OUT
if (!REVOCATIONS || !VALKEY_PORT || !OUT) {
  throw new Error('F5_REVOCATIONS, F5_VALKEY_PORT and F5_OUT are required')
}
const FOLDER = `F5-Live-${randomBytes(3).toString('hex')}`
const steps = []
const record = (step) => {
  steps.push({ at: new Date().toISOString(), ...step })
  console.log(JSON.stringify(step))
}
const digest = (value) => createHash('sha256').update(value).digest('hex').slice(0, 12)

function claimsOf(token) {
  const [, payload] = token.split('.')
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
}

async function deviceToken(browser, label) {
  const begin = await fetch(`${API}/oauth/device/code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: CLIENT_ID }),
  })
  if (!begin.ok) throw new Error(`device code ${begin.status}: ${await begin.text()}`)
  const device = await begin.json()
  const page = await browser.newPage()
  await page.goto(`${API}/oauth/device?user_code=${encodeURIComponent(device.user_code)}&confirm=true`)
  // The issuer hands off to the identity stand-in; it may already hold a
  // session from the first token, so each step is taken only when shown.
  for (let i = 0; i < 6; i += 1) {
    if ((await page.content()).includes('Login complete')) break
    const login = page.locator('input[name="login"]')
    if (await login.count()) {
      await login.fill(ACCOUNT)
      await page.locator('input[name="password"]').fill(randomBytes(12).toString('hex'))
      await page.getByRole('button', { name: 'Sign-in' }).click()
      await page.waitForLoadState('load')
      continue
    }
    const proceed = page.getByRole('button', { name: /^(Continue|Authorize|Approve|Allow)$/ })
    if (await proceed.count()) {
      await proceed.first().click()
      await page.waitForLoadState('load')
      continue
    }
    await page.waitForTimeout(500)
  }
  const landed = await page.content()
  await page.close()
  if (!landed.includes('Login complete')) throw new Error(`${label}: device login did not complete`)
  for (let i = 0; i < 20; i += 1) {
    const poll = await fetch(`${API}/oauth/device/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: CLIENT_ID,
        device_code: device.device_code,
      }),
    })
    const body = await poll.json()
    if (poll.ok && body.access_token) {
      const claims = claimsOf(body.access_token)
      record({
        step: `${label}: token issued by the device flow`,
        token_id: digest(claims.token_id ?? ''),
        session_id: digest(claims.session_id ?? ''),
        tenant: claims.tenant_id ?? claims.tenant,
        scopes: body.scope ?? claims.scopes,
      })
      return { token: body.access_token, claims }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error(`${label}: device token never issued`)
}

async function list(token, parent, label) {
  const started = performance.now()
  const response = await fetch(
    `${API}/api/files/v1/entries?parent=${encodeURIComponent(parent)}&schema=${SCHEMA}`,
    { headers: { authorization: `Bearer ${token}` } },
  )
  const text = await response.text()
  const step = {
    step: label,
    status: response.status,
    cache: response.headers.get('x-theorem-files-cache'),
    cache_control: response.headers.get('cache-control'),
    bytes: text.length,
    body_sha: digest(text),
    names_leaked: text.includes('alpha.md') || text.includes('beta.md'),
    ms: Math.round(performance.now() - started),
  }
  record(step)
  return { ...step, text }
}

async function write(token, path, data) {
  const boot = await fetch(`${API}/api/chat/v1/bootstrap`, {
    headers: { authorization: `Bearer ${token}` },
  })
  const csrf = boot.headers.get('x-csrf-token')
  if (!boot.ok || !csrf) throw new Error(`bootstrap ${boot.status}`)
  const response = await fetch(`${API}/api/files/v1/content`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'x-csrf-token': csrf,
      'idempotency-key': `f5-l3-live-${randomBytes(6).toString('hex')}`,
    },
    body: JSON.stringify({ schema: 'theorem-files/1', path, encoding: 'utf8', data }),
  })
  record({ step: `write ${path}`, status: response.status })
  if (!response.ok) throw new Error(`write ${path}: ${response.status} ${await response.text()}`)
}

function valkey(...args) {
  return execFileSync('valkey-cli', ['-p', VALKEY_PORT, ...args], { encoding: 'utf8' }).trim()
}

function envelopes() {
  const keys = valkey('--scan', '--pattern', '*files_listing*').split('\n').filter(Boolean)
  const sizes = keys.map((key) => Number(valkey('HLEN', key)))
  const result = { keys: keys.length, fields: sizes.reduce((a, b) => a + b, 0) }
  record({ step: 'valkey files_listing buckets', ...result })
  return result
}

function revoke(tokenId) {
  const temporary = `${REVOCATIONS}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify({ revoked_tokens: [tokenId] }), { mode: 0o600 })
  renameSync(temporary, REVOCATIONS)
  record({ step: 'revocation file replaced atomically', revoked_token_id: digest(tokenId) })
}

const browser = await chromium.launch(
  process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : { channel: 'chromium' },
)
try {
  const first = await deviceToken(browser, 'A')
  const second = await deviceToken(browser, 'B')
  await write(first.token, `${FOLDER}/alpha.md`, '# Alpha\n')
  await write(first.token, `${FOLDER}/beta.md`, '# Beta\n')
  const before = envelopes()
  const miss = await list(first.token, FOLDER, 'A first read')
  const hit = await list(first.token, FOLDER, 'A second read')
  const shared = await list(second.token, FOLDER, 'B read before revocation')
  const cached = envelopes()
  revoke(first.claims.token_id)
  const refused = await list(first.token, FOLDER, 'A read after revocation')
  const still = envelopes()
  const served = await list(second.token, FOLDER, 'B read after revocation')
  const verdict = {
    miss_then_hit: miss.cache === 'miss' && hit.cache === 'hit',
    same_bytes: miss.body_sha === hit.body_sha && hit.body_sha === served.body_sha,
    envelope_present_when_refused: still.fields > before.fields && still.fields >= cached.fields,
    revoked_refused: refused.status === 401 || refused.status === 403,
    revoked_saw_nothing: !refused.names_leaked && refused.cache === null,
    other_holder_served_from_cache: served.status === 200 && served.cache === 'hit',
    b_before_revocation: shared.cache,
  }
  record({ step: 'verdict', ...verdict })
  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(
    OUT,
    `${JSON.stringify({ folder: FOLDER, api: API, steps, verdict }, null, 2)}\n`,
  )
  const passed = Object.entries(verdict)
    .filter(([key]) => key !== 'b_before_revocation')
    .every(([, value]) => value === true)
  console.log(passed ? 'F5_L3_LIVE_PASS' : 'F5_L3_LIVE_FAIL')
  process.exitCode = passed ? 0 : 1
} finally {
  await browser.close()
  // Leave the revocation file empty so later sessions are not refused.
  writeFileSync(`${REVOCATIONS}.reset.tmp`, '{}', { mode: 0o600 })
  renameSync(`${REVOCATIONS}.reset.tmp`, REVOCATIONS)
}
