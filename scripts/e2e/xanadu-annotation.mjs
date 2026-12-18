// Native annotation round trip. Uses the signed-in test session and saved graph IDs.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { request } from 'playwright-core'
import { DATA_DIR, STANDIN, UI } from './config.mjs'
import { open, READ, SHOTS } from './lib.mjs'
import { canonicalOf, DOCS } from './notes-port/kit.mjs'
import { turns } from './turns.mjs'

assert.equal(process.env.E2E_CONTEXT_STANDIN, '1')
const http = await request.newContext({
  storageState: join(DATA_DIR, 'browser-state.json'),
})
const file = join(DATA_DIR, 'shots', 'xanadu-annotation.json')
const read = (path) =>
  http.get(UI + path).then(async (r) => {
    assert.ok(r.ok(), r.status().toString())
    return r.json()
  })
const principal = await read('/api/chat/v1/bootstrap')
async function write(method, path, data, revision, key = randomUUID()) {
  return http.fetch(UI + path, {
    method,
    data,
    headers: {
      'X-CSRF-Token': principal.csrfToken,
      'Idempotency-Key': key,
      ...(revision !== undefined ? { 'If-Match': String(revision) } : {}),
    },
  })
}
const count = async () =>
  (await (await fetch(STANDIN + '/__requests')).json()).length
const before = await count()
try {
  if (process.argv.includes('--reopen')) {
    const evidence = JSON.parse(readFileSync(file))
    const saved = await read(
      '/api/xanadu/v1/annotations/' +
        encodeURIComponent(evidence.annotation.annotationId),
    )
    assert.deepEqual(saved, evidence.annotation)
    const doc = await read(
      '/api/documents/v2/documents/' +
        encodeURIComponent(evidence.document.documentId) +
        '?schema=' +
        DOCS,
    )
    assert.equal(
      doc.summary.revision.contentDigest,
      (evidence.revisedDocument ?? evidence.document).revision.contentDigest,
    )
    if (evidence.mountedNoteAnnotationId) {
      const mountedSaved = await read(
        '/api/xanadu/v1/annotations/' +
          encodeURIComponent(evidence.mountedNoteAnnotationId),
      )
      assert.equal(
        mountedSaved.bodies[0]?.text,
        'Eastern wall canopy note (verified).',
      )
    }
    const snap = await read(
      '/api/chat/v1/threads/' + encodeURIComponent(evidence.source.threadId),
    )
    const parent = snap.messages.find(
      (m) => m.messageId === evidence.source.messageId,
    )
    assert.ok(
      parent.parts.some((p) =>
        p.payload?.blocks?.some(
          (b) =>
            b.blockId === evidence.source.blockId &&
            b.revisionId === evidence.source.revisionId,
        ),
      ),
    )
    evidence.reopened = true
    writeFileSync(file, JSON.stringify(evidence, null, 2))
  } else {
    const campaign = JSON.parse(
      readFileSync(join(DATA_DIR, 'shots', 'xanadu-evidence.json')),
    )
    const source = campaign.sources[0]
    const existing = campaign.discussion ?? source.threadId
    const markdown = 'Courtyard field note. Trees shade the eastern wall.'
    const bytes = Buffer.from(await canonicalOf(markdown))
    const key = randomUUID()
    const result = await write(
      'POST',
      '/api/documents/v2/documents',
      {
        schema: DOCS,
        idempotencyKey: key,
        body: {
          title: 'Field note',
          documentKind: 'authored',
          markdownProjection: markdown,
          canonical: {
            placement: 'inline',
            bytesBase64: bytes.toString('base64'),
            size: bytes.length,
            digest:
              'sha256:' + createHash('sha256').update(bytes).digest('hex'),
          },
        },
      },
      undefined,
      key,
    )
    assert.equal(result.status(), 201, await result.text())
    const { document } = await result.json()
    const doc = {
      resource: {
        kind: 'graph-object',
        objectType: 'document',
        objectId: document.documentId,
      },
      revision: document.revision.position,
    }
    const block = {
      resource: {
        kind: 'message',
        threadId: source.threadId,
        messageId: source.messageId,
      },
      revision: source.revisionId,
      anchor: { kind: 'block', id: source.blockId },
    }
    const targets = [doc, block].map((location) => ({
      location,
      sourceState: { pinnedRevision: location.revision },
    }))
    const actor = { kind: 'human', principalId: principal.principalId }
    const body = {
      kind: 'reference',
      location: { resource: { kind: 'conversation', threadId: existing } },
    }
    const created = await write('POST', '/api/xanadu/v1/annotations', {
      author: actor,
      motivation: 'commenting',
      targets,
      bodies: [body],
      visibility: { kind: 'private', ownerPrincipal: principal.principalId },
    })
    assert.equal(created.status(), 201, await created.text())
    const first = await created.json()
    for (const location of [doc, block]) {
      const inbound = await write(
        'POST',
        '/api/xanadu/v1/annotations/inbound',
        { location },
      )
      assert.ok(
        (await inbound.json()).items.some(
          (a) => a.annotationId === first.record.annotationId,
        ),
      )
    }
    assert.equal(first.record.author.principalId, principal.principalId)
    assert.deepEqual(first.record.targets, targets)
    assert.deepEqual(first.record.bodies, [body])
    const path =
      '/api/xanadu/v1/annotations/' +
      encodeURIComponent(first.record.annotationId)
    const change = {
      annotationId: first.record.annotationId,
      expectedRevision: 1,
      actor,
      motivation: 'replying',
    }
    const stranger = await request.newContext()
    const unauthorized = await stranger.patch(UI + path, {
      data: change, headers:{'If-Match':'1','Idempotency-Key':randomUUID()},
    })
    await stranger.dispose()
    assert.ok([401,403].includes(unauthorized.status()))
    const amended = await write('PATCH', path, change, 1)
    assert.equal(amended.status(), 200, await amended.text())
    const conflict = await write('PATCH', path, change, 1)
    assert.equal(conflict.status(), 409)
    const retracted = await write(
      'POST',
      path + '/retract',
      { reason: 'Recorded in the field notes' },
      2,
    )
    assert.equal(retracted.status(), 200, await retracted.text())
    const last = await retracted.json()
    assert.equal(last.record.lifecycle.status, 'retracted')
    assert.equal(last.record.motivation, 'replying')

    // Exercise mounted Notes `Annotations` tool pane (`X09` second consumer on shared headless substrate)
    let mountedNoteAnnotationId = null
    let mixedDiscussion = null
    let revisedDoc = null
    const session = await open('/notes/' + encodeURIComponent(document.documentId))
    try {
      const { page } = session
      await page.locator('.note-page .ProseMirror').first().waitFor(READ)
      const annTab = page
        .getByRole('tab', { name: 'Annotations' })
        .or(page.getByRole('button', { name: 'Annotations' }))
        .first()
      await annTab.click()
      const notePane = page.locator('[data-slot="xanadu-note-annotations"]')
      await notePane.waitFor({ timeout: 20000 })
      await notePane
        .getByRole('textbox', { name: 'Annotate this document' })
        .fill('Eastern wall canopy note.')
      const createdInUi = page.waitForResponse(
        (r) =>
          r.url().endsWith('/xanadu/v1/annotations') &&
          r.request().method() === 'POST',
      )
      await notePane.locator('[data-slot="xanadu-post-note-annotation"]').click()
      const createdNoteAnn = await (await createdInUi).json()
      mountedNoteAnnotationId = createdNoteAnn.record.annotationId
      await notePane
        .getByText('Eastern wall canopy note.', { exact: true })
        .waitFor()
      await notePane.locator('[data-slot="xanadu-amend-note-annotation"]').first().click()
      const editArea = notePane.getByRole('textbox', {
        name: 'Edit document annotation',
      })
      await editArea.fill('Eastern wall canopy note (verified).')
      const amendedInUi = page.waitForResponse(
        (r) =>
          r.url().includes('/xanadu/v1/annotations/') &&
          r.request().method() === 'PATCH',
      )
      await notePane.getByRole('button', { name: 'Save', exact: true }).click()
      const amendedUiResp = await amendedInUi
      assert.equal(amendedUiResp.status(), 200, await amendedUiResp.text())
      await notePane
        .getByText('Eastern wall canopy note (verified).', { exact: true })
        .waitFor()
      const noteItemBorderLeft = await notePane
        .locator('[data-slot="xanadu-note-annotation-item"]')
        .first()
        .evaluate((el) => getComputedStyle(el).borderLeftWidth)
      assert.equal(noteItemBorderLeft, '0px', 'note annotation item must have no left-hand side rail')
      await page.screenshot({
        path: join(SHOTS, 'xanadu-notes-annotations.png'),
      })
      assert.equal(
        await count(),
        before,
        'Notes and cross-product annotations invoked no model',
      )

      // Start a mixed Document Engine v2 + Chat Block discussion pinned at the initial
      // document revision, then revise the document and verify historical revision context admission!
      const threadSnap = await read(
        '/api/chat/v1/threads/' + encodeURIComponent(existing),
      )
      const seededRes = await write(
        'POST',
        '/api/xanadu/v1/discussions/from-seeds',
        {
          projectId: threadSnap.thread.projectId,
          title: 'Mixed Document + Chat Synthesis',
          seeds: [
            { kind: 'resource', location: doc },
            {
              kind: 'chat_block',
              threadId: source.threadId,
              messageId: source.messageId,
              blockId: source.blockId,
              revisionId: source.revisionId,
            },
          ],
        },
      )
      assert.equal(seededRes.status(), 201, await seededRes.text())
      const seeded = (await seededRes.json()).record
      const revisedMarkdown =
        'Courtyard field note. REVISED_UNPINNED_NOTE_CANARY.'
      const revisedBytes = Buffer.from(await canonicalOf(revisedMarkdown))
      const revKey = randomUUID()
      const revRes = await write(
        'PUT',
        '/api/documents/v2/documents/' +
          encodeURIComponent(document.documentId),
        {
          schema: DOCS,
          idempotencyKey: revKey,
          documentId: document.documentId,
          expectedRevision: document.revision,
          body: {
            title: 'Field note',
            documentKind: 'authored',
            markdownProjection: revisedMarkdown,
            canonical: {
              placement: 'inline',
              bytesBase64: revisedBytes.toString('base64'),
              size: revisedBytes.length,
              digest:
                'sha256:' +
                createHash('sha256').update(revisedBytes).digest('hex'),
            },
          },
        },
        document.revision.position,
        revKey,
      )
      assert.ok(revRes.ok(), await revRes.text())
      revisedDoc = (await revRes.json()).document

      const chat = turns(session)
      await page.goto(UI + '/c/' + encodeURIComponent(seeded.thread.threadId))
      const box = page.getByRole('textbox', { name: 'Message input' }).first()
      await box.waitFor({ timeout: 30000 })
      await chat.send('Summarize the pinned field note and courtyard block.', {
        box,
      })
      await page
        .getByText(
          'Field note and courtyard block both admitted: eastern wall trees + courtyard shade.',
          { exact: true },
        )
        .first()
        .waitFor({ timeout: 45000 })
      const finishedRun = await chat.ended()
      const admission = await read(
        '/api/chat/v1/runs/' +
          encodeURIComponent(finishedRun.runId) +
          '/context-admission',
      )
      const xanaduEntries = admission.entries.filter((e) => e.xanadu)
      assert.equal(
        xanaduEntries.length,
        2,
        'both Document Engine v2 seed and chat block admitted',
      )
      mixedDiscussion = {
        threadId: seeded.thread.threadId,
        runId: finishedRun.runId,
        pinnedDocRevision: document.revision.position,
        latestDocRevision: revisedDoc.revision.position,
        admittedSources: xanaduEntries.map((e) => ({
          sourceId: e.sourceId,
          contentRef: e.contentRef,
        })),
      }
    } finally {
      await session.browser.close()
    }

    writeFileSync(
      file,
      JSON.stringify(
        {
          document,
          revisedDocument: revisedDoc,
          source,
          annotation: last.record,
          mountedNoteAnnotationId,
          mixedDiscussion,
          receipts: [
            first.receipt,
            (await amended.json()).receipt,
            last.receipt,
          ],
          staleWrite: conflict.status(),
          unauthorizedWrite: unauthorized.status(),
        },
        null,
        2,
      ),
    )
  }
  if (process.argv.includes('--reopen')) {
    assert.equal(await count(), before)
  }
  console.log(
    'PASS native document and chat annotation',
    process.argv.includes('--reopen')
      ? 'after reopening storage'
      : 'through revision and retraction',
  )
} finally {
  await http.dispose()
}
