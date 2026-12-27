// SOURCING: node:http; a test double of the memory and discovery routes in
// api-contract.md, which no server serves yet, so nothing upstream models them.
//
// ============================================================================
// STAND-IN FOR UI REVIEW ONLY. NEVER FOR ACCEPTANCE.
// Its answers are invented here: a surface that works against it says nothing
// about Theorem. It is started only by scripts/e2e/stack.mjs with
// E2E_MEMORY_STANDIN set, and nothing under src/ knows it exists.
// ============================================================================
//
// Answers /api/memory/v1/* as contract sections 1 to 6 describe and passes
// every other request to the real rustyred-thg-server. State is in memory and
// every person in it is made up. It watches chat turns for Incognito.
//
// Control routes, on this port only (the UI never proxies them):
//   POST /__standin/fail   {"match":"/reviews","status":503,"code":"…","title":"…","times":1,"method":"GET"}
//   POST /__standin/local  {"available":false}   (a hosted server)
//   POST /__standin/expire                        (every fork expires)
//   POST /__standin/no-sources                    (an empty list: the first run)
//   POST /__standin/reset                         (seed state, no failures)
//   POST /__standin/second-value {"issueKey":"…","value":"…"}
//   GET  /__standin/log
import { createServer, request as forward } from 'node:http'
import { createHash, randomUUID } from 'node:crypto'

const PORT = Number(process.env.E2E_MEMORY_STANDIN_PORT ?? 8395)
const UPSTREAM = new URL(process.env.E2E_MEMORY_UPSTREAM ?? 'http://127.0.0.1:8392')
const MEMORY = '/api/memory/v1'

const PEOPLE = {
  avery: 'person:standin-avery',
  noor: 'person:standin-noor',
  noorOther: 'person:standin-noor-other',
}
const COMMITMENT = 'commitment:standin-materials'

const now = () => new Date().toISOString()
const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString()
const later = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString()

class Problem extends Error {
  constructor(status, code, title, extra) {
    super(title)
    Object.assign(this, { status, code, extra })
  }
}
const refuse = (status, code, title, extra) => {
  throw new Problem(status, code, title, extra)
}

/* ------------------------------------------------------------------- seed */

const ADAPTERS = [
  { id: 'claude-code', label: 'Claude Code sessions', kind: 'coding', transport: 'live', local: true },
  { id: 'codex', label: 'Codex sessions', kind: 'coding', transport: 'live', local: true },
  { id: 'cursor-desktop', label: 'Cursor', kind: 'coding', transport: 'live', local: true, broken: 'Cursor is not installed on this machine' },
  { id: 'chatgpt-export', label: 'ChatGPT export', kind: 'general', transport: 'file_only' },
  { id: 'claude-export', label: 'Claude export', kind: 'general', transport: 'file_only' },
]

const counts = (over = {}) => ({
  read: 0, filed: 0, searchable: 0, hypothesesPending: 0, applied: 0, held: 0,
  duplicate: 0, excluded: 0, quarantined: 0, failed: 0, ...over,
})

const connection = (over) => ({
  preset: 'coding_history',
  status: 'active',
  keepUpToDate: false,
  grantRevision: 1,
  policyEpoch: 1,
  coveredIntervals: [],
  gaps: [],
  processingLocation: 'local',
  counts: counts(),
  actionableErrors: [],
  ...over,
})

const seedSources = () => [
  connection({
    id: 'src:standin-claude',
    adapter: 'claude-code',
    accountRef: 'avery@kiln.example',
    keepUpToDate: true,
    lastSuccessAt: daysAgo(0.1),
    nextCheckAt: later(2),
    coveredIntervals: [{ start: '2026-10-01', end: '2026-12-24' }],
    gaps: [{ start: '2026-11-02', end: '2026-11-05', reason: 'Laptop was offline' }],
    counts: counts({ read: 412, filed: 398, searchable: 398, hypothesesPending: 6, applied: 31, duplicate: 9, excluded: 4, quarantined: 1 }),
    actionableErrors: [{ code: 'parse', message: 'One session could not be read', retryRef: 'retry:1' }],
  }),
  connection({
    id: 'src:standin-chatgpt',
    adapter: 'chatgpt-export',
    preset: 'full_history',
    accountRef: 'avery@example.test',
    processingLocation: 'hosted',
    lastSuccessAt: daysAgo(12),
    coveredIntervals: [{ start: '2025-01-04', end: '2026-12-01' }],
    counts: counts({ read: 1204, filed: 1204, searchable: 1180, applied: 12, excluded: 24 }),
  }),
  connection({
    id: 'src:standin-codex',
    adapter: 'codex',
    accountRef: 'studio laptop',
    status: 'paused',
    lastSuccessAt: daysAgo(3),
    counts: counts({ read: 88, filed: 88, searchable: 88 }),
  }),
]

const premise = (evidenceId, speaker, sourceRef, quote, occurredAt) => ({
  evidenceId, originFamily: `family:${evidenceId}`, sourceRef, quote, speaker, occurredAt,
  // The coming evidence source: only for what a seeded connection holds, so no link is dead.
  ...(sourceRef === 'Claude Code session' && { source: { connectionId: 'src:standin-claude', label: 'Claude Code sessions' } }),
})

function belief(over) {
  return {
    revision: 1,
    assessmentId: `assessment:${randomUUID().slice(0, 8)}`,
    claimId: `claim:${randomUUID().slice(0, 8)}`,
    holder: 'theorem',
    scope: 'workshop',
    branch: 'main',
    epistemicBadge: 'tentative',
    dates: { firstProposedAt: daysAgo(20), lastChangedAt: daysAgo(2), validFrom: '2026-11-23', validTo: null },
    calibration: null,
    strength: { level: 'moderate', independentSources: 1, counterexamples: 0, summary: 'One source so far.' },
    crmFieldRef: null,
    justifications: [],
    contradictions: [],
    uses: [],
    ...over,
    displayValue: String(over.value),
  }
}

const seedBeliefs = () => [
  belief({
    issueKey: 'issue:materials-due',
    revision: 3,
    subjectId: COMMITMENT,
    predicate: 'due',
    value: 'Friday, Dec 4',
    epistemicBadge: 'you_told_me',
    dates: {
      occurredAt: '2026-11-27', firstProposedAt: '2026-11-25', acceptedAt: '2026-11-27',
      firstEverAcceptedAt: '2026-11-26', validFrom: '2026-11-23', validTo: null,
      lastChangedAt: '2026-11-27T14:00:00Z', usedAt: '2026-11-26T16:00:00Z',
    },
    strength: { level: 'strong', independentSources: 2, counterexamples: 1, summary: 'A direct statement replaced an earlier note.' },
    crmFieldRef: { recordId: COMMITMENT, objectType: 'Commitment', field: 'due', revision: 2, stale: false },
    justifications: [
      { id: 'just:1', ruleId: 'direct_statement', status: 'active', premises: [premise('ev:2', 'Avery', 'Chat on Nov 27', 'I promised Noor the workshop materials list for Friday, Dec 4. That was the original date.', '2026-11-27')] },
      { id: 'just:2', ruleId: 'note', status: 'undercut', premises: [premise('ev:1', 'Avery', 'Workshop note', 'Send Noor the list Wednesday, Dec 2.', '2026-11-23')] },
    ],
    contradictions: [{ evidenceId: 'ev:1', kind: 'contradicts', summary: 'An earlier note said Wednesday, Dec 2.' }],
    uses: [
      { useId: 'use:1', targetKind: 'draft', targetId: 'draft:standin-noor', usedAt: '2026-11-26T16:00:00Z', revisionUsed: 1, stale: true, summary: 'Unsent note to Noor that says Wednesday.', title: 'Note to Noor' },
      { useId: 'use:2', targetKind: 'response', targetId: 'response:standin', usedAt: '2026-11-26T15:00:00Z', revisionUsed: 1, stale: false, summary: 'Answered what was due this week.' },
    ],
  }),
  belief({
    issueKey: 'issue:noor-role',
    subjectId: PEOPLE.noor,
    predicate: 'role',
    value: 'Runs the glaze workshop',
    crmFieldRef: { recordId: PEOPLE.noor, objectType: 'Person', field: 'role', revision: 4, stale: false },
    justifications: [{ id: 'just:3', ruleId: 'mention', status: 'active', premises: [premise('ev:3', 'Avery', 'Claude Code session', 'Noor runs the glaze workshop with me.', '2026-11-20')] }],
  }),
  belief({
    issueKey: 'issue:avery-language',
    subjectId: PEOPLE.avery,
    predicate: 'preferred language',
    value: 'C++',
    scope: 'kiln controller',
    strength: { level: 'contested', independentSources: 3, counterexamples: 2, summary: '12 sessions in a repository that requires it.' },
  }),
  belief({
    issueKey: 'issue:avery-review-style',
    subjectId: PEOPLE.avery,
    predicate: 'review style',
    value: 'Short and direct',
    epistemicBadge: 'disputed',
  }),
]

const receipt = (over) => ({
  receiptId: `receipt:${randomUUID().slice(0, 8)}`,
  holder: 'theorem',
  recordedAt: now(),
  staleDraftIds: [],
  affectedCount: 0,
  ...over,
})

const seedActivity = () => [
  receipt({ issueKey: 'issue:materials-due', subjectId: COMMITMENT, predicate: 'due', category: 'corrected', summary: 'Avery said the date was always Friday, Dec 4.', priorValue: 'Wednesday, Dec 2', nextValue: 'Friday, Dec 4', validFrom: '2026-11-23', recordedAt: '2026-11-27T14:00:00Z', staleDraftIds: ['draft:standin-noor', 'draft:standin-stale'], affectedCount: 2 }),
  receipt({ issueKey: 'issue:materials-due', subjectId: COMMITMENT, predicate: 'due', category: 'used', summary: 'Used in a draft to Noor.', recordedAt: '2026-11-26T16:00:00Z', affectedCount: 1 }),
  receipt({ issueKey: 'issue:noor-role', subjectId: PEOPLE.noor, predicate: 'role', category: 'learned', summary: 'Noor runs the glaze workshop.', nextValue: 'Runs the glaze workshop', recordedAt: '2026-11-20T10:00:00Z' }),
  receipt({ issueKey: 'issue:avery-language', subjectId: PEOPLE.avery, predicate: 'preferred language', category: 'challenged', summary: 'Two Rust sessions cut against the C++ preference.', recordedAt: '2026-12-02T09:00:00Z' }),
]

const REVIEWS = [
  ['issue:avery-language', 'Do you prefer C++?', 'Seen in 12 sessions in one required repository', 0.9, 3, 'You are starting a new project'],
  ['issue:noor-role', 'Does Noor run the glaze workshop?', 'You said so once, on Nov 20', 0.6, 1, 'A commitment names Noor'],
  ['issue:avery-review-style', 'Do you like short, direct reviews?', 'One long design session says otherwise', 0.4, 2, 'Drafts use this'],
]

let state
let failures = []
const log = []
function reset() {
  failures = []
  state = {
    local: true,
    sources: seedSources(),
    beliefs: seedBeliefs(),
    // Earlier episodes of an issue, oldest first; the current one is in beliefs.
    episodes: {
      'issue:materials-due': [
        belief({ issueKey: 'issue:materials-due', subjectId: COMMITMENT, predicate: 'due', value: 'Wednesday, Dec 2', epistemicBadge: 'you_confirmed', dates: { validFrom: '2026-11-23', validTo: '2026-11-27', lastChangedAt: '2026-11-26T12:00:00Z' } }),
      ],
    },
    activity: seedActivity(),
    reviewed: new Set(),
    previews: new Map(),
    runs: new Map(),
    forks: new Map(),
    incognito: new Set(),
    undo: new Map(),
    operations: new Map(),
    staging: new Map(),
    version: 12,
  }
}
reset()

/* ----------------------------------------------------------------- sources */

const listedAdapters = () => ({
  localProcessorAvailable: state.local,
  adapters: ADAPTERS.map(({ local, broken, ...adapter }) => {
    const reason = broken ?? (local && !state.local ? 'A hosted server cannot read your computer' : undefined)
    return { ...adapter, available: !reason, ...(reason ? { unavailableReason: reason } : {}) }
  }),
})

function preview(body) {
  const adapter = listedAdapters().adapters.find((item) => item.id === body.adapter)
  if (!adapter) refuse(422, 'unsupported_adapter', 'Theorem does not offer that source')
  if (!adapter.available) refuse(422, 'adapter_unavailable', adapter.unavailableReason)
  if (body.uploadIds && body.processingMode !== 'hosted_opt_in') refuse(422, 'upload_requires_hosted', 'An uploaded file is read by the hosted workspace')
  const hosted = body.processingMode === 'hosted_opt_in'
  const view = {
    previewId: `preview:${randomUUID().slice(0, 8)}`,
    expiresAt: later(1),
    adapter: body.adapter,
    preset: body.preset,
    capabilities: { liveSync: adapter.transport === 'live', fileImportOnly: adapter.transport === 'file_only', incrementalCursor: adapter.transport === 'live' },
    approxCounts: adapter.kind === 'coding' ? { sessions: 42, messages: 1830, repositories: 3 } : { conversations: 214, messages: 3902 },
    dateCoverage: { earliest: body.since ?? '2026-09-01', latest: body.until ?? '2026-12-24' },
    overlaps: adapter.kind === 'coding' ? ['Claude Code sessions already connected (18 sessions)'] : [],
    mixedContentWarnings: [{ itemRef: 'Tax questions, Oct 3', reason: 'Personal finance inside a work history', suggestedExclusion: true }],
    sensitiveWarnings: ['An API key was redacted in one excerpt'],
    storageLocation: hosted ? 'hosted_encrypted' : 'local_embedded',
    processingLocation: hosted ? 'hosted' : body.processingMode === 'paired_device' ? 'paired_device' : 'local',
    remoteProcessingDisclosed: true,
    samples: [{ nativeId: 'sample:1', summary: 'Refactored the kiln controller build', redacted: false }, { nativeId: 'sample:2', summary: 'Deploy notes with a key removed', redacted: true }],
    destinations: ['Coding context'],
  }
  state.previews.set(view.previewId, { view, body })
  return view
}

function startRun(sourceId) {
  const runId = `run:${randomUUID().slice(0, 8)}`
  state.runs.set(runId, { sourceId, polls: 0 })
  return runId
}

function connect(body) {
  const previewed = state.previews.get(body.previewId) ?? refuse(404, 'preview_not_found', 'That preview has expired')
  const { view, body: asked } = previewed
  const source = connection({
    id: `src:${randomUUID().slice(0, 8)}`,
    adapter: view.adapter,
    preset: view.preset,
    accountRef: asked.accountRef ?? 'this computer',
    keepUpToDate: body.keepUpToDate,
    processingLocation: view.processingLocation,
    counts: counts({ read: 42 }),
    ...(body.keepUpToDate ? { nextCheckAt: later(1) } : {}),
  })
  state.sources.unshift(source)
  return { connection: source, initialRunId: startRun(source.id) }
}

/** A removal finishes on its fourth read, so a person can watch it move. */
function connectionView(id) {
  const source = sourceById(id)
  const erasure = state.erasures?.get(id)
  if (!erasure) return source
  erasure.reads += 1
  const done = erasure.reads >= 4
  return { ...source, erasure: { state: done ? 'done' : 'running', attempts: 1, derivativesCleared: done } }
}

const sourceById = (id) => state.sources.find((item) => item.id === id) ?? refuse(404, 'not_found', 'No such source')

// A run finishes on its third read, so a person can watch it move.
function runEvents(runId) {
  const run = state.runs.get(runId) ?? refuse(404, 'not_found', 'No such run')
  run.polls += 1
  const completed = run.polls >= 3
  const events = [
    { seq: 1, stage: 'read', itemRef: 'Session on Dec 20', disposition: 'filed', detail: 'Kiln controller', at: now() },
    { seq: 2, stage: 'extract', itemRef: 'issue:avery-language', disposition: 'held_for_review', detail: 'A preference, not yet confirmed', at: now() },
    { seq: 3, stage: 'file', itemRef: 'Forwarded note', disposition: 'duplicate', detail: 'Same as a note already filed', at: now() },
  ].slice(0, run.polls)
  if (completed) {
    const source = state.sources.find((item) => item.id === run.sourceId)
    if (source) {
      source.lastSuccessAt = now()
      source.counts = counts({ ...source.counts, filed: source.counts.read, searchable: source.counts.read })
    }
  }
  return { runId, nextCursor: events.length, completed, events }
}

function sync(id, body) {
  const source = sourceById(id)
  if (body.expectedGrantRevision !== source.grantRevision) refuse(409, 'grant_revision_conflict', 'The permission for this source changed')
  if (!['active', 'error'].includes(source.status)) refuse(409, 'source_not_active', 'This source is not active')
  source.counts.read += 5
  return { runId: startRun(id), status: 'running', counts: source.counts, receiptId: `receipt:${randomUUID().slice(0, 8)}` }
}

function control(id, { command, retainAllowedHistory }) {
  const source = sourceById(id)
  const removes = command === 'remove_imported_data' || (command === 'disconnect' && retainAllowedHistory === false)
  source.status = { pause: 'paused', resume: 'active', disconnect: 'disconnected', stop_using: 'stopped', remove_imported_data: 'erasing', retry: 'active' }[command] ?? source.status
  source.grantRevision += 1
  if (command === 'retry') source.actionableErrors = []
  // Nobody has counted backups, so no count is sent.
  if (removes) (state.erasures ??= new Map()).set(id, { reads: 0 })
  return {
    connection: source,
    ...(removes
      ? { erasureScheduled: true, survivingIndependentRecords: ['record:one'], replicaStatus: { localCleared: true, derivativesCleared: false } }
      : {}),
  }
}

/* ----------------------------------------------------------------- beliefs */

const beliefByIssue = (key) => state.beliefs.find((item) => item.issueKey === key) ?? refuse(404, 'not_found', 'Nothing is recorded about that')

function beliefs(query) {
  const knownAt = query.get('knownAt')
  const validOn = query.get('validOn')
  const matching = (entry) =>
    (!query.get('recordId') || entry.crmFieldRef?.recordId === query.get('recordId') || entry.subjectId === query.get('recordId')) &&
    (!query.get('field') || entry.predicate === query.get('field'))
  const found = state.beliefs.filter(matching).map((current) => {
    if (!knownAt && !validOn) return current
    const all = [...(state.episodes[current.issueKey] ?? []), current]
    return all
      .filter((e) => (!knownAt || e.dates.lastChangedAt <= knownAt) && (!validOn || !e.dates.validFrom || e.dates.validFrom <= validOn))
      .at(-1)
  }).filter(Boolean)
  // A predicate may hold several accepted values at once (/__standin/second-value).
  for (const extra of state.alsoHeld ?? []) if (matching(extra)) found.push(extra)
  const filter = query.get('activityFilter')
  const record = query.get('recordId')
  const activity = state.activity.filter(
    (entry) =>
      (!filter || entry.category === filter) &&
      (!record || entry.subjectId === record || state.beliefs.some((b) => b.issueKey === entry.issueKey && b.crmFieldRef?.recordId === record)) &&
      (!knownAt || entry.recordedAt <= knownAt),
  )
  return { beliefs: found, activity, queryMeta: { ...(validOn ? { validOn } : {}), ...(knownAt ? { knownAt } : {}), branch: 'main', policyEpoch: 1 } }
}

function history(issueKey, query) {
  const current = beliefByIssue(issueKey)
  const knownAt = query.get('knownAt')
  const before = (at) => !knownAt || at <= knownAt
  return {
    issueKey,
    episodes: [...(state.episodes[issueKey] ?? []), current].filter((e) => before(e.dates.lastChangedAt)),
    receipts: state.activity.filter((r) => r.issueKey === issueKey && before(r.recordedAt)),
  }
}

function decide(issueKey, body) {
  const current = beliefByIssue(issueKey)
  if (body.expectedRevision !== undefined && body.expectedRevision !== current.revision) refuse(409, 'revision_conflict', 'This belief changed')
  if (body.action === 'changed_on' && !body.effectiveFrom) refuse(422, 'effective_from_required', 'A change needs its date')
  const stale = current.uses.filter((use) => use.targetKind === 'draft').map((use) => use.targetId)
  if (body.action === 'revert') return revert(issueKey, current, body)
  state.undo.set(issueKey, { belief: structuredClone(current), episodes: structuredClone(state.episodes[issueKey] ?? []), reviewed: state.reviewed.has(issueKey) })
  const prior = current.value
  const changes = ['edit', 'changed_on'].includes(body.action) && body.newValue !== undefined
  if (changes) {
    const earlier = structuredClone(current)
    if (body.effectiveFrom) earlier.dates.validTo = body.effectiveFrom
    state.episodes[issueKey] = [...(state.episodes[issueKey] ?? []), earlier]
    Object.assign(current, { value: body.newValue, displayValue: String(body.newValue), assessmentId: `assessment:${randomUUID().slice(0, 8)}` })
    if (body.effectiveFrom) current.dates.validFrom = body.effectiveFrom
    current.uses = current.uses.map((use) => ({ ...use, stale: true }))
  }
  const badge = { confirm: 'you_confirmed', had_to_use: 'you_confirmed', edit: 'you_told_me', changed_on: 'you_told_me', dislike: 'disputed', it_depends: 'disputed', always_wrong: 'no_longer_supported', stop_using: 'withheld', forget: 'withheld', only_here: current.epistemicBadge, skip: current.epistemicBadge }[body.action]
  current.epistemicBadge = badge
  current.revision += 1
  current.dates.lastChangedAt = now()
  if (body.action !== 'skip') state.reviewed.add(issueKey)
  const entry = receipt({
    issueKey,
    subjectId: current.subjectId,
    predicate: current.predicate,
    category: changes ? 'corrected' : ['dislike', 'it_depends'].includes(body.action) ? 'challenged' : ['always_wrong', 'stop_using', 'forget'].includes(body.action) ? 'no_longer_applies' : 'learned',
    summary: changes ? `You changed ${current.predicate} to ${body.newValue}.` : `You answered about ${current.predicate}.`,
    ...(changes ? { priorValue: prior, nextValue: body.newValue } : {}),
    staleDraftIds: changes ? stale : [],
    affectedCount: changes ? stale.length : 0,
  })
  state.activity.unshift(entry)
  state.undo.get(issueKey).receiptId = entry.receiptId
  return { assessment: current, receipt: entry, staleDraftIds: entry.staleDraftIds }
}

function revert(issueKey, current, { revertsReceiptId }) {
  const undo = state.undo.get(issueKey)
  if (!undo || undo.receiptId !== revertsReceiptId) refuse(409, 'receipt_not_revertible', 'A later decision builds on that one')
  Object.assign(current, undo.belief, { revision: current.revision + 1 })
  state.episodes[issueKey] = undo.episodes
  if (!undo.reviewed) state.reviewed.delete(issueKey)
  state.undo.delete(issueKey)
  const entry = receipt({ issueKey, subjectId: current.subjectId, predicate: current.predicate, category: 'corrected', summary: 'You withdrew your last answer.' })
  state.activity.unshift(entry)
  return { assessment: current, receipt: entry, staleDraftIds: [] }
}

const reviews = (query) => ({
  items: REVIEWS.filter(([key]) => !state.reviewed.has(key))
    .slice(0, Number(query.get('limit') ?? 10))
    .map(([issueKey, prompt, evidenceSummary, consequenceScore, affectedDecisionsCount, whyNow]) => ({
      issueKey, prompt, evidenceSummary, consequenceScore, affectedDecisionsCount, whyNow,
      // A record's value is a fact, so it is not asked whether it was disliked.
      options: beliefByIssue(issueKey).crmFieldRef
        ? ['confirm', 'it_depends', 'edit', 'skip']
        : ['confirm', 'had_to_use', 'dislike', 'it_depends', 'edit', 'skip'],
      currentAssessment: beliefByIssue(issueKey),
    })),
})

const discover = ({ question }) => ({
  answer: /major|university|degree/i.test(question)
    ? 'I do not have direct evidence of that.'
    : 'You mostly ask for short, direct reviews, except during design work.',
  kind: /major|university|degree/i.test(question) ? 'abstain' : 'conjecture',
  coveredInterval: { start: '2026-09-01', end: '2026-12-24' },
  missingContexts: ['Sessions from before September'],
  citations: [{ evidenceId: 'ev:9', quote: 'Keep the review short.', occurredAt: '2026-11-18', source: { connectionId: 'src:standin-claude', label: 'Claude Code sessions' } }],
  counterexamples: ['A long exploratory design session on Nov 18'],
  rivalExplanations: ['A deadline that week'],
  suggestedExperiment: 'Ask for one long review and see whether it helps',
  dependentIssues: [{ issueKey: 'issue:avery-review-style', predicate: 'review style', outcomeWithoutScope: 'newly_unresolved' }],
})

/* ------------------------------------------------------------------- forks */

function forkScope(body) {
  const people = body.excludePersonIds ?? []
  const noor = people.includes(PEOPLE.noor)
  return {
    isolationMode: body.strict && body.excludeEra ? 'limited' : 'strict',
    untraceableReasons: body.excludeEra ? ['Some summaries cannot be traced to a date'] : [],
    scopePreview: {
      resolvedAliases: noor ? ['Noor H.', 'noor@kiln.example'] : [],
      linkedAccounts: noor ? ['noor@kiln.example'] : [],
      coauthoredItems: noor ? 4 : 0,
      indirectDependents: 2,
      ambiguousMatches: noor && !people.includes(PEOPLE.noorOther) ? [{ id: PEOPLE.noorOther, label: 'Noor Haddad (the print desk account)' }] : [],
    },
  }
}

function createFork(body) {
  const view = { forkId: `fork:${randomUUID().slice(0, 8)}`, baseGraphVersion: state.version, policyEpoch: 1, strictIsolationVerified: body.strict && !body.excludeEra, ...forkScope(body), expiresAt: later(2) }
  state.forks.set(view.forkId, view)
  return view
}

function liveFork(id) {
  const fork = state.forks.get(id) ?? refuse(404, 'fork_not_found', 'There is no such fork')
  if (fork.expiresAt <= now()) refuse(410, 'fork_expired', 'This fork has expired')
  return fork
}

function compare(id) {
  const fork = liveFork(id)
  const by = (key) => beliefByIssue(key)
  return {
    forkId: id,
    isolationMode: fork.isolationMode === 'declined' ? 'limited' : fork.isolationMode,
    lostAllSupport: [by('issue:noor-role')],
    retainedIndependentSupport: [by('issue:materials-due')],
    changedScopeOrStrength: [by('issue:avery-review-style')],
    newlyAppeared: [{ ...by('issue:avery-language'), issueKey: 'issue:fork-only', predicate: 'side project', value: 'A print queue', displayValue: 'A print queue' }],
    unresolved: [by('issue:avery-language')],
    stableCount: 19,
    disclaimer: 'This compares recorded evidence without the selected items. It does not say what your life would have been.',
  }
}

function apply(id, body) {
  liveFork(id)
  if (body.expectedParentVersion !== state.version) refuse(409, 'parent_version_conflict', 'Memory changed since the fork was made')
  const conflicts = []
  for (const edit of body.reviewedEdits) {
    // The review style is being edited elsewhere, so it is rejected every time.
    if (edit.issueKey === 'issue:avery-review-style') conflicts.push(edit.issueKey)
    else decide(edit.issueKey, { action: 'edit', newValue: edit.value })
  }
  state.version += 1
  return { appliedCount: body.reviewedEdits.length - conflicts.length, conflicts, newGraphVersion: state.version }
}

/* ------------------------------------------------------- archive and drafts */

function exportArchive(body) {
  const payload = Buffer.from(JSON.stringify({ standin: true, beliefs: state.beliefs.length }))
  return {
    archiveBase64: payload.toString('base64'),
    manifest: { formatVersion: 'memory-archive.v1', exportedAt: now(), ownerId: 'standin-owner', includeRawPayloads: body.includeRawPayloads, encrypted: Boolean(body.passphrase), counts: { claims: state.beliefs.length }, offlineUnreconstructableRefs: body.includeRawPayloads ? [] : ['ref:1', 'ref:2'], sha256: createHash('sha256').update(payload).digest('hex') },
  }
}

const ARCHIVE_LIMIT = 1_000_000

function previewArchive({ archiveBase64 }) {
  if (Buffer.byteLength(archiveBase64, 'base64') > ARCHIVE_LIMIT)
    refuse(413, 'archive_too_large', 'Archive too large', { limitBytes: ARCHIVE_LIMIT })
  if (!Buffer.from(archiveBase64, 'base64').toString().includes('"standin"')) refuse(422, 'invalid_archive', 'That file is not a memory archive')
  const stagingId = `staging:${randomUUID().slice(0, 8)}`
  state.staging.set(stagingId, true)
  return { stagingId, validIntegrity: true, principalRemap: { 'owner:old-laptop': 'standin-owner' }, collisions: [{ id: 'r1', resolution: 'keep_newer_local' }, { id: 'r2', resolution: 'keep_newer_local' }, { id: 'r3', resolution: 'keep_deletion' }, { id: 'r4', resolution: 'import_history_only' }], counts: { claims: 4 }, accounts: [{ id: 'owner:old-laptop', label: 'This account', counts: { claims: 4 } }] }
}

function restoreArchive({ stagingId, confirmPrincipalRemap }) {
  if (!state.staging.has(stagingId)) refuse(404, 'staging_not_found', 'Preview the archive again')
  if (!confirmPrincipalRemap) refuse(422, 'remap_unconfirmed', 'Confirm the account mapping first')
  return { restoredRevisions: 4, skippedNewerLocal: 2, preservedDeletions: 1, grantsRestored: 0 }
}

// draft:standin-stale was written from the older value; the others may be marked.
function dispatch(draftId, acknowledgeStale) {
  if (draftId === 'draft:standin-stale' && !acknowledgeStale) refuse(409, 'draft_basis_stale', 'The draft used an older value')
  if (draftId === 'draft:standin-revoked' && !acknowledgeStale) refuse(403, 'draft_grant_revoked', 'Access was withdrawn')
  if (!draftId.startsWith('draft:standin')) refuse(404, 'draft_not_found', 'No such draft')
  return { status: 'marked_sent' }
}

const settings = () => ({
  generativeModelsDisabled: state.modelsOff === true,
  pendingAnalyses: state.modelsOff
    ? [{ id: 'analysis:standin', label: 'Summaries of new imports', waitingSince: now() }]
    : [],
})

/* ------------------------------------------------------------------ routes */

const ROUTES = [
  ['GET', /^\/sources\/adapters$/, () => listedAdapters()],
  ['GET', /^\/sources$/, () => ({ sources: state.sources })],
  ['POST', /^\/sources\/preview$/, ({ body }) => preview(body)],
  ['POST', /^\/sources\/connect$/, ({ body }) => connect(body)],
  ['POST', /^\/sources\/([^/]+)\/sync$/, ({ id, body }) => sync(id, body)],
  ['GET', /^\/sources\/connections\/([^/]+)$/, ({ id }) => connectionView(id)],
  ['POST', /^\/sources\/([^/]+)\/control$/, ({ id, body }) => control(id, body)],
  ['GET', /^\/runs\/([^/]+)\/events$/, ({ id }) => runEvents(id)],
  ['GET', /^\/explain\/([^/]+)$/, ({ id }) => beliefByIssue(id)],
  ['GET', /^\/beliefs$/, ({ query }) => beliefs(query)],
  ['GET', /^\/beliefs\/([^/]+)\/history$/, ({ id, query }) => history(id, query)],
  ['POST', /^\/beliefs\/([^/]+)\/decide$/, ({ id, body }) => decide(id, body)],
  ['GET', /^\/reviews$/, ({ query }) => reviews(query)],
  ['POST', /^\/discovery\/query$/, ({ body }) => discover(body)],
  ['POST', /^\/forks\/preview$/, ({ body }) => forkScope(body)],
  ['POST', /^\/forks$/, ({ body }) => createFork(body)],
  ['GET', /^\/forks\/([^/]+)\/compare$/, ({ id }) => compare(id)],
  ['POST', /^\/forks\/([^/]+)\/apply$/, ({ id, body }) => apply(id, body)],
  ['DELETE', /^\/forks\/([^/]+)$/, ({ id }) => (liveFork(id), state.forks.delete(id), { discarded: true, forkId: id })],
  ['POST', /^\/archive\/export$/, ({ body }) => exportArchive(body)],
  ['POST', /^\/archive\/preview$/, ({ body }) => previewArchive(body)],
  ['POST', /^\/archive\/restore$/, ({ body }) => restoreArchive(body)],
  ['GET', /^\/settings$/, () => settings()],
  ['PUT', /^\/settings$/, ({ body }) => {
    state.modelsOff = body.generativeModelsDisabled === true
    return settings()
  }],
  ['DELETE', /^\/incognito\/([^/]+)$/, ({ id }) => ({ purged: state.incognito.delete(id), postExitCatchupQueued: 0 })],
  ['POST', /^\/drafts\/([^/]+)\/dispatch$/, ({ id, body }) => dispatch(id, body?.acknowledgeStale === true)],
]

/** An operation id repeated with the same request returns the first answer. */
function once(method, path, body, run) {
  if (!body?.operationId) return run()
  const digest = createHash('sha256').update(JSON.stringify([method, path, body])).digest('hex')
  const earlier = state.operations.get(body.operationId)
  if (earlier && earlier.digest !== digest) refuse(409, 'operation_id_conflict', 'That operation id was used for something else')
  if (earlier) return earlier.answer
  const answer = structuredClone(run())
  state.operations.set(body.operationId, { digest, answer })
  return answer
}

function injected(method, path) {
  const failure = failures.find((f) => path.includes(f.match) && (!f.method || f.method === method) && f.times > 0)
  if (!failure) return
  failure.times -= 1
  refuse(failure.status, failure.code ?? 'standin_failure', failure.title ?? `Stand-in failure ${failure.status}`)
}

function memory(method, url, body) {
  const path = url.pathname.slice(MEMORY.length)
  injected(method, path)
  for (const [verb, pattern, run] of ROUTES) {
    const match = verb === method && pattern.exec(path)
    if (!match) continue
    const id = match[1] === undefined ? undefined : decodeURIComponent(match[1])
    return once(method, path, body, () => run({ id, body, query: url.searchParams }))
  }
  refuse(404, 'not_found', 'The stand-in has no such route')
}

const send = (res, status, value) => {
  res.writeHead(status, { 'content-type': status < 400 ? 'application/json' : 'application/problem+json', 'x-theorem-standin': 'ui-review-only' })
  res.end(JSON.stringify(value))
}

const read = async (req) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks)
}

function controlRoute(req, res, path, body) {
  if (path === '/__standin/reset') reset()
  else if (path === '/__standin/no-sources') state.sources = []
  else if (path === '/__standin/second-value') {
    const first = beliefByIssue(body.issueKey)
    state.alsoHeld = [{ ...first, assessmentId: `assessment:${randomUUID().slice(0, 8)}`, value: body.value, displayValue: body.value, justifications: [{ id: 'just:also', ruleId: 'mention', status: 'active', premises: [{ evidenceId: 'ev:also', originFamily: 'note', sourceRef: 'note:1', speaker: 'Avery', occurredAt: daysAgo(3) }] }] }]
  }
  else if (path === '/__standin/local') state.local = body.available !== false
  else if (path === '/__standin/expire') for (const fork of state.forks.values()) fork.expiresAt = daysAgo(1)
  else if (path === '/__standin/fail') failures.push({ times: 1, ...body })
  else if (path !== '/__standin/log') return send(res, 404, { title: 'No such control' })
  send(res, 200, path === '/__standin/log' ? { log, failures, incognito: [...state.incognito] } : { ok: true })
}

function passThrough(req, res, body) {
  const upstream = forward(
    { hostname: UPSTREAM.hostname, port: UPSTREAM.port, method: req.method, path: req.url, headers: { ...req.headers, ...(body ? { 'content-length': String(body.length) } : {}) } },
    (answer) => {
      res.writeHead(answer.statusCode, answer.headers)
      answer.pipe(res)
    },
  )
  upstream.on('error', (error) => send(res, 502, { title: `The real server did not answer: ${error.message}` }))
  res.on('close', () => upstream.destroy())
  if (body) upstream.end(body)
  else req.pipe(upstream)
}

const TURN = /^\/api\/chat\/v1\/threads\/([^/]+)\/(messages|turns|runs)$/

/** A turn marks its thread; a normal turn on a live Incognito thread is refused. */
function turn(req, res, threadId, raw) {
  let body
  try {
    body = JSON.parse(raw.toString() || '{}')
  } catch {
    return passThrough(req, res, raw)
  }
  const { incognito, memoryForkId, generativeModelsDisabled, ...rest } = body
  log.push({ at: now(), turn: threadId, incognito: incognito === true, memoryForkId, generativeModelsDisabled })
  // Refused before anything is stored (contract, closing part).
  if (state.modelsOff)
    return send(res, 409, { code: 'generative_models_disabled', title: 'Generative models are off' })
  if (incognito === true && memoryForkId)
    return send(res, 422, { code: 'incognito_fork_conflict', title: 'Incognito and a comparison do not combine' })
  if (incognito === true) state.incognito.add(threadId)
  else if (state.incognito.has(threadId)) {
    return send(res, 409, { code: 'incognito_session_active', title: 'This conversation is still in Incognito' })
  }
  if (memoryForkId) {
    try {
      liveFork(memoryForkId)
    } catch (error) {
      return send(res, error.status, { code: error.code, title: error.message })
    }
  }
  // The real server does not know these options yet, so it is not sent them.
  passThrough(req, res, Buffer.from(JSON.stringify(rest)))
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://standin')
  try {
    const turnPath = req.method === 'POST' && TURN.exec(url.pathname)
    if (turnPath) return turn(req, res, decodeURIComponent(turnPath[1]), await read(req))
    const isMemory = url.pathname.startsWith(`${MEMORY}/`)
    if (!isMemory && !url.pathname.startsWith('/__standin/')) return passThrough(req, res)
    const raw = await read(req)
    const body = raw.length ? JSON.parse(raw.toString()) : undefined
    if (!isMemory) return controlRoute(req, res, url.pathname, body ?? {})
    log.push({ at: now(), method: req.method, path: url.pathname.slice(MEMORY.length) })
    if (log.length > 500) log.shift()
    send(res, 200, memory(req.method, url, body))
  } catch (error) {
    if (error instanceof Problem) return send(res, error.status, { code: error.code, title: error.message, ...error.extra })
    console.error(error)
    send(res, 500, { title: 'The stand-in failed' })
  }
}).listen(PORT, '127.0.0.1', () => console.log(`MEMORY STAND-IN (UI review only, never acceptance) on ${PORT} -> ${UPSTREAM.origin}`))
