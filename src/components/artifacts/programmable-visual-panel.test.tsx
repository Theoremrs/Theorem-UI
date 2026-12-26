import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render } from '../../../test/blocks/render'
import { ProgrammableVisualPanel } from './programmable-visual-panel'

afterEach(async () => {
  await cleanup()
})

function setInputValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('ProgrammableVisualPanel mounted contracts (PV-A11..PV-A61)', () => {
  test('PV-A11 & PV-A58: Xanadu direct-manipulation stages candidate without mutating accepted revision until committed, with zero paid provider calls', async () => {
    const committedUpdates: Array<{ key: string; value: string | number }> = []
    let providerCalls = 0
    const origFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/api/media/v1/generate') || url.includes('/api/media/v1/edit')) {
        providerCalls += 1
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }) as typeof fetch

    try {
      const view = await render(
        <ProgrammableVisualPanel
          artifactId="art-xanadu"
          revision={4}
          title="Kyoto Shoji Motif"
          proceduralSource='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><circle cx="60" cy="60" r="24" fill="#B8332A"/></svg>'
          parameters={{ cols: 4, spacingPx: 18 }}
          mediaSlots={[]}
          onCommitParameter={(key, value) => {
            committedUpdates.push({ key, value })
          }}
          onCommitProceduralSource={() => {}}
        />,
      )

      // Accepted revision badge is 4 and no candidate staged initially
      expect(view.container.querySelector('[data-accepted-revision="4"]')).not.toBeNull()
      expect(committedUpdates.length).toBe(0)

      // Drag/adjust direct-manipulation handle for `cols` -> 6 in Xanadu candidate mode
      const colsSlider = view.container.querySelector(
        'input[data-xanadu-param="cols"]',
      ) as HTMLInputElement
      expect(colsSlider).not.toBeNull()
      await act(async () => {
        setInputValue(colsSlider, '6')
      })

      // Candidate preview updates immediately while accepted revision remains untouched!
      expect(committedUpdates.length).toBe(0)
      expect(
        view.container.querySelector('[data-xanadu-candidate-state="staged"]'),
      ).not.toBeNull()

      // Commit candidate -> invokes the shared parameter mutation owner once with zero paid provider calls
      const commitBtn = view.container.querySelector(
        'button[data-action="commit-xanadu-candidate"]',
      ) as HTMLButtonElement
      expect(commitBtn).not.toBeNull()
      await act(async () => {
        commitBtn.click()
      })
      expect(committedUpdates).toEqual([{ key: 'cols', value: 6 }])
      expect(providerCalls).toBe(0)
    } finally {
      globalThis.fetch = origFetch
    }
  })

  test('PV-A12: Honest renderer degradation on unavailable engine retains source and last good preview', async () => {
    const unavailableView = await render(
      <ProgrammableVisualPanel
        artifactId="art-degraded"
        revision={2}
        title="Inverse Material Scene"
        proceduralSource="(mitsuba-scene :albedo 0.75)"
        parameters={{ engine: 'mitsuba3', lastGoodPreviewSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#eee"/></svg>' }}
        mediaSlots={[]}
        onCommitParameter={() => {}}
        onCommitProceduralSource={() => {}}
      />,
    )
    const badge = unavailableView.container.querySelector('[data-renderer-status]')
    expect(badge?.getAttribute('data-renderer-status')).toBe('unavailable')
    expect(unavailableView.container.textContent).toContain('mitsuba3')
    expect(
      unavailableView.container.querySelector('[data-retained-last-good-preview="true"]'),
    ).not.toBeNull()
  })

  test('PV-A44: Structural editability oracle rejects raster-in-SVG fake', async () => {
    const fakeSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><image href="data:image/png;base64,iVBORw0KGgo=" width="128" height="128"/></svg>'
    const fakeView = await render(
      <ProgrammableVisualPanel
        artifactId="art-fake-svg"
        revision={1}
        title="Raster Fake"
        proceduralSource={fakeSvg}
        parameters={{}}
        mediaSlots={[]}
        onCommitParameter={() => {}}
        onCommitProceduralSource={() => {}}
      />,
    )
    expect(
      fakeView.container
        .querySelector('[data-structural-oracle]')
        ?.getAttribute('data-structural-oracle'),
    ).toBe('failed_embeds_raster')
  })

  test('PV-A29: Datashader interactive viewport fences out-of-order stale responses and exposes exact bin count/weight without individual point selection claims', async () => {
    let resolveSeq1!: (res: Response) => void
    let resolveSeq2!: (res: Response) => void
    const origFetch = globalThis.fetch
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.endsWith('/api/artifacts/v1/visual/datashader/viewport')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { viewportSeq: number }
        if (body.viewportSeq === 1) {
          return new Promise<Response>((resolve) => {
            resolveSeq1 = resolve
          })
        }
        return new Promise<Response>((resolve) => {
          resolveSeq2 = resolve
        })
      }
      return Promise.resolve(new Response('{}', { status: 200 }))
    }) as typeof fetch

    try {
      const view = await render(
        <ProgrammableVisualPanel
          artifactId="art-datashader"
          revision={1}
          title="Kyoto Sensor Density"
          proceduralSource="(datashader-grid)"
          parameters={{ engine: 'datashader' }}
          mediaSlots={[]}
          onCommitParameter={() => {}}
          onCommitProceduralSource={() => {}}
        />,
      )

      const dsTab = view.container.querySelector(
        'button[data-visual-tab="data"]',
      ) as HTMLButtonElement
      await act(async () => {
        dsTab.click()
      })

      const zoomBtn = view.container.querySelector(
        'button[data-action="datashader-zoom-in"]',
      ) as HTMLButtonElement
      // Issue seq 1 then seq 2 before seq 1 resolves
      await act(async () => {
        zoomBtn.click()
      })
      await act(async () => {
        zoomBtn.click()
      })

      // Resolve newer seq 2 FIRST
      await act(async () => {
        resolveSeq2(
          new Response(
            JSON.stringify({
              viewportSeq: 2,
              bounds: [0.25, 0.75, 0.25, 0.75],
              totalCount: 420,
              maxBinWeight: 38.5,
              bins: [{ gx: 0, gy: 0, count: 120, weight: 38.5 }],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        )
      })
      expect(
        view.container
          .querySelector('[data-accepted-viewport-seq]')
          ?.getAttribute('data-accepted-viewport-seq'),
      ).toBe('2')

      // Now deliver old slow seq 1 AFTER seq 2 -> must be fenced/ignored!
      await act(async () => {
        resolveSeq1(
          new Response(
            JSON.stringify({
              viewportSeq: 1,
              bounds: [0.1, 0.9, 0.1, 0.9],
              totalCount: 9999,
              maxBinWeight: 999.0,
              bins: [{ gx: 0, gy: 0, count: 9999, weight: 999.0 }],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        )
      })
      expect(
        view.container
          .querySelector('[data-accepted-viewport-seq]')
          ?.getAttribute('data-accepted-viewport-seq'),
      ).toBe('2')
      expect(
        view.container
          .querySelector('[data-fenced-stale-viewports]')
          ?.getAttribute('data-fenced-stale-viewports'),
      ).toBe('1')
      expect(view.container.textContent).toContain('38.5')
      expect(view.container.textContent).toContain('Aggregate bin inspection only')
    } finally {
      globalThis.fetch = origFetch
    }
  })

  test('PV-A42 & PV-A61: Region correspondence keeps original raster immutable and ordinary editing refuses experiment enrollment when evolution is off', async () => {
    const committedParams: Record<string, string | number> = {}
    const view = await render(
      <ProgrammableVisualPanel
        artifactId="art-kyoto-region"
        revision={3}
        title="Kyoto Shoji Study"
        proceduralSource='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><g data-region-id="shoji-lattice"><rect x="16" y="16" width="96" height="96" fill="none" stroke="#5B3A25"/></g></svg>'
        parameters={{ motifCols: 4, motifSpacing: 16 }}
        mediaSlots={[
          {
            slotId: 'hero',
            label: 'Hero',
            assetId: 'asset:sha256:immutable-kyoto-orig',
            contentUrl: '/api/media/v1/assets/asset:sha256:immutable-kyoto-orig',
            mediaType: 'image/png',
            prompt: 'Kyoto evening pavilion',
            modelId: 'google/gemini-2.5-flash-image',
            generationId: 'gen-orig',
          },
        ]}
        onCommitParameter={(k, v) => {
          committedParams[k] = v
        }}
        onCommitProceduralSource={() => {}}
      />,
    )

    const regionTab = view.container.querySelector(
      'button[data-visual-tab="region"]',
    ) as HTMLButtonElement
    await act(async () => {
      regionTab.click()
    })

    const selectShojiBtn = view.container.querySelector(
      'button[data-action="select-shoji-region"]',
    ) as HTMLButtonElement
    await act(async () => {
      selectShojiBtn.click()
    })

    expect(
      view.container
        .querySelector('[data-immutable-source-asset]')
        ?.getAttribute('data-immutable-source-asset'),
    ).toBe('asset:sha256:immutable-kyoto-orig')
    expect(view.container.textContent).toContain('inferred')

    // PV-A61: With evolution off by default, attempting to enroll ordinary feedback into an experiment refuses without incrementing generation
    const enrollBtn = view.container.querySelector(
      'button[data-action="attempt-experiment-enroll"]',
    ) as HTMLButtonElement
    await act(async () => {
      enrollBtn.click()
    })
    expect(
      view.container
        .querySelector('[data-evolution-enrollment-status]')
        ?.getAttribute('data-evolution-enrollment-status'),
    ).toBe('refused_evolution_disabled')
  })

  test('PV-A65 & PV-A66: User adoption/idempotent repeat/restore leaves artwork revision intact, exports share-safe package, and foreground works with optional adviser off', async () => {
    let ordinal = 1
    let activeDigest = 'sha256:incumbent-v1'
    const origFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.endsWith('/api/artifacts/v1/visual/generations/adopt')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { qualified: boolean; candidateId: string }
        if (!body.qualified) {
          return new Response(
            JSON.stringify({ code: 'unqualified_candidate_refused', message: 'Candidate lacks qualified evaluation receipt' }),
            { status: 422, headers: { 'content-type': 'application/json' } },
          )
        }
        // Idempotent repeat does not increment ordinal twice!
        if (activeDigest !== 'sha256:visual-method-v2') {
          ordinal += 1
          activeDigest = 'sha256:visual-method-v2'
        }
        return new Response(
          JSON.stringify({ ordinal, activeDigest, idempotentReplay: ordinal === 2 && body.candidateId === 'repeat' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.endsWith('/api/artifacts/v1/visual/generations/restore')) {
        ordinal += 1
        activeDigest = 'sha256:incumbent-v1'
        return new Response(
          JSON.stringify({ ordinal, activeDigest, restoredFromOrdinal: 1 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.endsWith('/api/artifacts/v1/visual/generations/export-share-safe')) {
        return new Response(
          JSON.stringify({
            packageId: 'pkg.visual.shoji.v1',
            license: 'Apache-2.0',
            privateEvidenceStripped: true,
            containsPrivateMediaBytes: false,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 200 })
    }) as typeof fetch

    try {
      const view = await render(
        <ProgrammableVisualPanel
          artifactId="art-hg-witness"
          revision={5}
          title="Kyoto Shoji Artwork"
          proceduralSource='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect x="10" y="10" width="100" height="100" fill="#F8F2E4"/></svg>'
          parameters={{ cols: 4 }}
          mediaSlots={[]}
          evolutionEnabled={true}
          onCommitParameter={() => {}}
          onCommitProceduralSource={() => {}}
        />,
      )

      const regionTab = view.container.querySelector(
        'button[data-visual-tab="region"]',
      ) as HTMLButtonElement
      await act(async () => {
        regionTab.click()
      })

      // 1. Optional Huginn cognition adviser is OFF by default and can be toggled without blocking foreground work
      expect(
        view.container
          .querySelector('[data-cognition-adviser-enabled]')
          ?.getAttribute('data-cognition-adviser-enabled'),
      ).toBe('false')

      // 2. Unqualified candidate adoption is explicitly refused
      const unqualBtn = view.container.querySelector(
        'button[data-action="hg-attempt-unqualified"]',
      ) as HTMLButtonElement
      expect(unqualBtn).not.toBeNull()
      await act(async () => {
        unqualBtn.click()
      })
      expect(
        view.container
          .querySelector('[data-hg-last-refusal]')
          ?.getAttribute('data-hg-last-refusal'),
      ).toContain('Candidate lacks qualified evaluation receipt')

      // 3. Adopt qualified visual method -> ordinal 2; repeat same adoption -> stays ordinal 2; restore -> ordinal 3, artwork rev stays 5!
      const adoptBtn = view.container.querySelector(
        'button[data-action="hg-adopt-qualified"]',
      ) as HTMLButtonElement
      await act(async () => {
        adoptBtn.click()
      })
      expect(
        view.container.querySelector('[data-hg-ordinal]')?.getAttribute('data-hg-ordinal'),
      ).toBe('2')

      await act(async () => {
        adoptBtn.click()
      })
      expect(
        view.container.querySelector('[data-hg-ordinal]')?.getAttribute('data-hg-ordinal'),
      ).toBe('2')

      const restoreBtn = view.container.querySelector(
        'button[data-action="hg-restore-prior"]',
      ) as HTMLButtonElement
      await act(async () => {
        restoreBtn.click()
      })
      expect(
        view.container.querySelector('[data-hg-ordinal]')?.getAttribute('data-hg-ordinal'),
      ).toBe('3')
      expect(view.container.querySelector('[data-accepted-revision="5"]')).not.toBeNull()

      // 4. Share-safe export strips private media evidence
      const exportBtn = view.container.querySelector(
        'button[data-action="hg-export-share-safe"]',
      ) as HTMLButtonElement
      await act(async () => {
        exportBtn.click()
      })
      expect(
        view.container
          .querySelector('[data-hg-share-safe-package]')
          ?.getAttribute('data-hg-share-safe-package'),
      ).toBe('pkg.visual.shoji.v1')
    } finally {
      globalThis.fetch = origFetch
    }
  })
})
