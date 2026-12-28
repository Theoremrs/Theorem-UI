import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { SharedMetricView, TrackerSurface, type TrackerAssessmentSummary } from './tracker-surface'

const baseAssessment: TrackerAssessmentSummary = {
  featureId: 'feat:canvas-1',
  title: 'Programmable Canvas Tracker',
  activeSpecRevision: 'spec-rev-1',
  activeRubricRevision: 1,
  candidateRevision: 'sha-cand-1',
  conformancePercent: 100,
  conformanceStatus: 'passed',
  conformanceAssessor: 'verifier:independent-eval',
  acceptancePercent: 55,
  acceptanceStatus: 'failed',
  acceptanceAssessor: 'user:Travis-Gilbert',
  featureComplete: false,
  nextRoute: 'design_or_spec_revision',
  pendingClaims: [],
  externalObservations: [
    {
      observationId: 'obs-1',
      provider: 'github',
      repository: 'Theoremrs/Theorem',
      eventKind: 'pull_request.merged',
      commitSha: 'sha-cand-1',
      reviewRequested: true,
    },
  ],
}

describe('TrackerSurface and SharedMetricView (W-09..W-13, AC-25, AC-28, AC-31)', () => {
  test('implementer sees read-only official native <progress> bars, claim form, and conformance-without-acceptance notice', () => {
    const html = renderToStaticMarkup(
      <TrackerSurface
        installationId="inst-a"
        callerRole="implementer"
        callerPrincipal="agent:codex-impl"
        assessment={baseAssessment}
        onSubmitClaim={() => {}}
        onPublishAssessment={() => {}}
      />,
    )

    expect(html).toContain('<progress value="100" max="100"')
    expect(html).toContain('<progress value="55" max="100"')
    expect(html).toContain('data-slot="conformance-without-acceptance-notice"')
    expect(html).toContain('design_or_spec_revision')
    expect(html).toContain('Submit implementer completion claim')
    // Implementers must never be offered official assessment publish controls.
    expect(html).not.toContain('Publish official conformance')
    expect(html).not.toContain('Publish feature acceptance')
  })

  test('authorized human assessor sees Feature Acceptance publication control', () => {
    const html = renderToStaticMarkup(
      <TrackerSurface
        installationId="inst-b"
        callerRole="acceptance_assessor"
        callerPrincipal="user:Travis-Gilbert"
        assessment={baseAssessment}
        onPublishAssessment={() => {}}
      />,
    )
    expect(html).toContain('Publish feature acceptance')
    expect(html).not.toContain('Publish official conformance')
  })

  test('same canonical metric renders across page, canvas, and thread with live vs pinned distinction', () => {
    const liveHtml = renderToStaticMarkup(
      <SharedMetricView
        surface="canvas"
        presentation="ring"
        metric={{
          metricId: 'metric:words',
          title: 'Essay words',
          value: 60,
          unit: 'percent',
          sourceMode: 'calculated',
          protected: false,
          inputTarget: 'doc:essay',
        }}
      />,
    )
    const pinnedHtml = renderToStaticMarkup(
      <SharedMetricView
        surface="thread"
        presentation="number"
        metric={{
          metricId: 'metric:words',
          title: 'Essay words',
          value: 45,
          unit: 'percent',
          sourceMode: 'calculated',
          protected: false,
          pinnedRevision: 'rev-4',
        }}
      />,
    )
    expect(liveHtml).toContain('data-pinned="false"')
    expect(liveHtml).toContain('data-presentation="ring"')
    expect(pinnedHtml).toContain('data-pinned="true"')
    expect(pinnedHtml).toContain('pinned rev-4')
  })
})
