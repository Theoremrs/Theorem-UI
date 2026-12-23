import { describe, expect, it } from 'bun:test'
import { createTrackerClient, TrackerApiError } from './api'

describe('native tracker & media HTTP client', () => {
  it('calls typed /api/tracker/v1 routes and surfaces protected write 403 errors', async () => {
    const calls: Array<{ url: string; method: string }> = []
    const client = createTrackerClient({
      csrfToken: 'csrf-1',
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        calls.push({ url, method: init?.method ?? 'GET' })
        if (url.includes('/assessments')) {
          return new Response(
            JSON.stringify({
              code: 'protected_assessment_write_denied',
              detail: 'Implementer cannot write official assessments',
            }),
            { status: 403, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response(
          JSON.stringify({
            attempt: {
              attemptId: 'att-1',
              assignmentId: 'assign-1',
              featureId: 'feat-1',
              runId: 'run-1',
              continuationId: 'cont-1',
              actorId: 'agent:impl',
              candidateRevision: 'sha-1',
              settledEffectIds: ['eff-1'],
              activationCount: 2,
              status: 'running',
              createdAtMs: 1000,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }) as typeof fetch,
    })

    let caught: unknown
    try {
      await client.publishAssessment('feat-1', 'proj-1', {
        assessmentId: 'a-1',
        featureId: 'feat-1',
        kind: 'specification_conformance',
        status: 'passed',
        percent: 100,
        specId: 'spec-1',
        specRevision: 'rev-1',
        rubricId: 'rubric-1',
        rubricRevision: 1,
        candidateRevision: 'sha-1',
        environment: 'local',
        scope: 'unit',
        assessorPrincipal: 'agent:impl',
        rationale: 'self-awarded',
        evidenceRefs: [],
        recordedAtMs: 1000,
      })
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(TrackerApiError)
    expect((caught as TrackerApiError).isProtectedWriteDenied).toBe(true)

    const resumed = await client.resumeAttempt('att-1', ['eff-1'])
    expect(resumed.attempt.activationCount).toBe(2)
    expect(calls[0]?.url).toBe('/api/tracker/v1/features/feat-1/assessments')
    expect(calls[1]?.url).toBe('/api/tracker/v1/attempts/att-1/resume')
    expect(calls.every((c) => !c.url.includes('/mcp'))).toBe(true)
  })

  it('returns a saved run for image generation and editing before any asset exists', async () => {
    const paths: string[] = []
    const client = createTrackerClient({
      fetchImpl: (async (input: RequestInfo | URL) => {
        paths.push(String(input))
        return Response.json({ type: 'program_run', partId: 'part-1', programId: 'program-1',
          nodeId: 'node-1', state: 'awaiting_approval', proposalId: 'proposal-1',
        }, { status: 202 })
      }) as typeof fetch,
    })
    const payload = { modelId: 'openai/gpt-image-1', prompt: 'sunset harbor' }
    const asked = await client.generateImage(payload)
    expect(asked.state).toBe('awaiting_approval')
    expect(asked.proposalId).toBe('proposal-1')
    expect(asked.runId).toBeNull()
    const edit = await client.editImage({ ...payload, sourceAssetId: 'asset:1' })
    expect(edit.nodeId).toBe('node-1')
    expect(paths).toEqual(['/api/media/v1/generate', '/api/media/v1/edit'])
  })

  it('refuses an incomplete graph response without retrying', async () => {
    let calls = 0
    const client = createTrackerClient({
      fetchImpl: (async (_input: RequestInfo | URL) => {
        calls += 1
        return Response.json({ type: 'program_run', state: 'started' }, { status: 202 })
      }) as typeof fetch,
    })
    await expect(client.generateImage({ modelId: 'm', prompt: 'p' })).rejects.toThrow('program run')
    expect(calls).toBe(1)
  })

  it('calls native mixed artifact feedback and slot-edit endpoints', async () => {
    const urls: string[] = []
    const client = createTrackerClient({
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input)
        urls.push(url)
        if (url.endsWith('/edit')) {
          return Response.json({ type: 'program_run', partId: 'edit-1', programId: 'pg',
            nodeId: 'g', state: 'started', runId: 'run-1' }, { status: 202 })
        }
        return new Response(
          JSON.stringify({
            artifact: {
              artifactId: 'poster-1',
              tenantId: 't1',
              title: 'Poster',
              proceduralSource: '(scene)',
              parameters: {},
              mediaSlots: {},
              revision: 2,
              feedback: [],
            },
            feedback: {
              feedbackId: 'fb:1',
              artifactRevision: 1,
              slotId: 'hero',
              source: 'human_review',
              status: 'open',
              summary: 'Add amber lantern',
              issues: ['missing lantern'],
              authorPrincipal: 'user:Travis-Gilbert',
              createdAtMs: 1,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }) as typeof fetch,
    })

    const fb = await client.recordArtifactFeedback('poster-1', {
      summary: 'Add amber lantern',
      slotId: 'hero',
      issues: ['missing lantern'],
    })
    expect(fb.feedback.feedbackId).toBe('fb:1')

    const edited = await client.editArtifactMediaSlot('poster-1', 'hero', {
      modelId: 'google/gemini-2.5-flash-image',
      prompt: 'Add amber lantern',
      addressedFeedbackIds: ['fb:1'],
    })
    expect(edited.runId).toBe('run-1')
    expect(urls).toEqual([
      '/api/artifacts/v1/mixed/poster-1/feedback',
      '/api/artifacts/v1/mixed/poster-1/slots/hero/edit',
    ])
  })
})
