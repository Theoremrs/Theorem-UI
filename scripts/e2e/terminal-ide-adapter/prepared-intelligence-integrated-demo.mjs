// SOURCING: none — the Gate B integrated demo (SPEC-THEOREM-IDE-0.1 rev 0.4, Gate B: IDE-070, IDE-071,
// IDE-073, and IDE-072/IDE-074 where reachable), extending prepared-intelligence-journey.mjs. It drives the
// acceptance adapter (adapter.mjs) over its NDJSON protocol, so every claim is one of the adapter's real
// readbacks (owner, dom, fs) with its retained evidence file.
//
// The demo, against a live stack whose server has the semantic worker (OFFLOAD_LOTUS_PYTHON), reaches the
// loopback release notes (THEOREM_TOPIC_LOOPBACK_SOURCES) and runs THEOREM_WATCH_WORKER_SLOTS=2:
//   1. A dependency watch over three loopback pages (two about serde, one not) is written through the topic
//      owner with a 60 s interval. Review's Run now is the originating foreground run; it ends committed.
//   2. Every Code view is closed (the page leaves /code). A page is changed by writing its file, as an outside
//      publisher does. With no Code view and no foreground request the standing owner fetches it, and the
//      worker commits a new revision-bound result: a new generation, explicit=false, a changed consumed basis,
//      engine lotus aa81339c. The receipt's usage, cost and latency are captured.
//   3. /code is opened again and Review shows the same result with its sources.
//   Negative controls: a change to the page no row keeps is fetched and does no paid work, and the sandbox
//   checkout's git status is unchanged; a paused watch and an expired grant are refused and do no work; two
//   identical source events make one run; a delayed automatic run A must not overwrite a newer request B.
//
//   THEOREM_EVIDENCE_ROOT=<dir> PAGES_ORIGIN=http://127.0.0.1:8487 THEOREM_SOURCE_PAGES_DIR=<PAGES_DIR> \
//   node scripts/e2e/terminal-ide-adapter/prepared-intelligence-integrated-demo.mjs
//
// The adapter's environment (THEOREM_IDE_UI_ORIGIN and the rest) is passed through. Exit 0 = every check held;
// 1 = a check failed; 2 = blocked or infrastructure. A step that could not be run is listed under not_run with
// its reason, never counted as held.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const adapterPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'adapter.mjs')
const PAGES = process.env.PAGES_ORIGIN ?? 'http://127.0.0.1:8487'
const PAGES_DIR = process.env.THEOREM_SOURCE_PAGES_DIR
const ENGINE_REVISION = 'aa81339c'
const TICK_MS = 60_000

class Stop extends Error {}

function adapter(env) {
  const child = spawn(process.execPath, [adapterPath], { stdio: ['pipe', 'pipe', 'inherit'], env })
  const pending = new Map()
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const reply = JSON.parse(line)
    pending.get(reply.request_id)?.(reply)
    pending.delete(reply.request_id)
  })
  const call = (method, params) => {
    const request_id = randomUUID()
    return new Promise((resolve) => {
      pending.set(request_id, resolve)
      child.stdin.write(`${JSON.stringify({ protocol: 'theorem-ide-acceptance/1', request_id, method, params })}\n`)
    })
  }
  const must = async (method, params) => {
    const reply = await call(method, params)
    if (reply.error) {
      console.log(JSON.stringify({ step: method, params, error: reply.error }))
      throw new Stop(`${method}: ${reply.error.kind}`)
    }
    return reply.result
  }
  return { call, must, close: () => child.stdin.end() }
}

const checks = []
const notRun = []
const blocked = []
function check(name, ok, detail) {
  const row = { check: name, ok: Boolean(ok), ...detail }
  checks.push(row)
  console.log(JSON.stringify(row))
}
function skip(name, reason, detail = {}) {
  const row = { not_run: name, reason, ...detail }
  notRun.push(row)
  console.log(JSON.stringify(row))
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const ev = (...observations) => observations.map((o) => o?.evidence?.uri).filter(Boolean)

async function until(observe, done, ms, every = 2000) {
  const deadline = Date.now() + ms
  let last = await observe()
  while (!done(last) && Date.now() < deadline) {
    await wait(every)
    last = await observe()
  }
  return last
}

/** The first value under `key` anywhere in `value` (the owner's answers nest their fields). */
function find(value, key) {
  if (!value || typeof value !== 'object') return undefined
  if (Object.hasOwn(value, key)) return value[key]
  for (const v of Object.values(value)) {
    const hit = find(v, key)
    if (hit !== undefined) return hit
  }
  return undefined
}

const gen = (o) => o?.watch?.state?.generation ?? null
const rid = (o) => o?.watch?.receipt?.receipt_id ?? null
const hist = (o) => o?.watch?.history ?? []
const status = (o) => o?.watch?.status ?? null
const sourceHash = (receipt, url) => (receipt?.sources ?? []).find((s) => s.source_url === url)?.content_hash ?? null

function topicConfig(id, workspaceId, filePath, seeds, { predicate, status = 'active', grantExpiresAtMs }) {
  return {
    id,
    tenant_slug: 'ignored',
    name: 'Dependency watch (integrated demo)',
    intent: 'Observe breaking changes in a project dependency',
    status,
    cadence: { kind: 'interval', every_seconds: 60 },
    event_triggers: [{ labels: ['DependencySource'], properties: [] }],
    connectors: [{ kind: 'site_scope', id: 'source', seeds }],
    scope: { allowed_hosts: ['127.0.0.1'], allowed_url_prefixes: [], excluded_url_prefixes: [], max_depth: 0 },
    budget: { work: { max_items: 3, max_bytes: 1000000, max_seconds: 60 }, max_work_units: 3 },
    filing_policy: { auto_threshold: 0.8, flagged_threshold: 0.5 },
    destinations: [],
    sentinels: [],
    dependency_watch: {
      object_ref: { kind: 'file', workspaceId, path: filePath },
      operation: { kind: 'semantic_filter', predicate },
      model: { provider: 'openrouter', model_id: 'deepseek/deepseek-v4-flash-0731' },
      exact_terms: ['serde'],
      max_rows: 8,
      cost_cap: { max_calls: 16, max_prompt_tokens: 40000, max_completion_tokens: 2048 },
      grant_expires_at_ms: grantExpiresAtMs,
    },
  }
}

/** An outside publisher's change: the page file is rewritten, nothing else is called. */
function publish(name, title, body) {
  const at_ms = Date.now()
  fs.writeFileSync(path.join(PAGES_DIR, `${name}.json`), `${JSON.stringify({ title, body })}\n`)
  console.log(JSON.stringify({ published: `${PAGES}/${name}`, title, body, at_ms }))
  return at_ms
}

const main = adapter(process.env)
let fx = null
let topic = null
let restoreConfig = null
let code = 2
const captured = {}
try {
  if (!PAGES_DIR || !fs.existsSync(PAGES_DIR)) throw new Stop(`THEOREM_SOURCE_PAGES_DIR (${PAGES_DIR}) does not name the loopback page server's PAGES_DIR`)
  const hello = await main.must('hello', { run_id: `gb-${Date.now()}`, runtime_target: 'local-mounted', spec_sha256: null, suite_sha256: null })
  const workspaceId = hello.environment.mounted_ui?.workspace_id
  console.log(JSON.stringify({ step: 'hello', candidate: hello.candidate ?? null, mounted_ui: hello.environment.mounted_ui }))
  const tag = randomUUID().slice(0, 8)
  topic = `deps-${tag}`
  const file = `${topic}.toml`
  const page = (p) => `${tag}-${p}`
  const url = (p) => `${PAGES}/${page(p)}`
  const fixture = await main.must('fixture.create', { files: { [file]: Buffer.from('[dependencies]\nserde = "1"\n').toString('base64') } })
  fx = fixture.fixture_id
  const watch = () => main.must('observe.watch', { fixture_id: fx, topic_id: topic })
  const topicRead = () => main.must('observe.topic', { fixture_id: fx, topic_id: topic })
  const fetches = (p) => main.must('observe.source_requests', { fixture_id: fx, page_prefix: p })
  const run = () => main.must('owner.watch.run', { fixture_id: fx, topic_id: topic })
  const upsert = (config) => main.must('owner.topic.upsert', { fixture_id: fx, config })

  publish(page('a'), 'serde 3.0 released', 'serde 3.0 removes the derive feature flag. Code using derive must migrate.')
  publish(page('b'), 'serde 1.0.230', 'serde 1.0.230 fixes a typo in the documentation. Nothing else changes.')
  publish(page('d'), 'tokio 1.50', 'tokio 1.50 speeds up the scheduler. Existing APIs are unchanged.')
  const seeds = ['a', 'b', 'd'].map(url)
  const grant = Date.now() + 3 * 3_600_000
  const v1 = topicConfig(topic, workspaceId, file, seeds, { predicate: 'The text announces a breaking change: something is removed or renamed.', grantExpiresAtMs: grant })
  restoreConfig = v1
  const seeded = await upsert(v1)
  check('the topic owner accepted the watch over the three pages, with a 60 s interval', !seeded.errors, { errors: seeded.errors, evidence: ev(seeded) })

  // The served owner must answer the watch read at all: a server built without the dependency-watch owner
  // keeps a topic but has no dependencyWatch field, and nothing below could be read back.
  const preflight = await watch()
  const answered = !(preflight.errors ?? []).some((e) => /Unknown field|Cannot query field/i.test(String(e.message)))
  if (!answered) {
    // Whether the topic owner kept the watch at all: a server without the owner stores the topic without it.
    const stored = await topicRead()
    blocked.push({ blocked: 'every Gate B step after the watch was written', reason: 'the served server answers dependencyWatch(topicId) with an unknown-field error: it has no dependency-watch owner', errors: preflight.errors, stored_dependency_watch: find(stored.topic, 'dependency_watch') ?? null, evidence: ev(preflight, stored) })
    console.log(JSON.stringify(blocked.at(-1)))
    throw new Stop('the served server has no dependency-watch owner to drive')
  }
  check('the served server has the dependency-watch owner: dependencyWatch(topicId) is answered for the new watch', preflight.watch !== null, {
    watch_status: status(preflight),
    errors: preflight.errors,
    evidence: ev(preflight),
  })

  // 1. The originating foreground run: Review's Run now, read back from the owner when it ends. /code is opened
  // with the watch named (?watch=), the product's shared-link path, so Review reads this watch whatever the
  // account's topic list holds (listWatchedTopics reads at most MAX_WATCHES, src/lib/theorem/dependency-watch.ts).
  const codeWithWatch = `/code?watch=${encodeURIComponent(topic)}`
  await main.must('ui.action', { fixture_id: fx, action: 'navigate', path: codeWithWatch })
  await main.must('ui.action', { fixture_id: fx, action: 'review.show' })
  await until(() => main.must('observe.prepared_evidence', { fixture_id: fx }), (o) => o.watches.some((w) => w.topic === topic), 60_000)
  const press = await main.must('ui.action', { fixture_id: fx, action: 'review.run_now', topic_id: topic })
  const fgPage = await until(
    () => main.must('observe.prepared_evidence', { fixture_id: fx }),
    (o) => o.watches.find((w) => w.topic === topic)?.ran || o.watches.find((w) => w.topic === topic)?.run_failed,
    240_000,
    3000,
  )
  const fg = await watch()
  const fgW = fgPage.watches.find((w) => w.topic === topic)
  check('the originating foreground run (Review Run now) ended with a committed result the owner reads back', press.outcome === 'accepted' && status(fg) === 'current' && rid(fg) !== null && fgW?.receipt_id === rid(fg), {
    press: press.outcome,
    ran: fgW?.ran,
    run_failed: fgW?.run_failed,
    generation: gen(fg),
    explicit: fg.watch?.receipt?.explicit,
    evidence: ev(fgPage, fg),
  })
  if (status(fg) !== 'current') throw new Stop('the watch never had a committed result to change')

  // 2. Every Code view closed; then the outside change, and nothing else.
  await main.must('ui.action', { fixture_id: fx, action: 'code.leave', path: '/settings' })
  await wait(2000)
  const left = await main.must('observe.location', { fixture_id: fx })
  check('every Code view is closed: the page left /code and no Code module is mounted', left.code_modules === 0 && !left.pathname.startsWith('/code'), { location: left, evidence: ev(left) })
  const w0 = await watch()
  const git0 = await main.must('observe.git', { fixture_id: fx })
  const changedAt = publish(page('a'), 'serde 3.1 released', 'serde 3.1 renames the Serializer trait to Encoder. Implementations must be renamed.')
  const auto = await until(watch, (o) => gen(o) > gen(w0) && status(o) === 'current', 240_000, 5000)
  const leftStill = await main.must('observe.location', { fixture_id: fx })
  const fa = await fetches(page('a'))
  const r = auto.watch?.receipt ?? null
  const r0 = w0.watch?.receipt ?? null
  check('with no Code view and no foreground request, the standing owner committed a new result: new generation, explicit=false', gen(auto) > gen(w0) && r?.explicit === false && r?.worker?.dispatched === true && (r?.committed_at_ms ?? 0) > changedAt && leftStill.code_modules === 0, {
    generation: [gen(w0), gen(auto)],
    explicit: r?.explicit,
    dispatched: r?.worker?.dispatched,
    committed_at_ms: r?.committed_at_ms,
    changed_at_ms: changedAt,
    code_modules_while_waiting: leftStill.code_modules,
    history_head: hist(auto)[0] ?? null,
    evidence: ev(w0, auto, leftStill),
  })
  check('the consumed basis changed: a new fingerprint, and the changed page is consumed with a new content hash fetched after the change', r?.input_basis?.fingerprint && r.input_basis.fingerprint !== r0?.input_basis?.fingerprint && sourceHash(r, url('a')) && sourceHash(r, url('a')) !== sourceHash(r0, url('a')) && ((r.sources ?? []).find((s) => s.source_url === url('a'))?.fetched_at_ms ?? 0) > changedAt, {
    fingerprint: [r0?.input_basis?.fingerprint, r?.input_basis?.fingerprint],
    page_a_content_hash: [sourceHash(r0, url('a')), sourceHash(r, url('a'))],
    sources: r?.sources,
    evidence: ev(w0, auto),
  })
  check(`the result is bound to engine lotus ${ENGINE_REVISION}`, r?.input_basis?.engine?.backend === 'lotus' && String(r?.input_basis?.engine?.revision).startsWith(ENGINE_REVISION) && String(r?.worker?.operation?.revision).startsWith(ENGINE_REVISION), {
    engine: r?.input_basis?.engine,
    worker_operation_revision: r?.worker?.operation?.revision,
    evidence: ev(auto),
  })
  check('the publisher saw the owner fetch the changed page after the change', fa.requests.some((q) => q.at_ms > changedAt && q.status === 200), {
    fetches_after_change: fa.requests.filter((q) => q.at_ms > changedAt),
    evidence: ev(fa),
  })
  const calls = (r?.worker?.calls ?? []).map((c) => ({
    alias: c.alias,
    model_id: c.model_id,
    cost: c.receipt?.cost ?? null,
    estimated_dollars: c.reservation?.estimated_dollars ?? null,
    receipt_hash: c.receipt?.receipt_hash ?? null,
  }))
  captured.automatic_receipt = {
    receipt_id: r?.receipt_id,
    generation: r?.generation,
    rows: r?.rows,
    usage: r?.worker?.usage ?? null,
    calls,
    resource: r?.worker?.resource ?? null,
    change_to_commit_ms: r?.committed_at_ms ? r.committed_at_ms - changedAt : null,
    evidence: ev(auto),
  }
  console.log(JSON.stringify({ captured: 'automatic receipt usage, cost and latency', ...captured.automatic_receipt }))
  check("the receipt carries the worker's usage, each call's cost and latency, and the slot's observed duration", (r?.worker?.usage?.provider_calls_dispatched ?? 0) > 0 && calls.length > 0 && calls.every((c) => c.cost && typeof c.cost.latency_ms === 'number' && typeof c.cost.prompt_tokens === 'number') && typeof r?.worker?.resource?.observed_duration_ms === 'number', {
    usage: r?.worker?.usage,
    calls,
    resource_observed_duration_ms: r?.worker?.resource?.observed_duration_ms ?? null,
    evidence: ev(auto),
  })

  // 3. /code again: the same result, with its sources, on the page.
  await main.must('ui.action', { fixture_id: fx, action: 'navigate', path: codeWithWatch })
  await main.must('ui.action', { fixture_id: fx, action: 'review.show' })
  const back = await until(
    () => main.must('observe.prepared_evidence', { fixture_id: fx }),
    (o) => o.watches.find((w) => w.topic === topic)?.receipt_id === r?.receipt_id,
    60_000,
  )
  const wb = back.watches.find((w) => w.topic === topic)
  check('reopened /code: Review shows the same result (receipt, rows, status) with the changed page as a source', wb?.receipt_id === r?.receipt_id && wb.status === 'current' && wb.rows.length === (auto.watch?.result?.rows?.length ?? -1) && wb.links.includes(url('a')), {
    watch: wb,
    owner_receipt: r?.receipt_id,
    owner_rows: auto.watch?.result?.rows?.length,
    evidence: ev(back, auto),
  })

  // Negative: a change to the page no row keeps (no "serde") is fetched and does no paid work.
  const w1 = await watch()
  const irrelevantAt = publish(page('d'), 'tokio 1.51', 'tokio 1.51 removes a deprecated runtime builder method.')
  const fd = await until(() => fetches(page('d')), (o) => o.requests.some((q) => q.at_ms > irrelevantAt && q.status === 200), 3 * TICK_MS + 30_000, 5000)
  await wait(15_000)
  const w2 = await watch()
  const git2 = await main.must('observe.git', { fixture_id: fx })
  const t2 = await topicRead()
  check('an irrelevant change is fetched by the owner and does no paid work: same generation, same receipt, no new history entry', fd.requests.some((q) => q.at_ms > irrelevantAt) && gen(w2) === gen(w1) && rid(w2) === rid(w1) && hist(w2).length === hist(w1).length && status(w2) === 'current', {
    fetched_after_change: fd.requests.filter((q) => q.at_ms > irrelevantAt),
    generation: [gen(w1), gen(w2)],
    receipt: [rid(w1), rid(w2)],
    history: [hist(w1).length, hist(w2).length],
    topic_last_run_at_ms: find(t2.topic, 'last_run_at_ms') ?? null,
    evidence: ev(fd, w1, w2, t2),
  })
  check('the standing work edited nothing in the workspace: sandbox git HEAD, index and status are unchanged', git2.head === git0.head && git2.index === git0.index && JSON.stringify(git2.worktree_status) === JSON.stringify(git0.worktree_status), {
    head: [git0.head, git2.head],
    index: [git0.index, git2.index],
    status_before: git0.worktree_status,
    status_after: git2.worktree_status,
    evidence: ev(git0, git2),
  })

  // Negative: a paused watch is refused and does no work, though its page changed.
  const wBeforePause = await watch()
  const pausedAt = Date.now()
  const paused = await upsert({ ...v1, status: 'paused' })
  publish(page('a'), 'serde 3.2 released', 'serde 3.2 removes the Deserializer::is_human_readable method.')
  const runPaused = await run()
  await wait(2 * TICK_MS + 15_000)
  const wPaused = await watch()
  const fPaused = await fetches(tag)
  const pausedStage = runPaused.data?.runDependencyWatch?.stage ?? null
  check('a paused watch: the explicit run is refused (watch_paused) with nothing committed, and over two ticks no source is fetched and nothing is written', !paused.errors && pausedStage?.outcome === 'refused' && pausedStage?.code === 'watch_paused' && (runPaused.data?.runDependencyWatch?.commit ?? null) === null && status(wPaused) === 'paused' && gen(wPaused) === gen(wBeforePause) && hist(wPaused).length === hist(wBeforePause).length && !fPaused.requests.some((q) => q.at_ms > pausedAt), {
    upsert_errors: paused.errors ?? null,
    run: runPaused.data?.runDependencyWatch ?? runPaused.errors,
    status: status(wPaused),
    generation: [gen(wBeforePause), gen(wPaused)],
    history: [hist(wBeforePause).length, hist(wPaused).length],
    fetches_while_paused: fPaused.requests.filter((q) => q.at_ms > pausedAt),
    evidence: ev(paused, runPaused, wPaused, fPaused),
  })

  // Negative: an expired grant is refused and does no work.
  const expiredAt = Date.now()
  const expired = await upsert({ ...v1, dependency_watch: { ...v1.dependency_watch, grant_expires_at_ms: expiredAt - 60_000 } })
  const runExpired = await run()
  await wait(2 * TICK_MS + 15_000)
  const wExpired = await watch()
  const fExpired = await fetches(tag)
  const expiredStage = runExpired.data?.runDependencyWatch?.stage ?? null
  check('an expired grant: the explicit run is refused (watch_grant_revoked) with nothing committed, and over two ticks no source is fetched and nothing is written', !expired.errors && expiredStage?.outcome === 'refused' && expiredStage?.code === 'watch_grant_revoked' && (runExpired.data?.runDependencyWatch?.commit ?? null) === null && status(wExpired) === 'revoked' && gen(wExpired) === gen(wBeforePause) && hist(wExpired).length === hist(wBeforePause).length && !fExpired.requests.some((q) => q.at_ms > expiredAt), {
    upsert_errors: expired.errors ?? null,
    run: runExpired.data?.runDependencyWatch ?? runExpired.errors,
    status: status(wExpired),
    generation: [gen(wBeforePause), gen(wExpired)],
    history: [hist(wBeforePause).length, hist(wExpired).length],
    fetches_while_expired: fExpired.requests.filter((q) => q.at_ms > expiredAt),
    evidence: ev(expired, runExpired, wExpired, fExpired),
  })

  // Negative: the same source event twice makes one run (the change made while paused is still to commit).
  const restored = await upsert(v1)
  const [e1, e2] = await Promise.all([
    main.must('owner.topic.trigger', { fixture_id: fx, node_id: `source:${topic}`, labels: ['DependencySource'], changed_properties: ['body'] }),
    main.must('owner.topic.trigger', { fixture_id: fx, node_id: `source:${topic}`, labels: ['DependencySource'], changed_properties: ['body'] }),
  ])
  const tPending = await topicRead()
  const dup = await until(watch, (o) => gen(o) > gen(wExpired) && status(o) === 'current', 3 * TICK_MS, 5000)
  await wait(TICK_MS + 15_000)
  const dupAfter = await watch()
  const newEntries = hist(dupAfter).slice(0, hist(dupAfter).length - hist(wExpired).length)
  check('two identical source events: both are taken, one run results (one new generation, one new committed history entry, explicit=false), and the next tick adds nothing', !restored.errors && !e1.errors && !e2.errors && gen(dupAfter) === gen(wExpired) + 1 && newEntries.length === 1 && newEntries[0]?.outcome === 'committed' && dupAfter.watch?.receipt?.explicit === false, {
    triggers: [e1.data ?? e1.errors, e2.data ?? e2.errors],
    topic_after_triggers: { event_pending_at_ms: find(tPending.topic, 'event_pending_at_ms') ?? null, run_sequence: find(tPending.topic, 'run_sequence') ?? null },
    generation: [gen(wExpired), gen(dup), gen(dupAfter)],
    new_history_entries: newEntries,
    evidence: ev(restored, e1, e2, tPending, dup, dupAfter),
  })

  // A→B: an automatic run A in flight, then a newer request B (a changed operation, run explicitly).
  const wBeforeAB = await watch()
  const abAt = publish(page('b'), 'serde 1.0.231', 'serde 1.0.231 renames the private helper module. Public APIs are unchanged.')
  await main.must('owner.topic.trigger', { fixture_id: fx, node_id: `source:${topic}`, labels: ['DependencySource'], changed_properties: ['body'] })
  const inFlight = await until(watch, (o) => status(o) === 'pending' || gen(o) > gen(wBeforeAB), 3 * TICK_MS, 200)
  if (status(inFlight) !== 'pending') {
    skip('A→B in flight: A must not overwrite B', `automatic run A was never observed in flight (pending): polling the owner every 200 ms after the source event, the watch went from generation ${gen(wBeforeAB)} to ${gen(inFlight)} with status ${status(inFlight)}, so B could not be issued while A ran`, { evidence: ev(wBeforeAB, inFlight) })
  } else {
    const aGeneration = gen(inFlight)
    const v2 = { ...v1, dependency_watch: { ...v1.dependency_watch, operation: { kind: 'semantic_filter', predicate: 'The text announces any change to serde, breaking or not.' } } }
    restoreConfig = v2
    const bUpsert = await upsert(v2)
    const bRun = await run()
    const settled = await until(watch, (o) => status(o) === 'current' && o.watch?.state?.phase === 'committed', 240_000, 2000)
    await wait(10_000)
    const wAB = await watch()
    const answer = bRun.data?.runDependencyWatch ?? null
    const supersededA = hist(wAB).filter((h) => h.outcome === 'superseded')
    const receiptAB = wAB.watch?.receipt ?? null
    check('A→B: the result left committed is B\'s (the explicit run on the newer operation), not A\'s', !bUpsert.errors && answer?.stage?.outcome !== 'refused' && status(wAB) === 'current' && receiptAB?.explicit === true && receiptAB?.input_basis?.spec_hash !== wBeforeAB.watch?.receipt?.input_basis?.spec_hash && wAB.watch?.state?.committed_basis === wAB.watch?.live_basis, {
      a_generation_in_flight: aGeneration,
      a_pending_since_ms: inFlight.watch?.state?.pending_since_ms ?? null,
      b_answer: answer ?? bRun.errors,
      b_started_at_ms: bRun.started_at_ms,
      b_answered_at_ms: bRun.answered_at_ms,
      final: { generation: gen(wAB), explicit: receiptAB?.explicit, spec_hash: receiptAB?.input_basis?.spec_hash, committed_basis: wAB.watch?.state?.committed_basis },
      history: hist(wAB).slice(0, 6),
      evidence: ev(inFlight, bUpsert, bRun, settled, wAB),
    })
    if (supersededA.length > 0) {
      check('A→B: A, finishing after B, was recorded superseded and did not overwrite B', supersededA.some((h) => h.generation === aGeneration || h.generation < gen(wAB)), { superseded: supersededA, evidence: ev(wAB) })
    } else {
      skip('A→B in flight: A finishing after B is recorded superseded', `A (generation ${aGeneration}) was in flight when B was issued but no superseded entry was recorded: A finished before B committed, so the late-A ordering did not occur in this run`, { history: hist(wAB).slice(0, 6), evidence: ev(wAB) })
    }
  }
  code = checks.every((c) => c.ok) ? 0 : 1
} catch (err) {
  if (!(err instanceof Stop)) console.log(JSON.stringify({ error: String(err?.stack ?? err) }))
  code = checks.some((c) => !c.ok) ? 1 : 2
} finally {
  // The topic is paused at release so the scheduler stops fetching its pages each minute.
  if (fx && topic && restoreConfig) {
    const stop = await main.call('owner.topic.upsert', { fixture_id: fx, config: { ...restoreConfig, status: 'paused' } })
    console.log(JSON.stringify({ released: 'topic paused', topic, errors: stop.error ?? stop.result?.errors ?? null }))
  }
  if (fx) await main.call('fixture.release', { fixture_id: fx })
  main.close()
}
const summary = {
  result: code === 0 ? (notRun.length ? 'held-except-not-run' : 'held') : code === 1 ? 'failed' : 'blocked',
  failures: checks.filter((c) => !c.ok).map((c) => c.check),
  not_run: notRun.map((n) => n.not_run),
  blocked: blocked.map((b) => b.blocked),
  checks: checks.length,
}
if (process.env.THEOREM_EVIDENCE_ROOT) {
  fs.writeFileSync(path.join(process.env.THEOREM_EVIDENCE_ROOT, 'journey-summary.json'), `${JSON.stringify({ ...summary, captured, rows: checks, not_run_rows: notRun, blocked_rows: blocked }, null, 2)}\n`)
}
console.log(JSON.stringify(summary))
process.exitCode = code
