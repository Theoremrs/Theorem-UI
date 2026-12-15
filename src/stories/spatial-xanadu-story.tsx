// SOURCING: Probe harness for CDF 1.2 and SSX 1.0 executable probes.
// The CDF layout, typography, usable-region and material cases mount product
// components (`CdfTwoPaneLayout`, `CdfProfileScope`). The SSX coordinate case mounts the
// reference CAD studio (`./reference-cad-studio` over
// `@/lib/spatial-xanadu/reference-studio-store`), an in-memory fixture with no canvas,
// chat, draft, terminal or CAD owner behind it. Results from those cases describe the
// fixture model, not the product. Never computes expected values or verdicts.

import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { CdfProfileScope } from '@/components/ui/cdf-profile-scope'
import { CdfTwoPaneLayout } from '@/components/ui/cdf-two-pane'
import {
  SpatialViewport,
  getMountedSpatialRenderer,
} from './reference-cad-studio'
import {
  BUILTIN_CDF_PROFILES,
  resolveCdfProfile,
  resolveTypeRecipe,
} from '@/lib/cdf'
import {
  convertCoordinateBasis,
  createCadCanonicalObject,
  createDefaultSpatialCamera,
} from '@/lib/spatial-xanadu'
import { useSpatialWorkspaceStore } from '@/lib/spatial-xanadu/reference-studio-store'

/**
 * Interactive product story (`/story/spatial-xanadu-studio`):
 * Full-bleed orbitable 3D Spatial Surface + Frameless CAD + Pinned Xanadu Seeds +
 * Floating Bottom Composer with safe occlusion geometry.
 */
export function SpatialXanaduStudioStory() {
  const draft = useSpatialWorkspaceStore((s) => s.chatContinuity.unsentDraft)
  const setDraft = useSpatialWorkspaceStore(
    (s) => s.setChatDraftAndAttachments,
  )
  const [flowMode, setFlowMode] = useState<'spatial' | 'flow'>('spatial')

  return (
    <div
      data-story="spatial-xanadu-studio"
      className="relative flex h-dvh w-full flex-col overflow-clip bg-background text-ink"
    >
      {flowMode === 'spatial' ? (
        <div className="min-h-0 flex-1">
          <SpatialViewport
            viewId="view:studio-main"
            canvasId="canvas:studio-main"
            showInspector
          />
        </div>
      ) : (
        <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 overflow-auto px-6 pt-8 pb-36">
          <div className="flex items-center justify-between border-b border-separator pb-3">
            <h1 data-appearance-recipe="heading.medium">
              Part Studio Design Review (Conversation Flow)
            </h1>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setFlowMode('spatial')}
            >
              Open in Spatial Studio
            </Button>
          </div>
          <article
            data-appearance-recipe="prose"
            className="flex flex-col gap-3 rounded-xl border border-separator bg-raised p-4"
          >
            <p>
              The mounting flange (`input1`, 10 mm base width) feeds into the
              Boolean Merge (`merge1`) alongside the 7-turn helical spool
              (`input2`). Pinning this settled passage carries its exact
              revision into the 3D workspace without losing your draft below.
            </p>
            <div className="flex gap-2">
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  const store = useSpatialWorkspaceStore.getState()
                  const seed = store.captureSettledSeedFromChat({
                    objectId: 'cad:flange-input1',
                    excerpt:
                      'Settled flange tolerance passage (10 mm base, 1.5 mm bore + top chamfer).',
                    followPolicy: 'pinned',
                  })
                  store.transferSeedToCanvas({
                    seedId: seed.seedId,
                    canvasId: 'canvas:studio-main',
                    viewId: 'view:studio-main',
                  })
                  setFlowMode('spatial')
                }}
              >
                Pin passage into Spatial Studio
              </Button>
            </div>
          </article>
        </main>
      )}

      {/* Protected Floating Bottom Composer Overlay (SSX10-R19, CDF12-R29) */}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-30 flex justify-center px-4">
        <div
          data-appearance-part="composer"
          data-surface-role="composer"
          className="appearance-surface pointer-events-auto flex w-full max-w-2xl flex-col gap-2 rounded-[15px] border border-separator bg-composer/90 p-3 shadow-lg backdrop-blur-md"
        >
          <textarea
            aria-label="Message input"
            placeholder="Write a message or address a spatial seed…"
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.currentTarget.value)}
            data-appearance-recipe="composer.content"
            className="w-full resize-none bg-transparent text-ink outline-none placeholder:text-ink-muted"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  setFlowMode((m) => (m === 'spatial' ? 'flow' : 'spatial'))
                }
              >
                {flowMode === 'spatial' ? 'Return to Chat Flow' : 'Spatial 3D'}
              </Button>
            </div>
            <Button size="xs" aria-label="Send message">
              Send
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

// --- Mounted Product Probe Harness (`/story/cdf12-ssx10-harness`) ---

type HarnessMode =
  | 'idle'
  | 'layout'
  | 'typography'
  | 'usable_region'
  | 'material'
  | 'coordinates'

export function Cdf12Ssx10ProbeHarnessStory() {
  const [mode, setMode] = useState<HarnessMode>('idle')
  const [config, setConfig] = useState<Record<string, unknown>>({})

  // Expose real state setters to Playwright driver
  useEffect(() => {
    const api = {
      configure: (nextMode: HarnessMode, nextConfig: Record<string, unknown>) => {
        setMode(nextMode)
        setConfig(nextConfig)
      },
      spatialStore: useSpatialWorkspaceStore,
      getRenderer: getMountedSpatialRenderer,
      convertCoordinateBasis,
      createDefaultSpatialCamera,
      createCadCanonicalObject,
    }
    ;(window as unknown as Record<string, unknown>).__theoremProbeHarness = api
    return () => {
      delete (window as unknown as Record<string, unknown>).__theoremProbeHarness
    }
  }, [])

  return (
    <div
      data-story="cdf12-ssx10-harness"
      data-probe-mode={mode}
      className="min-h-dvh w-full bg-background text-ink"
    >
      {/* Each layout case is a fresh mount, so resize hysteresis from the previous case
          does not carry over. */}
      {mode === 'layout' && (
        <LayoutProbeMount key={JSON.stringify(config)} config={config} />
      )}
      {mode === 'typography' && <TypographyProbeMount config={config} />}
      {mode === 'usable_region' && <UsableRegionProbeMount config={config} />}
      {mode === 'material' && <MaterialProbeMount config={config} />}
      {mode === 'coordinates' && <CoordinatesProbeMount config={config} />}
      {mode === 'idle' && (
        <div className="p-6 text-sm text-ink-muted">
          CDF 1.2 & SSX 1.0 live probe harness ready.
        </div>
      )}
    </div>
  )
}

function LayoutProbeMount({ config }: { config: Record<string, unknown> }) {
  const width = Number(config.width ?? 1000)
  const density =
    config.density === 'compact' ? ('compact' as const) : ('comfortable' as const)
  const resolved = useMemo(
    () =>
      resolveCdfProfile({
        profileId: 'cdf12-fixture-v1',
        personalPreferences: { density },
        contentWidthCssPx: width,
      }),
    [density, width],
  )
  // Container has 16px inline padding + 2px border on each side (`box-sizing: content-box`)
  // so `content_width` is `width`, verifying container decoration is never double-subtracted!
  return (
    <div className="p-4">
      <div
        data-probe-layout-shell=""
        style={{
          boxSizing: 'content-box',
          width: `${width}px`,
          padding: '16px',
          border: '2px solid var(--line-separator)',
          overflowX: 'auto',
        }}
      >
        <CdfTwoPaneLayout
          profile={resolved}
          main={
            <div
              data-probe-sections=""
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--cdf-section-gap)',
              }}
            >
              <section
                data-probe-section="first"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--cdf-group-gap)',
                }}
              >
                <div
                  data-probe-group-item="a"
                  className="rounded border border-separator bg-raised p-3 text-sm"
                >
                  Primary conversation & specification flow
                </div>
                <div
                  data-probe-group-item="b"
                  className="rounded border border-separator bg-raised p-3 text-sm"
                >
                  Settled verification evidence block
                </div>
              </section>
              <section
                data-probe-section="second"
                className="rounded border border-separator bg-raised p-3 text-sm"
              >
                Secondary spatial reference section
              </section>
            </div>
          }
          inspector={
            <div className="rounded border border-separator bg-raised p-3 text-sm">
              Inspector panel ({density})
            </div>
          }
        />
      </div>
    </div>
  )
}

function TypographyProbeMount({ config }: { config: Record<string, unknown> }) {
  const role = (config.role as 'body' | 'title' | 'code') ?? 'body'
  const textScale = Number(config.text_scale ?? 1)
  const sample = String(
    config.sample ?? 'Hamburgefontsiv 012345\nAgjyp Éléphant—λ',
  )
  const resolved = useMemo(
    () =>
      resolveCdfProfile({
        profileId: 'cdf12-fixture-v1',
        personalPreferences: {
          scales: { content: textScale, ui: textScale, code: textScale },
        },
      }),
    [textScale],
  )
  const recipe =
    resolved.typeRecipes[role] ??
    BUILTIN_CDF_PROFILES['cdf12-fixture-v1'].values.typeRecipes!.body!
  const metrics = resolveTypeRecipe(recipe, { scales: resolved.scales })
  const lines = sample.split('\n')

  return (
    <CdfProfileScope resolved={resolved} className="p-8">
      <div
        data-probe-typography-specimen=""
        data-probe-role={role}
        style={{
          fontFamily:
            role === 'code'
              ? '"JetBrains Mono", monospace'
              : 'Inter, sans-serif',
          fontSize: `${metrics.fontSizeRem}rem`,
          fontWeight: metrics.weight,
          lineHeight: metrics.lineHeightRatio,
          letterSpacing: metrics.letterSpacingCss,
          fontSynthesis: 'none',
          fontKerning: 'normal',
          whiteSpace: 'pre-line',
          width: 'max-content',
        }}
      >
        {lines.map((line, i) => (
          <span key={i} data-probe-line={i}>
            {line}
            {i < lines.length - 1 ? '\n' : ''}
          </span>
        ))}
      </div>
    </CdfProfileScope>
  )
}

function UsableRegionProbeMount({
  config,
}: {
  config: Record<string, unknown>
}) {
  const insets = (config.safe_insets as [number, number, number, number]) ?? [
    24, 0, 32, 0,
  ]
  const composerHeight = Number(config.composer_height ?? 100)
  const [top, right, bottom, left] = insets

  return (
    <div
      data-probe-usable-root=""
      style={{
        boxSizing: 'border-box',
        width: '100%',
        height: '100dvh',
        paddingTop: `${top}px`,
        paddingRight: `${right}px`,
        paddingBottom: `${bottom}px`,
        paddingLeft: `${left}px`,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: '8px',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          flex: '1 1 0%',
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
          overflow: 'auto',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            data-essential-id="view-options"
            className="min-h-6 rounded border border-control bg-raised px-2 py-1 text-xs text-ink focus-visible:outline-2 focus-visible:outline-focus"
          >
            View options
          </button>
        </div>
        <div
          data-essential-id="main-output"
          className="min-h-0 flex-1 overflow-auto rounded border border-separator bg-raised p-2 text-xs text-ink"
        >
          Settled conversation & spatial output clear of bottom composer.
        </div>
      </div>

      <div
        data-probe-composer=""
        data-appearance-part="composer"
        style={{
          boxSizing: 'border-box',
          height: `${composerHeight}px`,
          minHeight: `${composerHeight}px`,
          flexShrink: 0,
        }}
        className="flex flex-col justify-between rounded-xl border border-control bg-composer p-2"
      >
        <textarea
          aria-label="Composer message input"
          data-essential-id="composer-input"
          rows={1}
          defaultValue="Reflow check draft"
          className="w-full resize-none rounded bg-transparent px-1 text-xs text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus"
        />
        <div className="flex justify-end">
          <button
            type="button"
            data-essential-id="send-control"
            className="min-h-6 rounded bg-primary px-3 py-1 text-xs font-medium text-primary-foreground focus-visible:outline-2 focus-visible:outline-focus"
          >
            Send
          </button>
        </div>
      </div>
    </div>
  )
}

function MaterialProbeMount({ config }: { config: Record<string, unknown> }) {
  const theme = config.theme === 'dark' ? 'dark' : 'light'
  const material = config.material === 'glass' ? 'glass' : 'opaque'
  const backdrop = (config.backdrop as [number, number, number]) ?? [0, 0, 0]
  const edgeSpan = Number(config.edge_span_css_px ?? 160)

  const profileColors: {
    surface: [number, number, number]
    body: [number, number, number]
  } =
    theme === 'dark'
      ? { surface: [0.06, 0.06, 0.06], body: [0.96, 0.96, 0.96] }
      : { surface: [1, 1, 1], body: [0.05, 0.05, 0.05] }
  const alpha = material === 'glass' ? 0.88 : 1
  const to255 = (c: number) => Math.round(c * 255)
  const bgCss = `rgb(${to255(backdrop[0])}, ${to255(backdrop[1])}, ${to255(backdrop[2])})`
  const surfRgb = `${to255(profileColors.surface[0])}, ${to255(profileColors.surface[1])}, ${to255(profileColors.surface[2])}`
  const bodyCss = `rgb(${to255(profileColors.body[0])}, ${to255(profileColors.body[1])}, ${to255(profileColors.body[2])})`
  const focusCss = theme === 'dark' ? 'rgb(126, 189, 247)' : 'rgb(0, 72, 160)'

  return (
    <div
      data-probe-material-root=""
      style={{
        position: 'relative',
        width: '900px',
        height: '520px',
        background: bgCss,
        overflow: 'hidden',
      }}
    >
      {/* Top uniform backdrop band (y: 0..260) for exact composited surface, body, and focus contrast sampling */}
      <div
        data-probe-uniform-pane=""
        style={{
          position: 'absolute',
          left: '40px',
          top: '30px',
          width: '440px',
          height: '200px',
          backgroundColor: `rgba(${surfRgb}, ${alpha})`,
          backdropFilter: material === 'glass' ? 'blur(14px)' : 'none',
          WebkitBackdropFilter: material === 'glass' ? 'blur(14px)' : 'none',
          padding: '20px',
          boxSizing: 'border-box',
        }}
      >
        <p
          data-probe-body-component=""
          style={{
            color: bodyCss,
            fontSize: '16px',
            fontWeight: 500,
            margin: 0,
          }}
        >
          Theorem semantic body text consumer
        </p>
        {/* Full-coverage swatch using the exact same effective body role color so AA doesn't bias pixel sample */}
        <div
          data-probe-body-swatch=""
          style={{
            marginTop: '16px',
            width: '48px',
            height: '48px',
            backgroundColor: bodyCss,
          }}
        />
        <div
          data-probe-focus-swatch=""
          style={{
            position: 'absolute',
            left: '120px',
            top: '62px',
            width: '48px',
            height: '48px',
            backgroundColor: focusCss,
          }}
        />
      </div>

      {/* Bottom calibrated sharp black-to-white step edge (y: 260..500, step at x = 400) under real material */}
      <div
        style={{
          position: 'absolute',
          left: '0px',
          top: '260px',
          width: '400px',
          height: '240px',
          backgroundColor: 'rgb(0, 0, 0)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: '400px',
          top: '260px',
          width: '500px',
          height: '240px',
          backgroundColor: 'rgb(255, 255, 255)',
        }}
      />
      <div
        data-probe-edge-glass=""
        data-edge-center-x="400"
        data-edge-span={edgeSpan}
        style={{
          position: 'absolute',
          left: '160px',
          top: '290px',
          width: '480px',
          height: '180px',
          backgroundColor: `rgba(${surfRgb}, ${alpha})`,
          backdropFilter: material === 'glass' ? 'blur(14px)' : 'none',
          WebkitBackdropFilter: material === 'glass' ? 'blur(14px)' : 'none',
        }}
      />
    </div>
  )
}

function CoordinatesProbeMount({ config }: { config: Record<string, unknown> }) {
  const viewportCss = (config.viewport_css as [
    number,
    number,
    number,
    number,
  ]) ?? [48, 32, 800, 600]
  const dpr = Number(config.dpr ?? 1)
  const [ox, oy, w, h] = viewportCss

  return (
    <div style={{ position: 'relative', width: '100vw', height: '100vh' }}>
      <div
        data-probe-coord-viewport=""
        style={{
          position: 'fixed',
          left: `${ox}px`,
          top: `${oy}px`,
          width: `${w}px`,
          height: `${h}px`,
        }}
      >
        <SpatialViewport
          viewId="view:coord-probe"
          canvasId="canvas:coord-probe"
          explicitDpr={dpr}
          showInspector={false}
          showHeader={false}
        />
      </div>
    </div>
  )
}
