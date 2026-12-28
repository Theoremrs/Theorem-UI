// Editable node component stack, parameter-to-port promotion, visual-fold vs
// semantic-package distinction, portable JSON bundle modal, and source-mapped
// Graph Lisp inspection (SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0 N-01..N-06, B-08,
// L-01; CAN-007, CAN-010, CAN-013, CAN-017, CAN-022, AC-03..AC-05, AC-07, AC-19).
import { useId, useMemo, useRef, useState } from 'react'
import {
  foldingSemantics,
  resolveComponentStack,
  type NestingKind,
  type NodeComponentEntry,
  type PromotedParameterPort,
  type StationSealedPolicy,
} from '@/lib/canvas/component-stack'
import {
  exportPortableCanvasBundle,
  importPortableCanvasBundle,
  type BundleImportReport,
} from '@/lib/canvas/portable-bundle'

export type GraphLispSpanEntry = {
  nodeId: string
  portId?: string
  exprId: string
  startLine: number
  startCol: number
  endLine: number
  endCol: number
}

export type ComponentStackEditorProps = {
  nodeId: string
  nodeLabel: string
  nestingKind: NestingKind
  programContentId: string
  definitionDefaults: Record<string, unknown>
  preset?: Record<string, unknown>
  instanceOverrides: Record<string, unknown>
  components: readonly NodeComponentEntry[]
  promotedPorts: readonly PromotedParameterPort[]
  sealedPolicy: StationSealedPolicy
  callerIsImplementer?: boolean
  graphLispSource?: string
  graphLispSpans?: readonly GraphLispSpanEntry[]
  availableCapabilities?: ReadonlySet<string>
  onChangeComponents: (next: NodeComponentEntry[]) => void
  onPromoteParameter: (port: PromotedParameterPort) => void
  onDemotePort: (portId: string) => void
  onSemanticPackage?: () => void
  onSemanticUnpack?: () => void
  onImportBundle?: (report: BundleImportReport) => void
}

function openDialogSafe(dialog: HTMLDialogElement | null) {
  if (!dialog) return
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal()
  } else {
    dialog.setAttribute('open', '')
  }
}

function closeDialogSafe(dialog: HTMLDialogElement | null) {
  if (!dialog) return
  if (typeof dialog.close === 'function' && dialog.open) {
    dialog.close()
  } else {
    dialog.removeAttribute('open')
  }
}

export function ComponentStackEditor({
  nodeId,
  nodeLabel,
  nestingKind,
  programContentId,
  definitionDefaults,
  preset,
  instanceOverrides,
  components,
  promotedPorts,
  sealedPolicy,
  callerIsImplementer = false,
  graphLispSource,
  graphLispSpans = [],
  availableCapabilities = new Set<string>(),
  onChangeComponents,
  onPromoteParameter,
  onDemotePort,
  onSemanticPackage,
  onSemanticUnpack,
  onImportBundle,
}: ComponentStackEditorProps) {
  const [folded, setFolded] = useState(false)
  const [newToolId, setNewToolId] = useState('')
  const [bundleJson, setBundleJson] = useState('')
  const [importReport, setImportReport] = useState<BundleImportReport | null>(null)
  const [selectedSpanExprId, setSelectedSpanExprId] = useState<string | null>(null)

  const bundleDialogRef = useRef<HTMLDialogElement>(null)
  const bundleHeadingId = useId()

  const foldInfo = useMemo(() => foldingSemantics(nestingKind), [nestingKind])
  const resolution = useMemo(
    () =>
      resolveComponentStack({
        definitionDefaults,
        preset,
        instanceOverrides,
        components,
        sealed: sealedPolicy,
        callerIsImplementer,
      }),
    [
      definitionDefaults,
      preset,
      instanceOverrides,
      components,
      sealedPolicy,
      callerIsImplementer,
    ],
  )

  const ordered = useMemo(
    () => [...components].sort((a, b) => a.displayOrder - b.displayOrder),
    [components],
  )

  function toggleComponent(id: string) {
    onChangeComponents(
      components.map((entry) =>
        entry.id === id ? { ...entry, enabled: !entry.enabled } : entry,
      ),
    )
  }

  function moveDisplayOrder(id: string, delta: -1 | 1) {
    const idx = ordered.findIndex((entry) => entry.id === id)
    const nextIdx = idx + delta
    if (idx < 0 || nextIdx < 0 || nextIdx >= ordered.length) return
    const swapped = [...ordered]
    const current = swapped[idx]!
    const neighbor = swapped[nextIdx]!
    swapped[idx] = { ...neighbor, displayOrder: current.displayOrder }
    swapped[nextIdx] = { ...current, displayOrder: neighbor.displayOrder }
    onChangeComponents(swapped)
  }

  function attachToolInScope(event: React.FormEvent) {
    event.preventDefault()
    const trimmed = newToolId.trim()
    if (!trimmed) return
    const nextEntry: NodeComponentEntry = {
      id: `tool:${trimmed}:${components.length + 1}`,
      slot: 'tool_skill',
      definitionRef: { id: trimmed, revision: 'v1' },
      label: trimmed,
      enabled: true,
      displayOrder: components.length,
      config: {},
    }
    onChangeComponents([...components, nextEntry])
    setNewToolId('')
  }

  function handleExportBundle() {
    const { bundle } = exportPortableCanvasBundle({
      canvases: [],
      programs: [
        {
          programId: nodeId,
          contentId: programContentId,
          definition: {
            nodeId,
            label: nodeLabel,
            components,
            promotedPorts,
          },
          pinnedDependencies: {},
        },
      ],
      resources: [],
      assets: [],
      environmentRequirements: resolution.enabledTools.map((tool) => ({
        capabilityId: tool.id,
        requiredRevision: tool.revision,
      })),
      unknownExtensions: [],
    })
    setBundleJson(JSON.stringify(bundle, null, 2))
    setImportReport(null)
    openDialogSafe(bundleDialogRef.current)
  }

  function handleValidateImport() {
    const report = importPortableCanvasBundle({
      rawJson: bundleJson,
      availableCapabilities,
    })
    setImportReport(report)
    if (report.valid) {
      onImportBundle?.(report)
    }
  }

  const nodeSpans = graphLispSpans.filter((span) => span.nodeId === nodeId)

  return (
    <section
      aria-label={`Component stack for ${nodeLabel}`}
      data-slot="component-stack-editor"
      data-nesting-kind={nestingKind}
      data-program-content-id={programContentId}
      className="space-y-4 rounded-lg border border-border p-4 text-xs"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{nodeLabel}</h3>
          <p className="text-[11px] opacity-75">
            Nesting: <code>{nestingKind}</code> — {foldInfo.description}
          </p>
        </div>
        <div role="toolbar" aria-label="Node nesting and bundle actions" className="flex flex-wrap gap-1">
          <button
            type="button"
            aria-expanded={!folded}
            onClick={() => setFolded((prev) => !prev)}
            className="rounded bg-muted/70 px-2 py-1 hover:bg-selected"
          >
            {folded ? 'Open stack' : 'Fold view'}
          </button>
          {onSemanticPackage ? (
            <button
              type="button"
              onClick={onSemanticPackage}
              className="rounded bg-muted/70 px-2 py-1 hover:bg-selected"
            >
              Package compound
            </button>
          ) : null}
          {nestingKind === 'executable_composition' && onSemanticUnpack ? (
            <button
              type="button"
              onClick={onSemanticUnpack}
              className="rounded bg-muted/70 px-2 py-1 hover:bg-selected"
            >
              Unpack compound
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleExportBundle}
            className="rounded bg-muted/70 px-2 py-1 hover:bg-selected"
          >
            Bundle JSON
          </button>
        </div>
      </header>

      {resolution.rejectedOverrides.length > 0 ? (
        <div
          role="alert"
          className="rounded-md bg-amber-500/12 px-3 py-2 text-[11px]"
        >
          <strong>Owner-sealed overrides refused:</strong>
          <ul className="mt-1 list-disc pl-4">
            {resolution.rejectedOverrides.map((rej) => (
              <li key={rej.field}>
                <code>{rej.field}</code>: {rej.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!folded ? (
        <>
          <ul
            className="divide-y divide-border border-t border-border"
            aria-label="Components"
          >
            {ordered.map((entry, idx) => {
              const promoted = promotedPorts.find((p) => p.componentId === entry.id)
              return (
                <li
                  key={entry.id}
                  data-component-id={entry.id}
                  data-slot-kind={entry.slot}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`Enable ${entry.label}`}
                      checked={entry.enabled}
                      onChange={() => toggleComponent(entry.id)}
                    />
                    <span className="font-medium">{entry.label}</span>
                    <span className="rounded bg-muted/70 px-1.5 py-0.5 text-[10px] opacity-80">
                      {entry.slot}
                    </span>
                    {entry.executionStage !== undefined ? (
                      <span className="rounded bg-muted/70 px-1.5 py-0.5 text-[10px]">
                        stage {entry.executionStage}
                      </span>
                    ) : (
                      <span className="text-[10px] opacity-60">display-only order</span>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      aria-label={`Move ${entry.label} up`}
                      onClick={() => moveDisplayOrder(entry.id, -1)}
                      className="rounded px-1.5 py-0.5 hover:bg-muted disabled:opacity-35"
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      disabled={idx === ordered.length - 1}
                      aria-label={`Move ${entry.label} down`}
                      onClick={() => moveDisplayOrder(entry.id, 1)}
                      className="rounded px-1.5 py-0.5 hover:bg-muted disabled:opacity-35"
                    >
                      Down
                    </button>
                    {promoted ? (
                      <button
                        type="button"
                        onClick={() => onDemotePort(promoted.portId)}
                        className="rounded bg-muted/70 px-2 py-0.5 hover:bg-selected"
                      >
                        Demote port ({promoted.suppliedBy})
                      </button>
                    ) : entry.slot === 'parameter' ? (
                      <button
                        type="button"
                        onClick={() =>
                          onPromoteParameter({
                            portId: `port:${entry.id}`,
                            direction: 'input',
                            parameterPath: `components.${entry.id}.value`,
                            componentId: entry.id,
                            shapeId: 'theorem.scalar.v1',
                            suppliedBy: 'local_override',
                          })
                        }
                        className="rounded bg-muted/70 px-2 py-0.5 hover:bg-selected"
                      >
                        Promote to port
                      </button>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>

          <form onSubmit={attachToolInScope} className="flex items-center gap-1.5">
            <label className="sr-only" htmlFor={`attach-tool-${nodeId}`}>
              Attach tool in scope
            </label>
            <input
              id={`attach-tool-${nodeId}`}
              type="text"
              value={newToolId}
              onChange={(event) => setNewToolId(event.target.value)}
              placeholder="Attach tool capability in scope (no scheduled node)"
              className="flex-1 rounded bg-muted/60 px-2.5 py-1.5 focus:outline-1 focus:outline-ring"
            />
            <button
              type="submit"
              className="shrink-0 whitespace-nowrap rounded bg-muted px-2.5 py-1.5 font-medium hover:bg-hover"
            >
              Attach tool
            </button>
          </form>

          <p className="text-[11px] opacity-70" data-slot="tool-scope-summary">
            Tools in scope ({resolution.enabledTools.length}):{' '}
            {resolution.enabledTools.map((t) => `${t.id}@${t.revision}`).join(', ') || 'none'} ·
            scheduledInvocationCreated={String(resolution.scheduledInvocationCreated)}
          </p>

          {graphLispSource ? (
            <div
              className="space-y-2 border-t border-border pt-3"
              data-slot="graph-lisp-source-map"
            >
              <div className="flex items-center justify-between">
                <span className="font-medium">Graph Lisp source view</span>
                <span className="text-[10px] opacity-70">
                  {nodeSpans.length} mapped span(s)
                </span>
              </div>
              {nodeSpans.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {nodeSpans.map((span) => (
                    <button
                      key={`${span.exprId}:${span.portId ?? 'node'}`}
                      type="button"
                      onClick={() => setSelectedSpanExprId(span.exprId)}
                      className={`rounded bg-muted/70 px-1.5 py-0.5 text-[10px] hover:bg-selected ${
                        selectedSpanExprId === span.exprId ? 'font-semibold underline' : ''
                      }`}
                    >
                      {span.portId ? `${span.nodeId}.${span.portId}` : span.nodeId} → L
                      {span.startLine}:{span.startCol}
                    </button>
                  ))}
                </div>
              ) : null}
              <pre className="max-h-40 overflow-auto rounded-md bg-code p-2.5 font-mono text-[11px]">
                {graphLispSource}
              </pre>
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-[11px] opacity-70">
          View folded (presentation only; program content id remains <code>{programContentId}</code>).
        </p>
      )}

      <dialog
        ref={bundleDialogRef}
        aria-labelledby={bundleHeadingId}
        className="w-full max-w-xl rounded-lg border border-separator bg-raised p-4 text-ink shadow-lg"
      >
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h4 id={bundleHeadingId} className="text-sm font-semibold">
              Portable JSON bundle (export / import)
            </h4>
            <button
              type="button"
              onClick={() => closeDialogSafe(bundleDialogRef.current)}
              className="rounded border px-2 py-0.5"
            >
              Close
            </button>
          </div>
          <label className="block space-y-1">
            <span>Bundle JSON (credentials stripped; import never auto-executes)</span>
            <textarea
              rows={10}
              value={bundleJson}
              onChange={(event) => setBundleJson(event.target.value)}
              className="w-full rounded border p-2 font-mono text-[11px]"
            />
          </label>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleValidateImport}
              className="rounded border px-3 py-1 font-medium"
            >
              Validate &amp; import (inert)
            </button>
            {importReport ? (
              <span role="status" aria-live="polite" className="text-[11px]">
                valid={String(importReport.valid)} · autoExecuted=
                {String(importReport.autoExecuted)} · missingCapabilities=
                {importReport.missingCapabilities.length}
              </span>
            ) : null}
          </div>
        </div>
      </dialog>
    </section>
  )
}
