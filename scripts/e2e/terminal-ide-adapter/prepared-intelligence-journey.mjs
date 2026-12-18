// SOURCING: none — the prepared-intelligence journey (SPEC-THEOREM-IDE-0.1 rev 0.4: Search Everywhere's
// maintained results, Review's prepared evidence, IDE-015, IDE-072), driven through the acceptance adapter
// (adapter.mjs) over its NDJSON protocol the way ide-068-journey.mjs drives it, so every claim is one of the
// adapter's real readbacks (dom, a11y, owner) with its retained evidence file.
//
// The journey, against a live stack whose server has a semantic worker (OFFLOAD_LOTUS_PYTHON) and reaches
// the loopback release notes in PAGES_ORIGIN (THEOREM_TOPIC_LOOPBACK_SOURCES):
//   1. A dependency watch bound to a file of the mounted workspace is written through the topic owner's
//      upsertTopic; the scheduler acquires its sources and commits an automatic run (the real worker).
//   2. The chord opens Search Everywhere; the maintained result and its evidence rows are there beside the
//      text provider; opening the maintained result shows its file in the shared Editor. The rail opens it too.
//   3. Review shows the watch with the owner's receipt. Run now on the unchanged basis answers no_op: the
//      owner's receipt and history are unchanged (no worker). The watch's operation is then changed through
//      the owner, Review shows it stale, and Run now commits a new explicit receipt that the owner reads back.
//   4. A second account, which the watch is not in scope for, names it by link: Review shows only the
//      refusal, the owner refuses the read, and its Search Everywhere shows the maintained provider failed
//      where it is while the picker stays usable.
//
//   THEOREM_EVIDENCE_ROOT=<dir> PAGES_ORIGIN=http://127.0.0.1:8487 \
//   OTHER_UI_STATE=<file> OTHER_HOST_ROOT=<dir> node scripts/e2e/terminal-ide-adapter/prepared-intelligence-journey.mjs
//
// The stack's server must run with RUSTY_RED_DEPLOYMENT_ID equal to the signed-in account (claude-e2e): the
// standing scheduler asks each materialized store for topics whose tenant_slug is that store's tenant id, and
// the deployment store's id is the deployment id, so under the default id no topic is ever due and step 1
// fails (see docs/plans/evidence/prepared-intelligence-live/journey-attempt-2-scheduler-blind/README.txt).
//
// The adapter's environment (THEOREM_IDE_UI_ORIGIN and the rest) is passed through; the second account's
// adapter gets THEOREM_IDE_UI_ACCOUNT=claude-e2e-other with OTHER_UI_STATE and OTHER_HOST_ROOT. Exit 0 =
// every check held; 1 = a check failed; 2 = blocked or infrastructure.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const adapterPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'adapter.mjs')
const PAGES = process.env.PAGES_ORIGIN ?? 'http://127.0.0.1:8487'
const CHORD = 'ControlOrMeta+Shift+E'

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
function check(name, ok, detail) {
  const row = { check: name, ok: Boolean(ok), ...detail }
  checks.push(row)
  console.log(JSON.stringify(row))
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const ev = (...observations) => observations.map((o) => o?.evidence?.uri).filter(Boolean)
const GIT_ACTION = /\b(stage|unstage|commit|revert|discard|push|checkout|reset)\b/i
const notInScope = (read) => (read.errors ?? []).some((e) => String(e.message).includes('dependency_watch_not_in_scope'))

/** Polls an observation until `done` holds or the time is up; the last observation either way. */
async function until(observe, done, ms, every = 2000) {
  const deadline = Date.now() + ms
  let last = await observe()
  while (!done(last) && Date.now() < deadline) {
    await wait(every)
    last = await observe()
  }
  return last
}

function topicConfig(id, workspaceId, filePath, predicate) {
  return {
    id,
    tenant_slug: 'ignored',
    name: 'Dependency watch',
    intent: 'Observe breaking changes in a project dependency',
    status: 'active',
    cadence: { kind: 'interval', every_seconds: 3600 },
    event_triggers: [{ labels: ['DependencySource'], properties: [] }],
    connectors: [{ kind: 'site_scope', id: 'source', seeds: ['a', 'b', 'c'].map((p) => `${PAGES}/${p}`) }],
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
      grant_expires_at_ms: Date.now() + 3_600_000,
    },
  }
}

const main = adapter(process.env)
const other = adapter({
  ...process.env,
  THEOREM_IDE_UI_ACCOUNT: 'claude-e2e-other',
  THEOREM_IDE_UI_STATE: process.env.OTHER_UI_STATE,
  THEOREM_IDE_UI_HOST_ROOT: process.env.OTHER_HOST_ROOT,
})
const fixtures = []
let code = 2
try {
  const hello = await main.must('hello', { run_id: `pi-${Date.now()}`, runtime_target: 'local-mounted', spec_sha256: null, suite_sha256: null })
  const workspaceId = hello.environment.mounted_ui?.workspace_id
  console.log(JSON.stringify({ step: 'hello', candidate: hello.candidate ?? null, mounted_ui: hello.environment.mounted_ui }))
  const tag = randomUUID().slice(0, 8)
  const topic = `deps-${tag}`
  const file = `${topic}.toml`
  const fixture = await main.must('fixture.create', { files: { [file]: Buffer.from('[dependencies]\nserde = "1"\n').toString('base64') } })
  fixtures.push([main, fixture.fixture_id])
  const fx = fixture.fixture_id

  // 1. The watch, through the topic owner; the scheduler acquires its sources and commits an automatic run.
  const v1 = topicConfig(topic, workspaceId, file, 'The text announces a breaking change: something is removed or renamed.')
  const seeded = await main.must('owner.topic.upsert', { fixture_id: fx, config: v1 })
  check('the topic owner accepted the watch bound to a file of the mounted workspace', !seeded.errors, { errors: seeded.errors, evidence: ev(seeded) })
  // Upserting schedules the next interval run an hour out; a source change, as the graph reports one, makes
  // the topic due on the scheduler's next tick (at most 60 s), which acquires the pages and runs the worker.
  const triggered = await main.must('owner.topic.trigger', { fixture_id: fx, node_id: `source:${topic}`, labels: ['DependencySource'], changed_properties: ['body'] })
  check('the topic owner took the source change', !triggered.errors, { answer: triggered.data ?? null, errors: triggered.errors, evidence: ev(triggered) })
  const automatic = await until(
    () => main.must('observe.watch', { fixture_id: fx, topic_id: topic }),
    (o) => o.watch?.status === 'current' && o.watch?.receipt,
    240_000,
    5000,
  )
  const receipt1 = automatic.watch?.receipt ?? null
  check('the scheduler acquired the sources and the worker committed an automatic run (owner readback)', automatic.watch?.status === 'current' && receipt1 && receipt1.explicit === false && receipt1.worker?.dispatched === true && (receipt1.rows?.evaluated ?? 0) > 0, {
    status: automatic.watch?.status,
    receipt: receipt1,
    rows: automatic.watch?.result?.rows?.length ?? null,
    evidence: ev(automatic),
  })
  const rows1 = automatic.watch?.result?.rows ?? []

  // 2. Search Everywhere: the chord opens it, the maintained result is there with its evidence.
  await main.must('ui.action', { fixture_id: fx, action: 'navigate', path: '/code' })
  await wait(1500)
  await main.must('ui.action', { fixture_id: fx, action: 'key', key: CHORD })
  await wait(800)
  await main.must('ui.action', { fixture_id: fx, action: 'type', text: topic })
  const found = await until(
    () => main.must('observe.search', { fixture_id: fx }),
    (o) => o.open && o.providers.find((p) => p.id === 'maintained')?.state !== 'loading' && o.results.some((r) => r.kind === 'maintained'),
    30_000,
  )
  const maintained = found.results?.filter((r) => r.kind === 'maintained') ?? []
  const evidenceRows = found.results?.filter((r) => r.kind === 'evidence') ?? []
  check('the chord opened Search Everywhere with the typing in its input', found.open && found.query === topic && found.focused_in_dialog, {
    chord: found.chord,
    query: found.query,
    focus: found.focus_accessible,
    evidence: ev(found),
  })
  check('the maintained provider answered: the watch on the file and one evidence row per committed row', found.providers?.find((p) => p.id === 'maintained')?.state === 'done' && maintained.length === 1 && maintained[0].text.includes(file) && evidenceRows.length === rows1.length, {
    providers: found.providers,
    maintained,
    evidence_rows: evidenceRows.length,
    owner_rows: rows1.length,
    evidence: ev(found, automatic),
  })
  check('the text provider is offered beside it', found.providers?.some((p) => p.id === 'text'), { providers: found.providers, evidence: ev(found) })
  const chosen = await main.must('ui.action', { fixture_id: fx, action: 'search.choose', kind: 'maintained' })
  await wait(2500)
  await main.must('ui.action', { fixture_id: fx, action: 'view.adopt', view_id: 'code:editor' }).catch(() => {})
  const editor = await until(
    () => main.must('observe.view', { fixture_id: fx, view_id: 'code:editor' }),
    (o) => o.resource?.resource_id === file,
    20_000,
  )
  const closed = await main.must('observe.search', { fixture_id: fx })
  check("opening the maintained result showed its file in the shared Editor and closed the picker", editor.resource?.resource_id === file && editor.visible && !closed.open, {
    chosen: chosen.chosen,
    resource: editor.resource,
    evidence: ev(editor, closed),
  })
  await main.must('ui.action', { fixture_id: fx, action: 'search.rail' })
  const railed = await main.must('observe.search', { fixture_id: fx })
  check('the rail entry opens Search Everywhere too (the chord is never the only way)', railed.open === true, { evidence: ev(railed) })
  await main.must('ui.action', { fixture_id: fx, action: 'key', key: 'Escape' })

  // 3. Review: the owner's receipt; Run now on the unchanged basis; then a changed basis and Run now again.
  await main.must('ui.action', { fixture_id: fx, action: 'review.show' })
  const shown = await until(
    () => main.must('observe.prepared_evidence', { fixture_id: fx }),
    (o) => o.watches.some((w) => w.topic === topic),
    30_000,
  )
  const w1 = shown.watches.find((w) => w.topic === topic)
  check("Review shows the watch with the owner's receipt, rows and limits, and no Git action", w1?.status === 'current' && w1.receipt_id === receipt1?.receipt_id && w1.rows.length === rows1.length && /no confidence score/.test(w1.limits ?? '') && !shown.buttons.some((b) => GIT_ACTION.test(b)), {
    watch: w1,
    buttons: shown.buttons,
    owner_receipt: receipt1?.receipt_id,
    evidence: ev(shown, automatic),
  })
  check('Diagnostics holds none of it', shown.diagnostics === null || !shown.diagnostics.holds_evidence, { diagnostics: shown.diagnostics, evidence: ev(shown) })

  const historyBefore = automatic.watch?.history?.length ?? 0
  const press1 = await main.must('ui.action', { fixture_id: fx, action: 'review.run_now', topic_id: topic })
  const noop = await until(
    () => main.must('observe.prepared_evidence', { fixture_id: fx }),
    (o) => o.watches.find((w) => w.topic === topic)?.ran || o.watches.find((w) => w.topic === topic)?.run_failed,
    60_000,
  )
  const ownerNoop = await main.must('observe.watch', { fixture_id: fx, topic_id: topic })
  const wNoop = noop.watches.find((w) => w.topic === topic)
  check('Run now on an unchanged basis is not vetoed and answers no_op: same receipt, no new history entry (no worker)', press1.outcome === 'accepted' && /stage no_op/.test(wNoop?.ran ?? '') && ownerNoop.watch?.receipt?.receipt_id === receipt1?.receipt_id && (ownerNoop.watch?.history?.length ?? 0) === historyBefore, {
    press: press1.outcome,
    ran: wNoop?.ran,
    run_failed: wNoop?.run_failed,
    receipt: ownerNoop.watch?.receipt?.receipt_id,
    history: [historyBefore, ownerNoop.watch?.history?.length],
    evidence: ev(noop, ownerNoop),
  })

  const v2 = topicConfig(topic, workspaceId, file, 'The text announces any new serde release, breaking or not.')
  const changed = await main.must('owner.topic.upsert', { fixture_id: fx, config: v2 })
  await main.must('ui.action', { fixture_id: fx, action: 'navigate', path: '/code' })
  await main.must('ui.action', { fixture_id: fx, action: 'review.show' })
  const staleRead = await until(
    () => main.must('observe.prepared_evidence', { fixture_id: fx }),
    (o) => o.watches.some((w) => w.topic === topic),
    30_000,
  )
  const wStale = staleRead.watches.find((w) => w.topic === topic)
  check('after the operation changed through the owner, Review says the watch is stale', !changed.errors && wStale?.status === 'stale', {
    status: wStale?.status,
    text: wStale?.text,
    evidence: ev(changed, staleRead),
  })
  const press2 = await main.must('ui.action', { fixture_id: fx, action: 'review.run_now', topic_id: topic })
  const ran = await until(
    () => main.must('observe.prepared_evidence', { fixture_id: fx }),
    (o) => o.watches.find((w) => w.topic === topic)?.ran || o.watches.find((w) => w.topic === topic)?.run_failed,
    240_000,
    3000,
  )
  const ownerRan = await main.must('observe.watch', { fixture_id: fx, topic_id: topic })
  const wRan = ran.watches.find((w) => w.topic === topic)
  const receipt2 = ownerRan.watch?.receipt ?? null
  check('Run now committed a new explicit receipt through the worker, and the owner reads back the receipt Review shows', press2.outcome === 'accepted' && /stage run, commit committed/.test(wRan?.ran ?? '') && receipt2 && receipt2.explicit === true && receipt2.worker?.dispatched === true && (receipt2.worker?.usage?.provider_calls_dispatched ?? 0) > 0 && receipt2.receipt_id !== receipt1?.receipt_id && wRan.receipt_id === receipt2.receipt_id && ownerRan.watch?.status === 'current', {
    press: press2.outcome,
    ran: wRan?.ran,
    run_failed: wRan?.run_failed,
    page_receipt: wRan?.receipt,
    owner_receipt: receipt2,
    evidence: ev(ran, ownerRan),
  })

  // 4. Another account, not in scope: the refusal and no data.
  const helloOther = await other.must('hello', { run_id: `pi-other-${Date.now()}`, runtime_target: 'local-mounted', spec_sha256: null, suite_sha256: null })
  console.log(JSON.stringify({ step: 'hello other', mounted_ui: helloOther.environment.mounted_ui }))
  const fixtureOther = await other.must('fixture.create', { files: {} })
  fixtures.push([other, fixtureOther.fixture_id])
  const fo = fixtureOther.fixture_id
  const ownerOther = await other.must('observe.watch', { fixture_id: fo, topic_id: topic })
  check('the owner refuses the other account the read, with no data', notInScope(ownerOther) && ownerOther.watch === null, { errors: ownerOther.errors, evidence: ev(ownerOther) })
  await other.must('ui.action', { fixture_id: fo, action: 'navigate', path: `/code?watch=${encodeURIComponent(topic)}` })
  await other.must('ui.action', { fixture_id: fo, action: 'review.show' })
  const refused = await until(
    () => other.must('observe.prepared_evidence', { fixture_id: fo }),
    (o) => o.watches.some((w) => w.topic === topic),
    30_000,
  )
  const wr = refused.watches.find((w) => w.topic === topic)
  check("the other account's Review shows only the refusal: an alert, no rows, sources, receipt, limits, status or Run now", wr?.refused === true && wr.role === 'alert' && /Not in scope/.test(wr.text) && wr.rows.length === 0 && wr.links.length === 0 && wr.receipt === null && wr.limits === null && wr.status === null && refused.buttons.length === 0 && !wr.text.includes(file), {
    watch: wr,
    buttons: refused.buttons,
    evidence: ev(refused),
  })
  await other.must('ui.action', { fixture_id: fo, action: 'key', key: CHORD })
  await wait(800)
  await other.must('ui.action', { fixture_id: fo, action: 'type', text: 'serde' })
  const otherSearch = await until(
    () => other.must('observe.search', { fixture_id: fo }),
    (o) => o.open && o.providers.some((p) => p.id === 'maintained' && p.state !== 'loading'),
    30_000,
  )
  const om = otherSearch.providers?.find((p) => p.id === 'maintained')
  check("the other account's Search Everywhere shows the maintained provider failed where it is, with no maintained rows, and the picker stays usable (IDE-015)", om?.state === 'failed' && om.role === 'alert' && /dependency_watch_not_in_scope/.test(om.text) && !otherSearch.results.some((r) => r.kind === 'maintained' || r.kind === 'evidence') && otherSearch.providers.some((p) => p.id === 'text' && p.state !== 'failed'), {
    providers: otherSearch.providers,
    results: otherSearch.results,
    evidence: ev(otherSearch),
  })
  code = checks.every((c) => c.ok) ? 0 : 1
} catch (err) {
  if (!(err instanceof Stop)) console.log(JSON.stringify({ error: String(err?.stack ?? err) }))
  code = checks.some((c) => !c.ok) ? 1 : 2
} finally {
  for (const [a, id] of fixtures) await a.call('fixture.release', { fixture_id: id })
  main.close()
  other.close()
}
const summary = {
  result: code === 0 ? 'held' : code === 1 ? 'failed' : 'blocked',
  failures: checks.filter((c) => !c.ok).map((c) => c.check),
  checks: checks.length,
}
if (process.env.THEOREM_EVIDENCE_ROOT) {
  fs.writeFileSync(path.join(process.env.THEOREM_EVIDENCE_ROOT, 'journey-summary.json'), `${JSON.stringify({ ...summary, rows: checks }, null, 2)}\n`)
}
console.log(JSON.stringify(summary))
process.exitCode = code
