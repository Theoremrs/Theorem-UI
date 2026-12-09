// Mounted Spatial Conditioning & Pass Inspector surface inside MixedArtifactSurface
// (`SPEC-THEOREM-HUMAN-FIGURE-AND-SPATIAL-CONDITIONING-1.0` §4–§7, HC-13, HC-15, HC-16).
//
// Follows Modern Web Guidance patterns:
// - Tabs: single-row scrollable `role="tablist"`, `<button type="button" role="tab">`,
//   shape underline driven by `aria-selected="true"`, no `aria-controls`, `role="tabpanel"`
//   with `aria-labelledby` & `hidden` (styling on inner wrapper), roving arrow-key navigation.
// - Size-aware layout: `@container` stacked default -> side-by-side in wide panels.
// - Accessible form errors: explicit `aria-invalid` after interaction/submit, `aria-describedby`
//   only while invalid, single polite `aria-live="polite"` status region.
// - Theorem DESIGN.md: crisp 1px borders, zero left-hand highlight/accent border rails.
import { useId, useMemo, useRef, useState } from 'react'
import {
  createTrackerClient,
  type ConditioningModeWire,
  type ConditioningReceiptWire,
  type PortraitParticipantReviewWire,
  type ReconciledImageCapabilityWire,
  type SpatialPassKindWire,
  type SpatialRenderBundleWire,
  type SpatialSceneWire,
} from '@/lib/tracker/api'
import { describeError } from '@/lib/theorem/client'
import type { DurableMediaSlot } from './mixed-artifact-surface'

const PASS_LABELS: Record<SpatialPassKindWire, string> = {
  shaded_scene: 'Shaded',
  depth: 'Depth',
  normal: 'Normal',
  silhouette: 'Silhouette',
  edges: 'Edges',
  object_region: 'Region',
  pose_landmarks: 'Pose',
}

const DEFAULT_SCENE_PRESETS: Array<{
  sceneId: string
  title: string
  authoritativeKind: 'cad_architecture' | 'fictional_articulated_rig'
  editableParameters: Record<string, unknown>
}> = [
  {
    sceneId: 'fictional-rig-studio',
    title: 'Fictional Clothed Articulated Rig',
    authoritativeKind: 'fictional_articulated_rig',
    editableParameters: {
      rig: {
        preset: 'standing_neutral',
        rootYawDeg: 12,
        headYawDeg: -6,
        leftElbowBendDeg: 28,
        rightElbowBendDeg: 24,
      },
      architecture: {
        seatHeightM: 0.46,
      },
    },
  },
  {
    sceneId: 'cad-studio-chair',
    title: 'CADrs Studio Chair + Window',
    authoritativeKind: 'cad_architecture',
    editableParameters: {
      architecture: {
        seatHeightM: 0.46,
        backrestHeightM: 0.46,
        windowWidthM: 1.2,
      },
    },
  },
]

const FORBIDDEN_REVIEW_TERMS = [
  'biometric_score',
  'face_recognition_embedding',
  'inferred_weight',
  'inferred_bmi',
  'hidden_anatomy',
  'under_clothing',
]

type ModeChoice = 'deterministic' | 'reference_only' | 'dedicated_structural' | 'combined'

function buildModeWire(choice: ModeChoice): ConditioningModeWire {
  switch (choice) {
    case 'deterministic':
      return { mode: 'deterministic' }
    case 'reference_only':
      return { mode: 'reference_only' }
    case 'dedicated_structural':
      return { mode: 'dedicated_structural', required_channels: ['depth', 'pose_landmarks'] }
    case 'combined':
      return { mode: 'combined', required_channels: ['depth'] }
  }
}

function formatModeLabel(mode?: ConditioningModeWire | null): string {
  if (!mode) return 'none'
  switch (mode.mode) {
    case 'deterministic':
      return 'deterministic'
    case 'reference_only':
      return 'reference_only'
    case 'dedicated_structural':
      return `dedicated_structural (${mode.required_channels.join(', ')})`
    case 'combined':
      return `combined (${mode.required_channels.join(', ')})`
  }
}

export type SpatialConditioningPanelProps = {
  artifactId: string
  mediaSlots: DurableMediaSlot[]
  initialSceneId?: string
  defaultOpen?: boolean
  onArtifactUpdated?: () => void
}

export function SpatialConditioningPanel({
  artifactId,
  mediaSlots,
  initialSceneId,
  defaultOpen = false,
  onArtifactUpdated,
}: SpatialConditioningPanelProps) {
  const client = useMemo(() => createTrackerClient(), [])
  const idPrefix = useId()
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])

  const [expanded, setExpanded] = useState(defaultOpen || Boolean(initialSceneId))
  const [selectedSceneId, setSelectedSceneId] = useState(
    initialSceneId || DEFAULT_SCENE_PRESETS[0]!.sceneId,
  )
  const [scene, setScene] = useState<SpatialSceneWire | null>(null)
  const [seatHeightM, setSeatHeightM] = useState(0.46)
  const [rootYawDeg, setRootYawDeg] = useState(12)
  const [rigPreset, setRigPreset] = useState<'standing_neutral' | 'seated_on_chair'>(
    'standing_neutral',
  )

  const [renderBundle, setRenderBundle] = useState<SpatialRenderBundleWire | null>(null)
  const [activePassKind, setActivePassKind] = useState<SpatialPassKindWire>('shaded_scene')
  const [isRendering, setIsRendering] = useState(false)

  const [modelId, setModelId] = useState('Qwen/Qwen-Image-2.1')
  const [modeChoice, setModeChoice] = useState<ModeChoice>('deterministic')
  const [controlContextScale, setControlContextScale] = useState(1.0)
  const [seed, setSeed] = useState(42)
  const [conditioningPrompt, setConditioningPrompt] = useState(
    'Warm daylight studio photograph matching the exact camera framing and geometry.',
  )
  const [capability, setCapability] = useState<ReconciledImageCapabilityWire | null>(null)
  const [receipt, setReceipt] = useState<ConditioningReceiptWire | null>(null)
  const [isExecuting, setIsExecuting] = useState(false)

  const [experienceOptOut, setExperienceOptOut] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string>('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  // Clothed portrait participant review form (`HC-15`)
  const [reviewRefId, setReviewRefId] = useState('ref:clothed-portrait-1')
  const [preferredAssetId, setPreferredAssetId] = useState('')
  const [feelsRepresentative, setFeelsRepresentative] = useState(true)
  const [reviewNotes, setReviewNotes] = useState('')
  const [reviewNotesTouched, setReviewNotesTouched] = useState(false)
  const [reviewSubmittedOnce, setReviewSubmittedOnce] = useState(false)
  const [savedReview, setSavedReview] = useState<PortraitParticipantReviewWire | null>(null)
  const [reviewServerError, setReviewServerError] = useState<string | null>(null)

  const activePreset =
    DEFAULT_SCENE_PRESETS.find((p) => p.sceneId === selectedSceneId) ??
    DEFAULT_SCENE_PRESETS[0]!

  const reviewValidationError = useMemo(() => {
    const trimmed = reviewNotes.trim()
    if (!trimmed) {
      return 'Enter brief qualitative framing, lighting, or expression notes.'
    }
    const lower = trimmed.toLowerCase()
    const forbidden = FORBIDDEN_REVIEW_TERMS.find((term) => lower.includes(term))
    if (forbidden) {
      return `Biometric or inferred anatomical term "${forbidden}" is prohibited in portrait reviews.`
    }
    return null
  }, [reviewNotes])

  const showReviewError =
    (reviewNotesTouched || reviewSubmittedOnce) && Boolean(reviewValidationError)

  async function handleInspectCapability(nextModelId: string) {
    setModelId(nextModelId)
    try {
      const resp = await client.getImageCapability(nextModelId)
      setCapability(resp.capability)
    } catch {
      setCapability(null)
    }
  }

  async function handleRenderPasses() {
    setIsRendering(true)
    setErrorMessage(null)
    try {
      const editableParameters =
        activePreset.authoritativeKind === 'fictional_articulated_rig'
          ? {
              rig: {
                preset: rigPreset,
                rootYawDeg,
                headYawDeg: -6,
                leftElbowBendDeg: 28,
                rightElbowBendDeg: 24,
              },
              architecture: { seatHeightM },
            }
          : {
              architecture: {
                seatHeightM,
                backrestHeightM: 0.46,
                windowWidthM: 1.2,
              },
            }

      const saved = await client.saveSpatialScene({
        sceneId: selectedSceneId,
        title: activePreset.title,
        authoritativeKind: activePreset.authoritativeKind,
        coordinateFrame: 'right_handed_y_up_meters',
        editableParameters,
      })
      setScene(saved.scene)

      const rendered = await client.renderSpatialScene(saved.scene.sceneId, {
        exportGltf: true,
      })
      setRenderBundle(rendered)
      if (rendered.passes.length > 0 && !rendered.passes.some((p) => p.kind === activePassKind)) {
        setActivePassKind(rendered.passes[0]!.kind)
      }
      setStatusMessage(
        `Rendered ${rendered.passes.length} deterministic passes at scene rev ${rendered.scene.revision} (paid inference: none).`,
      )
    } catch (err) {
      setErrorMessage(describeError(err))
    } finally {
      setIsRendering(false)
    }
  }

  async function handleExecuteConditioning() {
    setIsExecuting(true)
    setErrorMessage(null)
    try {
      let currentScene = scene
      let currentPasses = renderBundle?.passes ?? []
      if (!currentScene) {
        const saved = await client.saveSpatialScene({
          sceneId: selectedSceneId,
          title: activePreset.title,
          authoritativeKind: activePreset.authoritativeKind,
          coordinateFrame: 'right_handed_y_up_meters',
          editableParameters: activePreset.editableParameters,
        })
        currentScene = saved.scene
        setScene(currentScene)
      }
      if (currentPasses.length === 0) {
        const rendered = await client.renderSpatialScene(currentScene.sceneId, {
          exportGltf: true,
        })
        setRenderBundle(rendered)
        currentPasses = rendered.passes
      }

      const targetSlotId = mediaSlots[0]?.slotId ?? 'spatial_candidate'
      const isStructural = modeChoice === 'dedicated_structural' || modeChoice === 'combined'
      const result = await client.executeSpatialConditioning({
        sceneId: currentScene.sceneId,
        sceneRevision: currentScene.revision,
        camera: renderBundle?.camera,
        requestedMode: buildModeWire(modeChoice),
        modelId,
        prompt: conditioningPrompt,
        spatialPasses: currentPasses,
        providerOptions: isStructural
          ? { control_context_scale: controlContextScale }
          : undefined,
        seed,
        targetArtifactId: artifactId,
        targetSlotId,
      })
      setReceipt(result.receipt)
      if (result.receipt.errorKind) {
        setErrorMessage(
          `[${result.receipt.errorKind}] ${result.receipt.errorDetail ?? 'Conditioning request refused.'}`,
        )
        setStatusMessage(`Conditioning refused (${result.receipt.errorKind}).`)
      } else {
        setStatusMessage(
          `Conditioning completed via ${formatModeLabel(result.receipt.effectiveMode)} (${result.receipt.outputAssetId ?? 'no output'}).`,
        )
        onArtifactUpdated?.()
      }
    } catch (err) {
      setErrorMessage(describeError(err))
    } finally {
      setIsExecuting(false)
    }
  }

  async function handleToggleOptOut(nextOptOut: boolean) {
    setExperienceOptOut(nextOptOut)
    try {
      const resp = await client.updateLearningPolicy({
        experienceOptOut: nextOptOut,
        allowPrivatePortraitTraining: false,
      })
      setExperienceOptOut(resp.policy.experienceOptOut)
      setStatusMessage(
        resp.policy.experienceOptOut
          ? 'Learning opt-out enabled: ordinary spatial work stays active while receipts are excluded from learning.'
          : 'Learning policy updated.',
      )
    } catch (err) {
      setErrorMessage(describeError(err))
    }
  }

  async function handleSubmitPortraitReview(event: React.FormEvent) {
    event.preventDefault()
    setReviewSubmittedOnce(true)
    setReviewServerError(null)
    if (reviewValidationError) {
      setStatusMessage(reviewValidationError)
      return
    }
    const candidateIds = Array.from(
      new Set([
        ...mediaSlots.map((s) => s.assetId),
        ...(receipt?.outputAssetId ? [receipt.outputAssetId] : []),
      ]),
    )
    const effectiveCandidates = candidateIds.length > 0 ? candidateIds : ['asset:sha256:candidate-1']
    try {
      const resp = await client.recordPortraitParticipantReview({
        referenceId: reviewRefId.trim() || 'ref:clothed-portrait-1',
        candidateAssetIds: effectiveCandidates,
        preferredCandidateAssetId: preferredAssetId || effectiveCandidates[0],
        feelsRepresentative,
        qualitativeNotes: reviewNotes.trim(),
      })
      setSavedReview(resp.review)
      setStatusMessage(`Saved participant portrait review ${resp.review.reviewId}.`)
    } catch (err) {
      const detail = describeError(err)
      setReviewServerError(detail)
      setStatusMessage(detail)
    }
  }

  const passes = renderBundle?.passes ?? []
  const candidateAssetId = receipt?.outputAssetId ?? mediaSlots[0]?.assetId ?? null
  const candidateContentUrl = candidateAssetId
    ? `/api/media/v1/assets/${encodeURIComponent(candidateAssetId)}`
    : null

  function selectPassAtIndex(index: number) {
    const target = passes[index]
    if (!target) return
    setActivePassKind(target.kind)
    const btn = tabRefs.current[index]
    btn?.focus()
    btn?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }

  const notesErrorId = `${idPrefix}-review-notes-error`

  return (
    <section
      aria-label="Spatial conditioning and pass inspector"
      data-slot="spatial-conditioning-panel"
      className="@container space-y-3 border-t border-border pt-5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-semibold">Spatial conditioning &amp; deterministic passes</h4>
          <p className="text-[11px] opacity-75">
            Native scene &amp; camera stay authoritative; viewport/pass renders never invoke paid
            generation.
          </p>
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          className="rounded border border-border bg-muted px-2.5 py-1 text-[11px] font-medium hover:bg-hover"
        >
          {expanded ? 'Hide spatial inspector' : 'Open spatial inspector'}
        </button>
      </div>

      {/* Single polite live region for non-intrusive status updates */}
      <div role="status" aria-live="polite" className="text-[11px] text-ink-muted">
        {statusMessage}
      </div>

      {!expanded ? null : (
        <div className="space-y-4">
          {/* Scene selection & native parameter editing (HC-05, HC-13) */}
          <div className="grid gap-3 rounded-lg border border-border bg-raised/40 p-3 @2xl:grid-cols-2">
            <div className="space-y-2">
              <label className="block space-y-1">
                <span className="font-medium">Native authoritative scene</span>
                <select
                  aria-label="Native spatial scene"
                  value={selectedSceneId}
                  onChange={(event) => {
                    setSelectedSceneId(event.target.value)
                    setScene(null)
                    setRenderBundle(null)
                  }}
                  className="w-full rounded border border-border bg-muted/60 px-2 py-1 text-xs"
                >
                  {DEFAULT_SCENE_PRESETS.map((preset) => (
                    <option key={preset.sceneId} value={preset.sceneId}>
                      {preset.title}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="font-mono text-[10px] opacity-80">seatHeightM</span>
                  <input
                    aria-label="Native seat height meters"
                    type="number"
                    step="0.02"
                    min="0.30"
                    max="0.75"
                    value={seatHeightM}
                    onChange={(event) => setSeatHeightM(Number(event.target.value))}
                    className="w-full rounded bg-muted/60 px-2 py-1 focus:outline-1 focus:outline-ring"
                  />
                </label>
                {activePreset.authoritativeKind === 'fictional_articulated_rig' ? (
                  <label className="space-y-1">
                    <span className="font-mono text-[10px] opacity-80">rootYawDeg</span>
                    <input
                      aria-label="Native rig yaw degrees"
                      type="number"
                      step="5"
                      min="-180"
                      max="180"
                      value={rootYawDeg}
                      onChange={(event) => setRootYawDeg(Number(event.target.value))}
                      className="w-full rounded bg-muted/60 px-2 py-1 focus:outline-1 focus:outline-ring"
                    />
                  </label>
                ) : null}
              </div>

              {activePreset.authoritativeKind === 'fictional_articulated_rig' ? (
                <label className="block space-y-1">
                  <span className="font-mono text-[10px] opacity-80">rigPreset</span>
                  <select
                    aria-label="Fictional rig pose preset"
                    value={rigPreset}
                    onChange={(event) =>
                      setRigPreset(event.target.value as 'standing_neutral' | 'seated_on_chair')
                    }
                    className="w-full rounded border border-border bg-muted/60 px-2 py-1 text-xs"
                  >
                    <option value="standing_neutral">Standing neutral</option>
                    <option value="seated_on_chair">Seated on studio chair</option>
                  </select>
                </label>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRendering}
                  onClick={() => void handleRenderPasses()}
                  className="rounded border border-border bg-muted px-2.5 py-1 font-medium hover:bg-hover"
                >
                  {isRendering ? 'Rendering passes…' : 'Render deterministic passes'}
                </button>
                {scene ? (
                  <span className="font-mono text-[10px] opacity-75">
                    {scene.sceneId} · rev {scene.revision}
                  </span>
                ) : null}
              </div>
            </div>

            {/* Conditioning mode & model selector (HC-01, HC-02, HC-03, HC-13) */}
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="font-medium">Conditioning mode</span>
                  <select
                    aria-label="Conditioning mode"
                    value={modeChoice}
                    onChange={(event) => setModeChoice(event.target.value as ModeChoice)}
                    className="w-full rounded border border-border bg-muted/60 px-2 py-1 text-xs"
                  >
                    <option value="deterministic">Deterministic (local only)</option>
                    <option value="reference_only">Reference-only (OpenRouter)</option>
                    <option value="dedicated_structural">
                      Dedicated structural (requires qualified adapter)
                    </option>
                    <option value="combined">Combined (requires qualified adapter)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-medium">Model endpoint</span>
                  <select
                    aria-label="Conditioning model"
                    value={modelId}
                    onChange={(event) => void handleInspectCapability(event.target.value)}
                    className="w-full rounded border border-border bg-muted/60 px-2 py-1 text-xs"
                  >
                    <option value="Qwen/Qwen-Image-2.1">Qwen/Qwen-Image-2.1 (ControlNet-Union)</option>
                    <option value="qwen/qwen-image-3">qwen/qwen-image-3</option>
                    <option value="qwen/qwen-image-3-pro">qwen/qwen-image-3-pro</option>
                    <option value="black-forest-labs/flux-3-1-image">
                      black-forest-labs/flux-3-1-image
                    </option>
                    <option value="google/gemini-nano-banana-3">
                      google/gemini-nano-banana-3
                    </option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="font-mono text-[10px] opacity-80">controlContextScale</span>
                  <input
                    aria-label="Control context scale"
                    type="number"
                    step="0.05"
                    min="0"
                    max="2"
                    value={controlContextScale}
                    onChange={(event) => setControlContextScale(Number(event.target.value))}
                    className="w-full rounded bg-muted/60 px-2 py-1 focus:outline-1 focus:outline-ring"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-mono text-[10px] opacity-80">seed</span>
                  <input
                    aria-label="Generation seed"
                    type="number"
                    step="1"
                    min="0"
                    value={seed}
                    onChange={(event) => setSeed(Number(event.target.value))}
                    className="w-full rounded bg-muted/60 px-2 py-1 focus:outline-1 focus:outline-ring"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="font-medium">Conditioning prompt</span>
                <input
                  type="text"
                  aria-label="Conditioning prompt"
                  value={conditioningPrompt}
                  onChange={(event) => setConditioningPrompt(event.target.value)}
                  className="w-full rounded bg-muted/60 px-2.5 py-1 focus:outline-1 focus:outline-ring"
                />
              </label>

              {capability ? (
                <p className="font-mono text-[10px] opacity-75">
                  maxRefs: {capability.effectiveMaxReferences} · structuralControls:{' '}
                  {capability.verifiedStructuralControls.length > 0
                    ? capability.verifiedStructuralControls.join(', ')
                    : 'none (reference-only)'}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={isExecuting}
                  onClick={() => void handleExecuteConditioning()}
                  className="rounded border border-border bg-muted px-2.5 py-1 font-medium hover:bg-hover"
                >
                  {isExecuting ? 'Running conditioning…' : 'Run conditioning'}
                </button>
                <label className="flex items-center gap-1.5 text-[11px]">
                  <input
                    type="checkbox"
                    aria-label="Opt out of learning and training corpus"
                    checked={experienceOptOut}
                    onChange={(event) => void handleToggleOptOut(event.target.checked)}
                  />
                  <span>Learning opt-out</span>
                </label>
              </div>
            </div>
          </div>

          {errorMessage ? (
            <div
              role="alert"
              data-slot="conditioning-refusal"
              className="rounded-md border border-border bg-raised px-3 py-2 text-xs text-error-ink"
            >
              {errorMessage}
            </div>
          ) : null}

          {/* Deterministic Pass Tabs + Candidate Comparison (Modern Web Guidance Tabs + @container) */}
          {passes.length > 0 ? (
            <div className="grid gap-4 @2xl:grid-cols-2" data-slot="pass-comparison">
              <div className="min-w-0 space-y-2 rounded-lg border border-border bg-raised/30 p-3">
                <div
                  role="tablist"
                  aria-label="Spatial evidence passes"
                  className="flex flex-nowrap overflow-x-auto border-b border-border"
                >
                  {passes.map((pass, idx) => {
                    const selected = pass.kind === activePassKind
                    const tabId = `${idPrefix}-pass-tab-${pass.kind}`
                    return (
                      <button
                        key={pass.passId}
                        ref={(el) => {
                          tabRefs.current[idx] = el
                        }}
                        type="button"
                        role="tab"
                        id={tabId}
                        aria-selected={selected}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => selectPassAtIndex(idx)}
                        onKeyDown={(event) => {
                          if (event.key === 'ArrowRight') {
                            event.preventDefault()
                            selectPassAtIndex((idx + 1) % passes.length)
                          } else if (event.key === 'ArrowLeft') {
                            event.preventDefault()
                            selectPassAtIndex((idx - 1 + passes.length) % passes.length)
                          } else if (event.key === 'Home') {
                            event.preventDefault()
                            selectPassAtIndex(0)
                          } else if (event.key === 'End') {
                            event.preventDefault()
                            selectPassAtIndex(passes.length - 1)
                          }
                        }}
                        className="relative flex-none whitespace-nowrap px-3 py-1.5 text-[11px] font-medium text-ink-muted aria-selected:text-ink aria-selected:after:absolute aria-selected:after:inset-x-0 aria-selected:after:bottom-0 aria-selected:after:border-b-2 aria-selected:after:border-current"
                      >
                        {PASS_LABELS[pass.kind] ?? pass.kind}
                      </button>
                    )
                  })}
                </div>

                {passes.map((pass) => {
                  const selected = pass.kind === activePassKind
                  const tabId = `${idPrefix}-pass-tab-${pass.kind}`
                  const passUrl =
                    pass.contentUrl ?? `/api/media/v1/assets/${encodeURIComponent(pass.assetId)}`
                  return (
                    <div
                      key={pass.passId}
                      role="tabpanel"
                      aria-labelledby={tabId}
                      hidden={!selected}
                      tabIndex={selected ? 0 : undefined}
                    >
                      <div className="space-y-2 pt-2">
                        <img
                          src={passUrl}
                          alt={`${PASS_LABELS[pass.kind] ?? pass.kind} spatial pass`}
                          className="max-h-48 w-full rounded bg-artifact object-contain"
                        />
                        <p className="font-mono text-[10px] opacity-75">
                          {pass.assetId} · {pass.extent[0]}×{pass.extent[1]} · {pass.coordinateFrame}
                        </p>
                      </div>
                    </div>
                  )
                })}

                {renderBundle?.contactPlausibility ? (
                  <div
                    data-slot="contact-plausibility"
                    className="rounded border border-border bg-artifact px-2.5 py-2 text-[11px]"
                  >
                    <span className="font-medium">
                      Contact plausibility:{' '}
                      {!renderBundle.contactPlausibility.penetrationDetected &&
                      !renderBundle.contactPlausibility.unsupportedFloating
                        ? 'supported'
                        : 'violation'}
                    </span>{' '}
                    <span className="font-mono text-[10px] opacity-75">
                      (physicsSimulated: {String(renderBundle.contactPlausibility.physicsSimulated)})
                    </span>
                  </div>
                ) : null}
              </div>

              {/* Candidate comparison & receipt provenance */}
              <div className="min-w-0 space-y-2 rounded-lg border border-border bg-raised/30 p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">Candidate comparison</span>
                  {receipt ? (
                    <span className="font-mono text-[10px] opacity-75">
                      mode: {formatModeLabel(receipt.effectiveMode)}
                    </span>
                  ) : null}
                </div>
                {candidateContentUrl ? (
                  <img
                    src={candidateContentUrl}
                    alt="Conditioned candidate image"
                    className="max-h-48 w-full rounded bg-artifact object-contain"
                  />
                ) : (
                  <p className="rounded border border-dashed border-border px-3 py-8 text-center text-[11px] opacity-75">
                    Run conditioning or select an existing media slot to compare beside the
                    deterministic pass.
                  </p>
                )}
                {receipt ? (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono text-[10px] text-ink-muted">
                    <dt>Receipt</dt>
                    <dd className="truncate text-ink">{receipt.receiptId}</dd>
                    <dt>Model</dt>
                    <dd className="truncate text-ink">{receipt.modelId}</dd>
                    <dt>Control consumed</dt>
                    <dd className="text-ink">{String(receipt.controlConsumed ?? false)}</dd>
                    <dt>Stale fenced</dt>
                    <dd className="text-ink">{String(receipt.staleFenced)}</dd>
                    <dt>Learning</dt>
                    <dd className="text-ink">{String(receipt.learningEligible)}</dd>
                  </dl>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Clothed Portrait Participant Review (`HC-15`, Accessible Error Announcement guide) */}
          <form
            noValidate
            aria-label="Clothed portrait participant review"
            data-slot="portrait-participant-review"
            onSubmit={(event) => void handleSubmitPortraitReview(event)}
            className="space-y-2 rounded-lg border border-border bg-raised/30 p-3"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h5 className="font-medium">Ordinary clothed portrait participant review</h5>
              <span className="text-[10px] opacity-75">
                Human preference only — no biometric scoring or inferred measurements
              </span>
            </div>

            <div className="grid gap-2 @xl:grid-cols-3">
              <label className="space-y-1">
                <span className="text-[11px] opacity-80">Authorized reference ID</span>
                <input
                  type="text"
                  aria-label="Authorized portrait reference ID"
                  value={reviewRefId}
                  onChange={(event) => setReviewRefId(event.target.value)}
                  className="w-full rounded bg-muted/60 px-2 py-1 focus:outline-1 focus:outline-ring"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] opacity-80">Preferred candidate asset</span>
                <input
                  type="text"
                  aria-label="Preferred candidate asset ID"
                  value={preferredAssetId}
                  placeholder={candidateAssetId ?? 'asset:sha256:...'}
                  onChange={(event) => setPreferredAssetId(event.target.value)}
                  className="w-full rounded bg-muted/60 px-2 py-1 focus:outline-1 focus:outline-ring"
                />
              </label>

              <label className="flex items-center gap-1.5 self-end pb-1 text-[11px]">
                <input
                  type="checkbox"
                  aria-label="Feels representative"
                  checked={feelsRepresentative}
                  onChange={(event) => setFeelsRepresentative(event.target.checked)}
                />
                <span>Feels representative</span>
              </label>
            </div>

            <div className="space-y-1">
              <label htmlFor={`${idPrefix}-review-notes`} className="block text-[11px] opacity-80">
                Qualitative participant feedback
              </label>
              <input
                id={`${idPrefix}-review-notes`}
                type="text"
                aria-label="Qualitative participant review notes"
                aria-invalid={showReviewError ? 'true' : 'false'}
                aria-describedby={showReviewError ? notesErrorId : undefined}
                value={reviewNotes}
                onBlur={() => setReviewNotesTouched(true)}
                onChange={(event) => setReviewNotes(event.target.value)}
                placeholder="Natural window lighting and relaxed clothed expression..."
                className="w-full rounded bg-muted/60 px-2.5 py-1 focus:outline-1 focus:outline-ring"
              />
              {showReviewError ? (
                <p id={notesErrorId} className="text-[11px] text-error-ink">
                  {reviewValidationError}
                </p>
              ) : null}
              {reviewServerError ? (
                <p role="alert" className="text-[11px] text-error-ink">
                  {reviewServerError}
                </p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="submit"
                className="rounded border border-border bg-muted px-2.5 py-1 font-medium hover:bg-hover"
              >
                Save participant review
              </button>
              {savedReview ? (
                <span className="font-mono text-[10px] opacity-75">
                  Saved {savedReview.reviewId} (representative: {String(savedReview.feelsRepresentative)})
                </span>
              ) : null}
            </div>
          </form>
        </div>
      )}
    </section>
  )
}
