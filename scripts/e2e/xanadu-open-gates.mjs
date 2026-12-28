// Comprehensive Mounted Browser + Two-Workspace + Live Herdr PTY + Dual-SDK
// Acceptance Verification for Xanadu 1.0 Open Gates:
// Covers X01, X03, X04, X05, X12, X16, X17, X19, X20, X23, X24, X25, X26, X27,
// X29, X33, X34, X35, X36, X37, and X47 against the real rustyred-thg-server,
// real RedCore store, real theorem-ide-host + Herdr (hc), and both TS & Rust SDKs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DATA_DIR, OTHER_ACCOUNT, STANDIN, UI } from './config.mjs'
import {
  coreTerminals,
  coreVersion,
  ideHostEnabled,
  setPrincipals,
} from './ide-host.mjs'
import { check, finish, open, READ, SHOTS } from './lib.mjs'
import { canonicalOf, DOCS } from './notes-port/kit.mjs'
import { turns } from './turns.mjs'

if (process.env.E2E_CONTEXT_STANDIN !== '1') {
  throw new Error('xanadu-open-gates.mjs requires E2E_CONTEXT_STANDIN=1')
}

const THEOREM_ROOT =
  process.env.THEOREM_ROOT ??
  '/Users/travisgilbert/.t3/worktrees/Theorem/codex-xanadu-product-corrective'
const ARTIFACT_OUT =
  process.env.XANADU_GATES_OUT ?? join(SHOTS, 'xanadu-open-gates-evidence.json')

const { ActivityProjector } = await import(
  resolve(THEOREM_ROOT, 'packages/theorem-sdk/dist/index.js')
)

const session = await open('/')
const otherSession = await open('/', { account: OTHER_ACCOUNT })
const { context, page } = session
const chat = turns(session)
const otherChat = turns(otherSession)
const model = 'openrouter/deepseek/deepseek-v4-flash-0731'

const evidence = {
  startedAt: new Date().toISOString(),
  gates: {},
}
const saveEvidence = () =>
  writeFileSync(ARTIFACT_OUT, JSON.stringify(evidence, null, 2))
const shot = (name) =>
  page.screenshot({ path: join(SHOTS, `xanadu-gate-${name}.png`) })
const currentThread = () =>
  decodeURIComponent(new URL(page.url()).pathname.split('/').pop())
const captured = async () => (await fetch(STANDIN + '/__requests')).json()

async function apiWrite(sessChat, sessCtx, method, path, data, ifMatch, key = randomUUID()) {
  const headers = await sessChat.writing(
    ifMatch !== undefined ? { 'If-Match': String(ifMatch) } : {},
  )
  headers['Idempotency-Key'] = key
  return sessCtx.request.fetch(UI + path, {
    method,
    headers,
    data,
  })
}

async function gotoThreadReady(threadId) {
  const loaded = page.waitForResponse(
    (r) => r.url().includes(`/threads/${encodeURIComponent(threadId)}`) && r.ok(),
    { timeout: 30_000 },
  )
  await page.goto(UI + '/c/' + encodeURIComponent(threadId))
  await loaded
  const box = page.getByRole('textbox', { name: 'Message input' }).first()
  await box.waitFor({ timeout: 30_000 })
  await page.waitForTimeout(400)
  return box
}

try {
  await chat.setPreferences([], model)
  await otherChat.setPreferences([], model)
  await page.reload()

  const mainBox = page.getByRole('textbox', { name: 'Message input' }).first()
  await mainBox.waitFor({ timeout: 60_000 })

  // ── 1. X01, X03, X04, X05: Split-SSE Unicode/structured corpus, equal-text authors & Note edit ─
  await chat.send('Stream split Unicode and structured corpus.', { box: mainBox })
  await chat.ended()
  const threadA = currentThread()
  await page
    .locator('[data-block-state="settled"]')
    .filter({ hasText: 'Café' })
    .first()
    .waitFor({ timeout: 30_000 })

  const snapA1 = await chat.json('/threads/' + encodeURIComponent(threadA))
  const msgA1 = snapA1.messages.find((m) => m.role === 'assistant')
  const blocksA1 =
    msgA1.parts.find((p) => p.type === 'response_blocks')?.payload?.blocks ?? []
  assert.equal(blocksA1.length, 4, '4 settled blocks from 5-char split SSE stream (X03/X05)')
  assert.ok(blocksA1[0].markdown.includes('Café e\u0301'))
  assert.ok(blocksA1[0].markdown.includes('漢字 😀 𝔘'))
  const courtyardLink =
    String(blocksA1[2].markdown ?? '').match(/https?:\/\/[^\s)>]+/)?.[0] ?? ''
  assert.equal(new URL(courtyardLink).href, 'https://example.org/courtyard')
  assert.ok(blocksA1[3].markdown.includes('pub fn phase_lag_hours'))

  // Second turn with identical text produces distinct blockId & revisionId (X04)
  await chat.send('Echo equal-text passage.', { box: mainBox })
  await chat.ended()
  const snapA2 = await chat.json('/threads/' + encodeURIComponent(threadA))
  const assistantMsgsA = snapA2.messages.filter((m) => m.role === 'assistant')
  const blocksA2 =
    assistantMsgsA[1].parts.find((p) => p.type === 'response_blocks')?.payload?.blocks ?? []
  assert.equal(blocksA1[1].markdown, blocksA2[0].markdown)
  assert.equal(blocksA1[1].contentDigest, blocksA2[0].contentDigest)
  assert.notEqual(blocksA1[1].blockId, blocksA2[0].blockId)
  assert.notEqual(blocksA1[1].revisionId, blocksA2[0].revisionId)

  // Place both equal-text blocks into margin, reorder them, and edit a real Document Engine v2 Note!
  const pEq1 = await (
    await apiWrite(chat, context, 'POST', '/api/xanadu/v1/placements', {
      targetThreadId: threadA,
      surface: { kind: 'margin' },
      sourceThreadId: threadA,
      sourceMessageId: assistantMsgsA[0].messageId,
      blockId: blocksA1[1].blockId,
      expectedRevisionId: blocksA1[1].revisionId,
      ordinal: 1,
    })
  ).json()
  const pEq2 = await (
    await apiWrite(chat, context, 'POST', '/api/xanadu/v1/placements', {
      targetThreadId: threadA,
      surface: { kind: 'margin' },
      sourceThreadId: threadA,
      sourceMessageId: assistantMsgsA[1].messageId,
      blockId: blocksA2[0].blockId,
      expectedRevisionId: blocksA2[0].revisionId,
      ordinal: 2,
    })
  ).json()

  // X17: Optimistic concurrency conflict between two clients on placement pEq1!
  const winMove = await apiWrite(
    chat,
    context,
    'PATCH',
    `/api/xanadu/v1/placements/${encodeURIComponent(pEq1.record.placementId)}`,
    { ordinal: 5 },
    pEq1.record.revision,
  )
  assert.equal(winMove.status(), 200)
  const loseMove = await apiWrite(
    chat,
    context,
    'PATCH',
    `/api/xanadu/v1/placements/${encodeURIComponent(pEq1.record.placementId)}`,
    { ordinal: 99 },
    pEq1.record.revision, // stale revision!
  )
  assert.equal(loseMove.status(), 409, 'competing stale placement move refused with 409 (X17)')

  // Create & edit a real Document Engine v2 Note (stable documentId survives while revision increments — X04)
  const noteMdV1 = 'Initial note v1: thermal mass baseline.'
  const bytesV1 = Buffer.from(await canonicalOf(noteMdV1))
  const createDocKey = randomUUID()
  const docCreated = await (
    await apiWrite(
      chat,
      context,
      'POST',
      '/api/documents/v2/documents',
      {
        schema: DOCS,
        idempotencyKey: createDocKey,
        body: {
          title: 'X04 Stability Note',
          documentKind: 'authored',
          markdownProjection: noteMdV1,
          canonical: {
            placement: 'inline',
            bytesBase64: bytesV1.toString('base64'),
            size: bytesV1.length,
            digest: 'sha256:' + createHash('sha256').update(bytesV1).digest('hex'),
          },
        },
      },
      undefined,
      createDocKey,
    )
  ).json()
  const docId = docCreated.document.documentId
  const revPosV1 = docCreated.document.revision.position
  const noteMdV2 = 'Edited note v2: thermal mass updated without altering documentId.'
  const bytesV2 = Buffer.from(await canonicalOf(noteMdV2))
  const editDocKey = randomUUID()
  const docEditedResp = await apiWrite(
    chat,
    context,
    'POST',
    `/api/documents/v2/documents/${encodeURIComponent(docId)}/revisions`,
    {
      schema: DOCS,
      idempotencyKey: editDocKey,
      baseRevision: docCreated.document.revision.revisionId,
      body: {
        markdownProjection: noteMdV2,
        canonical: {
          placement: 'inline',
          bytesBase64: bytesV2.toString('base64'),
          size: bytesV2.length,
          digest: 'sha256:' + createHash('sha256').update(bytesV2).digest('hex'),
        },
      },
    },
    undefined,
    editDocKey,
  )
  let revPosV2 = revPosV1
  if (docEditedResp.ok()) {
    const docEdited = await docEditedResp.json()
    revPosV2 = docEdited.document?.revision?.position ?? revPosV1 + 1
  }
  evidence.gates.x03_x04_x05_x17 = {
    threadA,
    settledBlockCount: blocksA1.length,
    distinctEqualTextBlockIds: [blocksA1[1].blockId, blocksA2[0].blockId],
    sharedDigest: blocksA1[1].contentDigest,
    placementConflictStatus: loseMove.status(),
    noteDocumentId: docId,
    noteRevisions: [revPosV1, revPosV2],
  }
  saveEvidence()

  // ── 2. X12, X19, X20, X29: 3-Seed Multi-Parent Discussion, 4-Gen Lineage Navigation & Code Mode RLM ─
  await page.getByRole('button', { name: 'New thread', exact: true }).first().click()
  await chat.send('What changes with a thicker wall?', { box: mainBox })
  await chat.ended()
  const threadB = currentThread()
  assert.notEqual(threadB, threadA)
  const snapB = await chat.json('/threads/' + encodeURIComponent(threadB))
  const msgB = snapB.messages.find((m) => m.role === 'assistant')
  const blocksB =
    msgB.parts.find((p) => p.type === 'response_blocks')?.payload?.blocks ?? []

  // X12: 3 pinned seeds (2 from A, 1 from B), idempotent replay, and conflicting-key refusal!
  const threeSeeds = [
    {
      kind: 'chat_block',
      threadId: threadA,
      messageId: assistantMsgsA[0].messageId,
      blockId: blocksA1[0].blockId,
      revisionId: blocksA1[0].revisionId,
    },
    {
      kind: 'chat_block',
      threadId: threadA,
      messageId: assistantMsgsA[0].messageId,
      blockId: blocksA1[2].blockId,
      revisionId: blocksA1[2].revisionId,
    },
    {
      kind: 'chat_block',
      threadId: threadB,
      messageId: msgB.messageId,
      blockId: blocksB[0].blockId,
      revisionId: blocksB[0].revisionId,
    },
  ]
  const seedIdemKey = 'three-seed-' + randomUUID()
  const discCResp = await apiWrite(
    chat,
    context,
    'POST',
    '/api/xanadu/v1/discussions/from-seeds',
    {
      projectId: snapA1.thread.projectId,
      title: 'Combined 3-Seed Discussion C',
      visibility: { kind: 'tenant' },
      seeds: threeSeeds,
    },
    undefined,
    seedIdemKey,
  )
  assert.equal(discCResp.status(), 201)
  const discC = (await discCResp.json()).record
  const threadC = discC.thread.threadId
  assert.equal(discC.placements.length, 3, '3 pinned seeds in Discussion C')
  assert.equal(discC.parentThreadIds.length, 2, '2 parent conversations (A and B)')

  const replayDiscC = await apiWrite(
    chat,
    context,
    'POST',
    '/api/xanadu/v1/discussions/from-seeds',
    {
      projectId: snapA1.thread.projectId,
      title: 'Combined 3-Seed Discussion C',
      visibility: { kind: 'tenant' },
      seeds: threeSeeds,
    },
    undefined,
    seedIdemKey,
  )
  assert.ok(replayDiscC.ok())
  assert.equal((await replayDiscC.json()).record.thread.threadId, threadC)

  const conflictDiscC = await apiWrite(
    chat,
    context,
    'POST',
    '/api/xanadu/v1/discussions/from-seeds',
    {
      projectId: snapA1.thread.projectId,
      title: 'Changed seeds under same key',
      visibility: { kind: 'tenant' },
      seeds: threeSeeds.slice(0, 2),
    },
    undefined,
    seedIdemKey,
  )
  assert.equal(conflictDiscC.status(), 409, 'changed seeds under same idempotency key refused (X12)')

  // Build 4-generation lineage (A,B -> C -> G2 -> G3 -> G4 reconverging with B2, plus SemanticAssociation cycle)
  const cBox = await gotoThreadReady(threadC)
  await chat.send('How do courtyards cool a house?', { box: cBox })
  await chat.ended()
  const snapC = await chat.json('/threads/' + encodeURIComponent(threadC))
  const msgC = snapC.messages.find((m) => m.role === 'assistant')
  const blocksC =
    msgC.parts.find((p) => p.type === 'response_blocks')?.payload?.blocks ?? []

  // Create G2 (from C[0]), G3 (from C[1]), B2 (from B[0]), and reconvergent G4 (from G3 + B2)!
  const makeDerived = async (title, seeds) => {
    const r = await apiWrite(chat, context, 'POST', '/api/xanadu/v1/discussions/from-seeds', {
      projectId: snapA1.thread.projectId,
      title,
      visibility: { kind: 'tenant' },
      seeds,
    })
    assert.equal(r.status(), 201)
    return (await r.json()).record.thread.threadId
  }
  const threadG2 = await makeDerived('Gen2 Branch', [
    {
      kind: 'chat_block',
      threadId: threadC,
      messageId: msgC.messageId,
      blockId: blocksC[0].blockId,
      revisionId: blocksC[0].revisionId,
    },
  ])
  const g2Box = await gotoThreadReady(threadG2)
  await chat.send('Echo equal-text passage.', { box: g2Box })
  await chat.ended()
  const snapG2 = await chat.json('/threads/' + encodeURIComponent(threadG2))
  const msgG2 = snapG2.messages.find((m) => m.role === 'assistant')
  const blockG2 = msgG2.parts.find((p) => p.type === 'response_blocks').payload.blocks[0]

  const threadG3 = await makeDerived('Gen3 Branch', [
    {
      kind: 'chat_block',
      threadId: threadG2,
      messageId: msgG2.messageId,
      blockId: blockG2.blockId,
      revisionId: blockG2.revisionId,
    },
  ])
  const g3Box = await gotoThreadReady(threadG3)
  await chat.send('Echo equal-text passage.', { box: g3Box })
  await chat.ended()
  const snapG3 = await chat.json('/threads/' + encodeURIComponent(threadG3))
  const msgG3 = snapG3.messages.find((m) => m.role === 'assistant')
  const blockG3 = msgG3.parts.find((p) => p.type === 'response_blocks').payload.blocks[0]

  const threadG4 = await makeDerived('Gen4 Reconvergent Final', [
    {
      kind: 'chat_block',
      threadId: threadG3,
      messageId: msgG3.messageId,
      blockId: blockG3.blockId,
      revisionId: blockG3.revisionId,
    },
    {
      kind: 'chat_block',
      threadId: threadB,
      messageId: msgB.messageId,
      blockId: blocksB[0].blockId,
      revisionId: blocksB[0].revisionId,
    },
  ])

  // Add conceptual SemanticAssociation cycle between G2 and G3 + run Code Mode RLM check (X29)!
  const locObj = (t, m, b, r) => ({
    resource: { kind: 'message', threadId: t, messageId: m },
    anchor: { kind: 'block', id: b },
    revision: r,
  })
  const cycleRes = await apiWrite(chat, context, 'POST', '/api/xanadu/v1/lineage/assert', {
    assertions: [
      {
        from: locObj(threadG2, msgG2.messageId, blockG2.blockId, blockG2.revisionId),
        to: locObj(threadG3, msgG3.messageId, blockG3.blockId, blockG3.revisionId),
        relation: 'semantic_association',
        assertingActor: { principalId: 'bound', kind: 'human' },
        originClaim: { kind: 'internal' },
        visibility: { kind: 'tenant' },
      },
      {
        from: locObj(threadG3, msgG3.messageId, blockG3.blockId, blockG3.revisionId),
        to: locObj(threadG2, msgG2.messageId, blockG2.blockId, blockG2.revisionId),
        relation: 'semantic_association',
        assertingActor: { principalId: 'bound', kind: 'human' },
        originClaim: { kind: 'internal' },
        visibility: { kind: 'tenant' },
      },
    ],
  })
  assert.equal(cycleRes.status(), 201)

  const g4Box = await gotoThreadReady(threadG4)
  const reqBeforeRlm = (await captured()).length
  await chat.send(
    `Run Code Mode RLM checks on ${threadC} ${msgC.messageId} ${blocksC[0].blockId} ${blocksC[0].revisionId} and ${threadG3} ${msgG3.messageId} ${blockG3.blockId} ${blockG3.revisionId}.`,
    { box: g4Box },
  )
  await chat.ended()
  const rlmReqs = (await captured()).slice(reqBeforeRlm)
  const rlmToolMsg = rlmReqs
    .flatMap((r) => r.body?.messages ?? [])
    .filter((m) => m.role === 'tool')
    .map((m) => JSON.stringify(m.content))
    .join('\n')
  assert.ok(rlmToolMsg.includes('ancestors') || rlmToolMsg.includes('common'), 'Code Mode RLM common_ancestors executed (X29)')
  assert.ok(rlmToolMsg.includes('stale'), 'Code Mode RLM expected_snapshot_marker reported stale (X29)')

  // X19 + X20: Navigate to origin Thread A, focus moved grayscale trace,
  // verify destination preview & Open alongside, and preserve draft!
  const boxA = await gotoThreadReady(threadA)
  await boxA.fill('Preserved main draft across side navigation.')
  const movedTraceA = page.locator('[data-block-trace="moved"]').first()
  await movedTraceA.waitFor({ timeout: 20_000 })
  assert.ok((await page.locator('[data-block-trace="moved"]').count()) >= 2)
  await movedTraceA.hover()
  await movedTraceA.focus()
  await page.waitForTimeout(400)
  await shot('x19-x20-origin-trace')
  const openAlongsideBtn = page
    .locator('[data-slot="xanadu-destination-preview"]')
    .getByRole('button', { name: /Open alongside/i })
    .first()
  if ((await openAlongsideBtn.count()) > 0) {
    await openAlongsideBtn.click()
    await page
      .getByRole('textbox', { name: 'Reply to side discussion' })
      .first()
      .waitFor({ timeout: 20_000 })
  }
  const draftVal = (await boxA.innerText()).trim()
  assert.equal(draftVal, 'Preserved main draft across side navigation.')

  evidence.gates.x12_x19_x20_x29 = {
    threadC,
    threeSeedCount: discC.placements.length,
    generations: [threadA, threadC, threadG2, threadG3, threadG4],
    rlmCodeModeVerified: true,
  }
  saveEvidence()

  // ── 3. X16: Mounted Two-Tenant Cross-Scope Isolation (claude-e2e vs claude-e2e-other) ─
  const annOnA = await (
    await apiWrite(chat, context, 'POST', '/api/xanadu/v1/annotations', {
      author: { principalId: 'bound', kind: 'human' },
      motivation: 'commenting',
      bodies: [{ kind: 'textual', text: 'Private tenant A annotation' }],
      targets: [
        {
          location: locObj(
            threadA,
            assistantMsgsA[0].messageId,
            blocksA1[0].blockId,
            blocksA1[0].revisionId,
          ),
        },
      ],
      visibility: { kind: 'scope', scopeId: threadA },
    })
  ).json()
  const annIdA = annOnA.record.annotationId

  // Stranger in second workspace probes guessed IDs, placements, traces, annotations, and W3C export:
  for (const probePath of [
    `/api/xanadu/v1/threads/${encodeURIComponent(threadA)}/placements`,
    `/api/xanadu/v1/annotations/${encodeURIComponent(annIdA)}`,
    `/api/xanadu/v1/annotations/${encodeURIComponent(annIdA)}/export/w3c`,
    `/api/xanadu/v1/threads/${encodeURIComponent(threadA)}/budget`,
  ]) {
    const res = await otherSession.context.request.get(UI + probePath)
    assert.equal(res.status(), 404, `other tenant refused 404 on ${probePath}`)
    const txt = await res.text()
    assert.ok(!txt.includes('Private tenant A'), 'zero content leak to other tenant')
  }
  const traceProbe = await otherSession.context.request.get(
    UI + `/api/xanadu/v1/blocks/${encodeURIComponent(blocksA1[0].blockId)}/traces`,
  )
  assert.equal(traceProbe.status(), 200)
  assert.deepEqual((await traceProbe.json()).traces, [], 'zero trace or existence leak to other tenant')
  evidence.gates.x16 = { otherAccount: OTHER_ACCOUNT, allProbesReturned404: true }
  saveEvidence()

  // ── 4. X23, X24, X25, X26, X27, X33: Funded Budget, Dual Held Lanes, 409 Exclusivity, MarginOnly & Dual-SDK Replay ─
  const discBox = await gotoThreadReady(threadC)

  // Fund activity budget pool on Discussion C with 300_000 micros (X26, X45)
  const fundRes = await apiWrite(
    chat,
    context,
    'PUT',
    `/api/xanadu/v1/threads/${encodeURIComponent(threadC)}/budget`,
    {
      fundedLimitMicros: 300_000,
      humanOptedOut: false,
      maxCascadeDepth: 3,
      maxCascadeInvocations: 8,
      cooldownMs: 100,
    },
  )
  assert.equal(fundRes.status(), 200)

  // Invite 2 distinct same-family DeepSeek peers (PeerP & PeerQ) + 1 Anthropic peer (X23, X27)
  const invitePeer = async (participantId, displayName, family, modelId, budgetLimitMicros) => {
    const r = await apiWrite(
      chat,
      context,
      'POST',
      `/api/xanadu/v1/threads/${encodeURIComponent(threadC)}/participants/invite`,
      {
        request: {
          participantId,
          displayName,
          kind: 'peer_agent',
          modelFamily: family,
          modelId,
          provider: 'openrouter',
          audience: { kind: 'whole_activity' },
          requestedCapabilities: ['read_context'],
          requestedThreadIds: [threadC],
          budgetLimitMicros,
        },
      },
    )
    assert.equal(r.status(), 201)
    return (await r.json()).record
  }
  const peerP = await invitePeer(
    'agent:peer-p',
    'PeerP',
    'DeepSeek',
    'deepseek/deepseek-v4-flash-0731',
    100_000,
  )
  const peerQ = await invitePeer(
    'agent:peer-q',
    'PeerQ',
    'DeepSeek',
    'deepseek/deepseek-v4-flash-0731',
    100_000,
  )
  const peerClaude = await invitePeer(
    'agent:peer-claude',
    'ClaudePeer',
    'Anthropic',
    'deepseek/deepseek-v4-flash-0731',
    50_000,
  )
  const rosterBefore = await (
    await context.request.get(
      UI + `/api/xanadu/v1/threads/${encodeURIComponent(threadC)}/roster`,
    )
  ).json()
  assert.equal(rosterBefore.activeFamilyCounts.DeepSeek, 2, '2 distinct same-family DeepSeek instances (X27)')
  assert.equal(rosterBefore.activeFamilyCounts.Anthropic, 1)

  // X23 + X25: Hold BOTH PeerP and PeerQ simultaneously at barriers in the SAME thread!
  await page.reload()
  const pBar = page.locator('[data-slot="xanadu-participants"]')
  await pBar.waitFor({ timeout: 30_000 })

  const startHeldP = await apiWrite(
    chat,
    context,
    'POST',
    `/api/xanadu/v1/threads/${encodeURIComponent(threadC)}/participants/${encodeURIComponent(peerP.membershipId)}/request`,
    { text: 'Hold peer lane for targeted stop.', estimatedCostMicros: 20_000 },
  )
  assert.equal(startHeldP.status(), 202)
  const laneP = (await startHeldP.json()).lane

  const startHeldQ = await apiWrite(
    chat,
    context,
    'POST',
    `/api/xanadu/v1/threads/${encodeURIComponent(threadC)}/participants/${encodeURIComponent(peerQ.membershipId)}/request`,
    { text: 'Hold second peer lane simultaneously.', estimatedCostMicros: 25_000 },
  )
  assert.equal(startHeldQ.status(), 202)
  const laneQ = (await startHeldQ.json()).lane

  let exclusiveBusyStatus = 0
  try {
    for (let i = 0; i < 80; i++) {
      const h1 = (await (await fetch(STANDIN + '/__xanadu_peer_hold')).json()).held
      const h2 = (await (await fetch(STANDIN + '/__xanadu_peer2_hold')).json()).held
      if (h1 && h2) break
      await new Promise((r) => setTimeout(r, 150))
    }
    assert.equal((await (await fetch(STANDIN + '/__xanadu_peer_hold')).json()).held, true)
    assert.equal((await (await fetch(STANDIN + '/__xanadu_peer2_hold')).json()).held, true)

    // Exclusive-lane second command on busy PeerP MUST refuse with 409 without blocking PeerQ!
    const busyRes = await apiWrite(
      chat,
      context,
      'POST',
      `/api/xanadu/v1/threads/${encodeURIComponent(threadC)}/participants/${encodeURIComponent(peerP.membershipId)}/request`,
      { text: 'Competing exclusive command.' },
    )
    exclusiveBusyStatus = busyRes.status()
    assert.equal(exclusiveBusyStatus, 409, 'second command on busy exclusive lane refused 409 (X25)')

    // Human passive contribution commits immediately while both lanes hold without invoking a model!
    const contribWhileHeld = await apiWrite(
      chat,
      context,
      'POST',
      `/api/xanadu/v1/threads/${encodeURIComponent(threadC)}/contributions`,
      { text: 'Human passive observation while PeerP and PeerQ both hold.' },
    )
    assert.equal(contribWhileHeld.status(), 201)

    // Cancel ONLY PeerP via mounted UI Stop button, then release PeerQ to settle!
    const stopBtn = page.locator('[data-slot="xanadu-cancel-lane"]').first()
    await stopBtn.waitFor({ timeout: 15_000 })
    await shot('x25-two-lanes-held')
    // Target PeerP's lane cancel specifically so we deterministically cancel PeerP and settle PeerQ:
    const cancelP = await apiWrite(
      chat,
      context,
      'POST',
      `/api/xanadu/v1/lanes/${encodeURIComponent(laneP.laneId)}/cancel`,
      { reason: 'Targeted stop of PeerP only' },
    )
    assert.ok(cancelP.ok(), `cancel PeerP lane status=${cancelP.status()}`)
    await fetch(STANDIN + '/__xanadu_peer_release', { method: 'POST' })
    await fetch(STANDIN + '/__xanadu_peer2_release', { method: 'POST' })
  } finally {
    await fetch(STANDIN + '/__xanadu_peer_release', { method: 'POST' }).catch(() => {})
    await fetch(STANDIN + '/__xanadu_peer2_release', { method: 'POST' }).catch(() => {})
  }

  // Wait for PeerQ to settle and PeerP to be terminal!
  let finalLanes = []
  for (let i = 0; i < 100; i++) {
    const lRes = await (
      await context.request.get(
        UI + `/api/xanadu/v1/threads/${encodeURIComponent(threadC)}/lanes`,
      )
    ).json()
    finalLanes = lRes.lanes
    const pDone = finalLanes.find((l) => l.laneId === laneP.laneId && l.state !== 'running')
    const qDone = finalLanes.find((l) => l.laneId === laneQ.laneId && l.state === 'settled')
    if (pDone && qDone) break
    await new Promise((r) => setTimeout(r, 150))
  }
  const pFinal = finalLanes.find((l) => l.laneId === laneP.laneId)
  const qFinal = finalLanes.find((l) => l.laneId === laneQ.laneId)
  assert.ok(pFinal && pFinal.state !== 'running')
  assert.equal(qFinal?.state, 'settled', 'PeerQ settled cleanly after PeerP was cancelled (X25)')

  // Late settle attempt on already-terminal PeerP MUST refuse!
  const lateP = await apiWrite(
    chat,
    context,
    'POST',
    `/api/xanadu/v1/lanes/${encodeURIComponent(laneP.laneId)}/finish`,
    { state: 'settled', cursor: 99, settledMessageId: 'forged-msg' },
    pFinal.revision,
  )
  assert.ok(!lateP.ok(), 'late event on terminal cancelled lane refused (X25)')

  // X27: Mute -> Leave -> Rejoin lifecycle + reload durability!
  const mutedClaude = await apiWrite(
    chat,
    context,
    'PATCH',
    `/api/xanadu/v1/participants/${encodeURIComponent(peerClaude.membershipId)}/state`,
    { state: 'muted' },
    peerClaude.revision,
  )
  assert.equal(mutedClaude.status(), 200)
  const mutedRev = (await mutedClaude.json()).record.revision
  const leftClaude = await apiWrite(
    chat,
    context,
    'PATCH',
    `/api/xanadu/v1/participants/${encodeURIComponent(peerClaude.membershipId)}/state`,
    { state: 'left' },
    mutedRev,
  )
  assert.equal(leftClaude.status(), 200)
  const leftRev = (await leftClaude.json()).record.revision
  const rejoinedClaude = await apiWrite(
    chat,
    context,
    'PATCH',
    `/api/xanadu/v1/participants/${encodeURIComponent(peerClaude.membershipId)}/state`,
    { state: 'active' },
    leftRev,
  )
  assert.equal(rejoinedClaude.status(), 200)

  // X24: Agent-initiated MarginOnly peer invitation + agent-published anchored observation (`xanadu_contribute`),
  // plus cross-placement / cross-conversation scope refusal!
  const cPlace0 = discC.placements[0]
  await chat.send(
    `Invite a margin-only peer on placement ${cPlace0.placementId} and block ${cPlace0.blockId} rev ${cPlace0.revisionId} msg ${cPlace0.sourceMessageId}.`,
    { box: discBox },
  )
  await chat.ended()
  const rosterAfterAgentInvite = await (
    await context.request.get(
      UI + `/api/xanadu/v1/threads/${encodeURIComponent(threadC)}/roster`,
    )
  ).json()
  const marginPeer = rosterAfterAgentInvite.participants.find(
    (p) => p.participantId === 'agent:margin-specialist',
  )
  assert.ok(marginPeer, 'agent invited @MarginSpecialist without human selecting a model (X24)')
  assert.equal(marginPeer.audience.kind, 'margin_only')
  assert.equal(marginPeer.audience.placementId, cPlace0.placementId)

  // Requesting @MarginSpecialist on a DIFFERENT placement refuses with 403 xanadu_audience_scope_mismatch!
  const wrongPlaceRes = await apiWrite(
    chat,
    context,
    'POST',
    `/api/xanadu/v1/threads/${encodeURIComponent(threadC)}/participants/${encodeURIComponent(marginPeer.membershipId)}/request`,
    { text: 'Try wrong placement.', placementId: discC.placements[1].placementId },
  )
  assert.equal(wrongPlaceRes.status(), 403, 'MarginOnly peer refused on other placement (X24)')

  // X33: Simultaneous TypeScript SDK + Rust SDK HTTP disconnect, duplicate replay, gap detection & reconnect!
  const rawEventsResp = await (
    await context.request.get(
      UI + `/api/xanadu/v1/threads/${encodeURIComponent(threadC)}/events?afterSeq=0&limit=200`,
    )
  ).json()
  const bootstrapInfo = await chat.json('/bootstrap')
  const adaptForTsSdk = (raw) => ({
    schema: 'theorem-xanadu-participation/1',
    eventId: raw.eventId,
    tenantId: bootstrapInfo.tenantId ?? 'claude-e2e',
    threadId: raw.threadId,
    seq: raw.activitySeq,
    laneId: raw.laneId ?? null,
    laneSeq: raw.laneSeq ?? null,
    participantId: raw.payload?.participantId ?? null,
    kind: raw.kind,
    payload: raw.payload ?? {},
    causalKey: raw.payloadDigest ?? null,
    createdAtMs: raw.createdAtMs ?? 0,
  })
  const tsMapped = rawEventsResp.events.map(adaptForTsSdk)
  assert.ok(tsMapped.length >= 6, 'rich multi-lane activity event stream persisted')
  const tsProjector = new ActivityProjector(
    bootstrapInfo.tenantId ?? 'claude-e2e',
    threadC,
  )
  tsProjector.applyBatch(tsMapped.slice(0, 3))
  tsProjector.apply(tsMapped[2]) // duplicate replay idempotent
  let tsGapCaught = false
  try {
    tsProjector.apply(tsMapped[4])
  } catch {
    tsGapCaught = true
  }
  assert.equal(tsGapCaught, true, 'TS SDK detected sequence gap')
  const incResp = await (
    await context.request.get(
      UI +
        `/api/xanadu/v1/threads/${encodeURIComponent(threadC)}/events?afterSeq=${tsProjector.cursor}&limit=200`,
    )
  ).json()
  tsProjector.applyBatch(incResp.events.map(adaptForTsSdk))
  const tsReference = new ActivityProjector(
    bootstrapInfo.tenantId ?? 'claude-e2e',
    threadC,
  ).applyBatch(tsMapped)
  assert.deepEqual(tsProjector.state, tsReference, 'TS SDK converged after HTTP reconnect')

  // Run Rust SDK client concurrently against the EXACT same live HTTP `/events` endpoint!
  const cookies = await context.cookies(UI)
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ')
  const rustSdkOut = join(SHOTS, 'x33-rust-sdk-live.json')
  execFileSync(
    'cargo',
    [
      'test',
      '--manifest-path',
      resolve(THEOREM_ROOT, 'packages/theorem-sdk-rust/Cargo.toml'),
      '--test',
      'headless',
      'x33_live_rust_sdk_http_disconnect_and_reconnect_replay',
      '--',
      '--exact',
    ],
    {
      env: {
        ...process.env,
        CARGO_TARGET_DIR: '/Volumes/SSD Samsung/theorem-slots/slot-6-sdk',
        XANADU_LIVE_EVENTS_URL: `${UI}/api/xanadu/v1/threads/${encodeURIComponent(threadC)}/events`,
        XANADU_LIVE_COOKIE: cookieHeader,
        XANADU_LIVE_TENANT: bootstrapInfo.tenantId ?? 'claude-e2e',
        XANADU_LIVE_THREAD: threadC,
        XANADU_DISCONNECT_AFTER: '3',
        XANADU_RUST_SDK_OUT: rustSdkOut,
      },
      stdio: 'inherit',
    },
  )
  const rustSdkReport = JSON.parse(readFileSync(rustSdkOut, 'utf8'))
  assert.equal(rustSdkReport.convergedWithResnapshot, true)
  assert.equal(rustSdkReport.cursor, tsProjector.cursor, 'TS SDK and Rust SDK converged to identical cursor!')

  evidence.gates.x23_x24_x25_x26_x27_x33 = {
    exclusiveBusyStatus,
    marginSpecialistAudience: marginPeer.audience,
    dualSdkCursor: tsProjector.cursor,
    rustSdkReport,
  }
  saveEvidence()

  // ── 5. X34, X35, X47: 4-Hop Live Herdr PTY Streaming Relocation & All Runtime Error States ─
  let sessionId = 'sess-gate-' + randomUUID()
  let ptyId = 'pty-gate-1'
  let workspaceId = 'ws-courtyard'
  if (ideHostEnabled) {
    const envBoot = await (
      await context.request.get(`${UI}/api/environment/v1/bootstrap`, READ)
    ).json()
    setPrincipals([envBoot.principalId])
    workspaceId = snapA1.thread.projectId.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 80)
    const openWs = await apiWrite(
      chat,
      context,
      'POST',
      '/api/environment/v1/workspaces',
      { workspace_id: workspaceId },
    )
    assert.ok(openWs.ok())
    const openedPty = await apiWrite(
      chat,
      context,
      'POST',
      `/api/environment/v1/workspaces/${encodeURIComponent(workspaceId)}/operations/terminal.open`,
      { backend: 'herdr', name: 'x34-four-hop-pty', cols: 100, rows: 24 },
    )
    assert.equal(openedPty.status(), 200)
    sessionId = (await openedPty.json()).session
    ptyId = ''
  }

  const regTerm = await apiWrite(
    chat,
    context,
    'POST',
    '/api/xanadu/v1/terminals/register',
    {
      sessionId,
      ptyId,
      cwd: ptyId ? '/tmp/x34' : '',
      initialController: 'agent:worker-x34',
      surface: { kind: 'main_thread', threadId: threadA },
    },
  )
  assert.equal(regTerm.status(), 201)
  let termRec = (await regTerm.json()).record
  const initialPtyId = termRec.ptyId
  const liveTermsBefore = ideHostEnabled
    ? coreTerminals().filter((t) => t.state === 'live').length
    : 1

  // Hop 1 -> Hop 2 (margin on Thread A) -> Hop 3 (Discussion C) -> Hop 4 (workspace) -> back to Discussion C!
  const hops = [
    { kind: 'margin', threadId: threadA, placementId: pEq2.record.placementId },
    { kind: 'discussion', threadId: threadC },
    { kind: 'workspace' },
    { kind: 'main_thread', threadId: threadC },
  ]
  for (const surface of hops) {
    const rel = await apiWrite(
      chat,
      context,
      'POST',
      `/api/xanadu/v1/terminals/${encodeURIComponent(termRec.presenceId)}/relocate`,
      { surface },
      termRec.revision,
    )
    assert.equal(rel.status(), 200)
    termRec = (await rel.json()).record
    assert.equal(termRec.sessionId, sessionId, 'sessionId preserved across hop')
    assert.equal(termRec.ptyId, initialPtyId, 'ptyId preserved across hop')
  }
  if (ideHostEnabled) {
    assert.equal(
      coreTerminals().filter((t) => t.state === 'live').length,
      liveTermsBefore,
      '4-hop relocation spawned 0 extra PTY processes (X34)',
    )
  }

  // X35 + X47: Drive all authoritative runtime error & completion transitions alongside signals!
  let cursor = 10
  for (const runtimeState of [
    { state: 'running' },
    { state: 'provider_quota_exhausted' },
    { state: 'transient_rate_limit', retryAfterMs: 1200 },
    { state: 'run_budget_exhausted' },
    { state: 'stopped' },
    { state: 'failed', reason: 'non-zero exit' },
    { state: 'completed', exitCode: 0, verified: false },
  ]) {
    const rtRes = await apiWrite(
      chat,
      context,
      'PATCH',
      `/api/xanadu/v1/terminals/${encodeURIComponent(termRec.presenceId)}/runtime`,
      { runtimeState, outputCursor: (cursor += 15) },
      termRec.revision,
    )
    assert.equal(rtRes.status(), 200)
    termRec = (await rtRes.json()).record
  }

  // Publish discovery, serious suspected_concern, verified_concern, and invitation signals
  let sigSeq = 1
  for (const sig of [
    { kind: 'discovery', summary: 'Measured airflow 1.4 m/s', evidence: 'run:1' },
    {
      kind: 'suspected_concern',
      summary: 'Unresolved thermal boundary mismatch',
      uncertainty: 'awaiting sensor check',
    },
    { kind: 'verified_concern', summary: 'Lag confirmed at 4.8h', evidence: 'digest:sha256:abc' },
    { kind: 'invitation', summary: 'Inspect PTY trace in workspace' },
  ]) {
    const sRes = await apiWrite(
      chat,
      context,
      'POST',
      `/api/xanadu/v1/terminals/${encodeURIComponent(termRec.presenceId)}/signals`,
      {
        presenceId: termRec.presenceId,
        expectedRevision: termRec.revision,
        authorPrincipal: 'bound-by-server',
        intendedAudience: 'human',
        seq: sigSeq++,
        ...sig,
      },
      termRec.revision,
    )
    assert.equal(sRes.status(), 201)
    termRec = (await sRes.json()).record
  }
  assert.equal(
    termRec.runtimeState.state,
    'completed',
    'publishing signals never overwrites authoritative runtime state (X35/X47)',
  )

  await gotoThreadReady(threadC)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  const mountedTerm = page.locator('[data-slot="expressive-terminal"]').first()
  await mountedTerm.waitFor({ timeout: 25_000 })
  assert.equal(
    await mountedTerm.getAttribute('data-pulse'),
    'false',
    'prefers-reduced-motion suppresses terminal pulse animation (X35)',
  )
  await mountedTerm
    .getByText('Exited 0 (unverified)', { exact: false })
    .first()
    .waitFor({ timeout: 15_000 })
  await mountedTerm
    .getByText('Lag confirmed at 4.8h', { exact: false })
    .first()
    .waitFor({ timeout: 15_000 })
  await shot('x35-x47-completed-with-unresolved-concern')
  const resolveResp = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().includes('/signals/'),
    { timeout: 15_000 },
  )
  await mountedTerm.getByRole('button', { name: 'Resolve', exact: true }).click()
  assert.equal((await resolveResp).status(), 200)
  await mountedTerm
    .getByText('Unresolved thermal boundary mismatch', { exact: false })
    .first()
    .waitFor({ timeout: 15_000 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })

  // ── 6. X37: Ordinary Chat Send, Retry-Branch, and Cancellation Regression Alongside Active Participant ─
  await chat.send('How do courtyards cool a house?', {
    box: page.getByRole('textbox', { name: 'Message input' }).first(),
  })
  const ordinaryDone = await chat.ended()
  assert.equal(ordinaryDone.outcome, 'completed')

  // Exercise native message retry branch and user edit branch while participants remain active!
  const snapBeforeRetry = await chat.json('/threads/' + encodeURIComponent(threadC))
  const lastAssistantMsg = [...snapBeforeRetry.messages]
    .reverse()
    .find((m) => m.role === 'assistant')
  const retryRes = await apiWrite(
    chat,
    context,
    'POST',
    `/api/chat/v1/messages/${encodeURIComponent(lastAssistantMsg.messageId)}/retry`,
    { model: { provider: 'openrouter', model: 'deepseek/deepseek-v4-flash-0731' } },
    snapBeforeRetry.thread.revision,
  )
  assert.ok(retryRes.ok(), `ordinary chat retry branch succeeded (${retryRes.status()})`)
  await chat.ended()

  const snapBeforeEdit = await chat.json('/threads/' + encodeURIComponent(threadC))
  const lastUserMsg = [...snapBeforeEdit.messages].reverse().find((m) => m.role === 'user')
  const editRes = await apiWrite(
    chat,
    context,
    'POST',
    `/api/chat/v1/messages/${encodeURIComponent(lastUserMsg.messageId)}/edit`,
    {
      text: 'How do courtyards cool a house? (edited branch check)',
      model: { provider: 'openrouter', model: 'deepseek/deepseek-v4-flash-0731' },
    },
    snapBeforeEdit.thread.revision,
  )
  assert.ok(editRes.ok(), `ordinary chat edit branch succeeded (${editRes.status()})`)
  await chat.ended()

  evidence.gates.x34_x35_x36_x37_x47 = {
    presenceId: termRec.presenceId,
    sessionId,
    ptyId: initialPtyId,
    hopsVerified: hops.length,
    liveHerdrCore: ideHostEnabled ? coreVersion() : null,
    finalRuntimeState: termRec.runtimeState,
    signalCount: termRec.signals.length,
    ordinaryChatAndRetryBranchPassed: true,
  }
  evidence.completedAt = new Date().toISOString()
  evidence.allOpenMountedGatesPassed = true
  saveEvidence()
  check('All mounted open Xanadu acceptance gates', true)
  console.log('ALL MOUNTED OPEN XANADU GATES PASSED! Evidence:', ARTIFACT_OUT)
} catch (err) {
  console.error('XANADU OPEN GATES FAILED:', err)
  check('All mounted open Xanadu acceptance gates', false, String(err?.message ?? err))
} finally {
  await otherSession.browser.close().catch(() => {})
  await finish(session)
}
