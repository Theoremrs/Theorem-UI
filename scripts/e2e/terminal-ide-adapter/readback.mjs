// Readback classes for the acceptance adapter (SPEC-THEOREM-IDE-0.1 rev 0.4, TR-I04-04).
//
// Every observation the adapter answers names the real consumer it was read from. A class that is
// unknown, missing or `synthetic` (computed by the adapter, read from its own bookkeeping, or taken
// from an earlier run) is never answered as an observation: the request is refused as blocked with
// the reason, so a missing connection can never read as a product pass.

/** The consumers an observation may be read from. `synthetic` exists only so it can be refused. */
export const READBACK_CLASSES = Object.freeze([
  'dom', // the mounted page's elements and geometry (getBoundingClientRect, attributes, text)
  'a11y', // the mounted page's accessibility tree (roles, accessible names, focus)
  'hit_test', // document.elementFromPoint against the mounted page
  'pty', // bytes and size a real process read from its PTY
  'owner', // the canonical owner's HTTP readback (workspace host, document owner)
  'fs', // the backing filesystem or repository objects, read independently
  'process', // a live process's identity (pid, incarnation) read from the process itself
  'network', // the requests the mounted page's browser itself reported making (Chromium request events), and its frames
  'synthetic', // adapter-internal state or calculation: never admitted
])

const REAL = new Set(READBACK_CLASSES.filter((c) => c !== 'synthetic'))

/**
 * The class every observation is read from, and what each still lacks. `requires` names the
 * connection the observation needs; without it the observation is blocked. An observation whose
 * class is `synthetic` here has no real consumer wired and is always blocked.
 */
export const OBSERVATION_READBACK = Object.freeze({
  'observe.file': { classes: ['owner'], requires: 'host', source: 'workspace host documents.head' },
  'observe.disk': { classes: ['fs'], requires: 'host', source: 'checkout file read with fs.readFileSync' },
  'observe.operations': { classes: ['owner'], requires: 'host', source: 'workspace host documents.history' },
  'observe.view': { classes: ['dom', 'a11y'], requires: 'browser', source: 'mounted /code module elements and focus' },
  'observe.instances': { classes: ['dom'], requires: 'browser', source: 'workspace runtimes bound by mounted /code modules' },
  'observe.location': { classes: ['dom'], requires: 'browser', source: 'window.location and history.length of the mounted page' },
  'observe.layout': { classes: ['dom', 'hit_test', 'a11y'], requires: 'browser', source: 'getBoundingClientRect, elementFromPoint and document.activeElement' },
  'observe.block_document': { classes: ['owner'], requires: 'browser', source: 'native document owner GET /api/documents/v2/documents/:id' },
  'observe.terminal_recorder': { classes: ['pty'], requires: 'terminal', source: 'journal written by the process reading the Herdr PTY' },
  'observe.process': { classes: ['process', 'owner'], requires: 'terminal', source: 'recorder process pid/incarnation and host terminal.list epoch' },
  'observe.git': { classes: ['fs'], requires: 'host', source: 'git rev-parse / write-tree / show on the fixture repository' },
  'observe.build': { classes: ['fs'], requires: 'build', source: 'production .output inventory' },
  'observe.search': { classes: ['dom', 'a11y'], requires: 'browser', source: 'mounted Search Everywhere dialog: query, provider lines, results, focus' },
  'observe.review': { classes: ['dom'], requires: 'browser', source: "mounted Review module: data-review-source, its file rows, staged marks and the Commit offer" },
  'observe.prepared_evidence': { classes: ['dom'], requires: 'browser', source: "mounted Review module's prepared-evidence section and the Diagnostics panel" },
  'observe.watch': { classes: ['owner'], requires: 'browser', source: 'dependency-watch owner dependencyWatch(topicId) over the signed-in /graphql' },
  'observe.source_requests': { classes: ['fs'], requires: 'host', source: "the loopback source server's request log (release-notes-pages.mjs PAGES_DIR/requests.ndjson)" },
  'observe.topic': { classes: ['owner'], requires: 'browser', source: 'topic owner topic(topicId) over the signed-in /graphql: schedule, event and run sequence fields' },
  'observe.presentation': {
    classes: ['dom', 'a11y'],
    requires: 'browser',
    source: "mounted /code module's semantic overlay (the hosted panel's own tree: its presentation description, the open chooser and its rows, alerts) and Chrome's accessibility tree (descriptions and focus)",
  },
  'observe.debug': {
    classes: ['dom'],
    requires: 'browser',
    source: 'mounted /code Debug panel (theorem.code.debug): data-debug-state, its status line, form, notice, threads, call stack frames, scopes and variables',
  },
  'observe.debug_host': {
    classes: ['owner'],
    requires: 'host',
    source: "workspace host debug.request with the host credential: threads with the session's DAP event list, then stackTrace, scopes and variables (reads only)",
  },
  'observe.preview': { classes: ['synthetic'], requires: 'browser', source: 'none: no mounted Markdown preview readback is wired' },
  'observe.network': {
    classes: ['network', 'dom'],
    requires: 'browser',
    source: "every request the mounted browser context reported (context 'request'/'requestfinished'/'requestfailed', all pages, frames and workers) since it was opened, plus the page's frames and iframe elements",
  },
})

export class BlockedError extends Error {
  constructor(reason) {
    super(reason)
    this.isBlocked = true
  }
}

/** Contract `readback_kind` (adapter-contract rev 0.4) for a set of classes. */
export function readbackKind(classes) {
  if (classes.some((c) => c === 'dom' || c === 'a11y' || c === 'hit_test' || c === 'network')) return 'mounted-browser'
  if (classes.length === 1 && classes[0] === 'fs') return 'filesystem'
  if (classes.includes('pty') || classes.includes('process')) return 'owner-runtime'
  if (classes.includes('owner')) return 'owner-store'
  return 'filesystem'
}

/** Refuses, as blocked, an observation that has no real consumer for this method or connection. */
export function requireReal(method, connected) {
  const declared = OBSERVATION_READBACK[method]
  if (!declared) throw new BlockedError(`${method}: no readback class is declared; unknown readback is blocked`)
  if (declared.classes.includes('synthetic')) {
    throw new BlockedError(`${method}: ${declared.source}; a synthetic readback is never answered`)
  }
  if (!connected[declared.requires]) {
    throw new BlockedError(`${method}: needs the ${declared.requires} connection (${declared.source}), which this run does not have`)
  }
  return declared
}

/**
 * Admits one observation result: its evidence must name a declared, known, non-synthetic class
 * that matches the method's declaration. Anything else becomes a blocked refusal, never a result.
 */
export function admitObservation(method, result) {
  const declared = OBSERVATION_READBACK[method]
  if (!declared) throw new BlockedError(`${method}: no readback class is declared; unknown readback is blocked`)
  const classes = result?.evidence?.readback_class
  if (!Array.isArray(classes) || classes.length === 0) {
    throw new BlockedError(`${method}: the observation names no readback class; unknown readback is blocked`)
  }
  for (const c of classes) {
    if (!READBACK_CLASSES.includes(c)) throw new BlockedError(`${method}: unknown readback class "${c}" is blocked`)
    if (!REAL.has(c)) throw new BlockedError(`${method}: readback class "${c}" is not a real consumer`)
    if (!declared.classes.includes(c)) {
      throw new BlockedError(`${method}: readback class "${c}" is not one this observation is declared to read`)
    }
  }
  if (!result.evidence.source || !result.evidence.uri) {
    throw new BlockedError(`${method}: the observation lacks its readback source or retained evidence`)
  }
  return result
}

/** Evidence object with the bindings the contract requires plus the readback class. */
export function classifiedEvidence(meta, classes, source, uri) {
  return {
    source,
    uri,
    run_id: meta.run_id,
    runtime_target: meta.runtime_target,
    candidate_sha256: meta.candidate_sha256,
    readback_class: [...classes],
    readback_kind: readbackKind(classes),
  }
}
