// node --test scripts/e2e/terminal-ide-adapter/readback.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  BlockedError,
  OBSERVATION_READBACK,
  READBACK_CLASSES,
  admitObservation,
  classifiedEvidence,
  readbackKind,
  requireReal,
} from './readback.mjs'

const meta = { run_id: 'run-1', runtime_target: 'local', candidate_sha256: 'c'.repeat(64) }
const ALL = { host: true, browser: true, terminal: true, build: true }

function observed(method, classes) {
  return { value: 1, evidence: classifiedEvidence(meta, classes, 'test-source', 'file:///tmp/e.json') }
}

function blocked(fn, pattern) {
  assert.throws(fn, (err) => err instanceof BlockedError && err.isBlocked === true && pattern.test(err.message))
}

test('every declared observation names only known classes', () => {
  for (const [method, d] of Object.entries(OBSERVATION_READBACK)) {
    assert.ok(d.classes.length > 0, method)
    for (const c of d.classes) assert.ok(READBACK_CLASSES.includes(c), `${method}: ${c}`)
  }
})

test('a real observation with its declared classes is admitted unchanged', () => {
  for (const [method, d] of Object.entries(OBSERVATION_READBACK)) {
    if (d.classes.includes('synthetic')) continue
    const result = observed(method, d.classes)
    assert.equal(admitObservation(method, result), result)
    assert.deepEqual(requireReal(method, ALL), d)
  }
})

test('an unknown observation is blocked before and after it runs', () => {
  blocked(() => requireReal('observe.mystery', ALL), /unknown readback is blocked/)
  blocked(() => admitObservation('observe.mystery', observed('observe.mystery', ['dom'])), /unknown readback is blocked/)
})

test('a declared synthetic observation is always blocked, even with every connection', () => {
  blocked(() => requireReal('observe.preview', ALL), /synthetic readback is never answered/)
})

test('a mounted observation without the browser connection is blocked', () => {
  for (const method of ['observe.view', 'observe.instances', 'observe.layout', 'observe.block_document']) {
    blocked(() => requireReal(method, { ...ALL, browser: false }), /needs the browser connection/)
  }
  blocked(() => requireReal('observe.terminal_recorder', { ...ALL, terminal: false }), /needs the terminal connection/)
})

test('a result without a readback class is blocked', () => {
  blocked(() => admitObservation('observe.file', { value: 1 }), /names no readback class/)
  blocked(() => admitObservation('observe.file', { evidence: { source: 's', uri: 'u', readback_class: [] } }), /names no readback class/)
})

test('a synthetic, unknown or undeclared class in the result is blocked', () => {
  blocked(() => admitObservation('observe.view', observed('observe.view', ['dom', 'synthetic'])), /not a real consumer/)
  blocked(() => admitObservation('observe.view', observed('observe.view', ['adapter-map'])), /unknown readback class/)
  // An owner read cannot stand in for a mounted view, nor a DOM read for a file's bytes.
  blocked(() => admitObservation('observe.view', observed('observe.view', ['owner'])), /not one this observation is declared/)
  blocked(() => admitObservation('observe.file', observed('observe.file', ['dom'])), /not one this observation is declared/)
})

test('a result missing its source or retained evidence is blocked', () => {
  const r = observed('observe.disk', ['fs'])
  delete r.evidence.uri
  blocked(() => admitObservation('observe.disk', r), /lacks its readback source/)
})

test('readback_kind follows the classes', () => {
  assert.equal(readbackKind(['dom', 'a11y']), 'mounted-browser')
  assert.equal(readbackKind(['hit_test']), 'mounted-browser')
  assert.equal(readbackKind(['network']), 'mounted-browser')
  assert.equal(readbackKind(['fs']), 'filesystem')
  assert.equal(readbackKind(['owner']), 'owner-store')
  assert.equal(readbackKind(['pty']), 'owner-runtime')
  assert.equal(readbackKind(['process', 'owner']), 'owner-runtime')
  assert.equal(classifiedEvidence(meta, ['fs'], 's', 'u').readback_kind, 'filesystem')
})

test('every observation the adapter answers is declared, and none is declared but missing', () => {
  const adapter = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'adapter.mjs'), 'utf8')
  const answered = new Set([...adapter.matchAll(/method === '(observe\.[a-z_]+)'/g)].map((m) => m[1]))
  assert.ok(answered.size > 0)
  for (const m of answered) assert.ok(OBSERVATION_READBACK[m], `${m} is answered but has no declared readback class`)
  for (const [m, d] of Object.entries(OBSERVATION_READBACK)) {
    if (!d.classes.includes('synthetic')) assert.ok(answered.has(m), `${m} is declared real but the adapter never answers it`)
  }
  // Each answered observation passes its result through admission.
  assert.match(adapter, /method\.startsWith\('observe\.'\) \? admitObservation\(method, result\) : result/)
  // The adapter keeps no view model to answer from.
  for (const gone of ['fx.views', 'fx.blockDocs', 'fx.unsavedBuffers', 'fx.focusTarget', 'fx.viewport', 'fx.composer']) {
    assert.ok(!adapter.includes(gone), `adapter still reads ${gone}`)
  }
})

test('the network observation reads the mounted browser and is refused without it', () => {
  blocked(() => requireReal('observe.network', { ...ALL, browser: false }), /needs the browser connection/)
  assert.equal(requireReal('observe.network', ALL).classes.includes('network'), true)
  const ok = observed('observe.network', ['network', 'dom'])
  assert.equal(admitObservation('observe.network', ok), ok)
  blocked(() => admitObservation('observe.network', observed('observe.network', ['fs'])), /not one this observation is declared to read/)
})

test('the Debug panel is read from the mounted page and the debug session from its host owner', () => {
  // The panel's state, frames and variables are what the mounted page shows: a DOM read, refused without the browser.
  assert.deepEqual(requireReal('observe.debug', ALL).classes, ['dom'])
  blocked(() => requireReal('observe.debug', { ...ALL, browser: false }), /needs the browser connection/)
  // The host's session is the owner's answer over the host credential, never the page's copy of it.
  assert.deepEqual(requireReal('observe.debug_host', ALL).classes, ['owner'])
  blocked(() => requireReal('observe.debug_host', { ...ALL, host: false }), /needs the host connection/)
  const page = observed('observe.debug', ['dom'])
  assert.equal(admitObservation('observe.debug', page), page)
  blocked(() => admitObservation('observe.debug', observed('observe.debug', ['owner'])), /not one this observation is declared to read/)
  blocked(() => admitObservation('observe.debug_host', observed('observe.debug_host', ['dom'])), /not one this observation is declared to read/)
  blocked(() => admitObservation('observe.debug_host', observed('observe.debug_host', ['owner', 'synthetic'])), /not a real consumer/)
})
