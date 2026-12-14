// Orchestrate the opt-in browser leg of the Rust native/Django witness.
// No HTTP is intercepted and no token is provided to browser script.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  chmod,
  lstat,
  mkdtemp,
  open,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { sealData } from 'iron-session'

const root = resolve(import.meta.dirname, '../..')
const witness = process.env.HG_WITNESS_UI_READY_FILE
assert.ok(witness, 'Set HG_WITNESS_UI_READY_FILE to the Rust witness handoff.')
const readyPath = resolve(witness)
const directory = await lstat(dirname(readyPath))
assert.ok(
  directory.isDirectory() && !(directory.mode & 0o077),
  'Use a private witness directory.',
)
const port = Number(process.env.E2E_API_PORT ?? 18950)
const uiPort = Number(process.env.E2E_UI_PORT ?? 18952)
const native = `http://127.0.0.1:${port}`
const ui = `http://localhost:${uiPort}`
const readyTimeout = Number(
  process.env.E2E_GENERATIONS_READY_TIMEOUT_MS ?? 600_000,
)
assert.ok(Number.isFinite(readyTimeout) && readyTimeout > 0)
const data = await mkdtemp(join(tmpdir(), 'theorem-hg-mounted-'))
await chmod(data, 0o700)
const password = randomBytes(32).toString('hex')
const cookieName = 'theorem_hg_' + randomBytes(8).toString('hex')
const scope = 'tenant:read tenant:write models:invoke'
const systemVariables = new Set([
  'PATH',
  'HOME',
  'USER',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'DISPLAY',
  'XAUTHORITY',
])
const loopbackEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => systemVariables.has(key) || key.startsWith('E2E_'),
  ),
)
const env = {
  ...loopbackEnv,
  NODE_ENV: 'development',
  THEOREM_API_URL: native,
  THEOREM_API_TOKEN: '',
  THEOREM_OAUTH_CLIENT_ID: 'theorem-hg-browser-witness',
  THEOREM_OAUTH_ISSUER: native,
  THEOREM_OAUTH_SCOPE: scope,
  THEOREM_SESSION_COOKIE: cookieName,
  THEOREM_SESSION_SECRET: password,
  E2E_DATA_DIR: data,
  E2E_UI_PORT: String(uiPort),
  E2E_API_PORT: String(port),
}
const logFile = await open(join(data, 'vite.log'), 'wx', 0o600)
let web
let browser
let ack
let success = false
let stopping = false
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    stopping = true
    browser?.kill()
  })
}
try {
  web = spawn(
    process.execPath,
    [
      join(root, 'node_modules/vite/bin/vite.js'),
      'dev',
      '--host',
      'localhost',
      '--port',
      String(uiPort),
      '--strictPort',
    ],
    { cwd: root, env, stdio: ['ignore', logFile.fd, logFile.fd] },
  )
  const webReady = Date.now() + 90_000
  while (true) {
    assert.ok(!stopping, 'The disposable witness was stopped.')
    assert.equal(
      web.exitCode,
      null,
      'The disposable UI server exited before it was ready.',
    )
    assert.ok(
      Date.now() < webReady,
      'The disposable UI server did not respond.',
    )
    const reply = await fetch(ui + '/api/chat/v1/bootstrap', {
      redirect: 'manual',
      signal: AbortSignal.timeout(2_000),
    }).catch(() => undefined)
    if (reply?.status === 401) break
    await delay(250)
  }
  // Warm the real Settings entry while the native witness is still running
  // its own assertions. The authenticated browser starts only after handoff.
  await fetch(ui + '/settings/profile', { signal: AbortSignal.timeout(20_000) })
  console.log('Disposable UI ready. Waiting for the protected native handoff.')
  const deadline = Date.now() + readyTimeout
  for (;;) {
    assert.ok(!stopping, 'The disposable witness was stopped.')
    assert.ok(
      Date.now() < deadline,
      'The native witness never published a ready file.',
    )
    if (existsSync(readyPath)) break
    await delay(250)
  }
  const file = await lstat(readyPath)
  assert.ok(
    file.isFile() && !(file.mode & 0o077),
    'The native handoff must be a private regular file.',
  )
  const ready = JSON.parse(await readFile(readyPath, 'utf8'))
  assert.equal(
    ready.native_origin,
    native,
    'The native witness did not bind the configured loopback origin.',
  )
  for (const field of [
    'tenant_id',
    'harness_id',
    'experience_id',
    'native_token',
    'ack_path',
  ])
    assert.ok(
      typeof ready[field] === 'string' && ready[field],
      `Missing native handoff field ${field}.`,
    )
  assert.equal(resolve(ready.ack_path), readyPath.replace(/\.json$/, '.done'))
  ack = ready.ack_path

  const value = await sealData(
    { accessToken: ready.native_token, scope },
    { password, ttl: 180 },
  )
  await writeFile(
    join(data, 'browser-state.json'),
    JSON.stringify({
      cookies: [
        {
          name: cookieName,
          value,
          domain: 'localhost',
          path: '/',
          httpOnly: true,
          secure: false,
          sameSite: 'Lax',
          expires: Math.floor(Date.now() / 1000) + 180,
        },
      ],
      origins: [],
    }),
    { flag: 'wx', mode: 0o600 },
  )
  const signedBootstrap = await fetch(ui + '/api/chat/v1/bootstrap', {
    headers: { Cookie: `${cookieName}=${encodeURIComponent(value)}` },
    signal: AbortSignal.timeout(5_000),
  })
  assert.equal(
    signedBootstrap.status,
    200,
    'The sealed witness session did not reach the native owner.',
  )
  assert.equal((await signedBootstrap.json()).tenantId, ready.tenant_id)
  const { E2E_GENERATIONS_ACCOUNT: _account, ...browserEnv } = loopbackEnv
  browser = spawn(
    process.execPath,
    [join(root, 'scripts/e2e/harness-generations.mjs')],
    {
      cwd: root,
      stdio: 'inherit',
      env: {
        ...browserEnv,
        E2E_DATA_DIR: data,
        E2E_UI_PORT: String(uiPort),
        E2E_API_PORT: String(port),
        E2E_HARNESS_GENERATIONS: '1',
        E2E_GENERATIONS_READ_ONLY: '0',
        E2E_GENERATIONS_HARNESS: ready.harness_id,
        E2E_GENERATIONS_WITNESS_TENANT: ready.tenant_id,
        E2E_GENERATIONS_WITNESS_EXPERIENCE: ready.experience_id,
        E2E_GENERATIONS_TASK_FAMILY: 'exact_text',
        E2E_GENERATIONS_EVALUATOR: 'theorem.duplicate-instructions/v1',
        E2E_GENERATIONS_OPTIMIZER: 'theorem.deterministic-text/v1',
        E2E_GENERATIONS_PURPOSE: 'local_candidate_discovery',
        E2E_GENERATIONS_LOCALITY: 'local_only',
        E2E_GENERATIONS_BUDGET: '1',
        E2E_GENERATIONS_WORKER_TIMEOUT_MS: '30000',
      },
    },
  )
  const exit = await new Promise((done, fail) => {
    const timer = setTimeout(() => {
      browser.kill()
      fail(
        new Error(
          'The browser leg exceeded the native witness handoff lifetime.',
        ),
      )
    }, 90_000)
    browser.once('error', (error) => {
      clearTimeout(timer)
      fail(error)
    })
    browser.once('exit', (code) => {
      clearTimeout(timer)
      done(code)
    })
  })
  success = exit === 0
  assert.ok(success, 'The mounted browser witness failed.')
} finally {
  try {
    if (ack) {
      const report = `${ack}.${randomBytes(8).toString('hex')}.writing`
      await writeFile(report, JSON.stringify({ success }), {
        flag: 'wx',
        mode: 0o600,
      })
      await rename(report, ack)
    }
  } finally {
    browser?.kill()
    web?.kill()
    await logFile.close()
    await rm(data, { recursive: true, force: true })
  }
}
