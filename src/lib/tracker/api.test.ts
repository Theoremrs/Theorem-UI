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

  it('calls native /api/media/v1/generate and /api/media/v1/edit endpoints', async () => {
    const urls: string[] = []
    const client = createTrackerClient({
      fetchImpl: (async (input: RequestInfo | URL) => {
        urls.push(String(input))
        return new Response(
          JSON.stringify({
            asset: {
              assetId: 'asset:sha256:abc',
              digest: 'abc',
              mediaType: 'image/png',
              byteLength: 128,
              generationId: 'gen-1',
              modelId: 'openai/gpt-image-1',
              prompt: 'sunset harbor',
              contentUrl: '/api/media/v1/assets/asset%3Asha256%3Aabc',
            },
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        )
      }) as typeof fetch,
    })

    const res = await client.generateImage({
      modelId: 'openai/gpt-image-1',
      prompt: 'sunset harbor',
    })
    expect(res.asset.assetId).toBe('asset:sha256:abc')
    expect(urls).toEqual(['/api/media/v1/generate'])
  })

  it('calls native mixed artifact feedback and slot-edit endpoints', async () => {
    const urls: string[] = []
    const client = createTrackerClient({
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input)
        urls.push(url)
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
            asset: {
              assetId: 'asset:sha256:def',
              digest: 'def',
              mediaType: 'image/png',
              byteLength: 256,
              generationId: 'gen-2',
              modelId: 'google/gemini-2.5-flash-image',
              prompt: 'Add amber lantern',
              originAssetId: 'asset:sha256:abc',
              contentUrl: '/api/media/v1/assets/asset%3Asha256%3Adef',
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
    expect(edited.asset.originAssetId).toBe('asset:sha256:abc')
    expect(urls).toEqual([
      '/api/artifacts/v1/mixed/poster-1/feedback',
      '/api/artifacts/v1/mixed/poster-1/slots/hero/edit',
    ])
  })
})
