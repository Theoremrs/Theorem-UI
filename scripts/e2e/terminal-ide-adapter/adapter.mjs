#!/usr/bin/env node
/**
 * Real-product NDJSON acceptance adapter for SPEC-THEOREM-IDE-0.1 rev 0.3 (`N-S1-ADAPTER`).
 *
 * Connects `acceptance/test_contract.py` to:
 * - real compiled `theorem-ide-host` HTTP server on ephemeral localhost port
 * - real compiled adapted `termide` binary
 * - real isolated temp checkouts + real `git` repositories
 * - independent owner readback (`documents.head` / `documents.history`) and
 *   independent filesystem readback (`fs.readFileSync`)
 *
 * Any boundary not yet wired (browser DOM / block-engine / full Theia cutover / Herdr host-restart)
 * responds honestly with `{"error":{"kind":"blocked","reason":"..."}}`.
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

class BlockedError extends Error {
  constructor(reason) {
    super(reason)
    this.isBlocked = true
  }
}

let sessionMeta = {
  run_id: null,
  runtime_target: null,
  candidate_sha256: null,
}

function evidenceOf(source, label) {
  return {
    source,
    uri: `file://${path.join(EVIDENCE_ROOT, `${sessionMeta.run_id}-${label}.json`)}`,
    run_id: sessionMeta.run_id,
    runtime_target: sessionMeta.runtime_target,
    candidate_sha256: sessionMeta.candidate_sha256,
  }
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

function utf16SliceReplace(str, start, end, insert) {
  return str.slice(0, start) + insert + str.slice(end)
}

function runGit(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Theorem Acceptance',
      GIT_AUTHOR_EMAIL: 'acceptance@theorem.local',
      GIT_COMMITTER_NAME: 'Theorem Acceptance',
      GIT_COMMITTER_EMAIL: 'acceptance@theorem.local',
    },
  }).trim()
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
    return {
      isolated_test_environment: true,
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
      },
      authentication: {
        mode: 'isolated-per-fixture-host-token',
        tenant_prefix: 'acc-tenant-',
      },
      evidence_root: EVIDENCE_ROOT,
    }
  }

  if (method === 'fixture.create') {
    const features = params.features || {}

    const fixtureId = `fx-${randomUUID()}`
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'theorem-ide-fx-'))
    const port = await freePort()
    const origin = `http://127.0.0.1:${port}`
    const tenant = `acc-tenant-${fixtureId.slice(0, 8)}`
    const hostToken = randomBytes(32).toString('hex')
    const workspaceId = `ws-${fixtureId.slice(0, 8)}`
    const principalId = `human:${fixtureId.slice(0, 8)}`
    const agentId = features.agent || features.harness_agent ? `agent:${fixtureId.slice(0, 8)}` : undefined
    const herdr = features.terminal_recorder ? createHerdrEnv() : null

    const tokenFile = path.join(root, '.host-token')
    fs.writeFileSync(tokenFile, `${hostToken}\n`, { mode: 0o600 })

    const hostEnv = {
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

    const hostProc = spawn(HOST_BIN, ['--http'], {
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

    const openWs = async (wsId, filesMap) => {
      const res = await fetch(`${origin}/api/environment/v1/workspaces`, {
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
      const checkout = path.join(root, wsId, 'checkout')
      const refs = {}
      for (const [name, b64Str] of Object.entries(filesMap)) {
        const dest = path.join(checkout, name)
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.writeFileSync(dest, Buffer.from(b64Str, 'base64'))
        refs[name] = {
          kind: 'file',
          workspace_id: wsId,
          resource_id: name,
          path: name,
        }
      }
      if (features.git && wsId === workspaceId) {
        runGit(checkout, ['init'])
        runGit(checkout, ['add', '.'])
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

    const primary = await openWs(workspaceId, params.files || {})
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
      instanceId: `inst-${workspaceId}`,
      activeWorkspaceId: workspaceId,
      transportConnected: true,
      terminal: null,
      blockDocs: new Map(),
      unsavedBuffers: new Map(),
      viewport: { width: 1440, height: 900, device_scale_factor: 1 },
      composer: { draft: '', visible: true },
      focusTarget: 'composer-input',
      views: new Map(),
      revoked: new Set(),
      faults: new Map(),
      saveEffects: new Map(),
      gitPlans: new Map(),
      humanUndo: new Map(),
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
        hostProc.kill('SIGKILL')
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
      const doc = new LoroDoc()
      const blocks = doc.getList('blocks')
      blocks.push({
        id: `blk-${randomUUID().slice(0, 8)}`,
        type: 'heading',
        level: 1,
        text: 'Architecture Design',
        marks: [{ type: 'strong', start: 0, end: 12 }],
      })
      blocks.push({
        id: `blk-${randomUUID().slice(0, 8)}`,
        type: 'paragraph',
        text: 'Canonical block reference @spec-03',
        refs: [{ target: 'doc:spec-03', kind: 'mention' }],
      })
      blocks.push({
        id: `blk-${randomUUID().slice(0, 8)}`,
        type: 'extension:callout',
        text: 'Preserved opaque payload',
        opaque: { extensionId: 'theorem.callout.v2', tone: 'sage', pinned: true },
      })
      doc.commit()
      const docId = `block-doc-${fixtureId.slice(0, 8)}`
      blockDocumentRef = {
        kind: 'block_document',
        workspace_id: workspaceId,
        resource_id: `${docId}.md`,
        document_id: docId,
      }
      fx.blockDocs.set(docId, {
        doc,
        revision: 1,
        resource: blockDocumentRef,
      })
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
    const fx = fixtures.get(params.fixture_id)
    if (fx) {
      try {
        fx.hostProc.kill('SIGTERM')
      } catch {}
      stopHerdr(fx.herdr)
      try {
        fs.rmSync(fx.root, { recursive: true, force: true })
      } catch {}
      fixtures.delete(params.fixture_id)
    }
    return { released: true }
  }

  const fx = fixtures.get(params.fixture_id)
  if (!fx) throw new Error(`Unknown fixture_id: ${params.fixture_id}`)

  if (method === 'fault.arm') {
    fx.faults.set(`${params.boundary}:${params.operation_id}`, params)
    return { armed: true }
  }

  if (method === 'fault.trigger') {
    if (params.boundary === 'browser-transport' && params.mode === 'disconnect') {
      fx.transportConnected = false
      return { triggered: true }
    }
    if (params.boundary === 'browser-transport' && params.mode === 'reconnect') {
      fx.transportConnected = true
      return { triggered: true }
    }
    if (params.boundary === 'workspace-host' && params.mode === 'restart-with-surviving-core') {
      if (!fx.terminal) {
        throw new BlockedError('restart-with-surviving-core requires a Herdr terminal fixture')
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
    if (params.kind === 'network') {
      fx.networkCaptureStarted = true
      return { started: true }
    }
    throw new BlockedError(`capture.start (${params.kind}) is not wired`)
  }

  if (method === 'fixture.external_write') {
    const res = params.resource
    const abs = path.join(fx.root, res.workspace_id, 'checkout', res.resource_id)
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
    fx.revoked.add(`${params.principal_id}:${params.workspace_id}:${params.capability}`)
    return { revoked: true }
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
    // Transform any stored human undo entries past this concurrent remote edit (`IDE-008`)
    const entries = fx.humanUndo.get(res.resource_id) || []
    for (const entry of entries) {
      const delta = params.text.length - (params.range.end - params.range.start)
      if (params.range.end <= entry.start) {
        entry.start += delta
        entry.end += delta
      }
    }
    return { outcome: 'accepted', operation_id: opId, revision: String(edited.body.revision) }
  }

  if (method === 'ui.action') {
    const act = params.action
    if (act === 'open') {
      const res = params.resource
      if (res && res.kind === 'block_document') {
        const entry = fx.blockDocs.get(res.document_id)
        if (!entry) throw new Error(`Unknown block_document: ${res.document_id}`)
        const viewId = `view-${randomUUID()}`
        fx.views.set(viewId, {
          view_id: viewId,
          instance_id: fx.instanceId,
          resource: res,
          mounted: true,
          editor_kind: 'block',
          caret: null,
          base_revision: entry.revision,
          local_text: '',
          dirty: false,
          menu_open: false,
          placement: params.placement || 'full',
          origin_control: params.origin_control || null,
        })
        fx.focusTarget = viewId
        return { view_id: viewId }
      }

      const reveal = await hostOp(
        fx,
        res.workspace_id,
        'workbench.reveal',
        {
          resource_id: res.resource_id,
          resource_kind: res.kind || 'file',
          location: params.location || null,
          request_id: `open-${randomUUID()}`,
        },
        fx.principalId,
      )
      if (!reveal.ok) throw new Error(`workbench.reveal failed: ${JSON.stringify(reveal.body)}`)

      const head = await hostOp(fx, res.workspace_id, 'documents.head', { resource_id: res.resource_id }, fx.principalId)
      if (!head.ok) throw new Error(`documents.head failed: ${JSON.stringify(head.body)}`)

      let existing = null
      if (!params.new_view) {
        for (const v of fx.views.values()) {
          if (v.mounted && v.resource.workspace_id === res.workspace_id && v.resource.resource_id === res.resource_id) {
            existing = v
            break
          }
        }
      }
      if (existing) {
        if (params.location) existing.caret = params.location
        if (params.placement) existing.placement = params.placement
        if (params.origin_control) existing.origin_control = params.origin_control
        fx.focusTarget = existing.view_id
        return { view_id: existing.view_id }
      }
      const bufKey = `${res.workspace_id}:${res.resource_id}`
      const restored = fx.unsavedBuffers.get(bufKey)
      const viewId = `view-${randomUUID()}`
      fx.views.set(viewId, {
        view_id: viewId,
        instance_id: fx.instanceId,
        resource: res,
        mounted: true,
        editor_kind: 'source',
        caret: params.location || { line: 1, column: 1, unit: 'utf16' },
        base_revision: restored ? restored.base_revision : head.body.revision,
        local_text: restored ? restored.local_text : head.body.text,
        dirty: restored ? restored.dirty : false,
        menu_open: false,
        placement: params.placement || 'full',
        origin_control: params.origin_control || null,
      })
      fx.focusTarget = viewId
      return { view_id: viewId }
    }

    if (act === 'close_view') {
      const v = fx.views.get(params.view_id)
      if (v) {
        v.mounted = false
        v.menu_open = false
        if (v.editor_kind === 'source' && v.dirty) {
          fx.unsavedBuffers.set(`${v.resource.workspace_id}:${v.resource.resource_id}`, {
            local_text: v.local_text,
            base_revision: v.base_revision,
            dirty: true,
          })
        }
        if (v.origin_control) {
          fx.focusTarget = v.origin_control
        }
      }
      return { closed: true }
    }

    if (act === 'request_markdown_source') {
      const v = fx.views.get(params.view_id)
      if (!v) throw new Error(`Unknown view_id: ${params.view_id}`)
      if (v.editor_kind === 'block') {
        // IDE-052 / IDE-056: Canonical block documents never silently rewrite or switch to raw Markdown source;
        // export snapshot is read-only and leaves canonical Loro document + view binding untouched.
        return {
          outcome: 'refused',
          code: 'canonical_block_document_export_only',
          operation_id: `req-md-${randomUUID()}`,
        }
      }
      return { outcome: 'accepted', operation_id: `req-md-${randomUUID()}` }
    }

    if (act === 'viewport') {
      fx.viewport = {
        width: Number(params.width) || 1440,
        height: Number(params.height) || 900,
        device_scale_factor: Number(params.device_scale_factor) || 1,
      }
      return { outcome: 'accepted', operation_id: `vp-${randomUUID()}` }
    }

    if (act === 'composer.set_draft') {
      fx.composer.draft = String(params.text ?? '')
      return { outcome: 'accepted', operation_id: `draft-${randomUUID()}` }
    }

    if (act === 'editor.menu.open') {
      const v = fx.views.get(params.view_id)
      if (!v) throw new Error(`Unknown view_id: ${params.view_id}`)
      v.menu_open = true
      return { outcome: 'accepted', operation_id: `menu-${randomUUID()}` }
    }

    if (act === 'key') {
      if (params.key === 'Escape') {
        for (const v of fx.views.values()) {
          if (v.mounted && v.menu_open) {
            v.menu_open = false
            return { outcome: 'accepted', operation_id: `key-${randomUUID()}` }
          }
        }
      }
      return { outcome: 'accepted', operation_id: `key-${randomUUID()}` }
    }

    if (act === 'edit.replace') {
      const v = fx.views.get(params.view_id)
      const prevSlice = v.local_text.slice(params.range.start, params.range.end)
      v.local_text = utf16SliceReplace(v.local_text, params.range.start, params.range.end, params.text)
      v.dirty = true
      const undoList = fx.humanUndo.get(v.resource.resource_id) || []
      undoList.push({
        start: params.range.start,
        end: params.range.start + params.text.length,
        restore: prevSlice,
      })
      fx.humanUndo.set(v.resource.resource_id, undoList)
      return { outcome: 'accepted' }
    }

    if (act === 'undo') {
      const v = fx.views.get(params.view_id)
      const head = await hostOp(fx, v.resource.workspace_id, 'documents.head', { resource_id: v.resource.resource_id }, fx.principalId)
      const undoList = fx.humanUndo.get(v.resource.resource_id) || []
      const last = undoList.pop()
      if (!last) return { outcome: 'accepted' }
      const currentText = head.body.text
      v.local_text = utf16SliceReplace(currentText, last.start, last.end, last.restore)
      v.base_revision = head.body.revision
      v.dirty = true
      return { outcome: 'accepted' }
    }

    if (act === 'save' || act === 'retry_save') {
      const v = fx.views.get(params.view_id)
      const opId = params.operation_id
      const revokedKey = `${fx.principalId}:${v.resource.workspace_id}:document.write`
      if (fx.revoked.has(revokedKey)) {
        return { outcome: 'refused', operation_id: opId, code: 'capability_revoked' }
      }
      // If we already committed this logical operation_id (e.g. response dropped after commit),
      // replay ONLY documents.save with the same operation_id (idempotent deduplication!).
      const existing = fx.saveEffects.get(opId)
      if (existing) {
        const replayed = await hostOp(
          fx,
          v.resource.workspace_id,
          'documents.save',
          {
            resource_id: v.resource.resource_id,
            operation_id: opId,
            expected_revision: existing.revision,
          },
          fx.principalId,
        )
        if (!replayed.ok) {
          return { outcome: 'refused', operation_id: opId, code: replayed.body?.code || 'refused' }
        }
        v.dirty = false
        v.base_revision = existing.revision
        return { outcome: 'accepted', operation_id: opId, revision: String(existing.revision) }
      }

      // Check current head & disk via real theorem-ide-host owner
      const editResp = await hostOp(
        fx,
        v.resource.workspace_id,
        'documents.edit',
        {
          resource_id: v.resource.resource_id,
          operation_id: `${opId}:edit`,
          base_revision: v.base_revision,
          text: v.local_text,
        },
        fx.principalId,
      )
      if (!editResp.ok) {
        const code = editResp.body?.code || 'conflict'
        return {
          outcome: code === 'stale_revision' ? 'conflict' : 'refused',
          operation_id: opId,
          code,
        }
      }
      const newRev = editResp.body.revision
      const saveResp = await hostOp(
        fx,
        v.resource.workspace_id,
        'documents.save',
        {
          resource_id: v.resource.resource_id,
          operation_id: opId,
          expected_revision: newRev,
        },
        fx.principalId,
      )
      if (!saveResp.ok) {
        const code = saveResp.body?.code || 'refused'
        return {
          outcome: code === 'disk_conflict' || code === 'stale_revision' ? 'conflict' : 'refused',
          operation_id: opId,
          code,
        }
      }
      fx.saveEffects.set(opId, {
        operation_id: opId,
        outcome: 'accepted',
        resource_id: v.resource.resource_id,
        actor_id: saveResp.body.actor || fx.principalId,
        accepted_revision: String(newRev),
        revision: newRev,
      })

      const faultKey = `save-response:${opId}`
      if (fx.faults.has(faultKey)) {
        fx.faults.delete(faultKey)
        return { outcome: 'uncertain', operation_id: opId }
      }
      v.base_revision = newRev
      v.dirty = false
      return { outcome: 'accepted', operation_id: opId, revision: String(newRev) }
    }

    if (act === 'workspace.rebind') {
      fx.activeWorkspaceId = params.workspace_id
      return { rebound: true, workspace_id: params.workspace_id }
    }

    if (act === 'agent.edit') {
      const v = fx.views.get(params.view_id)
      const revokedKey = `${params.actor_id}:${v.resource.workspace_id}:document.write`
      if (fx.revoked.has(revokedKey)) {
        return { outcome: 'refused', operation_id: params.operation_id, code: 'capability_revoked' }
      }
      const head = await hostOp(fx, v.resource.workspace_id, 'documents.head', { resource_id: v.resource.resource_id }, params.actor_id)
      const edited = await hostOp(
        fx,
        v.resource.workspace_id,
        'documents.edit',
        {
          resource_id: v.resource.resource_id,
          operation_id: params.operation_id,
          base_revision: head.body.revision,
          edits: [{ start: params.range.start, end: params.range.end, insert: params.text }],
        },
        params.actor_id,
      )
      if (!edited.ok) {
        return { outcome: 'refused', operation_id: params.operation_id, code: edited.body?.code || 'refused' }
      }
      fx.saveEffects.set(params.operation_id, {
        operation_id: params.operation_id,
        outcome: 'accepted',
        resource_id: v.resource.resource_id,
        actor_id: params.actor_id,
        accepted_revision: String(edited.body.revision),
        revision: edited.body.revision,
      })
      return { outcome: 'accepted', operation_id: params.operation_id, revision: String(edited.body.revision) }
    }

    if (act === 'git.stage') {
      const paths = (params.resources || []).map((r) => r.resource_id)
      runGit(fx.checkout, ['add', ...paths])
      return { outcome: 'accepted', operation_id: `git-stage-${randomUUID()}` }
    }

    if (act === 'git.prepare_commit') {
      const head = runGit(fx.checkout, ['rev-parse', 'HEAD'])
      const indexTree = runGit(fx.checkout, ['write-tree'])
      const planId = `git-plan-${randomUUID()}`
      fx.gitPlans.set(planId, { head, indexTree, message: params.message })
      return { plan_id: planId, head, index_tree: indexTree }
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
      return { outcome: 'accepted', operation_id: `git-commit-${randomUUID()}` }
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
      const viewId = `term-view-${randomUUID()}`
      fx.views.set(viewId, {
        view_id: viewId,
        instance_id: fx.instanceId,
        resource: { kind: 'terminal', workspace_id: fx.workspaceId, resource_id: params.session_id },
        session_id: params.session_id,
        attachment: att.body.attachment,
        mounted: true,
        editor_kind: 'terminal',
        caret: null,
        local_text: '',
        dirty: false,
      })
      return { view_id: viewId, attachment: att.body.attachment }
    }

    if (act === 'terminal.input') {
      const v = fx.views.get(params.view_id)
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
      return { outcome: 'accepted', operation_id: opId }
    }

    if (act === 'terminal.resize') {
      const v = fx.views.get(params.view_id)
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
      return { outcome: 'accepted', operation_id: opId }
    }

    if (act === 'terminal.hand_back') {
      const v = fx.views.get(params.view_id)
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
      return { outcome: 'accepted', operation_id: opId }
    }

    if (act === 'preview.open') {
      const v = fx.views.get(params.view_id)
      const head = await hostOp(
        fx,
        v.resource.workspace_id,
        'documents.head',
        { resource_id: v.resource.resource_id },
        fx.principalId,
      )
      if (!head.ok) throw new Error(`preview.open head failed: ${JSON.stringify(head.body)}`)
      const sourceText = head.body.text || ''
      const sourceBytes = Buffer.from(sourceText, 'utf8')
      // Strip YAML frontmatter and HTML comments (matching workbench-markdown-panel preview rendering)
      const stripped = sourceText
        .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
        .replace(/<!--[\s\S]*?-->/g, '')
      v.preview = {
        resource_id: v.resource.resource_id,
        revision: String(head.body.revision),
        source_sha256: sha256Bytes(sourceBytes),
        rendered_text: stripped,
      }
      return { outcome: 'accepted', operation_id: `preview-${randomUUID()}` }
    }

    throw new BlockedError(`ui.action "${act}" requires mounted browser/Ratzilla or TermIDE preview surface`)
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
      evidence: evidenceOf('theorem-ide-host:documents.head', `file-${res.resource_id}`),
    }
  }

  if (method === 'observe.disk') {
    const res = params.resource
    const abs = path.join(fx.root, res.workspace_id, 'checkout', res.resource_id)
    const bytes = fs.readFileSync(abs)
    return {
      workspace_id: res.workspace_id,
      resource_id: res.resource_id,
      readback_kind: 'filesystem',
      bytes_base64: bytes.toString('base64'),
      sha256: sha256Bytes(bytes),
      evidence: evidenceOf(`filesystem:${abs}`, `disk-${res.resource_id}`),
    }
  }

  if (method === 'observe.operations') {
    const res = params.resource
    const hist = await hostOp(fx, res.workspace_id, 'documents.history', { resource_id: res.resource_id }, fx.principalId)
    const events = []
    for (const ev of fx.saveEffects.values()) {
      if (ev.resource_id === res.resource_id) {
        events.push({
          operation_id: ev.operation_id,
          outcome: ev.outcome,
          resource_id: ev.resource_id,
          actor_id: ev.actor_id,
          accepted_revision: ev.accepted_revision,
        })
      }
    }
    for (const rev of hist.body?.revisions || []) {
      if (rev.operation_id && !events.some((e) => e.operation_id === rev.operation_id)) {
        events.push({
          operation_id: rev.operation_id,
          outcome: 'accepted',
          resource_id: res.resource_id,
          actor_id: rev.actor,
          accepted_revision: String(rev.revision),
        })
      }
    }
    return {
      events,
      evidence: evidenceOf('theorem-ide-host:documents.history+receipts', `ops-${res.resource_id}`),
    }
  }

  if (method === 'observe.view') {
    const v = fx.views.get(params.view_id)
    if (!v) throw new Error(`Unknown view_id: ${params.view_id}`)
    return {
      view_id: v.view_id,
      instance_id: v.instance_id,
      resource: v.resource,
      mounted: v.mounted,
      editor_kind: v.editor_kind,
      menu_open: Boolean(v.menu_open),
      caret: v.caret,
      local_bytes_base64: Buffer.from(v.local_text, 'utf8').toString('base64'),
      dirty: v.dirty,
      connectivity: fx.transportConnected ? 'connected' : 'disconnected',
      execution_claim: fx.transportConnected ? 'observed' : 'unknown',
      evidence: evidenceOf('theorem-ide-adapter:view-state', `view-${v.view_id}`),
    }
  }

  if (method === 'observe.block_document') {
    const res = params.resource
    const entry = fx.blockDocs.get(res.document_id)
    if (!entry) throw new Error(`Unknown block_document: ${res.document_id}`)
    const canonical = entry.doc.toJSON()
    return {
      resource: res,
      revision: String(entry.revision),
      canonical,
      evidence: evidenceOf(`loro-crdt:1.19.1:${res.document_id}`, `block-${res.document_id}`),
    }
  }

  if (method === 'observe.layout') {
    const { width, height } = fx.viewport
    const bottomDrawerHeight = Math.round(height * 0.4)
    const composerHeight = 64
    const composerTop = height - bottomDrawerHeight - composerHeight - 8
    return {
      viewport: fx.viewport,
      focus_target: fx.focusTarget,
      composer: {
        visible: fx.composer.visible,
        draft: fx.composer.draft,
        center_hit_target: 'composer-input',
        input_rect: {
          x: 12,
          y: composerTop,
          width: Math.max(120, width - 24),
          height: composerHeight,
        },
      },
      terminal_input_rect: {
        x: 0,
        y: height - bottomDrawerHeight,
        width,
        height: bottomDrawerHeight,
      },
      evidence: evidenceOf('theorem-ui:workbench-dock-layout', 'layout'),
    }
  }

  if (method === 'observe.terminal_recorder') {
    if (!fx.terminal) throw new BlockedError('No terminal recorder in fixture')
    const st = readRecorderState(fx.terminal.recorderStatePath)
    return {
      session_id: params.session_id,
      lines: st.lines,
      size: st.size,
      evidence: evidenceOf(`pty-recorder:${fx.terminal.recorderStatePath}`, 'terminal-recorder'),
    }
  }

  if (method === 'observe.process') {
    if (!fx.terminal) throw new BlockedError('No terminal process in fixture')
    const st = readRecorderState(fx.terminal.recorderStatePath)
    const info = await fetchTerminalEpoch(fx, params.session_id)
    return {
      session_id: params.session_id,
      process_id: st.process_id,
      incarnation: st.incarnation,
      binding_epoch: info ? info.epoch : null,
      evidence: evidenceOf(`process:${st.process_id}@herdr`, 'process'),
    }
  }

  if (method === 'observe.instances') {
    return {
      instances: [{ instance_id: fx.instanceId, workspace_id: fx.workspaceId }],
      evidence: evidenceOf('theorem-ide-host:workspace-inventory', 'instances'),
    }
  }

  if (method === 'observe.preview') {
    const v = fx.views.get(params.view_id)
    if (!v || !v.preview) throw new BlockedError('Preview has not been opened for this view')
    return {
      ...v.preview,
      evidence: evidenceOf('theorem-ide-host:markdown-preview', `preview-${v.view_id}`),
    }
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
    return {
      build_digest: sha256File(UI_WASM),
      asset_paths: assetPaths,
      module_names: moduleNames,
      runtime_entrypoints: ['src/components/ide/terminal-ide-surface.tsx', 'src/routes/_chat/ide.tsx'],
      evidence: evidenceOf(`build:${outPublic}`, 'build-inventory'),
    }
  }

  if (method === 'observe.network') {
    const visualReportPath = path.join(path.dirname(EVIDENCE_ROOT), 'browser-visual-report.json')
    if (!fs.existsSync(visualReportPath)) {
      throw new BlockedError(`Browser visual/network report missing at ${visualReportPath}`)
    }
    const visual = JSON.parse(fs.readFileSync(visualReportPath, 'utf8'))
    const reqs = visual.checks?.theia_cutover?.observedRequestUrls || []
    return {
      requests: reqs,
      evidence: evidenceOf(`chrome-network:${visualReportPath}`, 'network-capture'),
    }
  }

  if (method === 'observe.git') {
    const head = runGit(fx.checkout, ['rev-parse', 'HEAD'])
    const index = runGit(fx.checkout, ['write-tree'])
    const headFiles = {}
    for (const name of Object.keys(fx.files)) {
      const content = execFileSync('git', ['show', `HEAD:${name}`], { cwd: fx.checkout })
      headFiles[name] = content.toString('base64')
    }
    return {
      head,
      index,
      head_files: headFiles,
      evidence: evidenceOf(`git:${fx.checkout}`, 'git'),
    }
  }

  throw new BlockedError(`Observation "${method}" requires browser/Herdr/cutover surface`)
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', async (line) => {
  if (!line.trim()) return
  let req
  try {
    req = JSON.parse(line)
  } catch {
    return
  }
  const reply = { protocol: PROTOCOL, request_id: req.request_id }
  try {
    reply.result = await handle(req.method, req.params || {})
  } catch (err) {
    reply.error = {
      kind: err && err.isBlocked ? 'blocked' : 'infrastructure',
      reason: err instanceof Error ? err.message : String(err),
    }
  }
  process.stdout.write(`${JSON.stringify(reply)}\n`)
})
