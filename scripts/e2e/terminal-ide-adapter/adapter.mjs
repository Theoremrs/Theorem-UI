#!/usr/bin/env node
/**
 * Real-product NDJSON acceptance adapter for SPEC-THEOREM-IDE-0.1 (`N-S1-ADAPTER`, rev 0.4 TR-I04-04).
 *
 * Connects `acceptance/test_contract.py` to:
 * - real compiled `theorem-ide-host` HTTP server (an ephemeral one per fixture, or, with a mounted
 *   browser, the host the stack's server is bound to)
 * - the mounted /code page in a real browser (THEOREM_IDE_UI_ORIGIN), read through DOM geometry,
 *   document.elementFromPoint and Chrome's accessibility tree (mounted.mjs)
 * - the native document owner (/api/documents/v2) for canonical block documents
 * - real isolated checkouts, real `git` repositories and a real Herdr PTY recorder process
 *
 * Every observe.* answer carries `evidence.readback_class` (readback.mjs). An observation with no
 * real consumer wired, or whose class is unknown or synthetic, is refused as
 * `{"error":{"kind":"blocked","reason":"..."}}` and never answered from adapter bookkeeping.
 * Adapter-held handles (`fx.handles`, `fx.issuedViews`) route actions only; no observation reads them.
 */

import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { LoroDoc } from 'loro-crdt'
import { connectMounted } from './mounted.mjs'
import {
  BlockedError,
  OBSERVATION_READBACK,
  admitObservation,
  classifiedEvidence,
  requireReal,
} from './readback.mjs'

const PROTOCOL = 'theorem-ide-acceptance/1'

const THEOREM_REPO = process.env.THEOREM_REPO_DIR
const UI_REPO = process.env.THEOREM_UI_REPO_DIR
const TERMIDE_REPO = process.env.TERMIDE_REPO_DIR
const HOST_BIN = process.env.THEOREM_IDE_HOST_BIN
const TERMIDE_BIN = process.env.TERMIDE_BIN
const UI_WASM = process.env.THEOREM_UI_WASM
const EVIDENCE_ROOT =
  process.env.THEOREM_EVIDENCE_ROOT ||
  path.join(os.tmpdir(), 'theorem-ide-03-evidence')
const RECORDER_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pty-recorder.py')

// The mounted browser connection. Without THEOREM_IDE_UI_ORIGIN every mounted readback is blocked.
const UI_ORIGIN = process.env.THEOREM_IDE_UI_ORIGIN
const UI_ACCOUNT = process.env.THEOREM_IDE_UI_ACCOUNT || 'claude-e2e'
const UI_HOSTS_FILE = process.env.THEOREM_IDE_UI_HOSTS_FILE
const UI_HOST_ROOT = process.env.THEOREM_IDE_UI_HOST_ROOT
const UI_STATE = process.env.THEOREM_IDE_UI_STATE
const UI_ISOLATED = process.env.THEOREM_IDE_UI_ISOLATED === '1'
const CHROME = process.env.THEOREM_IDE_CHROME
const FAULT = process.env.THEOREM_IDE_ADAPTER_FAULT || null
// The stack host's workspace may be bound to a sandbox checkout outside its root; it is named here.
const UI_SANDBOX_ROOT = process.env.THEOREM_IDE_UI_SANDBOX_ROOT
// Every request this adapter makes of a host is bounded; a wedged host is an infrastructure failure.
const RPC_TIMEOUT_MS = Number(process.env.THEOREM_IDE_ADAPTER_RPC_TIMEOUT_MS || 30_000)
let mounted = null

/** True when `candidate` resolves (through links) to `root` or a path inside it. */
function inside(root, candidate) {
  const real = (p) => {
    try {
      return fs.realpathSync(p)
    } catch {
      return path.resolve(p)
    }
  }
  const r = real(root)
  const c = real(candidate)
  return c === r || c.startsWith(r + path.sep)
}

/**
 * A fixture writes only inside a declared sandbox root, and never inside one of the repositories under
 * test: a checkout the host reports anywhere else is refused, not written to.
 */
function assertSandboxed(checkout, allowedRoots) {
  const roots = allowedRoots.filter(Boolean)
  if (!roots.some((root) => inside(root, checkout))) {
    throw new BlockedError(`The workspace checkout ${checkout} is not inside a declared sandbox root (${roots.join(', ') || 'none declared'}); the fixture writes nothing there`)
  }
  for (const repo of [UI_REPO, THEOREM_REPO, TERMIDE_REPO].filter(Boolean)) {
    if (inside(repo, checkout) || inside(checkout, repo)) {
      throw new BlockedError(`The workspace checkout ${checkout} overlaps the repository under test ${repo}; the fixture writes nothing there`)
    }
  }
}

/** `name` joined under `checkout`, refused when it would escape it. */
function within(checkout, name) {
  const dest = path.resolve(checkout, name)
  if (!dest.startsWith(path.resolve(checkout) + path.sep)) {
    throw new Error(`${name} escapes the fixture checkout ${checkout}`)
  }
  return dest
}

let herdrSeq = 0

function createHerdrEnv() {
  herdrSeq += 1
  const shortId = `ta${process.pid % 10000}_${herdrSeq}`
  const base = path.join('/tmp', shortId)
  const run = path.join(base, 'run')
  const state = path.join(base, 'state')
  const config = path.join(base, 'config')
  fs.mkdirSync(run, { recursive: true, mode: 0o700 })
  fs.mkdirSync(state, { recursive: true, mode: 0o700 })
  fs.mkdirSync(config, { recursive: true, mode: 0o700 })
  fs.chmodSync(run, 0o700)
  fs.chmodSync(state, 0o700)
  fs.chmodSync(config, 0o700)
  return {
    base,
    sessionName: shortId,
    env: {
      XDG_RUNTIME_DIR: run,
      XDG_STATE_HOME: state,
      XDG_CONFIG_HOME: config,
      THEOREM_HERDR_HC: 'hc',
      THEOREM_HERDR_SESSION: shortId,
    },
  }
}

function stopHerdr(herdr) {
  if (!herdr) return
  try {
    execFileSync('hc', ['--session', herdr.sessionName, 'server', 'stop'], {
      env: { ...process.env, ...herdr.env },
      timeout: 5000,
      stdio: 'ignore',
    })
  } catch {}
  try {
    fs.rmSync(herdr.base, { recursive: true, force: true })
  } catch {}
}

function readRecorderState(statePath) {
  return JSON.parse(fs.readFileSync(statePath, 'utf8'))
}

async function waitForRecorder(statePath, predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (fs.existsSync(statePath)) {
        const data = readRecorderState(statePath)
        if (!predicate || predicate(data)) return data
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error(`PTY recorder at ${statePath} did not satisfy condition in ${timeoutMs}ms`)
}

async function fetchTerminalEpoch(fx, sessionId) {
  const listed = await hostOp(fx, fx.workspaceId, 'terminal.list', {}, fx.principalId)
  if (!listed.ok) throw new Error(`terminal.list failed: ${JSON.stringify(listed.body)}`)
  const row = (listed.body.sessions || []).find((s) => s.session === sessionId)
  return row ? { row, epoch: row.binding?.epoch ?? row.epoch ?? 1 } : null
}

fs.mkdirSync(EVIDENCE_ROOT, { recursive: true })

function sha256Bytes(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function sha256File(filePath) {
  return sha256Bytes(fs.readFileSync(filePath))
}

function gitHead(repoDir) {
  return execFileSync('git', ['-C', repoDir, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim()
}

function canonicalCandidateSha(candidate) {
  function sortObj(val) {
    if (Array.isArray(val)) return val.map(sortObj)
    if (val && typeof val === 'object') {
      const out = {}
      for (const k of Object.keys(val).sort()) out[k] = sortObj(val[k])
      return out
    }
    return val
  }
  return sha256Bytes(Buffer.from(JSON.stringify(sortObj(candidate)), 'utf8'))
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

async function waitForHost(origin, token, tenant, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${origin}/api/environment/v1/operations`, {
        signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${token}`,
          'x-theorem-tenant': tenant,
        },
      })
      if (res.ok) return
    } catch {
      // retry until up
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`theorem-ide-host did not become ready at ${origin}`)
}

let sessionMeta = {
  run_id: null,
  runtime_target: null,
  candidate_sha256: null,
}

let evidenceSeq = 0

/**
 * Evidence for one observation: its readback classes, its source, and a retained file holding the
 * raw readback (what the page, owner, process or filesystem returned) beside the answer.
 */
function evidenceOf(classes, source, label, raw) {
  evidenceSeq += 1
  const file = path.join(
    EVIDENCE_ROOT,
    `${sessionMeta.run_id}-${String(evidenceSeq).padStart(4, '0')}-${label.replace(/[^A-Za-z0-9._-]/g, '_')}.json`,
  )
  const evidence = classifiedEvidence(sessionMeta, classes, source, `file://${file}`)
  fs.writeFileSync(
    file,
    `${JSON.stringify({ observed_at: new Date().toISOString(), readback_class: classes, source, raw: raw ?? null }, null, 2)}\n`,
  )
  return evidence
}

const fixtures = new Map()

async function hostOp(fx, workspaceId, operation, body, actor, bearerOverride) {
  const res = await fetch(
    `${fx.origin}/api/environment/v1/workspaces/${workspaceId}/operations/${operation}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${bearerOverride ?? fx.hostToken}`,
        ...(bearerOverride ? {} : { 'x-theorem-tenant': fx.tenant }),
        'x-theorem-actor': actor,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
    },
  )
  const text = await res.text()
  let parsed = null
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = { raw: text }
  }
  return { status: res.status, ok: res.ok, body: parsed }
}

function runGit(cwd, args) {
  // The host's own SCM reads the same repository; a brief index.lock from it is waited out (bounded),
  // anything else fails at once.
  const until = Date.now() + 10_000
  for (;;) {
    try {
      return execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Theorem Acceptance',
          GIT_AUTHOR_EMAIL: 'acceptance@theorem.local',
          GIT_COMMITTER_NAME: 'Theorem Acceptance',
          GIT_COMMITTER_EMAIL: 'acceptance@theorem.local',
        },
      }).trim()
    } catch (error) {
      const stderr = String(error?.stderr ?? '')
      if (!stderr.includes('index.lock') || Date.now() > until) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200)
    }
  }
}

/** The host the stack's server is bound to, from its hosts file: the one the mounted page reaches. */
/** Where a resource lives on disk: under the checkout the host verified for its workspace. */
function checkoutPath(fx, res) {
  const checkout = fx.checkouts?.[res.workspace_id]
  if (!checkout) throw new Error(`No checkout was verified for workspace ${res.workspace_id}`)
  return within(checkout, res.resource_id)
}

function stackHost() {
  if (!UI_HOSTS_FILE || !fs.existsSync(UI_HOSTS_FILE)) {
    throw new BlockedError(`THEOREM_IDE_UI_HOSTS_FILE (${UI_HOSTS_FILE}) does not name the stack's environment-hosts.json`)
  }
  if (!UI_HOST_ROOT || !fs.existsSync(UI_HOST_ROOT)) {
    throw new BlockedError(`THEOREM_IDE_UI_HOST_ROOT (${UI_HOST_ROOT}) does not name the stack host's checkout root`)
  }
  const binding = JSON.parse(fs.readFileSync(UI_HOSTS_FILE, 'utf8'))[UI_ACCOUNT]
  if (!binding?.url) throw new BlockedError(`The hosts file binds no host for ${UI_ACCOUNT}`)
  const token = binding.token ?? fs.readFileSync(binding.token_file, 'utf8').trim()
  return { origin: binding.url, token }
}

const MOUNT_ONLY = 'needs the mounted /code page (set THEOREM_IDE_UI_ORIGIN); the adapter keeps no view model to answer from'

/** A view this adapter returned that names a mounted Code module (`code:<module instance>`). */
function mountedView(fx, viewId) {
  if (!fx.mounted) throw new BlockedError(`view ${viewId} ${MOUNT_ONLY}`)
  if (typeof viewId !== 'string' || !viewId.startsWith('code:')) {
    throw new BlockedError(`view ${viewId} is not a mounted view id (code:<module instance>); it has no mounted readback`)
  }
  if (!fx.issuedViews.has(viewId)) throw new Error(`Unknown view_id: ${viewId}`)
  return viewId.slice('code:'.length)
}

/** The /code mode page as the product's own template makes it (src/lib/modules/templates.ts), and its vault path. */
function codeModeTemplate() {
  const script =
    "import { modePagePath, modeTemplatePage } from './src/lib/modules/templates.ts';" +
    "console.log(JSON.stringify({ path: modePagePath('code'), page: modeTemplatePage('code') }))"
  return JSON.parse(execFileSync(process.env.E2E_BUN ?? 'bun', ['-e', script], { cwd: UI_REPO, encoding: 'utf8' }))
}

/**
 * The /code arrangement with a Debug panel: the tab group `code-panels` (Review, Editor, Files, Terminal)
 * stacked over a second tab group holding Debug and Diagnostics. Debug's `opened` (a stack frame) is routed
 * to the Editor's `open`, as Files' is. Everything else in the page is kept as it was.
 */
function withDebugGroup(page) {
  const debugGroup = {
    type: 'theorem.tabs',
    props: {
      id: 'debug-panels',
      labelA: 'Debug',
      labelB: 'Diagnostics',
      labelC: 'Third',
      labelD: 'Fourth',
      height: 560,
      tabA: [
        {
          type: 'theorem.code.debug',
          props: { id: 'debug', title: 'Debug', v: 1, adapter: '', program: '', stopOnEntry: false, on: { opened: [{ to: { instance: 'editor', action: 'open' } }] } },
        },
      ],
      tabB: [{ type: 'theorem.code.diagnostics', props: { id: 'diagnostics', title: 'Diagnostics', v: 1 } }],
      tabC: [],
      tabD: [],
    },
  }
  let replaced = 0
  const walk = (list) =>
    list.map((item) => {
      if (item?.props?.id === 'code-panels') {
        replaced += 1
        return {
          type: 'theorem.split',
          props: { id: 'code-debug-split', direction: 'column', ratio: 55, fixed: 'none', size: 400, fold: false, height: 560, first: [item], second: [debugGroup] },
        }
      }
      if (!item?.props) return item
      const props = { ...item.props }
      for (const [key, value] of Object.entries(props)) {
        if (Array.isArray(value) && value.every((v) => v && typeof v === 'object' && 'type' in v)) props[key] = walk(value)
      }
      return { ...item, props }
    })
  const content = walk(page.layout?.content ?? [])
  if (replaced !== 1) throw new BlockedError(`The /code page holds ${replaced} tab groups with id code-panels; the Debug arrangement needs exactly one`)
  return { ...page, layout: { ...page.layout, content } }
}

/**
 * Arranges /code with a Debug panel by writing the mode page file, Modes/code.page.json, into the vault
 * through the Files API from the signed-in page (the write the product's page store makes when it saves a
 * page without the page owner; the page owner, /api/pages/v1, refuses this e2e session's credential with
 * 403 page_operation_forbidden because its client holds no pages:* scope), then reloads /code. What was
 * saved before (or that nothing was) is kept for release to put back. Not a person's gesture: the drag
 * in the Arrange editor is not driven.
 */
const FILES_SCHEMA = 'theorem-files/1'
const filesQuery = (pagePath) => `schema=${encodeURIComponent(FILES_SCHEMA)}&path=${encodeURIComponent(pagePath)}`
const pageFileText = (page) => `${JSON.stringify(page, null, 2)}\n`

async function arrangeDebug(fx) {
  const { path: pagePath, page: template } = codeModeTemplate()
  const current = await fx.mounted.signedInFetch('GET', `/api/files/v1/content?${filesQuery(pagePath)}`)
  let original = null
  if (current.ok) {
    // FilesContent (theorem-surface-contracts files_api.rs) is flat: { schema, entry, encoding, data, contentHash }.
    const { encoding, data, contentHash } = current.body
    original = { text: encoding === 'utf8' ? data : Buffer.from(data, 'base64').toString('utf8'), hash: contentHash }
  } else if (current.status !== 404) {
    throw new BlockedError(`Reading ${pagePath} from the Files vault answered ${current.status}: ${JSON.stringify(current.body).slice(0, 300)}`)
  }
  const arranged = withDebugGroup(original ? JSON.parse(original.text) : template)
  const saved = await fx.mounted.signedInFetch(
    'PUT',
    '/api/files/v1/content',
    { schema: FILES_SCHEMA, path: pagePath, encoding: 'utf8', data: pageFileText(arranged) },
    original ? { 'If-Match': original.hash } : { 'If-None-Match': '*' },
  )
  if (!saved.ok) throw new BlockedError(`Writing the Debug arrangement to ${pagePath} answered ${saved.status}: ${JSON.stringify(saved.body).slice(0, 300)}`)
  const revision = saved.body.contentHash ?? saved.body.content_hash ?? null
  fx.arrangement = { path: pagePath, original, revision }
  await fx.mounted.page.reload({ waitUntil: 'domcontentloaded' })
  // The reloaded /code lists the vault before it mounts its modules (the e2e vault's listing alone has
  // taken 46 s on a loaded store), so this waits as long as the first mount may.
  await fx.mounted.page
    .locator('[data-code-module="debug"]')
    .first()
    .waitFor({ state: 'attached', timeout: Number(process.env.THEOREM_IDE_UI_MOUNT_TIMEOUT_MS ?? 240_000) })
  return { path: pagePath, revision, replaced_saved_page: Boolean(original) }
}

/** Puts the /code page back as it was before arrangeDebug: the earlier file written again, or the file removed. */
async function restoreArrangement(fx) {
  const { path: pagePath, original, revision } = fx.arrangement
  const ifMatch = revision ? { 'If-Match': revision } : {}
  const answer = original
    ? await fx.mounted.signedInFetch('PUT', '/api/files/v1/content', { schema: FILES_SCHEMA, path: pagePath, encoding: 'utf8', data: original.text }, ifMatch)
    : await fx.mounted.signedInFetch('DELETE', `/api/files/v1/entries?${filesQuery(pagePath)}`)
  if (!answer.ok) return `${answer.status} ${JSON.stringify(answer.body).slice(0, 300)}`
  fx.arrangement = null
  return true
}

/** The host's own answer for one debug.request on the session, sent with the host credential (no browser). */
async function hostDebug(fx, session, command, args = {}) {
  const answer = await hostOp(fx, fx.workspaceId, 'debug.request', { command, arguments: args, session }, fx.principalId)
  return { status: answer.status, ok: answer.ok, body: answer.body }
}

async function handle(method, params) {
  if (method === 'hello') {
    for (const [name, p] of [
      ['THEOREM_IDE_HOST_BIN', HOST_BIN],
      ['TERMIDE_BIN', TERMIDE_BIN],
      ['THEOREM_UI_WASM', UI_WASM],
    ]) {
      if (!p || !fs.existsSync(p)) {
        throw new BlockedError(`Missing compiled artifact ${name}: ${p}`)
      }
    }
    const candidate = {
      ui_commit: gitHead(UI_REPO),
      host_commit: gitHead(THEOREM_REPO),
      termide_commit: gitHead(TERMIDE_REPO),
      builds: {
        ui: sha256File(UI_WASM),
        host: sha256File(HOST_BIN),
        termide_integration: sha256File(TERMIDE_BIN),
      },
    }
    sessionMeta = {
      run_id: params.run_id,
      runtime_target: params.runtime_target,
      candidate_sha256: canonicalCandidateSha(candidate),
    }
    if (UI_ORIGIN && !mounted) {
      stackHost()
      mounted = await connectMounted({
        ui: UI_ORIGIN,
        account: UI_ACCOUNT,
        stateFile: UI_STATE,
        chrome: CHROME,
        fault: FAULT,
        // How long the first mount of /code may take (a large store answers its first reads slowly).
        ...(process.env.THEOREM_IDE_UI_MOUNT_TIMEOUT_MS ? { timeout: Number(process.env.THEOREM_IDE_UI_MOUNT_TIMEOUT_MS) } : {}),
      })
    }
    const out = {
      // Per-fixture hosts are isolated by construction; a shared stack only when declared so.
      isolated_test_environment: mounted ? UI_ISOLATED : true,
      candidate,
      adapter_sha256: sha256File(fileURLToPath(import.meta.url)),
      runtime_target: params.runtime_target,
      spec_sha256: params.spec_sha256,
      suite_sha256: params.suite_sha256,
      run_id: params.run_id,
      environment: {
        id: `local-darwin-${os.arch()}-${process.pid}`,
        host_bin: HOST_BIN,
        termide_bin: TERMIDE_BIN,
        wasm_path: UI_WASM,
        mounted_ui: mounted
          ? {
              origin: UI_ORIGIN,
              route: '/code',
              workspace_id: mounted.workspaceId,
              browser: mounted.browser.version(),
              fault_injected: mounted.fault,
            }
          : null,
        readback_classes: Object.fromEntries(
          Object.entries(OBSERVATION_READBACK).map(([m, d]) => [m, d.classes]),
        ),
      },
      authentication: mounted
        ? { mode: 'stack-host-token-file-and-browser-session', principal_ref: UI_ACCOUNT }
        : { mode: 'isolated-per-fixture-host-token', tenant_prefix: 'acc-tenant-' },
      evidence_root: EVIDENCE_ROOT,
    }
    // Declared only when the mounted page answers UI readbacks; anything still unwired is blocked
    // per request (readback.mjs), never answered from adapter state.
    if (mounted) out.observation_contract = 'real-product-readback/0.4'
    return out
  }

  if (method === 'fixture.create') {
    const features = params.features || {}
    if (features.block_document && !mounted) {
      throw new BlockedError('block_document needs the native document owner, reached through the signed-in mounted page; no adapter-local block store is used')
    }

    const fixtureId = `fx-${randomUUID()}`
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'theorem-ide-fx-'))
    const principalId = `human:${fixtureId.slice(0, 8)}`
    const agentId = features.agent || features.harness_agent ? `agent:${fixtureId.slice(0, 8)}` : undefined

    let port = null
    let origin
    let tenant
    let hostToken
    let hostEnv = null
    let hostProc = null
    let herdr = null
    let workspaceId
    let checkoutRoot

    if (mounted) {
      // The mounted page reaches only the host its server is bound to, so the fixture lives in the
      // workspace the mounted /code modules name (read from the page, not chosen here).
      const host = stackHost()
      origin = host.origin
      hostToken = host.token
      tenant = UI_ACCOUNT
      workspaceId = mounted.workspaceId
      checkoutRoot = UI_HOST_ROOT
    } else {
      port = await freePort()
      origin = `http://127.0.0.1:${port}`
      tenant = `acc-tenant-${fixtureId.slice(0, 8)}`
      hostToken = randomBytes(32).toString('hex')
      workspaceId = `ws-${fixtureId.slice(0, 8)}`
      checkoutRoot = root
      herdr = features.terminal_recorder ? createHerdrEnv() : null

      const tokenFile = path.join(root, '.host-token')
      fs.writeFileSync(tokenFile, `${hostToken}\n`, { mode: 0o600 })

      hostEnv = {
        ...process.env,
        ...(herdr ? herdr.env : {}),
        NO_PROXY: '127.0.0.1,localhost',
        no_proxy: '127.0.0.1,localhost',
        THEOREM_ENVIRONMENT_LISTEN: `127.0.0.1:${port}`,
        THEOREM_ENVIRONMENT_ROOT: root,
        THEOREM_ENVIRONMENT_TENANT: tenant,
        THEOREM_ENVIRONMENT_TOKEN_FILE: tokenFile,
        THEOREM_ENVIRONMENT_HOST_ORIGIN: origin,
      }
      delete hostEnv.HTTP_PROXY
      delete hostEnv.HTTPS_PROXY
      delete hostEnv.http_proxy
      delete hostEnv.https_proxy

      hostProc = spawn(HOST_BIN, ['--http'], {
        env: hostEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let hostStderr = ''
      hostProc.stderr.on('data', (chunk) => {
        hostStderr += chunk.toString()
      })

      try {
        await waitForHost(origin, hostToken, tenant)
      } catch (err) {
        hostProc.kill('SIGKILL')
        throw new Error(`${err.message}\nstderr: ${hostStderr}`)
      }
    }

    const createdPaths = []
    let gitBase = null
    const checkouts = {}
    const openWs = async (wsId, filesMap) => {
      const res = await fetch(`${origin}/api/environment/v1/workspaces`, {
        signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
        method: 'POST',
        headers: {
          Authorization: `Bearer ${hostToken}`,
          'x-theorem-tenant': tenant,
          'x-theorem-actor': principalId,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ workspace_id: wsId }),
      })
      if (!res.ok) {
        throw new Error(`Failed to open workspace ${wsId}: ${res.status} ${await res.text()}`)
      }
      // The checkout the host verified for this workspace: its primary root as workspace.describe
      // reports it (a rebound workspace's root is wherever it was bound), else the host's own layout.
      // Fails closed: no description, no primary root, or a root outside the sandbox writes nothing.
      const described = await hostOp({ origin, hostToken, tenant }, wsId, 'workspace.describe', {}, principalId)
      if (!described.ok) {
        throw new BlockedError(`workspace.describe for ${wsId} failed (${described.status}); the fixture does not guess its checkout`)
      }
      const checkout = (described.body?.roots ?? []).find((r) => r.kind === 'primary')?.path
      if (!checkout) throw new BlockedError(`workspace.describe for ${wsId} names no primary root`)
      assertSandboxed(checkout, mounted ? [UI_HOST_ROOT, UI_SANDBOX_ROOT] : [checkoutRoot])
      checkouts[wsId] = checkout
      const refs = {}
      for (const [name, b64Str] of Object.entries(filesMap)) {
        const dest = within(checkout, name)
        if (mounted && fs.existsSync(dest)) {
          throw new Error(`Refusing to overwrite ${dest} in the shared stack workspace; release the earlier fixture`)
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.writeFileSync(dest, Buffer.from(b64Str, 'base64'))
        createdPaths.push(dest)
        refs[name] = {
          kind: 'file',
          workspace_id: wsId,
          resource_id: name,
          path: name,
        }
      }
      if (features.git_tracked && wsId === workspaceId) {
        // The mounted sandbox clone already is a repository: these files are committed there with an
        // explicit pathspec, only when nothing else is staged, and release returns HEAD to this base.
        if (!mounted) throw new BlockedError('git_tracked is for the mounted sandbox clone; use git for a fixture repository')
        if (runGit(checkout, ['diff', '--cached', '--name-only']).trim()) {
          throw new BlockedError(`The sandbox ${checkout} has staged changes that are not this fixture's; refusing to commit beside them`)
        }
        gitBase = { checkout, head: runGit(checkout, ['rev-parse', 'HEAD']).trim(), names: Object.keys(filesMap) }
        runGit(checkout, ['add', '--', ...Object.keys(filesMap)])
        runGit(checkout, ['commit', '-m', `acceptance fixture ${fixtureId}`, '--', ...Object.keys(filesMap)])
      }
      if (features.git && wsId === workspaceId) {
        if (fs.existsSync(path.join(checkout, '.git'))) {
          throw new BlockedError(`The workspace checkout ${checkout} already has a repository; the git fixture needs its own`)
        }
        runGit(checkout, ['init'])
        createdPaths.push(path.join(checkout, '.git'))
        runGit(checkout, ['add', ...Object.keys(filesMap)])
        runGit(checkout, ['commit', '-m', 'initial fixture'])
      }
      for (const name of Object.keys(filesMap)) {
        const opened = await hostOp(
          { origin, hostToken, tenant },
          wsId,
          'documents.open',
          { resource_id: name },
          principalId,
        )
        if (!opened.ok) {
          throw new Error(`documents.open failed for ${name}: ${JSON.stringify(opened.body)}`)
        }
      }
      return { checkout, refs }
    }

    // Paths the fixture's own program will write in the checkout (a build's binary and debug symbols):
    // refused when something is already there, and removed with the fixture's files at release.
    const outputs = (params.outputs ?? []).map(String)
    if (outputs.length && !mounted) throw new BlockedError('outputs are for the mounted sandbox clone')
    let primary
    try {
      if (outputs.length) {
        const described = await hostOp({ origin, hostToken, tenant }, workspaceId, 'workspace.describe', {}, principalId)
        const checkout = (described.body?.roots ?? []).find((r) => r.kind === 'primary')?.path
        if (!described.ok || !checkout) throw new BlockedError(`workspace.describe for ${workspaceId} names no primary root for the outputs`)
        assertSandboxed(checkout, [UI_HOST_ROOT, UI_SANDBOX_ROOT])
        for (const name of outputs) {
          const dest = within(checkout, name)
          if (fs.existsSync(dest)) throw new Error(`Refusing output ${dest}: something is already there in the shared stack workspace`)
        }
        // Registered first, so they are removed last (release removes in reverse), after the files inside them.
        createdPaths.push(...outputs.map((name) => within(checkout, name)))
      }
      primary = await openWs(workspaceId, params.files || {})
    } catch (error) {
      // A setup that fails part way leaves nothing behind in the shared sandbox.
      if (gitBase) {
        try {
          runGit(gitBase.checkout, ['reset', '--quiet', 'HEAD', '--', ...gitBase.names])
          if (runGit(gitBase.checkout, ['rev-parse', 'HEAD']) !== gitBase.head) {
            runGit(gitBase.checkout, ['reset', '--quiet', '--keep', gitBase.head])
          }
        } catch {}
      }
      if (mounted) for (const p of createdPaths.reverse()) fs.rmSync(p, { recursive: true, force: true })
      throw error
    }
    let secondWorkspace = undefined
    if (features.second_workspace) {
      const ws2 = `ws2-${fixtureId.slice(0, 8)}`
      const sec = await openWs(ws2, {
        'unrelated.md': Buffer.from('unrelated\n').toString('base64'),
      })
      secondWorkspace = {
        workspace_id: ws2,
        checkout: sec.checkout,
        file: sec.refs['unrelated.md'],
      }
    }

    const fx = {
      fixtureId,
      root,
      checkoutRoot,
      checkouts,
      port,
      origin,
      tenant,
      hostToken,
      hostEnv,
      hostProc,
      herdr,
      workspaceId,
      checkout: primary.checkout,
      principalId,
      agentId,
      files: primary.refs,
      secondWorkspace,
      mounted,
      createdPaths,
      gitBase,
      terminal: null,
      blockDocument: null,
      // Routing only: which handles this adapter issued. No observation reads these.
      issuedViews: new Set(),
      handles: new Map(),
      gitPlans: new Map(),
    }

    if (features.terminal_recorder) {
      const recorderStatePath = path.join(root, 'pty-recorder-state.json')
      const openedTerm = await hostOp(
        fx,
        workspaceId,
        'terminal.open',
        {
          backend: 'herdr',
          argv: ['python3', RECORDER_SCRIPT, recorderStatePath],
          cols: 80,
          rows: 24,
        },
        principalId,
      )
      if (!openedTerm.ok) {
        if (hostProc) hostProc.kill('SIGKILL')
        stopHerdr(herdr)
        throw new Error(`Herdr terminal.open failed: ${JSON.stringify(openedTerm.body)}`)
      }
      await waitForRecorder(recorderStatePath, (st) => Boolean(st.process_id && st.incarnation), 10000)
      fx.terminal = {
        sessionId: openedTerm.body.session,
        recorderStatePath,
        expectedLines: 0,
      }
    }

    let blockDocumentRef = null
    if (features.block_document) {
      // Created through the product's own note owner client (Documents v2), which encodes the
      // canonical Loro block tree; the adapter builds no canonical bytes of its own.
      const markdown = [
        '# Architecture Design',
        '',
        `Canonical **block** reference to [spec 03](https://theorem.local/spec-03) (${fixtureId.slice(0, 8)}).`,
        '',
        '::: theorem-callout {tone=sage pinned=true}',
        'Preserved opaque payload',
        ':::',
        '',
      ].join('\n')
      const created = await mounted.page.evaluate(async (md) => {
        const notes = await import('/src/lib/theorem/notes.ts')
        const note = await notes.createNote(md)
        return { documentId: note.documentId, revision: note.revision }
      }, markdown)
      blockDocumentRef = {
        kind: 'block_document',
        workspace_id: workspaceId,
        resource_id: created.documentId,
        document_id: created.documentId,
      }
      fx.blockDocument = blockDocumentRef
    }

    fixtures.set(fixtureId, fx)

    const out = {
      fixture_id: fixtureId,
      workspace_id: workspaceId,
      principal_id: principalId,
      files: primary.refs,
    }
    if (agentId) out.agent_id = agentId
    if (blockDocumentRef) out.block_document = blockDocumentRef
    if (fx.terminal) {
      out.terminal = {
        session_id: fx.terminal.sessionId,
        backend: 'herdr',
      }
    }
    if (secondWorkspace) {
      out.second_workspace = {
        workspace_id: secondWorkspace.workspace_id,
        file: secondWorkspace.file,
      }
    }
    return out
  }

  if (method === 'fixture.release') {
    let leftover = []
    const fx = fixtures.get(params.fixture_id)
    if (fx) {
      if (fx.hostProc) {
        try {
          fx.hostProc.kill('SIGTERM')
        } catch {}
        stopHerdr(fx.herdr)
      } else {
        // Shared stack: remove only what this fixture made.
        if (fx.arrangement) {
          const undone = await restoreArrangement(fx).catch((error) => `${error}`)
          if (undone !== true) leftover.push(`arrangement:${fx.arrangement.path} not restored: ${String(undone).slice(0, 300)}`)
        }
        if (fx.debugSession) {
          // The host's debug session this fixture started ends with it (a terminate the panel did not send).
          await hostOp(fx, fx.workspaceId, 'debug.request', { command: 'disconnect', arguments: { terminateDebuggee: true }, session: fx.debugSession }, fx.principalId).catch(() => {})
        }
        if (fx.terminal) {
          await hostOp(fx, fx.workspaceId, 'terminal.kill', { session: fx.terminal.sessionId }, fx.principalId).catch(() => {})
        }
        const made = fx.createdPaths.reverse()
        const remove = () => {
          for (const p of made) {
            try {
              fs.rmSync(p, { recursive: true, force: true })
            } catch {}
          }
        }
        if (fx.gitBase) {
          // Back to the base only when every commit since it touched this fixture's paths alone;
          // otherwise the sandbox is left as it is and reported.
          const { checkout, head, names } = fx.gitBase
          const touched = runGit(checkout, ['diff', '--name-only', head, 'HEAD']).split('\n').filter(Boolean)
          if (touched.every((name) => names.includes(name))) {
            try {
              // The fixture's own paths only: their index and working changes go, then HEAD returns.
              runGit(checkout, ['reset', '--quiet', 'HEAD', '--', ...names])
              runGit(checkout, ['checkout', 'HEAD', '--', ...names])
              runGit(checkout, ['reset', '--quiet', '--keep', head])
            } catch (error) {
              leftover.push(`git:${checkout} not returned to ${head}: ${String(error).slice(0, 200)}`)
            }
          } else {
            leftover.push(`git:${checkout} HEAD moved with paths outside the fixture: ${touched.join(', ')}`)
          }
        }
        remove()
        // A path something writes back after it was removed is reported, then removed again: the
        // sandbox is left clean, and the write is not hidden.
        const reappeared = new Set()
        const until = Date.now() + 3000
        while (Date.now() < until) {
          await new Promise((r) => setTimeout(r, 250))
          for (const p of made) if (fs.existsSync(p)) reappeared.add(p)
          remove()
        }
        leftover.push(...reappeared)
      }
      try {
        fs.rmSync(fx.root, { recursive: true, force: true })
      } catch {}
      fixtures.delete(params.fixture_id)
    }
    return leftover.length ? { released: true, reappeared_after_removal: leftover } : { released: true }
  }

  const fx = fixtures.get(params.fixture_id)
  if (!fx) throw new Error(`Unknown fixture_id: ${params.fixture_id}`)

  if (method.startsWith('observe.')) {
    requireReal(method, {
      host: true,
      browser: Boolean(fx.mounted),
      terminal: Boolean(fx.terminal),
      build: true,
    })
  }

  if (method === 'fault.arm') {
    throw new BlockedError(`fault.arm (${params.boundary}) needs the save path through the mounted editor, which is not wired`)
  }

  if (method === 'fault.trigger') {
    if (params.boundary === 'owner-response' && params.mode === 'drop-after-commit') {
      // The next request for `operation` reaches the owner for real; its answer is then cut before the
      // mounted page reads it, as a lost response would be. What the owner answered is kept as the receipt.
      if (!fx.mounted) throw new BlockedError(`owner-response ${MOUNT_ONLY}`)
      const operation = String(params.operation ?? 'documents.edit')
      const pattern = `**/operations/${operation}*`
      fx.dropped ??= []
      // One request only (`times: 1`); unrouting from inside the handler would let Playwright fall the
      // in-flight route through to the network and the cut would never happen.
      const handler = async (route) => {
        let sent = null
        try {
          sent = JSON.parse(route.request().postData() ?? 'null')
        } catch {}
        let answer
        try {
          const response = await route.fetch({ timeout: 30_000 })
          answer = { status: response.status(), body: await response.text().catch(() => null) }
        } catch (error) {
          answer = { status: null, error: String(error).slice(0, 300) }
        }
        const cut = { operation, at_ms: Date.now(), operation_id: sent?.operation_id ?? null, base_revision: sent?.base_revision ?? null, ...answer }
        try {
          await route.abort('connectionreset')
          cut.cut = true
        } catch (error) {
          // The answer reached the page after all: recorded, so the journey cannot claim a cut that did not happen.
          cut.cut = false
          cut.cut_error = String(error).slice(0, 200)
        }
        fx.dropped.push(cut)
        // How the page settles the cut edit: every later answer for the same operation id, as the page read it.
        cut.retries = []
        const follow = async (response) => {
          const request = response.request()
          if (!request.url().includes(`/operations/${operation}`)) return
          let id = null
          try {
            id = JSON.parse(request.postData() ?? 'null')?.operation_id ?? null
          } catch {}
          if (id !== cut.operation_id) return
          let body = null
          try {
            body = await response.json()
          } catch {}
          cut.retries.push({ at_ms: Date.now(), status: response.status(), replayed: body?.replayed ?? null, revision: body?.revision ?? null, code: body?.code ?? body?.error?.code ?? null })
        }
        fx.mounted.page.on('response', follow)
      }
      await fx.mounted.page.route(pattern, handler, { times: 1 })
      return { triggered: true, armed: operation, path: 'mounted:page.route fetch-then-abort' }
    }
    if (params.boundary === 'owner-response' && params.mode === 'observe') {
      return { dropped: fx.dropped ?? [] }
    }
    if (params.boundary === 'browser-transport') {
      if (!fx.mounted) throw new BlockedError(`browser-transport ${MOUNT_ONLY}`)
      // A real transport cut of the mounted page: the browser context goes offline.
      await fx.mounted.context.setOffline(params.mode === 'disconnect')
      return { triggered: true, path: 'mounted:browser-context.setOffline' }
    }
    if (params.boundary === 'workspace-host' && params.mode === 'restart-with-surviving-core') {
      if (!fx.terminal) {
        throw new BlockedError('restart-with-surviving-core requires a Herdr terminal fixture')
      }
      if (!fx.hostProc) {
        throw new BlockedError('restart-with-surviving-core restarts only a host this adapter started; the shared stack host is not restarted here')
      }
      const beforeInfo = await fetchTerminalEpoch(fx, fx.terminal.sessionId)
      const prevEpoch = beforeInfo ? beforeInfo.epoch : 0
      const oldProc = fx.hostProc
      await new Promise((resolve) => {
        oldProc.once('exit', () => resolve())
        oldProc.kill('SIGKILL')
      })
      const newProc = spawn(HOST_BIN, ['--http'], {
        env: fx.hostEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stderr = ''
      newProc.stderr.on('data', (chunk) => {
        stderr += chunk.toString()
      })
      fx.hostProc = newProc
      try {
        await waitForHost(fx.origin, fx.hostToken, fx.tenant)
      } catch (err) {
        throw new Error(`Restarted theorem-ide-host did not become ready: ${err.message}\n${stderr}`)
      }
      const reopened = await fetch(`${fx.origin}/api/environment/v1/workspaces`, {
        signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
        method: 'POST',
        headers: {
          Authorization: `Bearer ${fx.hostToken}`,
          'x-theorem-tenant': fx.tenant,
          'x-theorem-actor': fx.principalId,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ workspace_id: fx.workspaceId }),
      })
      if (!reopened.ok) {
        throw new Error(`Workspace reopen after restart failed: ${reopened.status} ${await reopened.text()}`)
      }
      const deadline = Date.now() + 10000
      let adopted = null
      while (Date.now() < deadline) {
        const info = await fetchTerminalEpoch(fx, fx.terminal.sessionId)
        if (info && info.epoch > prevEpoch) {
          adopted = info
          break
        }
        await new Promise((r) => setTimeout(r, 50))
      }
      if (!adopted) {
        throw new Error(`Surviving Herdr terminal ${fx.terminal.sessionId} did not adopt with advanced epoch > ${prevEpoch}`)
      }
      return { triggered: true, binding_epoch: adopted.epoch }
    }
    throw new BlockedError(`fault.trigger (${params.boundary}:${params.mode}) is not wired`)
  }

  if (method === 'capture.start') {
    throw new BlockedError(`capture.start (${params.kind}) is not wired: no request capture of the current run exists`)
  }

  if (method === 'fixture.external_write') {
    const res = params.resource
    const abs = checkoutPath(fx, res)
    const before = fs.statSync(abs, { bigint: true })
    const data = Buffer.from(params.bytes_base64, 'base64')
    fs.writeFileSync(abs, data)
    if (params.preserve_mtime) {
      execFileSync('python3', [
        '-c',
        'import os, sys; os.utime(sys.argv[1], ns=(int(sys.argv[2]), int(sys.argv[3])))',
        abs,
        before.atimeNs.toString(),
        before.mtimeNs.toString(),
      ])
    }
    const after = fs.statSync(abs, { bigint: true })
    return {
      before_size: Number(before.size),
      after_size: Number(after.size),
      before_mtime_ns: JSON.rawJSON(before.mtimeNs.toString()),
      after_mtime_ns: JSON.rawJSON(after.mtimeNs.toString()),
    }
  }

  if (method === 'fixture.revoke') {
    throw new BlockedError('fixture.revoke needs the actual authorization owner; an adapter-side revocation list is not authority')
  }

  if (method === 'fixture.concurrent_git_stage') {
    const res = params.resource
    const abs = path.join(fx.checkout, res.resource_id)
    fs.writeFileSync(abs, Buffer.from(params.bytes_base64, 'base64'))
    runGit(fx.checkout, ['add', res.resource_id])
    return { staged: true }
  }

  if (method === 'owner.terminal.agent_claim') {
    const info = await fetchTerminalEpoch(fx, params.session_id)
    if (!info) throw new Error(`Unknown terminal session ${params.session_id}`)
    const resp = await hostOp(
      fx,
      fx.workspaceId,
      'terminal.control',
      {
        session: params.session_id,
        epoch: info.epoch,
        action: 'claim',
        run_id: params.actor_id,
      },
      params.actor_id,
    )
    if (!resp.ok) return { outcome: 'refused', code: resp.body?.code || 'refused' }
    return {
      outcome: 'accepted',
      claim: {
        run_id: params.actor_id,
        control_id: resp.body.control_id,
        epoch: info.epoch,
      },
    }
  }

  if (method === 'owner.terminal.agent_input') {
    const info = await fetchTerminalEpoch(fx, params.session_id)
    if (!info) throw new Error(`Unknown terminal session ${params.session_id}`)
    const claim = params.claim || {}
    const opId = `agent-in-${randomUUID()}`
    const resp = await hostOp(
      fx,
      fx.workspaceId,
      'terminal.input',
      {
        session: params.session_id,
        epoch: info.epoch,
        kind: 'agent',
        run_id: claim.run_id,
        control_id: claim.control_id,
        input_id: opId,
        bytes: params.text,
      },
      claim.run_id || fx.agentId || fx.principalId,
    )
    if (!resp.ok || resp.body?.accepted === false) {
      return { outcome: 'refused', operation_id: opId, code: resp.body?.code || 'terminal_control_refused' }
    }
    if (fx.terminal && params.text.includes('\n')) {
      fx.terminal.expectedLines += params.text.split('\n').length - 1
      await waitForRecorder(
        fx.terminal.recorderStatePath,
        (st) => st.lines.length >= fx.terminal.expectedLines,
        5000,
      )
    }
    return { outcome: 'accepted', operation_id: opId }
  }

  // Adapter extension: a topic config written through the topic owner's native upsertTopic as the signed-in
  // person (the seed for the prepared-intelligence journey); the owner's answer is returned as it came.
  if (method === 'owner.topic.upsert') {
    if (!fx.mounted) throw new BlockedError(`owner.topic.upsert ${MOUNT_ONLY}`)
    const read = await fx.mounted.graphql('mutation($config: JSON!) { upsertTopic(config: $config) }', { config: params.config }, { mutation: true })
    return { ...read, evidence: evidenceOf(['owner'], `owner:${UI_ORIGIN}/graphql upsertTopic`, `topic-${params.config?.id}`, read) }
  }

  // Adapter extension: a source change reported to the topic owner (triggerTopicsForEvent), as the graph reports
  // one; the scheduler takes the topic on its next tick.
  if (method === 'owner.topic.trigger') {
    if (!fx.mounted) throw new BlockedError(`owner.topic.trigger ${MOUNT_ONLY}`)
    // Literals, as the owner's own tests write this mutation: JSON.stringify quotes each value safely.
    const q = (v) => JSON.stringify(v)
    const read = await fx.mounted.graphql(
      `mutation { triggerTopicsForEvent(nodeId: ${q(String(params.node_id))}, labels: ${q((params.labels ?? []).map(String))}, changedProperties: ${q((params.changed_properties ?? []).map(String))}) }`,
      {},
      { mutation: true },
    )
    return { ...read, evidence: evidenceOf(['owner'], `owner:${UI_ORIGIN}/graphql triggerTopicsForEvent`, `trigger-${params.node_id}`, read) }
  }

  // Adapter extension: the dependency-watch owner's explicit run (runDependencyWatch), the same mutation
  // Review's Run now sends (src/lib/theorem/dependency-watch.ts); the owner's answer (stage, commit, view) is
  // returned as it came, refusals included.
  if (method === 'owner.watch.run') {
    if (!fx.mounted) throw new BlockedError(`owner.watch.run ${MOUNT_ONLY}`)
    const started = Date.now()
    const read = await fx.mounted.graphql('mutation($topicId: String!) { runDependencyWatch(topicId: $topicId) }', { topicId: String(params.topic_id) }, { mutation: true })
    const timed = { ...read, started_at_ms: started, answered_at_ms: Date.now() }
    return { ...timed, evidence: evidenceOf(['owner'], `owner:${UI_ORIGIN}/graphql runDependencyWatch(${params.topic_id})`, `watch-run-${params.topic_id}`, timed) }
  }

  if (method === 'owner.document.edit') {
    const res = params.resource
    const head = await hostOp(fx, res.workspace_id, 'documents.head', { resource_id: res.resource_id }, params.actor_id)
    if (!head.ok) return { outcome: 'refused', reason: JSON.stringify(head.body) }
    const opId = `owner-edit-${randomUUID()}`
    const edited = await hostOp(
      fx,
      res.workspace_id,
      'documents.edit',
      {
        resource_id: res.resource_id,
        operation_id: opId,
        base_revision: head.body.revision,
        edits: [{ start: params.range.start, end: params.range.end, insert: params.text }],
      },
      params.actor_id,
    )
    if (!edited.ok) return { outcome: 'refused', reason: JSON.stringify(edited.body) }
    return { outcome: 'accepted', operation_id: opId, revision: String(edited.body.revision) }
  }

  if (method === 'ui.action') {
    const act = params.action
    if (act === 'open') {
      const res = params.resource
      if (!fx.mounted) throw new BlockedError(`ui.action open ${MOUNT_ONLY}`)
      if (res?.kind === 'block_document') {
        throw new BlockedError('ui.action open of a native block document: /code mounts no block document view to open it in')
      }
      if (res?.workspace_id !== fx.mounted.workspaceId) {
        throw new BlockedError(`ui.action open: ${res?.workspace_id} is not the workspace the mounted /code page is bound to (${fx.mounted.workspaceId})`)
      }
      for (const [key, why] of [
        ['location', 'no mounted control opens a file at a typed location'],
        ['new_view', 'no mounted control places a second Editor for this request'],
        ['origin_control', 'no mounted origin control is wired for this request'],
      ]) {
        if (params[key]) throw new BlockedError(`ui.action open with ${key}: ${why}`)
      }
      if (params.placement && params.placement !== 'full') {
        throw new BlockedError(`ui.action open with placement ${params.placement}: no mounted placement control is wired`)
      }
      if (res.resource_id.includes('/')) {
        throw new BlockedError('ui.action open of a nested path: expanding Files folders is not wired')
      }
      await fx.mounted.openFromFiles(res.resource_id)
      const editors = (await fx.mounted.mounts()).filter(
        (m) => m.module === 'editor' && m.shown && m.editor_path === res.resource_id,
      )
      if (editors.length === 0) throw new Error(`No mounted Editor shows ${res.resource_id} after opening it from Files`)
      const viewId = `code:${editors[0].instance}`
      fx.issuedViews.add(viewId)
      return {
        outcome: 'accepted',
        operation_id: `open-${randomUUID()}`,
        view_id: viewId,
        path: 'mounted:/code Files row double press',
      }
    }

    // Adapter extension (not a contract action): a pointer press on a mounted view, the gesture a
    // person uses to put focus into it. The focus that results is read back, never assumed.
    if (act === 'press_view') {
      const instance = mountedView(fx, params.view_id)
      await fx.mounted.pressModule(instance)
      return { outcome: 'accepted', operation_id: `press-${randomUUID()}`, path: 'mounted:pointer press at the view centre' }
    }

    // Adapter extensions (not contract actions) for the IDE-068 route journey. Each drives a control a
    // person uses on the mounted page; what results is read back through observe.*, never assumed.
    if (act === 'navigate') {
      if (!fx.mounted) throw new BlockedError(`ui.action navigate ${MOUNT_ONLY}`)
      await fx.mounted.navigate(String(params.path))
      return { outcome: 'accepted', operation_id: `nav-${randomUUID()}`, path: 'mounted:page.goto' }
    }
    // Leaves /code for another page of the app, so no Code module stays mounted (what remains is read back
    // through observe.location's code_modules, never assumed).
    if (act === 'code.leave') {
      if (!fx.mounted) throw new BlockedError(`ui.action code.leave ${MOUNT_ONLY}`)
      const target = String(params.path ?? '/')
      if (/^\/code(\/|\?|$)/.test(target)) throw new Error(`code.leave needs a path outside /code, not ${target}`)
      await fx.mounted.page.goto(new URL(target, UI_ORIGIN).href, { waitUntil: 'domcontentloaded' })
      return { outcome: 'accepted', operation_id: `leave-${randomUUID()}`, path: 'mounted:page.goto outside /code' }
    }
    if (act === 'type') {
      if (!fx.mounted) throw new BlockedError(`ui.action type ${MOUNT_ONLY}`)
      await fx.mounted.page.keyboard.type(String(params.text ?? ''), { delay: 20 })
      return { outcome: 'accepted', operation_id: `type-${randomUUID()}`, path: 'mounted:keyboard to the focused control' }
    }
    if (act === 'tab.show' || act === 'tab.close') {
      const instance = mountedView(fx, params.view_id)
      if (act === 'tab.show') {
        await fx.mounted.showTab(instance)
        return { outcome: 'accepted', operation_id: `tab-${randomUUID()}`, path: 'mounted:tab press' }
      }
      const label = await fx.mounted.closeTab(instance)
      return { outcome: 'accepted', operation_id: `tab-${randomUUID()}`, label, path: 'mounted:tab bar Close' }
    }
    if (act === 'tab.reopen') {
      const instance = mountedView(fx, params.view_id)
      const via = await fx.mounted.reopenTab(String(params.label), instance, params.kind ? String(params.kind) : undefined)
      return { outcome: 'accepted', operation_id: `tab-${randomUUID()}`, path: `mounted:${via}` }
    }
    if (act === 'tabs.split' || act === 'tabs.maximize') {
      if (!fx.mounted) throw new BlockedError(`ui.action ${act} ${MOUNT_ONLY}`)
      const on = act === 'tabs.split' ? await fx.mounted.toggleSplit() : await fx.mounted.toggleMaximize()
      return { outcome: 'accepted', operation_id: `tabs-${randomUUID()}`, pressed: on, path: `mounted:tab bar ${act === 'tabs.split' ? 'Split' : 'Maximize'}` }
    }
    if (act === 'terminal.choose') {
      if (!fx.mounted) throw new BlockedError(`ui.action terminal.choose ${MOUNT_ONLY}`)
      await fx.mounted.chooseTerminalRow(String(params.option))
      fx.issuedViews.add('code:terminal')
      return { outcome: 'accepted', operation_id: `choose-${randomUUID()}`, view_id: 'code:terminal', path: 'mounted:Terminal chooser row press + Enter' }
    }
    if (act === 'project.switch') {
      if (!fx.mounted) throw new BlockedError(`ui.action project.switch ${MOUNT_ONLY}`)
      const { projectId, previousProjectId, rebound } = await fx.mounted.switchProject({ projectId: params.project_id, title: params.title })
      return {
        outcome: 'accepted',
        operation_id: `project-${randomUUID()}`,
        project_id: projectId,
        previous_project_id: previousProjectId,
        rebound,
        path: 'mounted:shell setProjectId',
      }
    }
    if (act === 'view.adopt') {
      // Names a mounted module this run will act on (code:<instance>) once a readback shows it mounted.
      if (!fx.mounted) throw new BlockedError(`ui.action view.adopt ${MOUNT_ONLY}`)
      const instance = String(params.view_id).replace(/^code:/, '')
      if (!(await fx.mounted.mounts()).some((m) => m.instance === instance)) throw new Error(`No mounted module ${instance}`)
      fx.issuedViews.add(`code:${instance}`)
      return { outcome: 'accepted', operation_id: `adopt-${randomUUID()}`, view_id: `code:${instance}`, path: 'mounted:module element' }
    }

    if (act === 'key') {
      if (!fx.mounted) throw new BlockedError(`ui.action key ${MOUNT_ONLY}`)
      await fx.mounted.page.keyboard.press(params.key)
      return { outcome: 'accepted', operation_id: `key-${randomUUID()}`, path: 'mounted:keyboard to the focused control' }
    }

    if (act === 'composer.set_draft') {
      if (!fx.mounted) throw new BlockedError(`ui.action composer.set_draft ${MOUNT_ONLY}`)
      await fx.mounted.setComposerDraft(String(params.text ?? ''))
      return { outcome: 'accepted', operation_id: `draft-${randomUUID()}`, path: 'mounted:typing into Message input' }
    }

    if (act === 'viewport') {
      if (!fx.mounted) throw new BlockedError(`ui.action viewport ${MOUNT_ONLY}`)
      const dpr = await fx.mounted.page.evaluate(() => window.devicePixelRatio)
      if (params.device_scale_factor && Number(params.device_scale_factor) !== dpr) {
        throw new BlockedError(`ui.action viewport: device_scale_factor ${params.device_scale_factor} needs a new browser context; the mounted page runs at ${dpr}`)
      }
      await fx.mounted.page.setViewportSize({ width: Number(params.width), height: Number(params.height) })
      return { outcome: 'accepted', operation_id: `vp-${randomUUID()}`, path: 'mounted:page.setViewportSize' }
    }

    // Save and undo go through the mounted Editor's own chords (document.save Mod+S, document.undo
    // Mod+Z; Mod is Cmd on a Mac page, Ctrl elsewhere): the view is given the keyboard the way a person
    // does (a press on it when it is not already focused), then the chord. What results is read back
    // through observe.view / observe.file / observe.disk / observe.operations, never assumed here.
    if (act === 'save' || act === 'undo') {
      const instance = mountedView(fx, params.view_id)
      const shown = (await fx.mounted.mounts()).find((m) => m.instance === instance && m.shown)
      if (!shown) throw new BlockedError(`ui.action ${act}: the view ${params.view_id} is not shown`)
      if (!shown.focused) await fx.mounted.pressModule(instance)
      await fx.mounted.page.keyboard.press(act === 'save' ? 'ControlOrMeta+s' : 'ControlOrMeta+z')
      return {
        outcome: 'accepted',
        operation_id: `${act}-${randomUUID()}`,
        path: `mounted:the Editor's document.${act} chord`,
      }
    }

    if (
      [
        'close_view',
        'edit.replace',
        'retry_save',
        'preview.open',
        'request_markdown_source',
        'editor.menu.open',
        'workspace.rebind',
      ].includes(act)
    ) {
      throw new BlockedError(
        `ui.action "${act}" must run through the mounted editor; that interaction is not wired, and the adapter's former buffer emulation was removed (TR-I04-04)`,
      )
    }

    if (act === 'agent.edit') {
      throw new BlockedError('ui.action agent.edit needs the genuine TermIDE-to-harness capability path; direct owner edits do not stand in for it')
    }

    if (act === 'git.stage') {
      const paths = (params.resources || []).map((r) => r.resource_id)
      runGit(fx.checkout, ['add', ...paths])
      return { outcome: 'accepted', operation_id: `git-stage-${randomUUID()}`, path: 'git-cli' }
    }

    if (act === 'git.prepare_commit') {
      const head = runGit(fx.checkout, ['rev-parse', 'HEAD'])
      const indexTree = runGit(fx.checkout, ['write-tree'])
      const planId = `git-plan-${randomUUID()}`
      fx.gitPlans.set(planId, { head, indexTree, message: params.message })
      return { plan_id: planId, head, index_tree: indexTree, path: 'git-cli' }
    }

    if (act === 'git.commit') {
      const plan = fx.gitPlans.get(params.plan_id)
      if (!plan) return { outcome: 'refused', code: 'unknown_plan' }
      const currentHead = runGit(fx.checkout, ['rev-parse', 'HEAD'])
      const currentTree = runGit(fx.checkout, ['write-tree'])
      if (currentHead !== plan.head || currentTree !== plan.indexTree) {
        return { outcome: 'refused', code: 'index_changed_since_review' }
      }
      runGit(fx.checkout, ['commit', '-m', plan.message])
      fx.gitPlans.delete(params.plan_id)
      return { outcome: 'accepted', operation_id: `git-commit-${randomUUID()}`, path: 'git-cli' }
    }

    if (act === 'terminal.attach') {
      const att = await hostOp(
        fx,
        fx.workspaceId,
        'terminal.attach',
        { session: params.session_id },
        fx.principalId,
      )
      if (!att.ok) throw new Error(`terminal.attach failed: ${JSON.stringify(att.body)}`)
      // A host attachment handle, not a mounted view: observe.view refuses it as blocked.
      const viewId = `attachment:${att.body.attachment}`
      fx.handles.set(viewId, { session_id: params.session_id, attachment: att.body.attachment })
      return { view_id: viewId, attachment: att.body.attachment, path: 'owner-api:host terminal.attach' }
    }

    const handle = (viewId) => {
      const h = fx.handles.get(viewId)
      if (!h) throw new BlockedError(`view ${viewId} is not a host terminal attachment this adapter made`)
      return h
    }

    if (act === 'terminal.input') {
      const v = handle(params.view_id)
      const info = await fetchTerminalEpoch(fx, v.session_id)
      if (!info) throw new Error(`Unknown terminal session ${v.session_id}`)
      const opId = params.operation_id || `term-in-${randomUUID()}`
      const resp = await hostOp(
        fx,
        fx.workspaceId,
        'terminal.input',
        {
          session: v.session_id,
          epoch: info.epoch,
          attachment: v.attachment,
          input_id: opId,
          kind: 'human',
          bytes: params.text,
        },
        fx.principalId,
      )
      if (!resp.ok || resp.body?.accepted === false) {
        return { outcome: 'refused', operation_id: opId, code: resp.body?.code || 'refused' }
      }
      if (fx.terminal && params.text.includes('\n')) {
        fx.terminal.expectedLines += params.text.split('\n').length - 1
        await waitForRecorder(
          fx.terminal.recorderStatePath,
          (st) => st.lines.length >= fx.terminal.expectedLines,
          5000,
        )
      }
      return { outcome: 'accepted', operation_id: opId, path: 'owner-api:host terminal.input' }
    }

    if (act === 'terminal.resize') {
      const v = handle(params.view_id)
      const info = await fetchTerminalEpoch(fx, v.session_id)
      if (!info) throw new Error(`Unknown terminal session ${v.session_id}`)
      const opId = params.operation_id || `term-resize-${randomUUID()}`
      const resp = await hostOp(
        fx,
        fx.workspaceId,
        'terminal.resize',
        {
          session: v.session_id,
          epoch: info.epoch,
          attachment: v.attachment,
          cols: params.cols,
          rows: params.rows,
        },
        fx.principalId,
      )
      if (!resp.ok) return { outcome: 'refused', operation_id: opId, code: resp.body?.code || 'refused' }
      if (fx.terminal) {
        await waitForRecorder(
          fx.terminal.recorderStatePath,
          (st) => st.size?.cols === params.cols && st.size?.rows === params.rows,
          5000,
        )
      }
      return { outcome: 'accepted', operation_id: opId, path: 'owner-api:host terminal.resize' }
    }

    if (act === 'terminal.hand_back') {
      const v = handle(params.view_id)
      const info = await fetchTerminalEpoch(fx, v.session_id)
      if (!info) throw new Error(`Unknown terminal session ${v.session_id}`)
      const opId = params.operation_id || `term-handback-${randomUUID()}`
      const resp = await hostOp(
        fx,
        fx.workspaceId,
        'terminal.control',
        {
          session: v.session_id,
          epoch: info.epoch,
          action: 'hand_back',
        },
        fx.principalId,
      )
      if (!resp.ok) return { outcome: 'refused', operation_id: opId, code: resp.body?.code || 'refused' }
      return { outcome: 'accepted', operation_id: opId, path: 'owner-api:host terminal.control' }
    }

    // Adapter extension (not a contract action, not a person's gesture): a file as it was at a Git
    // revision, revealed through the product's reveal bus (useFollow.requestReveal, historical: true),
    // the intent Review's "View snapshot" and agents send. What it mounts is read back, never assumed.
    if (act === 'reveal.historical') {
      if (!fx.mounted) throw new BlockedError(`ui.action reveal.historical ${MOUNT_ONLY}`)
      const res = params.resource
      const ack = await fx.mounted.revealHistorical({ workspaceId: res.workspace_id, path: res.resource_id, revision: String(params.revision) })
      return { outcome: ack?.ok ? 'accepted' : 'refused', acknowledgement: ack, operation_id: `reveal-${randomUUID()}`, path: 'mounted:useFollow.requestReveal (product reveal bus, historical)' }
    }

    // Adapter extensions (not contract actions) for the prepared-intelligence journey (IDE-015, IDE-072).
    if (act === 'search.rail') {
      if (!fx.mounted) throw new BlockedError(`ui.action search.rail ${MOUNT_ONLY}`)
      await fx.mounted.openSearchFromRail()
      return { outcome: 'accepted', operation_id: `search-rail-${randomUUID()}`, path: 'mounted:rail Search Everywhere button' }
    }
    if (act === 'search.choose') {
      if (!fx.mounted) throw new BlockedError(`ui.action search.choose ${MOUNT_ONLY}`)
      const text = await fx.mounted.chooseSearchResult(String(params.kind), Number(params.index ?? 0))
      return { outcome: 'accepted', operation_id: `search-choose-${randomUUID()}`, chosen: text, path: 'mounted:press on a Search Everywhere result' }
    }
    if (act === 'review.show') {
      if (!fx.mounted) throw new BlockedError(`ui.action review.show ${MOUNT_ONLY}`)
      await fx.mounted.showReview()
      return { outcome: 'accepted', operation_id: `review-show-${randomUUID()}`, path: 'mounted:Review tab' }
    }
    if (act === 'review.run_now') {
      if (!fx.mounted) throw new BlockedError(`ui.action review.run_now ${MOUNT_ONLY}`)
      const pressed = await fx.mounted.pressRunNow(String(params.topic_id))
      if (!pressed) return { outcome: 'refused', code: 'control_disabled', path: "mounted:Review prepared evidence's Run now" }
      return { outcome: 'accepted', operation_id: `run-now-${randomUUID()}`, path: "mounted:Review prepared evidence's Run now" }
    }

    if (act === 'review.source') {
      if (!fx.mounted) throw new BlockedError(`ui.action review.source ${MOUNT_ONLY}`)
      await fx.mounted.chooseReviewSource(String(params.label))
      return { outcome: 'accepted', operation_id: `review-source-${randomUUID()}`, path: "mounted:Review's source menu" }
    }
    if (act === 'review.stage') {
      if (!fx.mounted) throw new BlockedError(`ui.action review.stage ${MOUNT_ONLY}`)
      const pressed = await fx.mounted.stageInReview(String(params.path))
      if (!pressed) return { outcome: 'refused', code: 'control_absent', path: "mounted:Review's Stage" }
      return { outcome: 'accepted', operation_id: `review-stage-${randomUUID()}`, path: "mounted:Review's Stage" }
    }
    if (act === 'review.commit') {
      if (!fx.mounted) throw new BlockedError(`ui.action review.commit ${MOUNT_ONLY}`)
      const pressed = await fx.mounted.commitInReview(String(params.message))
      if (!pressed) return { outcome: 'refused', code: 'control_absent', path: "mounted:Review's Commit staged" }
      return { outcome: 'accepted', operation_id: `review-commit-${randomUUID()}`, path: "mounted:Review's Commit staged" }
    }

    // Adapter extensions (not contract actions) for the IDE-068 launch/debug journey. The arrangement is
    // setup through the page owner; every other action presses a control of the mounted Debug panel, and
    // what results is read back through observe.debug / observe.debug_host / observe.view, never assumed.
    if (act === 'code.arrange_debug') {
      if (!fx.mounted) throw new BlockedError(`ui.action code.arrange_debug ${MOUNT_ONLY}`)
      const arranged = await arrangeDebug(fx)
      fx.issuedViews.add('code:debug')
      return { outcome: 'accepted', operation_id: `arrange-${randomUUID()}`, view_id: 'code:debug', ...arranged, path: 'files-api:PUT /api/files/v1/content of Modes/code.page.json from the signed-in page, then reload' }
    }
    if (act === 'debug.configure') {
      if (!fx.mounted) throw new BlockedError(`ui.action debug.configure ${MOUNT_ONLY}`)
      const allowed = ['adapter', 'program', 'breakpoints', 'stopOnEntry']
      const fields = Object.fromEntries(Object.entries(params.fields ?? {}).filter(([k]) => allowed.includes(k)))
      await fx.mounted.debugConfigure(fields)
      return { outcome: 'accepted', operation_id: `debug-form-${randomUUID()}`, path: "mounted:typing into the Debug panel's form" }
    }
    if (act === 'debug.press') {
      if (!fx.mounted) throw new BlockedError(`ui.action debug.press ${MOUNT_ONLY}`)
      const control = String(params.control)
      const pressed = await fx.mounted.debugPress(control, Number(params.timeout_ms ?? 60_000))
      // The session a Start names on the host (debug:<adapter profile>), ended at release if still open.
      if (pressed && control === 'start' && params.session) fx.debugSession = String(params.session)
      if (pressed && control === 'stop') fx.debugSession = null
      if (!pressed) return { outcome: 'refused', code: 'control_disabled', path: `mounted:Debug ${control}` }
      return { outcome: 'accepted', operation_id: `debug-${control}-${randomUUID()}`, path: `mounted:Debug ${control}` }
    }
    if (act === 'debug.frame') {
      if (!fx.mounted) throw new BlockedError(`ui.action debug.frame ${MOUNT_ONLY}`)
      const pressed = await fx.mounted.debugPressFrame({ index: params.index, name: params.name })
      return { outcome: 'accepted', operation_id: `debug-frame-${randomUUID()}`, pressed, path: "mounted:press on a Debug call stack frame" }
    }
    // The refusal control: the signed-in page asks the server to load a debug adapter by naming an
    // executable (command/args) instead of a profile id. The server's answer is returned as it came.
    if (act === 'debug.attach_command') {
      if (!fx.mounted) throw new BlockedError(`ui.action debug.attach_command ${MOUNT_ONLY}`)
      const body = { command: String(params.command), args: params.args ?? [] }
      const answer = await fx.mounted.signedInFetch('POST', `/api/environment/v1/workspaces/${encodeURIComponent(fx.mounted.workspaceId)}/debug-adapter`, body)
      return { outcome: answer.ok ? 'accepted' : 'refused', status: answer.status, answer: answer.body, sent: body, path: 'mounted:signed-in page POST debug-adapter' }
    }

    throw new BlockedError(`ui.action "${act}" is not wired to a mounted interaction`)
  }

  if (method === 'observe.debug') {
    if (!fx.mounted) throw new BlockedError(`observe.debug ${MOUNT_ONLY}`)
    const shown = await fx.mounted.debug()
    if (!shown.mounted) throw new BlockedError('observe.debug: no Debug panel is mounted on /code')
    return { ...shown, evidence: evidenceOf(['dom'], `mounted:${UI_ORIGIN}/code Debug panel`, 'debug', shown) }
  }

  // The host's debug session, read with the host credential and no browser: its threads and DAP event
  // list, and for the stopped thread (or `thread_id`) the stack, the top frame's scopes and the first
  // scope's variables. Only reads are sent (threads, stackTrace, scopes, variables).
  if (method === 'observe.debug_host') {
    const session = String(params.session)
    const threads = await hostDebug(fx, session, 'threads')
    const raw = { threads }
    const out = { session, status: threads.status, ok: threads.ok }
    if (threads.ok) {
      const events = Array.isArray(threads.body?.events) ? threads.body.events : []
      out.threads = threads.body?.body?.threads ?? []
      out.event_names = events.map((e) => e?.event)
      out.process = events.filter((e) => e?.event === 'process').map((e) => e.body ?? {})
      out.stopped = events.filter((e) => e?.event === 'stopped').map((e) => e.body ?? {})
      out.exited = events.filter((e) => e?.event === 'exited').map((e) => e.body ?? {})
      out.output = events.filter((e) => e?.event === 'output').map((e) => ({ category: e.body?.category ?? null, output: e.body?.output ?? '' }))
      const threadId = params.thread_id ?? out.stopped.at(-1)?.threadId ?? out.threads[0]?.id
      if (threadId !== undefined && out.threads.length > 0) {
        const stack = await hostDebug(fx, session, 'stackTrace', { threadId })
        raw.stack = stack
        out.frames = (stack.body?.body?.stackFrames ?? []).map((f) => ({ name: f.name, line: f.line, source: f.source?.path ?? null }))
        const top = stack.body?.body?.stackFrames?.[0]
        if (top) {
          const scopes = await hostDebug(fx, session, 'scopes', { frameId: top.id })
          raw.scopes = scopes
          const first = scopes.body?.body?.scopes?.[0]
          if (first) {
            const vars = await hostDebug(fx, session, 'variables', { variablesReference: first.variablesReference })
            raw.variables = vars
            out.scope = first.name
            out.variables = (vars.body?.body?.variables ?? []).map((v) => ({ name: v.name, value: v.value }))
          }
        }
      }
    } else {
      out.refusal = threads.body
    }
    return { ...out, evidence: evidenceOf(['owner'], `owner-api:${fx.origin} debug.request (threads, stackTrace, scopes, variables)`, 'debug-host', raw) }
  }

  if (method === 'observe.review') {
    if (!fx.mounted) throw new BlockedError(`observe.review ${MOUNT_ONLY}`)
    const shown = await fx.mounted.reviewShown()
    if (!shown) throw new BlockedError('observe.review: no Review panel is mounted')
    return { ...shown, evidence: evidenceOf(['dom'], 'mounted:/code Review panel', 'review', shown) }
  }

  if (method === 'observe.file') {
    const res = params.resource
    const head = await hostOp(fx, res.workspace_id, 'documents.head', { resource_id: res.resource_id }, fx.principalId)
    if (!head.ok) throw new Error(`observe.file failed: ${JSON.stringify(head.body)}`)
    const bytes = Buffer.from(head.body.text || '', 'utf8')
    return {
      workspace_id: res.workspace_id,
      resource_id: res.resource_id,
      revision: String(head.body.revision),
      bytes_base64: bytes.toString('base64'),
      sha256: sha256Bytes(bytes),
      evidence: evidenceOf(['owner'], 'theorem-ide-host:documents.head', `file-${res.resource_id}`, head),
    }
  }

  if (method === 'observe.disk') {
    const res = params.resource
    const abs = checkoutPath(fx, res)
    const bytes = fs.readFileSync(abs)
    return {
      workspace_id: res.workspace_id,
      resource_id: res.resource_id,
      readback_kind: 'filesystem',
      bytes_base64: bytes.toString('base64'),
      sha256: sha256Bytes(bytes),
      evidence: evidenceOf(['fs'], `filesystem:${abs}`, `disk-${res.resource_id}`, {
        path: abs,
        bytes_base64: bytes.toString('base64'),
      }),
    }
  }

  if (method === 'observe.operations') {
    const res = params.resource
    const hist = await hostOp(fx, res.workspace_id, 'documents.history', { resource_id: res.resource_id }, fx.principalId)
    if (!hist.ok) throw new Error(`documents.history failed: ${JSON.stringify(hist.body)}`)
    // One event per committed owner revision carrying an operation identity; nothing from adapter receipts.
    // `revisions` counts the committed revisions bearing the id: more than one is an operation applied twice.
    const events = []
    for (const rev of hist.body?.revisions || []) {
      if (!rev.operation_id) continue
      const seen = events.find((e) => e.operation_id === rev.operation_id)
      if (seen) {
        seen.revisions += 1
        continue
      }
      events.push({
        operation_id: rev.operation_id,
        outcome: 'accepted',
        resource_id: res.resource_id,
        actor_id: rev.actor,
        accepted_revision: String(rev.revision),
        revisions: 1,
      })
    }
    return {
      events,
      evidence: evidenceOf(['owner'], 'theorem-ide-host:documents.history', `ops-${res.resource_id}`, hist),
    }
  }

  if (method === 'observe.view') {
    const instance = mountedView(fx, params.view_id)
    const all = await fx.mounted.mounts()
    const matches = all.filter((m) => m.instance === instance)
    const accessible = await fx.mounted.focusedAccessible()
    const raw = { mounts: all, focused_accessible: accessible }
    const base = {
      view_id: params.view_id,
      // How many mounted elements carry this view identity; more than one is a duplicate mount.
      mounted_elements: matches.length,
      unavailable: {
        caret: 'the mounted editor exposes no caret readback',
        local_bytes_base64: 'the mounted editor exposes its rendered cells, not its buffer bytes',
        menu_open: 'no mounted editor menu readback is wired',
        connectivity: 'no mounted connectivity indicator readback is wired',
        execution_claim: 'no mounted execution claim readback is wired',
      },
    }
    if (matches.length === 0) {
      return {
        ...base,
        mounted: false,
        evidence: evidenceOf(['dom', 'a11y'], `mounted:${UI_ORIGIN}/code`, `view-${instance}`, raw),
      }
    }
    const m = matches.find((x) => x.shown) ?? matches[0]
    // A file shown at a revision is historical whichever panel draws it (the Editor shows it in a
    // separate read-only pane and hides its live panel meanwhile).
    const editorKind =
      m.editor_historical === 'true'
        ? 'historical'
        : m.panel_kind === 'document'
          ? 'source'
          : m.panel_kind === 'shell'
          ? 'terminal'
          : m.panel_kind ?? m.module
    return {
      ...base,
      instance_id: m.runtime,
      resource: m.editor_path
        ? { kind: 'file', workspace_id: m.workspace_id, resource_id: m.editor_path, path: m.editor_path }
        : null,
      mounted: true,
      visible: m.shown,
      focused: m.focused,
      focused_accessible: m.focused ? accessible : null,
      editor_kind: editorKind,
      dirty: m.editor_modified === 'true',
      accessible_input: m.input_label,
      rect: m.rect,
      rendered_text: m.rendered_text,
      module_text: m.module_text,
      hidden_panels: m.hidden_panels,
      writable_inputs: m.writable_inputs,
      readonly_marks: m.readonly_marks,
      text_fields: m.text_fields,
      evidence: evidenceOf(['dom', 'a11y'], `mounted:${UI_ORIGIN}/code`, `view-${instance}`, raw),
    }
  }

  if (method === 'observe.instances') {
    const all = await fx.mounted.mounts()
    const seen = new Map()
    for (const m of all) {
      if (m.runtime && !seen.has(m.runtime)) seen.set(m.runtime, m.workspace_id)
    }
    return {
      instances: [...seen].map(([instance_id, workspace_id]) => ({ instance_id, workspace_id })),
      evidence: evidenceOf(['dom'], `mounted:${UI_ORIGIN}/code data-workspace-runtime`, 'instances', { mounts: all }),
    }
  }

  if (method === 'observe.search') {
    const search = await fx.mounted.search()
    search.focus_accessible = await fx.mounted.focusedAccessible()
    return { ...search, evidence: evidenceOf(['dom', 'a11y'], `mounted:${UI_ORIGIN}/code [data-search-everywhere]`, 'search', search) }
  }

  if (method === 'observe.prepared_evidence') {
    const read = await fx.mounted.preparedEvidence()
    return { ...read, evidence: evidenceOf(['dom'], `mounted:${UI_ORIGIN}/code [data-code-module=review] [data-prepared-evidence]`, 'prepared-evidence', read) }
  }

  if (method === 'observe.presentation') {
    const instance = mountedView(fx, params.view_id)
    const read = await fx.mounted.presentation(instance)
    return {
      view_id: params.view_id,
      ...read,
      evidence: evidenceOf(['dom', 'a11y'], `mounted:${UI_ORIGIN}/code [data-module-instance=${instance}] [data-semantic-overlay] + Accessibility.getFullAXTree`, `presentation-${instance}`, read),
    }
  }

  if (method === 'observe.watch') {
    const topicId = String(params.topic_id)
    const read = await fx.mounted.graphql('query($topicId: String!) { dependencyWatch(topicId: $topicId) }', { topicId })
    return {
      topic_id: topicId,
      watch: read.data?.dependencyWatch ?? null,
      errors: read.errors ?? null,
      evidence: evidenceOf(['owner'], `owner:${UI_ORIGIN}/graphql dependencyWatch(${topicId})`, `watch-${topicId}`, read),
    }
  }

  // The loopback source server's own request log (release-notes-pages.mjs appends every request it answers):
  // which pages the owner fetched, and when, as the publisher saw it.
  if (method === 'observe.source_requests') {
    const dir = process.env.THEOREM_SOURCE_PAGES_DIR
    if (!dir) throw new BlockedError('observe.source_requests needs THEOREM_SOURCE_PAGES_DIR (the loopback page server PAGES_DIR)')
    const prefix = `/${String(params.page_prefix ?? '')}`
    const lines = fs.existsSync(path.join(dir, 'requests.ndjson')) ? fs.readFileSync(path.join(dir, 'requests.ndjson'), 'utf8').split('\n').filter(Boolean) : []
    const requests = lines.map((l) => JSON.parse(l)).filter((r) => String(r.url ?? '').startsWith(prefix))
    const read = { page_prefix: prefix, requests }
    return { ...read, evidence: evidenceOf(['fs'], `file:${path.join(dir, 'requests.ndjson')}`, `source-requests-${params.page_prefix}`, read) }
  }

  if (method === 'observe.topic') {
    const topicId = String(params.topic_id)
    const read = await fx.mounted.graphql('query($topicId: String!) { topic(topicId: $topicId) }', { topicId })
    return {
      topic_id: topicId,
      topic: read.data?.topic ?? null,
      errors: read.errors ?? null,
      evidence: evidenceOf(['owner'], `owner:${UI_ORIGIN}/graphql topic(${topicId})`, `topic-read-${topicId}`, read),
    }
  }

  if (method === 'observe.location') {
    const location = await fx.mounted.location()
    return {
      ...location,
      evidence: evidenceOf(['dom'], `mounted:${UI_ORIGIN} window.location`, 'location', location),
    }
  }

  if (method === 'observe.layout') {
    const layout = await fx.mounted.layout()
    return {
      ...layout,
      evidence: evidenceOf(['dom', 'hit_test', 'a11y'], `mounted:${UI_ORIGIN}/code`, 'layout', layout),
    }
  }

  if (method === 'observe.block_document') {
    const res = params.resource
    const documentId = res?.document_id ?? res?.resource_id
    const read = await fx.mounted.page.evaluate(async (id) => {
      const response = await fetch(
        `/api/documents/v2/documents/${encodeURIComponent(id)}?schema=${encodeURIComponent('theorem-document/2')}`,
        { headers: { Accept: 'application/json' } },
      )
      return { status: response.status, body: await response.text() }
    }, documentId)
    if (read.status !== 200) {
      throw new Error(`Document owner refused ${documentId}: ${read.status} ${read.body.slice(0, 300)}`)
    }
    const owner = JSON.parse(read.body)
    const snapshot = owner.document ?? owner
    let canonical = null
    if (snapshot.canonical?.placement === 'inline' && snapshot.canonical.bytesBase64) {
      const doc = new LoroDoc()
      doc.import(Buffer.from(snapshot.canonical.bytesBase64, 'base64'))
      canonical = doc.toJSON()
    }
    if (!canonical) {
      throw new BlockedError(`observe.block_document: the owner returned ${snapshot.canonical?.placement ?? 'no'} canonical placement; only inline canonical bytes are read`)
    }
    return {
      resource: res,
      document_id: snapshot.documentId ?? documentId,
      revision: typeof snapshot.revision === 'string' ? snapshot.revision : JSON.stringify(snapshot.revision),
      canonical,
      canonical_sha256: sha256Bytes(Buffer.from(snapshot.canonical.bytesBase64, 'base64')),
      evidence: evidenceOf(['owner'], `owner:${UI_ORIGIN}/api/documents/v2/documents/${documentId}`, `block-${documentId}`, owner),
    }
  }

  if (method === 'observe.terminal_recorder') {
    const st = readRecorderState(fx.terminal.recorderStatePath)
    return {
      session_id: params.session_id,
      lines: st.lines,
      size: st.size,
      evidence: evidenceOf(['pty'], `pty-recorder:${fx.terminal.recorderStatePath}`, 'terminal-recorder', st),
    }
  }

  if (method === 'observe.process') {
    const st = readRecorderState(fx.terminal.recorderStatePath)
    const info = await fetchTerminalEpoch(fx, params.session_id)
    return {
      session_id: params.session_id,
      process_id: st.process_id,
      incarnation: st.incarnation,
      binding_epoch: info ? info.epoch : null,
      evidence: evidenceOf(['process', 'owner'], `process:${st.process_id}@herdr`, 'process', {
        recorder: st,
        host_terminal_row: info?.row ?? null,
      }),
    }
  }

  if (method === 'observe.network') {
    // What the mounted browser requested since it opened (or since `since_ms`, the session clock), as
    // Chromium reported it, with the page's frames now. Matching is the journey's; nothing is dropped here.
    const since = Number(params.since_ms ?? 0)
    const requests = fx.mounted.requests.filter((r) => r.at_ms >= since)
    const frames = await fx.mounted.frames()
    const read = { now_ms: Date.now() - fx.mounted.opened, since_ms: since, request_count: requests.length, requests, ...frames }
    return { ...read, evidence: evidenceOf(['network', 'dom'], 'mounted-browser:context-requests', 'network', read) }
  }

  if (method === 'observe.build') {
    const outPublic = path.join(UI_REPO, '.output', 'public')
    const outServer = path.join(UI_REPO, '.output', 'server')
    if (!fs.existsSync(outPublic) || !fs.existsSync(outServer)) {
      throw new BlockedError('Production build .output directory not found')
    }
    const walk = (dir, base) => {
      const acc = []
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) acc.push(...walk(full, base))
        else acc.push(path.relative(base, full))
      }
      return acc
    }
    const assetPaths = walk(outPublic, outPublic)
    const moduleNames = walk(outServer, outServer)
    // The server entry modules the build actually emitted, not a remembered list.
    const runtimeEntrypoints = fs
      .readdirSync(outServer, { withFileTypes: true })
      .filter((e) => e.isFile() && /\.m?js$/.test(e.name))
      .map((e) => path.join('.output/server', e.name))
    return {
      build_digest: sha256File(UI_WASM),
      asset_paths: assetPaths,
      module_names: moduleNames,
      runtime_entrypoints: runtimeEntrypoints,
      evidence: evidenceOf(['fs'], `build:${outPublic}`, 'build-inventory', { assetPaths, moduleNames, runtimeEntrypoints }),
    }
  }

  if (method === 'observe.git') {
    const head = runGit(fx.checkout, ['rev-parse', 'HEAD'])
    const index = runGit(fx.checkout, ['write-tree'])
    const names = Object.keys(fx.files)
    const headFiles = {}
    for (const name of names) {
      // A fixture file HEAD does not hold yet is reported absent, not read as a failure.
      try {
        headFiles[name] = execFileSync('git', ['show', `HEAD:${name}`], { cwd: fx.checkout, stdio: ['ignore', 'pipe', 'ignore'] }).toString('base64')
      } catch {
        headFiles[name] = null
      }
    }
    const read = {
      head,
      index,
      head_tree: runGit(fx.checkout, ['rev-parse', 'HEAD^{tree}']),
      head_subject: runGit(fx.checkout, ['log', '-1', '--format=%s']),
      head_parent: runGit(fx.checkout, ['rev-parse', 'HEAD~1']),
      // Only this fixture's paths: the rest of the checkout is not this journey's to read.
      staged: runGit(fx.checkout, ['diff', '--cached', '--name-only', '--', ...names]).split('\n').filter(Boolean),
      unstaged: runGit(fx.checkout, ['diff', '--name-only', '--', ...names]).split('\n').filter(Boolean),
      head_files: headFiles,
      // The whole checkout's status (paths only), so a journey can show that work it did not ask for edited
      // nothing in the workspace. The checkout is the fail-closed sandbox clone (assertSandboxed above).
      worktree_status: runGit(fx.checkout, ['status', '--porcelain=v1', '--untracked-files=all']).split('\n').filter(Boolean).slice(0, 500),
    }
    return { ...read, evidence: evidenceOf(['fs'], `git:${fx.checkout}`, 'git', read) }
  }

  throw new BlockedError(`Observation "${method}" has no real readback wired`)
}

async function dispatch(method, params) {
  const result = await handle(method, params)
  return method.startsWith('observe.') ? admitObservation(method, result) : result
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
const inflight = new Set()
rl.on('line', (line) => {
  const work = answer(line).finally(() => inflight.delete(work))
  inflight.add(work)
})
async function answer(line) {
  if (!line.trim()) return
  let req
  try {
    req = JSON.parse(line)
  } catch {
    return
  }
  const reply = { protocol: PROTOCOL, request_id: req.request_id }
  try {
    reply.result = await dispatch(req.method, req.params || {})
  } catch (err) {
    reply.error = {
      kind: err && err.isBlocked ? 'blocked' : 'infrastructure',
      reason: err instanceof Error ? err.message : String(err),
    }
  }
  process.stdout.write(`${JSON.stringify(reply)}\n`)
}
rl.on('close', async () => {
  await Promise.allSettled([...inflight])
  // The runner is gone: stop what this adapter started so no host or Herdr outlives it.
  for (const fx of fixtures.values()) {
    if (fx.hostProc) fx.hostProc.kill('SIGTERM')
    stopHerdr(fx.herdr)
  }
  if (mounted) await mounted.close()
  process.exit(0)
})
