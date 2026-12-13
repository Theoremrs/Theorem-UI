// Run against scripts/e2e/stack.mjs with E2E_CONTEXT_STANDIN=1.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { STANDIN, UI } from './config.mjs'
import {
  coreTerminals,
  coreVersion,
  ideHostEnabled,
  setPrincipals,
} from './ide-host.mjs'
import { check, finish, open, READ, SHOTS } from './lib.mjs'
import { turns } from './turns.mjs'

if (process.env.E2E_CONTEXT_STANDIN !== '1')
  throw new Error('The Xanadu oracle requires the local context stand-in')
const session = await open('/')
const { context, page } = session
const chat = turns(session)
const model = 'openrouter/deepseek/deepseek-v4-flash-0731'
const report = { sources: [] }
const shot = (name) =>
  page.screenshot({ path: join(SHOTS, 'xanadu-' + name + '.png') })
const save = () =>
  writeFileSync(
    join(SHOTS, 'xanadu-evidence.json'),
    JSON.stringify(report, null, 2),
  )
const currentThread = () =>
  decodeURIComponent(new URL(page.url()).pathname.split('/').pop())
const block = (text) =>
  page.locator('[data-block-state="settled"]').filter({ hasText: text }).first()
const handle = (node) => node.locator('[data-drag-handle="response-block"]')
async function select(node) {
  await handle(node).press('Shift+Enter')
  report.sources.push(
    await node.evaluate(
      (element, threadId) => ({
        threadId,
        blockId: element.dataset.blockId,
        revisionId: element.dataset.blockRevision,
        messageId: element.dataset.blockMessage,
      }),
      currentThread(),
    ),
  )
  save()
}
const captured = async () => (await fetch(STANDIN + '/__requests')).json()
const firstRequest = (await captured()).length
async function checkInvitationAuthority(threadId) {
  const csrf = (await chat.json('/bootstrap')).csrfToken
  const request = {
    participantId: 'peer-' + randomUUID(),
    displayName: 'Peer',
    kind: 'peer_agent',
    modelFamily: 'DeepSeek',
    modelId: model.slice('openrouter/'.length),
    provider: 'openrouter',
    audience: { kind: 'whole_activity' },
    requestedCapabilities: ['read_context'],
    requestedThreadIds: [threadId],
    budgetLimitMicros: 0,
  }
  const url =
    UI +
    '/api/xanadu/v1/threads/' +
    encodeURIComponent(threadId) +
    '/participants/invite'
  const before = (await captured()).length
  report.invitationRefusals = {}
  for (const [name, data] of Object.entries({
    policy: {
      request,
      allowedProviders: ['openrouter'],
      aggregateBudgetLimitMicros: 999999,
    },
    provider: { request: { ...request, provider: 'unregistered-provider' } },
    funding: { request: { ...request, budgetLimitMicros: 1 } },
    scope: {
      request: { ...request, requestedThreadIds: ['ungranted-thread'] },
    },
    capability: { request: { ...request, requestedCapabilities: ['admin'] } },
  })) {
    const reply = await context.request.post(url, {
      headers: { 'X-CSRF-Token': csrf, 'Idempotency-Key': randomUUID() },
      data,
    })
    const { code, title } = await reply.json()
    report.invitationRefusals[name] = { status: reply.status(), code, title }
    save()
    assert.ok(
      [400, 403, 422].includes(reply.status()),
      name + ' was refused by invitation admission',
    )
  }
  const granted = await context.request.post(url, {
    headers: await chat.writing(),
    data: { request },
  })
  const grant = (await granted.json()).record
  assert.equal(granted.status(), 201)
  assert.equal(grant.budgetLimitMicros, 0)
  const revoked = await context.request.patch(
    UI +
      '/api/xanadu/v1/participants/' +
      encodeURIComponent(grant.membershipId) +
      '/state',
    {
      headers: await chat.writing({ 'If-Match': String(grant.revision) }),
      data: { state: 'revoked' },
    },
  )
  assert.equal(revoked.status(), 200)
  const repeat = await context.request.post(url, {
    headers: await chat.writing(),
    data: { request },
  })
  assert.equal(repeat.status(), 422)
  report.revocation = {
    membershipId: grant.membershipId,
    grantRevision: grant.revision,
    revokedRevision: (await revoked.json()).record.revision,
    repeatStatus: repeat.status(),
  }
  save()
  assert.equal(
    (await captured()).length,
    before,
    'no provider call on a refused invitation',
  )
}
try {
  assert.ok(
    (await chat.json('/models')).models.some((entry) => entry.ref === model),
    'local model is in catalog',
  )
  await chat.setPreferences([], model)
  await page.reload()
  const main = page.getByRole('textbox', { name: 'Message input' }).first()
  await main.waitFor({ timeout: 60000 })
  await chat.send('How do courtyards cool a house?', { box: main })
  await chat.ended()
  await checkInvitationAuthority(currentThread())
  const shade = block('Shade keeps direct sun')
  await shade.waitFor({ timeout: 30000 })
  await shot('before-placement')
  const requestsBeforePlacement = (await captured()).length
  const firstHandle = await handle(shade).boundingBox()
  const startX = firstHandle.x + firstHandle.width / 2
  const startY = firstHandle.y + firstHandle.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + 15, startY + 2, { steps: 3 })
  const drop = page
    .locator(
      '[data-slot="xanadu-drop-overlay"], [data-slot="xanadu-side-rail"]',
    )
    .first()
  await drop.waitFor()
  const zone = await drop.boundingBox()
  await page.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2, {
    steps: 8,
  })
  await page.mouse.up()
  const placed = page.locator('[data-slot="xanadu-margin-item"]').first()
  await placed.waitFor({ timeout: 15000 })
  await placed.getByText('Comments', { exact: true }).click()
  await placed
    .getByRole('textbox', { name: 'Comment on this passage' })
    .fill('Check the afternoon shade.')
  const posted = page.waitForResponse(
    (r) =>
      r.url().endsWith('/xanadu/v1/annotations') &&
      r.request().method() === 'POST',
  )
  await placed.getByRole('button', { name: 'Post comment' }).click()
  const comment = await (await posted).json()
  report.annotation = comment.record
  assert.ok(report.annotation?.annotationId, 'durable comment receipt')
  await placed
    .getByText('Check the afternoon shade.', { exact: true })
    .waitFor()
  save()
  const breeze = block('A night breeze')
  const rail = page.locator('[data-slot="xanadu-side-rail"]')
  await handle(breeze).dragTo(rail)
  await rail
    .locator('[data-slot="xanadu-margin-item"]')
    .filter({ hasText: 'A night breeze' })
    .waitFor()
  assert.equal(
    (await captured()).length,
    requestsBeforePlacement,
    'placement did not invoke the model',
  )
  await select(shade)
  await page.locator('[data-block-trace="moved"]').filter({hasText:'Shade keeps direct sun'}).waitFor()
  await shade.hover()
  await shade.focus()
  const connection = page.locator(
    `[data-slot="xanadu-trace-leader"][data-for-block="${report.sources[0].blockId}"]`,
  )
  await connection.waitFor({ state: 'visible' })
  assert.equal(
    await connection.getAttribute('data-for-block'),
    report.sources[0].blockId,
  )
  const curveD = await connection.locator('path').getAttribute('d')
  assert.ok(curveD && curveD.startsWith('M') && curveD.includes('C'), 'curvilinear trace path')
  const curveNums = curveD.match(/-?\d+(?:\.\d+)?/g).map(Number)
  // Verify cubic control points are curvilinear (not collinear straight line)
  assert.ok(
    Math.abs(curveNums[3] - curveNums[1]) > 1 || Math.abs(curveNums[5] - curveNums[7]) > 1 || Math.abs(curveNums[1] - curveNums[7]) > 1,
    'highlight connector is curvilinear: ' + curveD,
  )
  const shadeOutline = await shade.evaluate((el) => getComputedStyle(el).outlineStyle)
  assert.equal(shadeOutline, 'none', 'original passage must not be boxed')
  const shadeBoxShadow = await shade.evaluate((el) => getComputedStyle(el).boxShadow)
  assert.equal(shadeBoxShadow, 'none', 'selected/focused passage must have no left-hand side rail')
  const shadeBorderLeft = await shade.evaluate((el) => getComputedStyle(el).borderLeftWidth)
  assert.equal(shadeBorderLeft, '0px', 'selected/focused passage must have no left border rail')
  assert.equal(
    await page.getByText('@Peer (revoked)').count(),
    0,
    'revoked historical invitee hidden from resting participant bar',
  )
  const evapColor = await block('Evaporation cools').evaluate((el) => getComputedStyle(el.querySelector('.aui-md') ?? el).color)
  const breezeColor = await breeze.evaluate((el) => getComputedStyle(el.querySelector('.aui-md') ?? el).color)
  assert.notEqual(breezeColor, evapColor, 'moved passage renders as muted gray trace')
  report.traceVisual = { curveD, shadeOutline, evapColor, breezeColor }
  await shot('margin')
  // Verify Light-mode semantic token parity (`THEOREM-UI-SEMANTIC-DESIGN` v1.1)
  await page.emulateMedia({ colorScheme: 'light' })
  await page.evaluate(() => {
    try {
      localStorage.setItem('theme', 'light')
    } catch {}
    document.documentElement.classList.remove('dark')
  })
  await page.waitForTimeout(200)
  const lightShadeOutline = await shade.evaluate((el) => getComputedStyle(el).outlineStyle)
  assert.equal(lightShadeOutline, 'none', 'original passage remains unboxed in light mode')
  await shot('margin-light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.evaluate(() => {
    try {
      localStorage.setItem('theme', 'dark')
    } catch {}
    document.documentElement.classList.add('dark')
  })
  await page.waitForTimeout(150)
  await breeze.hover()
  await page.waitForTimeout(150)
  await shot('margin-offset')
  await shade.focus()
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('narrow-margin')
  await page.setViewportSize({ width: 1440, height: 900 })
  const origin = currentThread()
  await page
    .getByRole('button', { name: 'New thread', exact: true })
    .first()
    .click()
  await chat.send('What changes with a thicker wall?', { box: main })
  const mass = block('Thermal mass delays')
  await mass.waitFor({ timeout: 30000 })
  assert.notEqual(currentThread(), origin)
  await select(mass)
  const location = (s) => ({
    resource: { kind: 'message', threadId: s.threadId, messageId: s.messageId },
    anchor: { kind: 'block', id: s.blockId },
    revision: s.revisionId,
  })
  const correction = await context.request.post(
    UI + '/api/xanadu/v1/lineage/assert',
    {
      headers: await chat.writing(),
      data: {
        assertions: [
          {
            from: location(report.sources[1]),
            to: location(report.sources[0]),
            relation: 'correction',
            assertingActor: { kind: 'human', principalId: 'bound-by-server' },
            originClaim: { kind: 'internal' },
            visibility: { kind: 'tenant' },
          },
        ],
      },
    },
  )
  assert.ok(correction.ok(), 'published correction')
  report.correction = await correction.json()
  await main.fill('Keep my main draft.')
  const combine = page.getByRole('button', { name: 'Combine 2 into thread' })
  const creation = page.waitForResponse(
    (r) =>
      r.url().endsWith('/discussions/from-seeds') &&
      r.request().method() === 'POST',
  )
  await combine.click()
  const record = (await (await creation).json()).record
  report.discussion = record.thread.threadId
  report.lineage = record.lineage
  save()
  const side = page.getByRole('textbox', { name: 'Reply to side discussion' })
  const localQuestion = 'Did we save a courtyard address?'
  await side.fill(localQuestion)
  await side.press('Enter')
  await page
    .getByText('I have no saved record about that.', { exact: true })
    .first()
    .waitFor()
  const sideSend = page
    .locator('[data-slot="xanadu-side-thread-composer"]')
    .getByRole('button', { name: 'Send', exact: true })
  await sideSend.waitFor()
  const afterFirstSide = await chat.json(
    '/threads/' + encodeURIComponent(report.discussion),
  )
  const firstSideRunId = afterFirstSide.thread.lastRun?.runId ?? null
  await side.fill('How do the two ideas work together?')
  await sideSend.click()
  await page
    .getByText(
      'Shade reduces incoming heat while thermal mass delays the remaining peak.',
      { exact: true },
    )
    .first()
    .waitFor({ timeout: 45000 })
  await sideSend.waitFor({ timeout: 45000 })
  assert.equal(await main.innerText(), 'Keep my main draft.')
  await shot('side-discussion')
  const turnsToProvider = (await captured()).slice(firstRequest)
  report.providerRequest =
    turnsToProvider.find(
      ({ body }) =>
        body.messages?.at(-1)?.content ===
        'How do the two ideas work together?',
    )?.body ?? turnsToProvider.at(-1).body
  report.afterToolRequest = turnsToProvider.at(-1).body
  const wire = JSON.stringify(report.providerRequest)
  assert.ok(
    report.providerRequest.messages.some(
      (m) => m.role === 'user' && m.content === localQuestion,
    ),
  )
  assert.ok(
    report.providerRequest.messages.some(
      (m) =>
        m.role === 'assistant' &&
        m.content === 'I have no saved record about that.',
    ),
  )
  for (const source of report.sources)
    assert.ok(
      wire.includes(source.revisionId),
      'exact revision in provider evidence',
    )
  assert.ok(!wire.includes('UNSELECTED_WALL_CANARY'))
  let thread = null
  for (let i = 0; i < 60; i++) {
    const snap = await chat.json(
      '/threads/' + encodeURIComponent(report.discussion),
    )
    if (
      !snap.liveRun &&
      snap.thread.lastRun?.runId &&
      snap.thread.lastRun.runId !== firstSideRunId &&
      snap.thread.lastRun.outcome === 'completed'
    ) {
      thread = snap
      break
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  assert.ok(thread, 'second side discussion run settled')
  report.run = thread.thread.lastRun
  report.admission = await chat.json(
    '/runs/' + encodeURIComponent(report.run.runId) + '/context-admission',
  )
  const entries = report.admission.entries.filter((entry) => entry.xanadu)
  assert.equal(entries.length, 2)
  const brief = report.providerRequest.messages
    .filter((m) => m.role === 'system')
    .flatMap((m) => m.content.split('\n'))
    .find((line) => line.startsWith('{"brief_id"'))
  const spans = JSON.parse(brief).evidence.filter(
    (span) => span.source_type === 'xanadu_block',
  )
  assert.equal(spans.length, 2)
  for (const entry of entries) {
    const span = spans.find((span) => span.id === entry.sourceId)
    assert.ok(
      report.sources.some(
        (s) =>
          s.blockId === entry.sourceId && s.revisionId === entry.contentRef,
      ),
    )
    assert.equal(span.derivation_ref, entry.contentRef)
    assert.deepEqual(span.provenance, entry.xanadu)
    assert.ok(entry.xanadu.paths.length && entry.admittedTokens > 0)
    assert.equal(span.estimated_tokens, entry.admittedTokens)
    if (entry.xanadu.tokenBasis === 'utf8_bytes_upper_bound')
      assert.equal(Buffer.byteLength(span.content), entry.admittedTokens)
  }
  assert.ok(
    entries.some((entry) =>
      entry.xanadu.paths
        .flat()
        .includes(report.correction.record[0].assertionId),
    ),
  )
  assert.ok(report.admission.usedTokens <= report.admission.budgetTokens)
  save()
  await sideSend.waitFor()
  await main.fill('Hold the main courtyard calculation.')
  await main.press('Enter')
  try {
    for (let i = 0; i < 100; i++) {
      if ((await (await fetch(STANDIN + '/__xanadu_hold')).json()).held) break
      await new Promise((r) => setTimeout(r, 150))
    }
    assert.equal(
      (await (await fetch(STANDIN + '/__xanadu_hold')).json()).held,
      true,
    )
    const during = await chat.json(
      '/threads/' + encodeURIComponent(currentThread()),
    )
    assert.ok(during.liveRun?.runId)
    await side.fill('Any other saved courtyard records?')
    await sideSend.click()
    for (let i = 0; i < 120; i++) {
      const snap = await chat.json(
        '/threads/' + encodeURIComponent(report.discussion),
      )
      if (
        snap.thread.lastRun?.runId !== report.run.runId &&
        snap.thread.lastRun?.outcome === 'completed'
      ) {
        report.concurrent = {
          heldMain: during.liveRun.runId,
          completedSide: snap.thread.lastRun.runId,
        }
        break
      }
      await new Promise((r) => setTimeout(r, 200))
    }
    assert.ok(report.concurrent, 'side discussion completed an independent run')
    // Verify agent-initiated peer invitation, passive non-invoking contribution,
    // and direct addressed peer lane execution while the main run is STILL held!
    const roster = await (
      await context.request.get(
        UI + '/api/xanadu/v1/threads/' + encodeURIComponent(report.discussion) + '/roster',
      )
    ).json()
    const peer = roster.participants.find(
      (p) => p.participantId === 'agent:courtyard-peer' && p.state === 'active',
    )
    assert.ok(peer, 'agent invited @CourtyardPeer under bounded policy')
    const beforeNoteReqs = (await captured()).length
    const noteRes = await context.request.post(
      UI + '/api/xanadu/v1/threads/' + encodeURIComponent(report.discussion) + '/contributions',
      {
        headers: await chat.writing(),
        data: {
          text: 'Passive observation while main is held.',
          addressedParticipantId: peer.participantId,
        },
      },
    )
    assert.equal(noteRes.status(), 201)
    assert.equal((await captured()).length, beforeNoteReqs, 'passive note did not invoke model')
    const peerReqRes = await context.request.post(
      UI +
        '/api/xanadu/v1/threads/' +
        encodeURIComponent(report.discussion) +
        '/participants/' +
        encodeURIComponent(peer.membershipId) +
        '/request',
      {
        headers: await chat.writing(),
        data: { text: 'Please summarize how shade and thermal mass combine.' },
        timeout: 60000,
      },
    )
    assert.equal(peerReqRes.status(), 202)
    const peerLane = await peerReqRes.json()
    let settledLane
    for (let i = 0; i < 120; i++) {
      const lanesRes = await (
        await context.request.get(
          UI + '/api/xanadu/v1/threads/' + encodeURIComponent(report.discussion) + '/lanes',
        )
      ).json()
      const found = lanesRes.lanes.find((l) => l.laneId === peerLane.lane.laneId)
      if (found && found.state === 'settled') {
        settledLane = found
        break
      }
      await new Promise((r) => setTimeout(r, 200))
    }
    assert.ok(settledLane, 'peer independent execution lane settled while main held')
    const eventsPage = await (
      await context.request.get(
        UI + '/api/xanadu/v1/threads/' + encodeURIComponent(report.discussion) + '/events?afterSeq=0&limit=50',
      )
    ).json()
    assert.ok(eventsPage.events.some((e) => e.kind === 'PARTICIPANT.INVITED'))
    assert.ok(eventsPage.events.some((e) => e.kind === 'CONTRIBUTION.COMMITTED'))
    assert.ok(eventsPage.events.some((e) => e.kind === 'LANE.SETTLED'))
    report.peerLane = {
      membershipId: peer.membershipId,
      laneId: settledLane.laneId,
      runId: settledLane.runId,
      settledMessageId: settledLane.settledMessageId,
      latestEventSeq: eventsPage.latestSeq,
    }
    assert.equal(
      (await (await fetch(STANDIN + '/__xanadu_hold')).json()).held,
      true,
    )
    await shot('main-held')
    save()
  } finally {
    await fetch(STANDIN + '/__xanadu_release', { method: 'POST' })
  }
  const released = await chat.ended()
  assert.equal(released.runId, report.concurrent.heldMain)
  assert.equal(released.outcome, 'completed')
  await page.goto(UI + '/c/' + encodeURIComponent(report.discussion))
  await page.reload()
  const pins = (
    await (
      await context.request.get(
        UI +
          '/api/xanadu/v1/threads/' +
          encodeURIComponent(report.discussion) +
          '/placements',
      )
    ).json()
  ).placements
  for (const s of report.sources)
    assert.ok(
      pins.some(
        (p) => p.blockId === s.blockId && p.revisionId === s.revisionId,
      ),
    )
  report.reloaded = pins.map((p) => p.placementId)
  // Mounted UI direct peer addressing, targeted Stop (`LANE.CANCELLED`), passive note
  // auto-refreshing into the transcript without plumbing chrome, and safe-checkpoint
  // mid-run peer observation delivery across an open tool exchange (`X24`, `X25`, `X28`, `X33`, `X46`).
  const participantBar = page.locator('[data-slot="xanadu-participants"]')
  await participantBar.waitFor({ timeout: 30000 })
  await participantBar.getByRole('button', { name: /CourtyardPeer/ }).first().click()
  const directBox = page.getByLabel('Direct request to CourtyardPeer')
  await directBox.waitFor()
  await directBox.fill('Hold peer lane for targeted stop.')
  await page.locator('[data-slot="xanadu-send-direct-request"]').click()
  try {
    for (let i = 0; i < 100; i++) {
      if ((await (await fetch(STANDIN + '/__xanadu_peer_hold')).json()).held) break
      await new Promise((r) => setTimeout(r, 150))
    }
    assert.equal(
      (await (await fetch(STANDIN + '/__xanadu_peer_hold')).json()).held,
      true,
      'peer lane held in flight for targeted Stop check',
    )
    const cancelBtn = page.locator('[data-slot="xanadu-cancel-lane"]').first()
    await cancelBtn.waitFor({ timeout: 15000 })
    await shot('active-lane-stop')
    await cancelBtn.click()
    let cancelledEvent = false
    for (let i = 0; i < 80; i++) {
      const evs = await (
        await context.request.get(
          UI +
            '/api/xanadu/v1/threads/' +
            encodeURIComponent(report.discussion) +
            '/events?afterSeq=0&limit=100',
        )
      ).json()
      if (evs.events.some((e) => e.kind === 'LANE.CANCELLED')) {
        cancelledEvent = true
        break
      }
      await new Promise((r) => setTimeout(r, 150))
    }
    assert.ok(cancelledEvent, 'targeted Stop emitted LANE.CANCELLED')
    await cancelBtn.waitFor({ state: 'detached', timeout: 15000 })
  } finally {
    await fetch(STANDIN + '/__xanadu_peer_release', { method: 'POST' })
  }

  // Mounted passive note (`Post note`) refreshes into transcript automatically via XanaduActivityProjector
  if (!(await directBox.isVisible())) {
    await participantBar.getByRole('button', { name: /CourtyardPeer/ }).first().click()
  }
  await directBox.waitFor()
  const beforeMountedNote = (await captured()).length
  await directBox.fill('Mounted passive note without invoking a model.')
  await page.locator('[data-slot="xanadu-post-contribution"]').click()
  await page
    .getByText('Mounted passive note without invoking a model.', { exact: true })
    .first()
    .waitFor({ timeout: 20000 })
  assert.equal(
    (await captured()).length,
    beforeMountedNote,
    'mounted Post note did not invoke model',
  )
  assert.equal(
    await page.getByText('Note · no model run').count(),
    0,
    'no plumbing copy rendered on passive contribution',
  )

  // Mid-run safe-checkpoint peer observation delivery across open tool batch (`X28`)
  const discMain = page.getByRole('textbox', { name: 'Message input' }).first()
  await discMain.fill('Run a two-step check while waiting for peer observations.')
  await discMain.press('Enter')
  try {
    for (let i = 0; i < 100; i++) {
      if ((await (await fetch(STANDIN + '/__xanadu_obs_hold')).json()).held) break
      await new Promise((r) => setTimeout(r, 150))
    }
    assert.equal(
      (await (await fetch(STANDIN + '/__xanadu_obs_hold')).json()).held,
      true,
      'two-step run held on step 1 while observation arrives',
    )
    const midObsRes = await context.request.post(
      UI + '/api/xanadu/v1/threads/' + encodeURIComponent(report.discussion) + '/contributions',
      {
        headers: await chat.writing(),
        data: {
          text: 'Mid-run peer observation: west colonnade blocks late sun.',
        },
      },
    )
    assert.equal(midObsRes.status(), 201)
  } finally {
    await fetch(STANDIN + '/__xanadu_obs_release', { method: 'POST' })
  }
  await page
    .getByText('Observed mid-run: west colonnade blocks late sun.', { exact: true })
    .first()
    .waitFor({ timeout: 45000 })
  await chat.ended()
  const obsSecondCall = (await captured())
    .slice(firstRequest)
    .map((r) => r.body)
    .reverse()
    .find((b) =>
      JSON.stringify(b.messages ?? []).includes(
        'Run a two-step check while waiting for peer observations.',
      ) && (b.messages ?? []).some((m) => m.role === 'tool'),
    )
  assert.ok(obsSecondCall, 'captured post-tool-batch second request')
  const obsUsers = obsSecondCall.messages.filter((m) => m.role === 'user')
  assert.ok(
    obsUsers.every(
      (m) => !JSON.stringify(m.content).includes('west colonnade blocks late sun'),
    ),
    'peer observation never injected as fake user speech',
  )
  assert.ok(
    obsSecondCall.messages
      .filter((m) => m.role === 'system')
      .some((m) => JSON.stringify(m.content).includes('[XANADU_PEER_OBSERVATIONS')),
    'peer observation delivered at safe checkpoint in system boundary context',
  )
  report.safeCheckpointObservation = {
    deliveredInSystemBoundary: true,
    fakeUserMessages: 0,
  }
  save()
  await page.goto(UI + '/c/' + encodeURIComponent(origin))
  await page.reload()
  await shade.waitFor({ timeout: 30000 })
  // Verify multi-destination preview renders cleanly without `<hr>` or `"Derived conversation"`
  await shade.hover()
  await shade.focus()
  const destPreview = page.locator('[data-slot="xanadu-destination-preview"]').first()
  if ((await destPreview.count()) > 0) {
    assert.equal(await destPreview.locator('hr').count(), 0, 'no nested hr in destination preview')
    assert.equal(
      await destPreview.getByText('Derived conversation').count(),
      0,
      'no plumbing label in destination preview',
    )
  }
  await chat.send('Continue the main courtyard discussion.', { box: main })
  const continued = await chat.ended()
  assert.equal(continued.outcome, 'completed')
  report.placementUndo = {
    main: continued.runId,
    side: report.run.runId,
    removed: [],
    restored: [],
  }
  const passages = [shade, breeze]
  const beforeUndo = (await captured()).length
  const placementsUrl =
    UI + '/api/xanadu/v1/threads/' + encodeURIComponent(origin) + '/placements'
  for (const passage of passages) {
    const id = await passage.getAttribute('data-block-id')
    const item = rail
      .locator('[data-slot="xanadu-margin-item"]')
      .filter({ hasText: await passage.innerText() })
    await item.hover()
    const remove = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/undo'),
    )
    await item.getByRole('button', { name: 'Undo placement' }).click()
    const removed = (await (await remove).json()).record
    await item.waitFor({ state: 'detached' })
    assert.equal(removed.blockId, id)
    assert.equal(removed.state.status, 'undone')
    assert.equal(
      removed.revisionId,
      await passage.getAttribute('data-block-revision'),
    )
    report.placementUndo.removed.push(removed.placementId)
    assert.equal(
      (await (await context.request.get(placementsUrl)).json()).placements.some(
        (p) => p.placementId === removed.placementId,
      ),
      false,
    )
  }
  for (const passage of passages) {
    await passage.scrollIntoViewIfNeeded()
    const restore = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/placements'),
    )
    await handle(passage).press('Enter')
    const restored = (await (await restore).json()).record
    assert.equal(
      restored.revisionId,
      await passage.getAttribute('data-block-revision'),
    )
    report.placementUndo.restored.push(restored.placementId)
  }
  assert.equal((await captured()).length, beforeUndo)
  await page.reload()
  const restoredNote = rail
    .locator('[data-slot="xanadu-margin-item"]')
    .filter({ hasText: 'Shade keeps direct sun' })
  await restoredNote.getByText('Comments', { exact: true }).click()
  await restoredNote
    .getByText('Check the afternoon shade.', { exact: true })
    .waitFor()
  const commentBorderLeft = await restoredNote
    .locator('[data-annotation-id]')
    .first()
    .evaluate((el) => getComputedStyle(el).borderLeftWidth)
  assert.equal(commentBorderLeft, '0px', 'pinned comment must have no left-hand side rail')
  const mainHistory = await chat.json('/threads/' + encodeURIComponent(origin))
  const sideHistory = await chat.json(
    '/threads/' + encodeURIComponent(report.discussion),
  )
  assert.ok(mainHistory.messages.some((m) => m.runId === continued.runId))
  assert.ok(sideHistory.messages.some((m) => m.runId === report.run.runId))
  save()
  const toolReplies = report.afterToolRequest.messages.filter(
    (m) => m.role === 'tool',
  )
  assert.ok(
    toolReplies.some((m) => {
      const content = JSON.stringify(m.content)
      return (
        content.includes('contentDigest') &&
        content.includes('markdown') &&
        content.includes('ancestors') &&
        content.includes('CourtyardPeer') &&
        report.sources.some((source) => content.includes(source.revisionId))
      )
    }),
    'registered compute operation read pinned revision, ancestors, annotations, and invited peer',
  )
  // Verify expressive terminal presence registration (against live Herdr PTY when IDE host is bound!),
  // mounted relocation across main_thread -> margin retaining sessionId/ptyId without restart,
  // orthogonal signal publish + persisted acknowledgement across reload, and 403 -> 200 controller input gating (`X34`, `X35`, `X47`).
  let liveSessionId = 'sess-e2e-xanadu'
  let livePtyId = 'pty-e2e-xanadu'
  let liveWorkspaceId = null
  if (ideHostEnabled) {
    const envIdentity = await (
      await context.request.get(`${UI}/api/environment/v1/bootstrap`, READ)
    ).json()
    setPrincipals([envIdentity.principalId])
    liveWorkspaceId = mainHistory.thread.projectId
      .replace(/[^A-Za-z0-9_-]/g, '-')
      .slice(0, 80)
    const openWs = await context.request.post(`${UI}/api/environment/v1/workspaces`, {
      headers: await chat.writing(),
      data: { workspace_id: liveWorkspaceId },
    })
    assert.ok(openWs.ok(), `opened IDE host workspace ${liveWorkspaceId}`)
    // Bogus non-existent session must be refused by live host verification (`X34`)
    const fakeReg = await context.request.post(UI + '/api/xanadu/v1/terminals/register', {
      headers: await chat.writing(),
      data: {
        sessionId: 'nonexistent-pty-' + randomUUID(),
        ptyId: '',
        cwd: '',
        initialController: 'agent:worker-e2e',
        surface: { kind: 'main_thread', threadId: origin },
      },
    })
    assert.equal(fakeReg.status(), 404, 'synthetic non-existent terminal session refused')
    const openedPty = await context.request.post(
      `${UI}/api/environment/v1/workspaces/${encodeURIComponent(liveWorkspaceId)}/operations/terminal.open`,
      {
        headers: await chat.writing(),
        data: { backend: 'herdr', name: 'courtyard-live-pty', cols: 100, rows: 24 },
      },
    )
    assert.equal(openedPty.status(), 200, 'opened live Herdr PTY session')
    const openedJson = await openedPty.json()
    liveSessionId = openedJson.session
    livePtyId = ''
    assert.ok(
      coreTerminals().some((t) => t.state === 'live'),
      `Herdr core (${coreVersion()}) holds live PTY process`,
    )
  }
  const termReg = await context.request.post(UI + '/api/xanadu/v1/terminals/register', {
    headers: await chat.writing(),
    data: {
      sessionId: liveSessionId,
      ptyId: livePtyId,
      cwd: livePtyId ? '/workspace/courtyard' : '',
      initialController: 'agent:worker-e2e',
      surface: { kind: 'main_thread', threadId: origin },
    },
  })
  assert.equal(termReg.status(), 201)
  const regBody = await termReg.json()
  const presenceId = regBody.record.presenceId
  const resolvedPtyId = regBody.record.ptyId
  assert.ok(resolvedPtyId, 'resolved authoritative ptyId')
  if (ideHostEnabled && liveWorkspaceId) {
    // Before explicit handoff, human browser input must be refused with 403 terminal_control_required (`X47`)
    const deniedInput = await context.request.post(
      `${UI}/api/environment/v1/workspaces/${encodeURIComponent(liveWorkspaceId)}/operations/terminal.input`,
      {
        headers: await chat.writing(),
        data: { session: liveSessionId, bytes: 'echo UNAUTHORIZED\n' },
      },
    )
    assert.equal(deniedInput.status(), 403, 'input refused before explicit handoff')
    const deniedJson = await deniedInput.json()
    assert.equal(deniedJson.code, 'terminal_control_required')
  }
  const termSig = await context.request.post(
    UI + '/api/xanadu/v1/terminals/' + encodeURIComponent(presenceId) + '/signals',
    {
      headers: await chat.writing({ 'If-Match': String(regBody.record.revision) }),
      data: {
        presenceId,
        expectedRevision: regBody.record.revision,
        authorPrincipal: 'bound-by-server',
        kind: 'discovery',
        summary: 'Shade coefficient measured at 0.72',
        evidence: 'run:courtyard-sim',
        intendedAudience: 'human',
        seq: 1,
      },
    },
  )
  assert.equal(termSig.status(), 201)
  const sigBody = await termSig.json()
  const signalId = sigBody.record.signals[0].signalId
  // Verify mounted main-thread terminal renders and relocates into margin via mounted UI click!
  await page.reload()
  const mainTerm = page
    .locator('[data-slot="xanadu-main-terminals"] [data-slot="expressive-terminal"]')
    .first()
  await mainTerm.waitFor({ timeout: 20000 })
  const liveCountBeforeReloc = ideHostEnabled
    ? coreTerminals().filter((t) => t.state === 'live').length
    : 1
  const relocResp = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/relocate'),
  )
  await mainTerm.locator('[data-slot="terminal-relocate-margin"]').click()
  const relocBody = await (await relocResp).json()
  assert.equal(relocBody.record.sessionId, liveSessionId)
  assert.equal(relocBody.record.ptyId, resolvedPtyId)
  if (ideHostEnabled) {
    assert.equal(
      coreTerminals().filter((t) => t.state === 'live').length,
      liveCountBeforeReloc,
      'relocating live Herdr PTY did not spawn or restart a process',
    )
  }
  const marginTerm = rail.locator('[data-slot="expressive-terminal"]').first()
  await marginTerm.waitFor({ timeout: 15000 })
  const termBoxShadow = await marginTerm.evaluate((el) => getComputedStyle(el).boxShadow)
  assert.equal(termBoxShadow, 'none', 'terminal card must have no left-hand inset side rail')
  assert.equal(
    await marginTerm.getByText('agent:worker-e2e').count(),
    0,
    'terminal card hides raw agent: namespace prefix',
  )
  const activityOverlay = page.locator('[data-appearance-part="activity-compact"]')
  if (await activityOverlay.isVisible()) {
    const actBox = await activityOverlay.boundingBox()
    const railBox = await rail.boundingBox()
    if (actBox && railBox) {
      assert.ok(
        actBox.x + actBox.width <= railBox.x + 2,
        `activity-compact (${actBox.x + actBox.width}) must not overlap xanadu-side-rail (${railBox.x})`,
      )
    }
  }
  await shot('terminal-live')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.evaluate(() => {
    try {
      localStorage.setItem('theme', 'light')
    } catch {}
    document.documentElement.classList.remove('dark')
  })
  await page.waitForTimeout(150)
  await shot('terminal-live-light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.evaluate(() => {
    try {
      localStorage.setItem('theme', 'dark')
    } catch {}
    document.documentElement.classList.add('dark')
  })
  // Explicit handoff via mounted UI button unlocks live PTY input (`X47`)
  const handoffResp = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/handoff'),
  )
  await marginTerm.locator('[data-slot="terminal-request-handoff"]').click()
  const handoffBody = await (await handoffResp).json()
  let liveEchoVerified = false
  if (ideHostEnabled && liveWorkspaceId) {
    const allowedInput = await context.request.post(
      `${UI}/api/environment/v1/workspaces/${encodeURIComponent(liveWorkspaceId)}/operations/terminal.input`,
      {
        headers: await chat.writing(),
        data: { session: liveSessionId, bytes: 'echo XANADU_PTY_$((36+36))\n' },
      },
    )
    assert.equal(allowedInput.status(), 200, 'input accepted after explicit handoff')
    for (let i = 0; i < 40; i++) {
      const attached = await context.request.post(
        `${UI}/api/environment/v1/workspaces/${encodeURIComponent(liveWorkspaceId)}/operations/terminal.attach`,
        {
          headers: await chat.writing(),
          data: { session: liveSessionId },
        },
      )
      const attText = await attached.text()
      if (attText.includes('XANADU_PTY_72')) {
        liveEchoVerified = true
        break
      }
      await new Promise((r) => setTimeout(r, 100))
    }
    assert.ok(liveEchoVerified, 'live Herdr PTY executed command after explicit handoff')
  }
  const termAck = await context.request.patch(
    UI +
      '/api/xanadu/v1/terminals/' +
      encodeURIComponent(presenceId) +
      '/signals/' +
      encodeURIComponent(signalId),
    {
      headers: await chat.writing({ 'If-Match': String(handoffBody.record.revision) }),
      data: { attention: { status: 'acknowledged', by: 'bound-by-server', atMs: 0 } },
    },
  )
  assert.equal(termAck.status(), 200)
  const ackBody = await termAck.json()
  assert.equal(ackBody.record.signals[0].attention.status, 'acknowledged')
  report.terminal = {
    presenceId,
    sessionId: ackBody.record.sessionId,
    ptyId: ackBody.record.ptyId,
    signalId,
    attention: ackBody.record.signals[0].attention.status,
    liveHerdrCore: ideHostEnabled ? coreVersion() : null,
    inputRefusedBeforeHandoff: ideHostEnabled,
    liveEchoAfterHandoff: liveEchoVerified,
  }
  save()
} catch (error) {
  report.failure = String(error.message).split('\n')[0]
  report.requestsThroughFailure = (await captured())
    .slice(firstRequest)
    .map((r) => r.body)
  await shot('failure').catch(() => {})
  save()
  check('Mounted Xanadu flow', false, report.failure)
} finally {
  await finish(session)
}
