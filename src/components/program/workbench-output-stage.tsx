// Live Artifact Output Stage for Computational Workbench Split & Output views (CW-05, CW-07).
// Projects the exact evaluated output from `useProgramDoc`'s canonical receipt without
// starting a second runtime or fabricating preview data.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { CopyPlus, Download, ExternalLink, Play } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { LiveMixedArtifact } from '@/components/artifacts/live-mixed-artifact'
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from '@/components/coss/popover'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  blankProgram,
  listPrograms,
  loadProgram,
  programKeys,
  saveProgram,
} from '@/lib/program/api'
import {
  computeNodeInputSignatures,
  evaluateNodeFreshness,
} from '@/lib/program/freshness'
import { formatDisplayLabel } from '@/lib/program/parameters'
import {
  IMAGE_INPUT_ENTRY,
  nodeFromEntry,
  useProgramDoc,
} from '@/lib/program/store'
import type { MixedArtifactWire } from '@/lib/tracker/api'
import { cn } from '@/lib/utils'
import { freeName } from './new-graph'
import { useWorkbenchUi } from './workbench-ui'

/**
 * Sandboxed HTML App preview frame that resolves authenticated same-origin
 * `/api/media/v1/assets/...` images into inline `data:` URIs before passing
 * `srcDoc` to `<iframe sandbox="allow-scripts">` (preserving opaque origin
 * isolation without breaking image rendering).
 */
function HtmlAppPreviewFrame({
  title,
  htmlDoc,
  compact,
}: {
  title: string
  htmlDoc: string
  compact?: boolean
}) {
  const [resolvedHtml, setResolvedHtml] = useState(htmlDoc)

  useEffect(() => {
    let cancelled = false
    const matches = [
      ...htmlDoc.matchAll(/src="(\/api\/media\/v1\/assets\/[^"]+)"/g),
    ]
    if (matches.length === 0) {
      setResolvedHtml(htmlDoc)
      return
    }
    const uniqueUrls = [
      ...new Set(
        matches.map((m) => m[1]).filter((u): u is string => Boolean(u)),
      ),
    ]
    void Promise.all(
      uniqueUrls.map(async (url) => {
        try {
          const res = await fetch(url, { credentials: 'include' })
          if (!res.ok) return [url, null] as const
          const blob = await res.blob()
          const dataUrl = await new Promise<string | null>((resolve) => {
            const reader = new FileReader()
            reader.onload = () =>
              resolve(typeof reader.result === 'string' ? reader.result : null)
            reader.onerror = () => resolve(null)
            reader.readAsDataURL(blob)
          })
          return [url, dataUrl] as const
        } catch {
          return [url, null] as const
        }
      }),
    ).then((entries) => {
      if (cancelled) return
      let next = htmlDoc
      for (const [url, dataUrl] of entries) {
        if (dataUrl) {
          next = next.split(`src="${url}"`).join(`src="${dataUrl}"`)
        }
      }
      setResolvedHtml(next)
    })
    return () => {
      cancelled = true
    }
  }, [htmlDoc])

  return (
    <div
      className={cn(
        'overflow-hidden rounded-xl border border-separator bg-raised',
        compact ? 'h-[420px]' : 'h-[62dvh] min-h-[420px]',
      )}
    >
      <iframe
        title={title}
        sandbox="allow-scripts"
        srcDoc={resolvedHtml}
        className="block h-full w-full border-0 bg-sheet"
      />
    </div>
  )
}

type OutputCandidate = {
  nodeId: string
  title: string
  blockId: string
  raw: Record<string, unknown> | undefined
  status: 'ready' | 'running' | 'failed' | 'not-run'
  stale: boolean
  runId: string | undefined
}

function isOutputBlock(blockId: string, kind: string): boolean {
  return (
    kind === 'sink' ||
    kind === 'view' ||
    blockId.startsWith('theorem.artifact.') ||
    blockId.startsWith('theorem.media.') ||
    blockId.startsWith('theorem.spatial.') ||
    blockId === 'theorem.compute.metrics'
  )
}

export function useWorkbenchOutputs(): {
  candidates: OutputCandidate[]
  hasEvaluatedOutput: boolean
} {
  const program = useProgramDoc((doc) => doc.program)
  const receipt = useProgramDoc((doc) => doc.receipt)
  const receiptBasis = useProgramDoc((doc) => doc.receiptBasis)
  const tweaks = useProgramDoc((doc) => doc.tweaks)
  const pins = useProgramDoc((doc) => doc.layout.pins)
  const liveness = useProgramDoc((doc) => doc.liveness)

  return useMemo(() => {
    if (!program) return { candidates: [], hasEvaluatedOutput: false }
    const currentSignatures = computeNodeInputSignatures(program, tweaks, pins)
    const candidates: OutputCandidate[] = []
    for (const node of program.nodes) {
      const inspection = receipt?.inspections[node.id]
      const outRef = inspection?.outputs
      const raw =
        outRef &&
        'value' in outRef &&
        outRef.value &&
        typeof outRef.value === 'object'
          ? (outRef.value as Record<string, unknown>)
          : undefined
      if (!raw && !isOutputBlock(node.block_id, node.kind)) continue
      const live = liveness[node.id]
      const status: OutputCandidate['status'] =
        live === 'running' || live === 'verifying'
          ? 'running'
          : live === 'failed' || live === 'refused'
            ? 'failed'
            : raw
              ? 'ready'
              : 'not-run'
      const freshness = evaluateNodeFreshness(
        node.id,
        currentSignatures,
        receipt,
        receiptBasis,
      )
      candidates.push({
        nodeId: node.id,
        title: node.contract?.name || formatDisplayLabel(node.id),
        blockId: node.block_id,
        raw,
        status,
        stale: freshness.isStale,
        runId: freshness.runId,
      })
    }
    // Prefer terminal artifact/sink outputs first so the most useful artifact shows immediately.
    candidates.sort((a, b) => {
      const score = (c: OutputCandidate) => {
        let s = c.raw ? 100 : 0
        if (c.blockId.startsWith('theorem.artifact.')) s += 40
        if (c.blockId.includes('condition_image') || c.blockId.includes('image_transform'))
          s += 30
        if (c.blockId.includes('image_generate') || c.blockId.includes('image_edit'))
          s += 25
        if (c.blockId.includes('fuse_rig')) s += 20
        return s
      }
      return score(b) - score(a)
    })
    return {
      candidates,
      hasEvaluatedOutput: candidates.some((c) => c.raw !== undefined),
    }
  }, [program, tweaks, pins, receipt, receiptBasis, liveness])
}

export function WorkbenchOutputStage({
  onRun,
  running = false,
  onSelectNode,
  compact = false,
}: {
  onRun?: () => void
  running?: boolean
  onSelectNode?: (nodeId: string) => void
  compact?: boolean
}) {
  const { candidates } = useWorkbenchOutputs()
  const selectedNode = useProgramDoc((doc) => doc.selected)
  const outputFocusNodeId = useWorkbenchUi((s) => s.outputFocusNodeId)
  const outputFocusNonce = useWorkbenchUi((s) => s.outputFocusNonce)
  const [chosenId, setChosenId] = useState<string | undefined>(undefined)

  useEffect(() => {
    if (outputFocusNonce > 0 && outputFocusNodeId) {
      setChosenId(outputFocusNodeId)
    }
  }, [outputFocusNonce, outputFocusNodeId])

  const active = useMemo(() => {
    if (chosenId) {
      const match = candidates.find((c) => c.nodeId === chosenId)
      if (match) return match
    }
    if (selectedNode) {
      const match = candidates.find((c) => c.nodeId === selectedNode && c.raw)
      if (match) return match
    }
    return candidates.find((c) => c.raw) ?? candidates[0]
  }, [candidates, chosenId, selectedNode])

  if (!active) {
    return (
      <div
        data-slot="workbench-output-stage"
        className="flex h-full flex-col items-center justify-center gap-2 bg-sheet p-6 text-center"
      >
        <Icon.Artifact className="size-6 text-ink-faint" />
        <p className="text-sm font-medium text-ink">No output yet</p>
        <p className="max-w-xs text-xs text-ink-muted">
          Add an image, data, or artifact operator on the canvas and run it to
          inspect the live result here.
        </p>
      </div>
    )
  }

  return (
    <div
      data-slot="workbench-output-stage"
      data-output-node-id={active.nodeId}
      className="flex h-full min-h-0 flex-col bg-sheet text-ink"
    >
      {/* Compact output selector bar when multiple outputs exist */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-separator bg-raised/70 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
          {candidates.map((candidate) => {
            const isCurrent = candidate.nodeId === active.nodeId
            return (
              <button
                key={candidate.nodeId}
                type="button"
                aria-pressed={isCurrent}
                onClick={() => {
                  setChosenId(candidate.nodeId)
                  onSelectNode?.(candidate.nodeId)
                }}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors',
                  isCurrent
                    ? 'border-focus bg-selected text-ink'
                    : 'border-transparent text-ink-muted hover:bg-hover hover:text-ink',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 rounded-full',
                    candidate.status === 'running'
                      ? 'bg-primary animate-pulse'
                      : candidate.status === 'failed'
                        ? 'bg-destructive'
                        : candidate.status === 'ready' && candidate.stale
                          ? 'bg-amber-400'
                          : candidate.status === 'ready'
                            ? 'bg-emerald-400'
                            : 'bg-ink-faint/50',
                  )}
                />
                <span className="truncate">{candidate.title}</span>
              </button>
            )
          })}
        </div>
        {active.stale ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              data-slot="output-freshness-badge"
              data-freshness="stale"
              className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-500"
            >
              Previous result · Inputs changed
            </span>
            {onRun && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={running}
                onClick={onRun}
              >
                <Play className="size-3" />
                {running ? 'Running…' : 'Update'}
              </Button>
            )}
          </div>
        ) : active.raw && active.status === 'ready' ? (
          <span
            data-slot="output-freshness-badge"
            data-freshness="current"
            className="shrink-0 rounded bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-500"
          >
            Current
            {active.runId ? ` · #${active.runId.slice(-6)}` : ''}
          </span>
        ) : null}
      </div>

      {/* Main output viewport */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-36 [overscroll-behavior:contain] [scrollbar-gutter:stable]">
        {!active.raw ? (
          <div className="flex h-full min-h-56 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-separator bg-raised/40 p-6 text-center">
            <p className="text-sm font-medium text-ink">
              {active.status === 'running'
                ? `Evaluating ${active.title}…`
                : active.status === 'failed'
                  ? `${active.title} did not complete`
                  : `${active.title} has not run yet`}
            </p>
            <p className="max-w-sm text-xs text-ink-muted">
              Run the canvas to compute real outputs and inspect them live.
            </p>
            {onRun && (
              <Button
                type="button"
                size="sm"
                disabled={running}
                onClick={onRun}
              >
                <Icon.Play className="size-3.5" />
                {running ? 'Running…' : 'Run canvas'}
              </Button>
            )}
          </div>
        ) : (
          <OutputContent candidate={active} compact={compact} />
        )}
      </div>
    </div>
  )
}

function OutputContent({
  candidate,
  compact,
}: {
  candidate: OutputCandidate
  compact: boolean
}) {
  const raw = candidate.raw!

  // 1. Live MixedEditableArtifact (canonical `/api/artifacts/v1/mixed/:id`)
  const mixedArt =
    raw.artifact && typeof raw.artifact === 'object'
      ? (raw.artifact as Record<string, unknown>)
      : undefined
  if (mixedArt && typeof mixedArt.artifactId === 'string') {
    return (
      <LiveMixedArtifact
        artifactId={mixedArt.artifactId}
        initialWire={mixedArt as unknown as MixedArtifactWire}
        title={typeof mixedArt.title === 'string' ? mixedArt.title : candidate.title}
        inPanel
      />
    )
  }

  // 2. Published HTML App artifact -> real sandboxed iframe preview
  const pub =
    raw.publication && typeof raw.publication === 'object'
      ? (raw.publication as Record<string, unknown>)
      : undefined
  const htmlDoc =
    typeof pub?.html === 'string'
      ? pub.html
      : typeof raw.html === 'string'
        ? raw.html
        : undefined
  if ((raw.form === 'html-app' || raw.form === 'html_app') && htmlDoc) {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 text-xs text-ink-muted">
          <span className="font-medium text-ink">
            {String(raw.title ?? candidate.title)}
          </span>
          <span className="tabular-nums">
            HTML app · Rev {typeof raw.revision === 'number' ? raw.revision : 1}
          </span>
        </div>
        <HtmlAppPreviewFrame
          title={String(raw.title ?? candidate.title)}
          htmlDoc={htmlDoc}
          compact={compact}
        />
      </div>
    )
  }

  // 3. Published Observable / OpenUI artifact -> structured data chart + summary
  if (raw.form === 'observable' || raw.form === 'openui') {
    const dataObj =
      pub?.data && typeof pub.data === 'object'
        ? (pub.data as Record<string, unknown>)
        : undefined
    const series = Array.isArray(dataObj?.series)
      ? (dataObj.series as Array<Record<string, unknown>>)
      : []
    const summaryText =
      typeof dataObj?.summary === 'string' ? dataObj.summary : undefined
    const maxVal = Math.max(
      ...series.map((item) =>
        typeof item.value === 'number' ? item.value : 0,
      ),
      1,
    )
    return (
      <div className="flex flex-col gap-4 rounded-xl border border-separator bg-raised p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">
              {String(raw.title ?? candidate.title)}
            </h3>
            {summaryText && (
              <p className="mt-0.5 text-xs text-ink-muted">{summaryText}</p>
            )}
          </div>
          <span className="rounded bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-400">
            {formatDisplayLabel(String(raw.form))} · Rev{' '}
            {typeof raw.revision === 'number' ? raw.revision : 1}
          </span>
        </div>

        {series.length > 0 && (
          <div
            className="flex h-48 items-end gap-2 rounded-lg border border-separator/80 bg-sheet p-4"
            aria-label="Series bar chart"
          >
            {series.map((item, idx) => {
              const val = typeof item.value === 'number' ? item.value : 0
              const pct = Math.max(8, Math.round((val / maxVal) * 100))
              return (
                <div
                  key={idx}
                  className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                >
                  <span className="text-[11px] text-ink tabular-nums">
                    {val}
                  </span>
                  <div
                    className="w-full rounded-t bg-sky-400/85 transition-[height]"
                    style={{ height: `${pct}%` }}
                  />
                  <span className="max-w-full truncate text-[10px] text-ink-muted">
                    {String(item.label ?? idx + 1)}
                  </span>
                </div>
              )
            })}
          </div>
        )}

        {typeof pub?.program === 'string' && (
          <pre className="overflow-x-auto rounded-lg border border-separator bg-sheet p-3 font-mono text-xs text-ink">
            {pub.program}
          </pre>
        )}
      </div>
    )
  }

  // 4. Spatial conditioning passes viewer
  const spatialPasses = Array.isArray(raw.passes)
    ? (raw.passes as Array<Record<string, unknown>>).filter(
        (pass) => typeof pass.assetId === 'string' && typeof pass.kind === 'string',
      )
    : []
  if (spatialPasses.length > 0) {
    return <SpatialPassesStage passes={spatialPasses} raw={raw} />
  }

  // 5. Durable image output (Photo References, Transform Image, Generate/Edit/Condition Image)
  const contentUrl =
    typeof raw.contentUrl === 'string'
      ? raw.contentUrl
      : typeof raw.previewContentUrl === 'string'
        ? raw.previewContentUrl
        : undefined
  if (contentUrl) {
    const assetId =
      typeof raw.assetId === 'string' ? raw.assetId : undefined
    const width = typeof raw.width === 'number' ? raw.width : undefined
    const height = typeof raw.height === 'number' ? raw.height : undefined
    const origW =
      typeof raw.originalWidth === 'number' ? raw.originalWidth : undefined
    const origH =
      typeof raw.originalHeight === 'number' ? raw.originalHeight : undefined
    const originAssetId =
      typeof raw.originAssetId === 'string' ? raw.originAssetId : undefined
    const modelId =
      typeof raw.modelId === 'string' &&
      raw.modelId.trim() &&
      raw.modelId !== 'user:upload'
        ? raw.modelId.trim()
        : undefined
    const prompt =
      typeof raw.prompt === 'string' && raw.prompt.trim()
        ? raw.prompt.trim()
        : undefined
    const operations = Array.isArray(raw.operations)
      ? raw.operations.filter((o): o is string => typeof o === 'string')
      : []
    const ext =
      raw.mediaType === 'image/jpeg'
        ? 'jpg'
        : raw.mediaType === 'image/webp'
          ? 'webp'
          : raw.mediaType === 'image/gif'
            ? 'gif'
            : 'png'

    return (
      <div className="flex flex-col gap-3" data-slot="durable-image-output">
        <div
          className={cn(
            'overflow-hidden rounded-xl border bg-raised/60',
            candidate.stale ? 'border-amber-500/45' : 'border-separator',
          )}
        >
          <img
            src={contentUrl}
            alt={candidate.title}
            className="mx-auto block max-h-[58dvh] w-full object-contain"
          />
        </div>
        <div className="flex flex-col gap-2 rounded-lg border border-separator/80 bg-raised px-3 py-2.5 text-xs text-ink-muted">
          <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
            <span className="font-medium text-ink">
              {width && height
                ? `${width} × ${height} px`
                : candidate.title}
              {origW && origH && (origW !== width || origH !== height)
                ? ` (from ${origW} × ${origH})`
                : ''}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {modelId && (
                <span className="rounded bg-sheet px-1.5 py-0.5 text-[11px] text-ink">
                  {modelId}
                </span>
              )}
              {operations.length > 0 && <span>{operations.join(' · ')}</span>}
              {originAssetId && (
                <span className="rounded bg-amber-500/12 px-1.5 py-0.5 text-[11px] text-amber-500">
                  Derived image
                </span>
              )}
            </div>
          </div>
          {prompt && (
            <p className="line-clamp-2 text-[11px] text-ink-muted" title={prompt}>
              Instruction: “{prompt}”
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator/60 pt-2">
            <span className="text-[11px] text-ink-faint tabular-nums">
              {candidate.stale
                ? `Previous result from run ${candidate.runId ? `#${candidate.runId.slice(-6)}` : 'earlier'}`
                : candidate.runId
                  ? `Saved image · Run #${candidate.runId.slice(-6)}`
                  : 'Saved image'}
            </span>
            <div className="flex items-center gap-1.5">
              <a
                href={contentUrl}
                download={`${candidate.nodeId}.${ext}`}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-separator bg-sheet px-2.5 text-[11px] font-medium text-ink transition-colors hover:bg-hover"
              >
                <Download aria-hidden="true" className="size-3" />
                Download
              </a>
              {assetId && (
                <UseImageInCanvasButton
                  assetId={assetId}
                  sourceTitle={candidate.title}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }

  // 6. Metrics series
  if (Array.isArray(raw.series) && raw.series.length > 0) {
    const items = raw.series as Array<Record<string, unknown>>
    const maxVal = Math.max(
      ...items.map((item) =>
        typeof item.value === 'number' ? item.value : 0,
      ),
      1,
    )
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-separator bg-raised p-4">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-ink">
            {String(raw.title ?? candidate.title)}
          </span>
          <span className="text-ink-muted tabular-nums">
            Count {String(raw.count ?? items.length)}
            {typeof raw.mean === 'number'
              ? ` · Mean ${raw.mean.toFixed(2)}`
              : ''}
          </span>
        </div>
        <div className="flex h-40 items-end gap-1.5 rounded-lg border border-separator bg-sheet p-3">
          {items.map((item, idx) => {
            const val = typeof item.value === 'number' ? item.value : 0
            return (
              <div
                key={idx}
                className="flex h-full flex-1 flex-col items-center justify-end gap-1"
              >
                <span className="text-[10px] text-ink-muted tabular-nums">
                  {val}
                </span>
                <div
                  className="w-full rounded-t bg-emerald-400/80"
                  style={{
                    height: `${Math.max(10, Math.round((val / maxVal) * 100))}%`,
                  }}
                />
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  // 7. Generic structured output fallback
  return (
    <pre className="overflow-auto rounded-xl border border-separator bg-raised p-3.5 font-mono text-xs text-ink">
      {JSON.stringify(raw, null, 2)}
    </pre>
  )
}

function SpatialPassesStage({
  passes,
  raw,
}: {
  passes: Array<Record<string, unknown>>
  raw: Record<string, unknown>
}) {
  const [activeKind, setActiveKind] = useState(
    String(
      passes.find((p) => p.kind === 'depth')?.kind ?? passes[0]?.kind ?? 'depth',
    ),
  )
  const current =
    passes.find((p) => String(p.kind) === activeKind) ?? passes[0]!
  const passUrl =
    typeof current.contentUrl === 'string'
      ? current.contentUrl
      : `/api/media/v1/assets/${encodeURIComponent(String(current.assetId))}`

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Spatial pass channels">
        {passes.map((pass) => {
          const kind = String(pass.kind)
          const selected = kind === String(current.kind)
          return (
            <button
              key={String(pass.passId ?? kind)}
              type="button"
              aria-pressed={selected}
              onClick={() => setActiveKind(kind)}
              className={cn(
                'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                selected
                  ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-300'
                  : 'border-separator bg-raised text-ink-muted hover:text-ink',
              )}
            >
              {formatDisplayLabel(kind)}
            </button>
          )
        })}
        {typeof raw.gltfAssetId === 'string' && (
          <span className="ms-auto rounded bg-cyan-500/12 px-2 py-0.5 text-[11px] font-medium text-cyan-400">
            3D glTF rig ready
          </span>
        )}
      </div>
      <div className="overflow-hidden rounded-xl border border-separator bg-raised/60">
        <img
          src={passUrl}
          alt={`${String(current.kind)} conditioning pass`}
          className="mx-auto block max-h-[58dvh] w-full object-contain"
        />
      </div>
    </div>
  )
}

/**
 * Reuse a produced durable image asset directly in a new or existing canvas without
 * requiring HTML/Mixed Artifact publishing (Step C: cross-canvas reuse).
 */
function UseImageInCanvasButton({
  assetId,
  sourceTitle,
}: {
  assetId: string
  sourceTitle: string
}) {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const client = useQueryClient()
  const currentCanvasId = useProgramDoc((doc) => doc.nodeId)
  const canvases = useQuery({
    queryKey: programKeys.list(),
    queryFn: listPrograms,
    enabled: open,
  })

  const placeInNewCanvas = useMutation({
    mutationFn: async () => {
      const existing = await client.ensureQueryData({
        queryKey: programKeys.list(),
        queryFn: listPrograms,
      })
      const base = await blankProgram()
      const named = {
        ...base,
        name: freeName(
          `${sourceTitle} reuse`,
          new Set(existing.map((p) => p.name)),
        ),
      }
      const imgNode = nodeFromEntry(named, IMAGE_INPUT_ENTRY)
      const boundNode = {
        ...imgNode,
        parameters: { ...(imgNode.parameters ?? {}), assetId },
      }
      const next = { ...named, nodes: [boundNode] }
      return saveProgram(next, {
        nodes: { [boundNode.id]: { x: 180, y: 180 } },
      })
    },
    onSuccess: (saved) => {
      setOpen(false)
      void client.invalidateQueries({ queryKey: programKeys.list() })
      void navigate({
        to: '/spaces',
        search: { program: saved.node_id },
      })
    },
  })

  const placeInExistingCanvas = useMutation({
    mutationFn: async (targetNodeId: string) => {
      const loaded = await loadProgram(targetNodeId)
      const imgNode = nodeFromEntry(loaded.program, IMAGE_INPUT_ENTRY)
      const boundNode = {
        ...imgNode,
        parameters: { ...(imgNode.parameters ?? {}), assetId },
      }
      const existingCoords = Object.values(loaded.layout?.nodes ?? {})
      const maxX = existingCoords.reduce((acc, p) => Math.max(acc, p.x), 80)
      const nextLayout = {
        ...(loaded.layout ?? {}),
        nodes: {
          ...(loaded.layout?.nodes ?? {}),
          [boundNode.id]: { x: maxX + 320, y: 160 },
        },
      }
      const nextProgram = {
        ...loaded.program,
        nodes: [...loaded.program.nodes, boundNode],
      }
      return saveProgram(nextProgram, nextLayout, targetNodeId)
    },
    onSuccess: (saved) => {
      setOpen(false)
      void client.invalidateQueries({ queryKey: programKeys.list() })
      void client.invalidateQueries({ queryKey: programKeys.load(saved.node_id) })
      void navigate({
        to: '/spaces',
        search: { program: saved.node_id },
      })
    },
  })

  const otherCanvases = (canvases.data ?? []).filter(
    (c) => c.node_id !== currentCanvasId,
  )
  const busy = placeInNewCanvas.isPending || placeInExistingCanvas.isPending

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-slot="use-in-another-canvas"
          />
        }
      >
        <CopyPlus aria-hidden="true" className="size-3" />
        Use in another canvas
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-64 p-1.5">
        <div className="flex flex-col gap-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => placeInNewCanvas.mutate()}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-hover disabled:opacity-50"
          >
            <CopyPlus aria-hidden="true" className="size-3.5 text-primary" />
            <span>
              {placeInNewCanvas.isPending
                ? 'Creating canvas…'
                : 'New canvas with this image'}
            </span>
          </button>
          {otherCanvases.length > 0 && (
            <>
              <div className="px-2.5 pt-1 text-[10px] font-medium tracking-wide text-ink-faint uppercase">
                Add to existing canvas
              </div>
              <div className="max-h-48 overflow-y-auto">
                {otherCanvases.slice(0, 12).map((canvas) => (
                  <button
                    key={canvas.node_id}
                    type="button"
                    disabled={busy}
                    onClick={() => placeInExistingCanvas.mutate(canvas.node_id)}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-ink transition-colors hover:bg-hover disabled:opacity-50"
                  >
                    <span className="truncate">{canvas.name}</span>
                    <ExternalLink
                      aria-hidden="true"
                      className="size-3 shrink-0 text-ink-faint"
                    />
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  )
}
