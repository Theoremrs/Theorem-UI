// SOURCING: node:http; a test double of the one chat-completions route Theorem calls, so nothing upstream models it.
//
// The model provider as Theorem sees it during scripts/e2e/crm-context.mjs. It
// keeps every request body whole, beside the saved-record spans it found in
// it, so the scenario can read exactly what was serialized for the model, and
// it answers from that body alone: its reply
// names only what the admitted saved records say. An answer that changes when
// a saved record changes therefore changed because the request did.
//
// Asked to "list my <type>", it calls Theorem's look-up tool when the request
// offers it, and answers from what the tool returned.
//
// Asked to "move the materials list to <day>", it looks the commitments and
// interactions up, proposes the new due day with Theorem's propose tool,
// naming the planning call as support, and then says what became of the
// proposal. It never says a change was saved: the person decides.
//
// Asked to "draft a message for <commitment id> to <person id>", it proposes
// that draft through code mode, as the server's chat turns offer record tools.
//
// It keeps whole requests, so it is for synthetic data only. Nothing here
// reaches a real provider and no real key is involved.
import { createServer } from 'node:http'

const PORT = Number(process.env.E2E_STANDIN_PORT)
const RECORD_SOURCE = 'life_context_record'
const MODEL_SOURCE = 'life_context_model'
const BRIEF_START = '{"brief_id"'

const requests = []
let releaseMain
let releasePeer
let releasePeer2
let releaseObs

const answer = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

const text = (content) =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((part) => part?.text ?? '').join('')
      : ''

/**
 * Where the JSON object opening at `start` closes. The brief is one object in
 * the middle of the system message, with prose before it and after it.
 */
function objectEnd(source, start) {
  let depth = 0
  let quoted = false
  for (let at = start; at < source.length; at++) {
    const char = source[at]
    if (quoted) {
      if (char === '\\') at++
      else if (char === '"') quoted = false
    } else if (char === '"') quoted = true
    else if (char === '{') depth++
    else if (char === '}' && --depth === 0) return at + 1
  }
  return source.length
}

/** The saved-record spans of the context brief in a request's system messages. */
const recordSpans = (body) => spansOf(body, RECORD_SOURCE)
/** The span that describes how the person's records are organised, if sent. */
const modelSpans = (body) => spansOf(body, MODEL_SOURCE)

function spansOf(body, sourceType) {
  const spans = []
  for (const message of body?.messages ?? []) {
    if (message.role !== 'system') continue
    const system = text(message.content)
    const start = system.indexOf(BRIEF_START)
    if (start < 0) continue
    let brief
    try {
      brief = JSON.parse(system.slice(start, objectEnd(system, start)))
    } catch {
      continue
    }
    for (const span of brief.evidence ?? [])
      if (span.source_type === sourceType) spans.push(span)
  }
  return spans
}

const LOOK_UP = 'saved_records_look_up'

/** The messages after the person's latest one. */
function sinceAsked(body) {
  const messages = body?.messages ?? []
  const asked = messages.map((message) => message.role).lastIndexOf('user')
  return { asked: messages[asked], after: messages.slice(asked + 1) }
}

const PROPOSE = 'saved_records_propose_change'

const offers = (body, name) =>
  (body?.tools ?? []).some(
    (tool) => (tool?.function?.name ?? tool?.name) === name,
  )

const parsed = (message) => {
  try {
    return JSON.parse(text(message.content))
  } catch {
    return undefined
  }
}

/** The day the person asked to move the materials list to, if they did. */
const movedTo = (body) =>
  /move .*materials list.* to (\w+day)/i.exec(
    text(sinceAsked(body).asked?.content),
  )?.[1]

/** Read the named records before proposing an edit. Neither tool applies it. */
function recordProposal(ids, tool, proposal) {
  const given = JSON.stringify({ record_ids: ids })
  return {
    name: 'codemode',
    arguments: {
      language: 'javascript',
      code: `await tool('saved_records_look_up', ${given});\nawait tool('${tool}', ${JSON.stringify(proposal)});\n`,
    },
  }
}

/** The draft the person asked for, as the program a model would run. */
function draftCall(body) {
  const [, about, to] =
    /draft a message for (\S+) to (\S+?)\.?$/i.exec(
      text(sinceAsked(body).asked?.content).trim(),
    ) ?? []
  if (!about || !offers(body, 'codemode')) return
  return recordProposal([about, to], 'saved_records_propose_message_draft', {
    record: about,
    to,
    subject: 'Materials list',
    body: 'I will send the materials list on Friday.',
    reason: 'You asked for this message.',
  })
}

/** The tool call to make for this request, when it needs one it has not made. */
function callFor(body) {
  const { asked, after } = sinceAsked(body)
  const results = after.filter((message) => message.role === 'tool').map(parsed)
  if (results.length === 0 && offers(body, 'codemode')) {
    const date = /^Move the materials list (commitment:\S+) to (\w+day)\.$/i.exec(
      text(asked?.content).trim(),
    )
    if (date) {
      return recordProposal([date[1]], PROPOSE, {
        record: date[1],
        fields: { due: date[2] },
        reason: 'You asked to move the materials list deadline.',
      })
    }
    const draft = draftCall(body)
    if (draft) return draft
  }
  if (
    text(asked?.content).includes('How do the two ideas work together?') &&
    results.length === 0 &&
    offers(body, 'codemode')
  ) {
    return {
      name: 'codemode',
      arguments: {
        language: 'python',
        code: [
          "hits = search_tools(query='xanadu')['hits']",
          "read_id = [h['canonical_id'] for h in hits if h['canonical_id'].endswith('xanadu_graph_read')][0]",
          "roster_id = [h['canonical_id'] for h in hits if h['canonical_id'].endswith('xanadu_roster')][0]",
          "invite_id = [h['canonical_id'] for h in hits if h['canonical_id'].endswith('xanadu_invite_peer')][0]",
          "read_b = describe_tool(target=read_id)['binding_id']",
          "roster_b = describe_tool(target=roster_id)['binding_id']",
          "invite_b = describe_tool(target=invite_id)['binding_id']",
          "sources = invoke(binding=read_b, arguments={'operation':'sources'})['result']['sources']",
          'source = sources[0]',
          "content = invoke(binding=read_b, arguments={'operation':'read_content', 'block_id':source['blockId'], 'revision_id':source['revisionId'], 'max_bytes':1024})['result']",
          "roster = invoke(binding=roster_b, arguments={})['result']",
          "anc = invoke(binding=read_b, arguments={'operation':'ancestors', 'thread_id':roster['threadId'], 'max_depth':4, 'page_size':10})['result']",
          "ann = invoke(binding=read_b, arguments={'operation':'annotations', 'thread_id':source['source']['threadId'], 'message_id':source['source']['messageId'], 'block_id':source['blockId'], 'revision_id':source['revisionId']})['result']",
          "invited = invoke(binding=invite_b, arguments={'participant_id':'agent:courtyard-peer', 'display_name':'CourtyardPeer', 'model_family':'DeepSeek', 'model_id':'deepseek/deepseek-v4-flash-0731', 'provider':'openrouter'})['result']",
          "{'content': content, 'ancestors': anc, 'annotations': ann, 'invited': invited}",
        ].join('\n'),
      },
    }
  }
  if (
    text(asked?.content) === 'Run a two-step check while waiting for peer observations.' &&
    results.length === 0 &&
    offers(body, 'codemode')
  ) {
    return {
      name: 'codemode',
      arguments: {
        language: 'python',
        code: "{'step': 1}",
      },
    }
  }
  const marginInviteMatch = /^Invite a margin-only peer on placement (\S+) and block (\S+) rev (\S+) msg (\S+)\.$/.exec(
    text(asked?.content).trim(),
  )
  if (marginInviteMatch && results.length === 0 && offers(body, 'codemode')) {
    const [, placementId, blockId, revId, msgId] = marginInviteMatch
    return {
      name: 'codemode',
      arguments: {
        language: 'python',
        code: [
          "hits = search_tools(query='xanadu')['hits']",
          "inv_id = [h['canonical_id'] for h in hits if h['canonical_id'].endswith('xanadu_invite_peer')][0]",
          "con_id = [h['canonical_id'] for h in hits if h['canonical_id'].endswith('xanadu_contribute')][0]",
          "inv_b = describe_tool(target=inv_id)['binding_id']",
          "con_b = describe_tool(target=con_id)['binding_id']",
          `inv = invoke(binding=inv_b, arguments={'participant_id':'agent:margin-specialist', 'display_name':'MarginSpecialist', 'model_family':'DeepSeek', 'model_id':'deepseek/deepseek-v4-flash-0731', 'provider':'openrouter', 'placement_id':'${placementId}'})['result']`,
          `con = invoke(binding=con_b, arguments={'text':'Agent anchored marginal observation.', 'placement_id':'${placementId}', 'target_block_id':'${blockId}', 'target_revision_id':'${revId}', 'target_message_id':'${msgId}'})['result']`,
          "{'invited': inv, 'contributed': con}",
        ].join('\n'),
      },
    }
  }
  const rlmCheckMatch = /^Run Code Mode RLM checks on (\S+) (\S+) (\S+) (\S+) and (\S+) (\S+) (\S+) (\S+)\.$/.exec(
    text(asked?.content).trim(),
  )
  if (rlmCheckMatch && results.length === 0 && offers(body, 'codemode')) {
    const [, t1, m1, b1, r1, t2, m2, b2, r2] = rlmCheckMatch
    return {
      name: 'codemode',
      arguments: {
        language: 'python',
        code: [
          "hits = search_tools(query='xanadu')['hits']",
          "read_id = [h['canonical_id'] for h in hits if h['canonical_id'].endswith('xanadu_graph_read')][0]",
          "read_b = describe_tool(target=read_id)['binding_id']",
          `loc1 = {'thread_id':'${t1}','message_id':'${m1}','block_id':'${b1}','revision_id':'${r1}'}`,
          `loc2 = {'thread_id':'${t2}','message_id':'${m2}','block_id':'${b2}','revision_id':'${r2}'}`,
          "common = invoke(binding=read_b, arguments={'operation':'common_ancestors', 'locations':[loc1, loc2], 'max_depth':8})['result']",
          `desc = invoke(binding=read_b, arguments={'operation':'descendants', 'thread_id':'${t1}', 'message_id':'${m1}', 'block_id':'${b1}', 'revision_id':'${r1}', 'max_depth':8})['result']`,
          `stale = invoke(binding=read_b, arguments={'operation':'ancestors', 'thread_id':'${t1}', 'message_id':'${m1}', 'block_id':'${b1}', 'revision_id':'${r1}', 'expected_snapshot_marker':'redcore:stale-0'})['result']`,
          "{'common': common, 'descendants': desc, 'stale': stale}",
        ].join('\n'),
      },
    }
  }
  const day = movedTo(body)
  if (day && offers(body, PROPOSE)) {
    if (results.length === 0)
      return {
        name: LOOK_UP,
        arguments: { types: ['Commitment', 'Interaction'] },
      }
    if (results.length > 1) return
    const found = results[0]?.records ?? []
    const target = found.find(
      (entry) =>
        entry.record?.type === 'Commitment' &&
        /materials list/i.test(entry.record?.fields?.title ?? ''),
    )
    if (!target) return
    const support = found
      .filter((entry) =>
        /planning call/i.test(entry.record?.fields?.summary ?? ''),
      )
      .map((entry) => entry.reference)
    return {
      name: PROPOSE,
      arguments: {
        record: target.reference,
        fields: { due: day },
        reason: `You asked to move the materials list to ${day}.`,
        evidence: support,
      },
    }
  }
  if (!offers(body, LOOK_UP) || results.length) return
  const type = /list (?:all )?my (\w+)/i.exec(text(asked?.content))?.[1]
  return type ? { name: LOOK_UP, arguments: { types: [type] } } : undefined
}

/** What became of a proposal this request made, in words. */
function proposed(body) {
  const day = movedTo(body)
  if (!day) return
  const result = sinceAsked(body)
    .after.filter((message) => message.role === 'tool')
    .map(parsed)
    .find((value) => value && ('proposal_id' in value || 'error' in value))
  if (!result) return
  if (result.status === 'pending_approval')
    return `I proposed moving the materials list to ${day}. Nothing is saved until you approve it.`
  if (result.error === 'proposal_dismissed')
    return `You dismissed moving it to ${day}, so I left it as it is.`
  return `I could not propose that: ${result.error}.`
}

/** The records a look-up returned to this request, if it made one. */
function lookedUp(body) {
  const records = []
  for (const message of sinceAsked(body).after) {
    if (message.role !== 'tool') continue
    try {
      for (const entry of JSON.parse(text(message.content)).records ?? [])
        if (entry?.record) records.push(entry.record)
    } catch {
      continue
    }
  }
  return records
}

// Theorem's request to list what imported lines say about the person
// (theorem-extraction's PROPOSAL_SYSTEM).
const EXTRACTION = 'You read lines a person brought into their workspace'

/** What a line states, when it is one of the plain forms a scenario writes. */
const STATED = [
  { kind: 'preference', key: 'package_manager', said: /\bI (?:always )?use (\w+) for installs\b/i },
  { kind: 'instruction', key: 'before_commit', said: /\b(run the tests before every commit)\b/i },
  { kind: 'preference', key: 'editor', said: /\bI (?:might|may) switch to (\w+)\b/i, tentative: true },
]

/** The proposals a request's lines support, each quoting its own line. */
function proposals(body) {
  const found = []
  for (const message of body?.messages ?? []) {
    if (message.role !== 'user') continue
    for (const line of text(message.content).split('\n')) {
      const [, ref, said] = /^\[([^\]]+)\] User[^:]*: (.*)$/.exec(line) ?? []
      for (const form of said ? STATED : []) {
        const match = form.said.exec(said)
        if (!match) continue
        found.push({
          kind: form.kind,
          key: form.key,
          value: match[1],
          subject: 'user',
          source_ref: ref,
          quote: match[0],
          explicit: true,
          certainty: form.tentative ? 'tentative' : 'definite',
          scope: 'standing',
          temporal: 'current',
        })
      }
    }
  }
  return found
}

const extracting = (body) =>
  (body?.messages ?? []).some(
    (message) => message.role === 'system' && text(message.content).includes(EXTRACTION),
  )

/** One sentence per admitted record, from its serialized content and nothing else. */
function reply(body) {
  const question = text(sinceAsked(body).asked?.content)
  if (question.includes('How do courtyards cool a house?')) {
    return [
      'Shade keeps direct sun off the courtyard floor.',
      'Evaporation cools moving air.',
      'A shaded bench stays comfortable at midday.',
      'A night breeze carries stored heat away.',
    ].join('\n\n')
  }
  if (question.includes('What changes with a thicker wall?')) {
    return 'Thermal mass delays the indoor temperature peak.\n\nUNSELECTED_WALL_CANARY'
  }
  if (question.includes('[Addressed to @CourtyardPeer')) {
    return 'Peer finding: shade and thermal mass reduce peak indoor gain together.'
  }
  if (question.includes('Stream split Unicode and structured corpus.')) {
    return [
      'First structured idea: Café e\u0301 thermal inertia 漢字 😀 𝔘.',
      'Second equal-text passage: Shared words across distinct authors.',
      '- Nested list item one\n  - Child item with [reference](https://example.org/courtyard)',
      '```rust\npub fn phase_lag_hours(mm: f64) -> f64 {\n    mm * 0.02\n}\n```',
    ].join('\n\n')
  }
  if (question.includes('Echo equal-text passage.')) {
    return 'Second equal-text passage: Shared words across distinct authors.'
  }
  if (question.startsWith('Invite a margin-only peer on placement ')) {
    return 'Invited @MarginSpecialist exclusively to the marginal placement and recorded an anchored observation.'
  }
  if (question.startsWith('Run Code Mode RLM checks on ')) {
    return 'Completed Code Mode RLM common_ancestors, descendants, cycle termination, and stale-snapshot checks.'
  }
  if (question.includes('[Addressed to @')) {
    return 'Addressed peer response: verified bounded scope and independent lane settlement.'
  }
  if (question === 'Run a two-step check while waiting for peer observations.') {
    const systemText = (body?.messages ?? [])
      .filter((m) => m.role === 'system')
      .map((m) => text(m.content))
      .join('\n')
    const hasBoundary =
      systemText.includes('[XANADU_PEER_OBSERVATIONS') &&
      systemText.includes('west colonnade blocks late sun')
    return hasBoundary
      ? 'Observed mid-run: west colonnade blocks late sun.'
      : 'No mid-run peer observation reached the safe checkpoint.'
  }
  if (question === 'Summarize the pinned field note and courtyard block.') {
    const sources = spansOf(body, 'xanadu_block')
    const joined = sources.map((s) => s.content ?? '').join('\n')
    return sources.length === 2 &&
      joined.includes('Trees shade the eastern wall') &&
      joined.includes('Shade keeps direct sun') &&
      !joined.includes('REVISED_UNPINNED_NOTE_CANARY')
      ? 'Field note and courtyard block both admitted: eastern wall trees + courtyard shade.'
      : 'Pinned document and chat block were not both admitted.'
  }
  if (question.includes('How do the two ideas work together?')) {
    const sources = spansOf(body, 'xanadu_block')
    return sources.length === 2
      ? 'Shade reduces incoming heat while thermal mass delays the remaining peak.'
      : 'I could not find both pinned sources.'
  }
  const outcome = proposed(body)
  if (outcome) return outcome
  if (
    /^draft a message for /i.test(text(sinceAsked(body).asked?.content)) &&
    sinceAsked(body).after.some((message) => message.role === 'tool')
  )
    return 'A draft needs your approval before it can be saved.'
  const found = lookedUp(body)
  const given = found.length
    ? found
    : recordSpans(body).flatMap((span) => {
        try {
          return [JSON.parse(span.content)]
        } catch {
          return []
        }
      })
  const lines = []
  for (const record of given) {
    const fields = record.fields ?? {}
    const name =
      fields.title ?? fields.name ?? fields.statement ?? fields.summary
    // A record that relates two others says so in words; repeat them.
    if (record.statement) lines.push(record.statement)
    else if (!name) continue
    else if (record.type === 'Commitment' && fields.due)
      lines.push(`"${name}" is due ${fields.due}.`)
    else lines.push(`${record.type}: ${name}.`)
  }
  if (!lines.length) return 'I have no saved record about that.'
  return `${found.length ? 'I looked these up.' : 'From your saved records.'} ${lines.join(' ')}`
}

createServer(async (req, res) => {
  if (req.url === '/__xanadu_hold' && req.method === 'GET')
    return answer(res, 200, { held: Boolean(releaseMain) })
  if (req.url === '/__xanadu_release' && req.method === 'POST') {
    releaseMain?.()
    return answer(res, 200, { held: Boolean(releaseMain) })
  }
  if (req.url === '/__xanadu_peer_hold' && req.method === 'GET')
    return answer(res, 200, { held: Boolean(releasePeer) })
  if (req.url === '/__xanadu_peer_release' && req.method === 'POST') {
    releasePeer?.()
    return answer(res, 200, { held: Boolean(releasePeer) })
  }
  if (req.url === '/__xanadu_peer2_hold' && req.method === 'GET')
    return answer(res, 200, { held: Boolean(releasePeer2) })
  if (req.url === '/__xanadu_peer2_release' && req.method === 'POST') {
    releasePeer2?.()
    return answer(res, 200, { held: Boolean(releasePeer2) })
  }
  if (req.url === '/__xanadu_obs_hold' && req.method === 'GET')
    return answer(res, 200, { held: Boolean(releaseObs) })
  if (req.url === '/__xanadu_obs_release' && req.method === 'POST') {
    releaseObs?.()
    return answer(res, 200, { held: Boolean(releaseObs) })
  }
  if (req.url === '/__requests' && req.method === 'GET')
    return answer(res, 200, requests)
  if (req.url === '/__requests' && req.method === 'DELETE') {
    requests.length = 0
    return answer(res, 200, [])
  }
  // Theorem checks a key before it keeps one; any key is this stand-in's.
  if (req.method === 'GET') return answer(res, 200, { data: { label: 'e2e' } })

  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  let body
  try {
    body = JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    return answer(res, 400, { error: { message: 'request body is not JSON' } })
  }
  requests.push({
    path: req.url,
    at: Date.now(),
    body,
    recordSpans: recordSpans(body),
    modelSpans: modelSpans(body),
  })
  const latestAsked = text(sinceAsked(body).asked?.content)
  if (latestAsked === 'Hold the main courtyard calculation.') {
    await new Promise((resolve) => {
      const timer = setTimeout(() => releaseMain?.(), 90000)
      releaseMain = () => {
        clearTimeout(timer)
        releaseMain = undefined
        resolve()
      }
    })
  }
  if (
    latestAsked.endsWith('Hold peer lane for targeted stop.') &&
    !latestAsked.startsWith('You are formulating')
  ) {
    await new Promise((resolve) => {
      const timer = setTimeout(() => releasePeer?.(), 60000)
      releasePeer = () => {
        clearTimeout(timer)
        releasePeer = undefined
        resolve()
      }
      req.on('close', () => releasePeer?.())
    })
  }
  if (
    latestAsked.endsWith('Hold second peer lane simultaneously.') &&
    !latestAsked.startsWith('You are formulating')
  ) {
    await new Promise((resolve) => {
      const timer = setTimeout(() => releasePeer2?.(), 60000)
      releasePeer2 = () => {
        clearTimeout(timer)
        releasePeer2 = undefined
        resolve()
      }
      req.on('close', () => releasePeer2?.())
    })
  }
  if (
    latestAsked === 'Run a two-step check while waiting for peer observations.' &&
    offers(body, 'codemode') &&
    sinceAsked(body).after.filter((m) => m.role === 'tool').length === 0
  ) {
    await new Promise((resolve) => {
      const timer = setTimeout(() => releaseObs?.(), 60000)
      releaseObs = () => {
        clearTimeout(timer)
        releaseObs = undefined
        resolve()
      }
    })
  }
  const next = callFor(body)
  const call = next && {
    id: `call-${requests.length}`,
    type: 'function',
    function: { name: next.name, arguments: JSON.stringify(next.arguments) },
  }
  const content = call
    ? null
    : extracting(body)
      ? JSON.stringify({ proposals: proposals(body) })
      : reply(body)
  const finish = call ? 'tool_calls' : 'stop'
  // About four characters to a token, so what fills a context reads as it would.
  const asked = Math.ceil(JSON.stringify(body.messages ?? []).length / 4)
  const usage = {
    prompt_tokens: asked,
    completion_tokens: 1,
    total_tokens: asked + 1,
  }
  if (!body.stream)
    return answer(res, 200, {
      choices: [
        {
          index: 0,
          message: call
            ? { role: 'assistant', content, tool_calls: [call] }
            : { role: 'assistant', content },
          finish_reason: finish,
        },
      ],
      usage,
    })
  // The same answer as a chat-completions event stream, for a model the
  // catalog streams.
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const event = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`)
  if (!call && content && latestAsked.includes('Stream split Unicode and structured corpus.')) {
    // X03: Split SSE deltas across uneven character & markup boundaries!
    const chars = Array.from(content)
    for (let i = 0; i < chars.length; i += 5) {
      const slice = chars.slice(i, i + 5).join('')
      event({
        choices: [
          {
            index: 0,
            delta: i === 0 ? { role: 'assistant', content: slice } : { content: slice },
            finish_reason: null,
          },
        ],
      })
    }
  } else {
    event({
      choices: [
        {
          index: 0,
          delta: call
            ? { role: 'assistant', tool_calls: [{ index: 0, ...call }] }
            : { role: 'assistant', content },
          finish_reason: null,
        },
      ],
    })
  }
  event({ choices: [{ index: 0, delta: {}, finish_reason: finish }], usage })
  res.end('data: [DONE]\n\n')
}).listen(PORT, '127.0.0.1')
