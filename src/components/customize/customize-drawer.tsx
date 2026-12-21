// SOURCING: Customize authoring drawer/workspace for any customizable role instance
// (`V1-02..V1-06`, `BS-004..BS-006`). Reopenable independently of any chat,
// exposes source/manifest inspection, real fixture evaluation, side-by-side compare
// preview, inert install (`Save for later`), explicit `Use here` / `My project` scope
// selection, and auto-generated typed settings controls.
import {
  Blocks,
  Check,
  Eye,
  FileCode2,
  LayoutPanelLeft,
  Play,
  Save,
  X,
} from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useBlockReuseStore } from '@/lib/blocks/reuse/store'
import type { ArrangementRemovalOutcome } from '@/lib/customize/arrangement-layout'
import {
  activateCustomizeBinding,
  authorCustomizeDraft,
  evaluateCustomizeDraft,
  installCustomizeVariant,
} from '@/lib/customize/authoring'
import { getCustomizeClient } from '@/lib/customize/client'
import {
  REVIEW_REQUIRED_OPERATIONS,
  REVIEW_ROLE_ID,
  REVIEW_ROLE_VERSION,
  describeWinningRule,
} from '@/lib/customize/contracts'
import type { BundleSettingSpec } from '@/lib/customize/contracts'
import { useCustomizeStore } from '@/lib/customize/store'
import { ArrangementSurface } from './arrangement-surface'

export interface CustomizeDrawerProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly onSettingsApplied?: (
    settingsRef: string,
    values: Record<string, unknown>,
  ) => void
  readonly onRecoverLayout?: () => void
}

export function CustomizeDrawer({
  open,
  onClose,
  onSettingsApplied,
  onRecoverLayout,
}: CustomizeDrawerProps) {
  const store = useCustomizeStore()
  const activeDraft = store.activeDraftId
    ? store.drafts[store.activeDraftId]
    : undefined
  const resolution = store.resolutions[store.activeInstanceId]
  const idPrefix = useId()

  const [moduleId, setModuleId] = useState(
    activeDraft?.bundle.moduleId ?? 'review.custom-variant',
  )
  const [name, setName] = useState(activeDraft?.draft.request ?? 'Custom review view')
  const [indexJs, setIndexJs] = useState(
    activeDraft?.bundle.files['index.js'] ?? '',
  )
  const [indexHtml, setIndexHtml] = useState(
    activeDraft?.bundle.files['index.html'] ??
      '<!doctype html><html><body><div id="root"></div></body></html>',
  )
  const [exportFn, setExportFn] = useState(
    activeDraft?.bundle.exportFunction ?? 'groupChanges',
  )
  const [settingsSchemaJson, setSettingsSchemaJson] = useState(
    JSON.stringify(
      activeDraft?.bundle.settingsSchema ?? [
        {
          name: 'otherLabel',
          label: 'Ungrouped label',
          kind: 'text',
          default: 'Other',
        },
      ],
      null,
      2,
    ),
  )
  const [busy, setBusy] = useState(false)
  const [activeTab, setActiveTab] = useState<'variant' | 'arrangement'>(
    'variant',
  )
  const [arrangementViewportWidth, setArrangementViewportWidth] = useState<
    360 | 1440
  >(360)
  const [feedback, setFeedback] = useState<{
    tone: 'info' | 'error'
    text: string
  } | null>(null)

  useEffect(() => {
    if (!activeDraft) return
    setModuleId(activeDraft.bundle.moduleId)
    setName(activeDraft.draft.request)
    setIndexJs(activeDraft.bundle.files['index.js'] ?? '')
    setIndexHtml(activeDraft.bundle.files['index.html'] ?? '')
    setExportFn(activeDraft.bundle.exportFunction ?? 'groupChanges')
    setSettingsSchemaJson(
      JSON.stringify(activeDraft.bundle.settingsSchema, null, 2),
    )
  }, [activeDraft])

  if (!open) return null

  const client = getCustomizeClient()
  const draftList = Object.values(store.drafts).sort(
    (a, b) => b.updatedAt - a.updatedAt,
  )

  const handleSaveDraft = async () => {
    setBusy(true)
    setFeedback(null)
    try {
      const parsedSchema = JSON.parse(settingsSchemaJson) as BundleSettingSpec[]
      const existingForVariant = store.drafts[`draft-${moduleId}`]
      const authored = await authorCustomizeDraft(client, {
        owner: store.activeOwner,
        instance: store.activeInstanceId,
        projectId: store.activeProjectId,
        roleId: store.activeRoleId || REVIEW_ROLE_ID,
        name,
        requestText: name,
        variantId: moduleId,
        existingDraftRevision: existingForVariant?.draft.draftRevision,
        skipVariantFork: Boolean(existingForVariant),
        expectedRoot: store.root,
        bundleInput: {
          moduleId,
          version: '1.0.0',
          roleId: store.activeRoleId || REVIEW_ROLE_ID,
          roleVersion: REVIEW_ROLE_VERSION,
          entryPoint: 'index.js',
          exportFunction: exportFn,
          files: {
            'module.json': JSON.stringify({
              id: moduleId,
              version: '1.0.0',
              roleId: store.activeRoleId || REVIEW_ROLE_ID,
              roleVersion: REVIEW_ROLE_VERSION,
              operations: [...REVIEW_REQUIRED_OPERATIONS],
              settings: parsedSchema,
            }),
            'index.html': indexHtml,
            'index.js': indexJs,
          },
          settingsSchema: parsedSchema,
          requestedCapabilities: ['scm.read'],
          declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
        },
      })
      store.setRoot(authored.root)
      store.saveDraft({
        draft: authored.draft,
        bundle: authored.bundle,
        revision: authored.revision,
        updatedAt: Date.now(),
      })
      setFeedback({
        tone: 'info',
        text: `Draft saved (${authored.bundle.artifactDigest.slice(0, 19)}…). Reopenable independently of chat.`,
      })
    } catch (err: unknown) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setBusy(false)
    }
  }

  const handleEvaluate = async () => {
    if (!activeDraft) return
    setBusy(true)
    setFeedback(null)
    try {
      const res = await evaluateCustomizeDraft(client, {
        bundle: activeDraft.bundle,
        revision: activeDraft.revision,
      })
      store.setRoot(res.root)
      store.saveDraft({
        ...activeDraft,
        evaluation: res.report,
        updatedAt: Date.now(),
      })
      setFeedback({
        tone: res.installable ? 'info' : 'error',
        text: res.installable
          ? `Evaluation passed (${res.report.passed.length} checks). Ready to preview, save, or activate.`
          : `Evaluation refused: ${res.localEvaluation.errors.join('; ')}`,
      })
    } catch (err: unknown) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setBusy(false)
    }
  }

  const handleStartPreview = async () => {
    if (!activeDraft) return
    setBusy(true)
    setFeedback(null)
    try {
      const sessionId = `preview-${activeDraft.draft.draftId}-${Date.now()}`
      const surfaceId = `compare-${store.activeInstanceId}`
      const res = await client.previewStart({
        draftId: activeDraft.draft.draftId,
        draftRevision: activeDraft.draft.draftRevision,
        mode: 'live_read',
        inputRefs: activeDraft.draft.inputRefs,
        sessionId,
        surfaceId,
      })
      store.setRoot(res.root)
      store.startComparePreview({
        sessionId: res.session.sessionId,
        surfaceId: res.session.surfaceId,
        mode: res.session.mode,
        draftId: activeDraft.draft.draftId,
        bundle: activeDraft.bundle,
        revision: activeDraft.revision,
        journal: [],
      })
      setFeedback({
        tone: 'info',
        text: 'Compare preview started in isolated read-only mode.',
      })
    } catch (err: unknown) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setBusy(false)
    }
  }

  const handleInstallOnly = async () => {
    if (!activeDraft?.evaluation) {
      setFeedback({
        tone: 'error',
        text: 'Evaluate the draft before saving for later.',
      })
      return
    }
    setBusy(true)
    setFeedback(null)
    try {
      const res = await installCustomizeVariant(client, {
        expectedRoot: store.root,
        revision: activeDraft.revision,
        evaluation: activeDraft.evaluation,
        fromDraft: {
          draftId: activeDraft.draft.draftId,
          draftRevision: activeDraft.draft.draftRevision,
        },
      })
      store.setRoot(res.root)
      store.saveDraft({ ...activeDraft, installed: true, updatedAt: Date.now() })
      setFeedback({
        tone: 'info',
        text: 'Saved for later (installed without activating or changing current view).',
      })
    } catch (err: unknown) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setBusy(false)
    }
  }

  const handleBind = async (scopeChoice: 'use_here' | 'my_project') => {
    if (!activeDraft) return
    setBusy(true)
    setFeedback(null)
    try {
      let currentRoot = store.root
      if (!activeDraft.installed) {
        const evalRes = activeDraft.evaluation
          ? {
              report: activeDraft.evaluation,
              installable: activeDraft.evaluation.failed.length === 0,
              root: currentRoot,
              localEvaluation: { ok: true, errors: [] as string[] },
            }
          : await evaluateCustomizeDraft(client, {
              bundle: activeDraft.bundle,
              revision: activeDraft.revision,
            })
        if (!evalRes.installable) {
          throw new Error(
            evalRes.localEvaluation.errors.join('; ') || 'Evaluation failed.',
          )
        }
        const installed = await installCustomizeVariant(client, {
          expectedRoot: evalRes.root,
          revision: activeDraft.revision,
          evaluation: evalRes.report,
          fromDraft: {
            draftId: activeDraft.draft.draftId,
            draftRevision: activeDraft.draft.draftRevision,
          },
        })
        currentRoot = installed.root
        store.setRoot(installed.root)
        store.saveDraft({
          ...activeDraft,
          evaluation: evalRes.report,
          installed: true,
          updatedAt: Date.now(),
        })
      }
      const bound = await activateCustomizeBinding(client, {
        expectedRoot: currentRoot,
        owner: store.activeOwner,
        instance: store.activeInstanceId,
        roleId: store.activeRoleId || REVIEW_ROLE_ID,
        projectId: store.activeProjectId,
        scopeChoice,
        revision: {
          variant: activeDraft.revision.variantId,
          revision: activeDraft.revision.revisionId,
        },
      })
      store.setRoot(bound.root)
      const revDelta = bound.reverse ?? bound.delta
      if (revDelta) store.recordReverseDelta(store.activeInstanceId, revDelta)
      store.stopComparePreview()
      store.triggerResolutionRefresh()
      setFeedback({
        tone: 'info',
        text:
          scopeChoice === 'my_project'
            ? `Activated for My project (${store.activeProjectName ?? store.activeProjectId}).`
            : `Activated for Use here (instance ${store.activeInstanceId}).`,
      })
    } catch (err: unknown) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setBusy(false)
    }
  }

  const settingsRef = `settings:${store.activeInstanceId}`
  const currentSettings = store.settingsByRef[settingsRef] ?? {}

  const handleUpdateSetting = async (key: string, value: unknown) => {
    const nextValues = { ...currentSettings, [key]: value }
    store.setSettingsValues(settingsRef, nextValues)
    onSettingsApplied?.(settingsRef, nextValues)
    try {
      const saved = await client.putSettings(settingsRef, {
        requestId: `settings-${settingsRef}-${Date.now()}`,
        expectedRoot: store.root,
        values: nextValues,
      })
      store.setRoot(saved.root)
      store.setSettingsValues(settingsRef, saved.values)
    } catch {
      // Keep responsive local value; surfaced on next sync.
    }
  }

  const handleExtractAsBlock = async () => {
    if (!activeDraft) return
    setBusy(true)
    setFeedback(null)
    try {
      const extracted = await useBlockReuseStore
        .getState()
        .extractCustomizeBundle({
          bundle: activeDraft.bundle,
          settingsOverrides: currentSettings,
        })
      setFeedback({
        tone: 'info',
        text: `Extracted reusable block ${extracted.definitionId}@${extracted.revisionId} (${extracted.operations.map((o) => o.name).join(', ')}).`,
      })
    } catch (err: unknown) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setBusy(false)
    }
  }

  const handleArrangementRemovalOutcome = (
    outcome: ArrangementRemovalOutcome,
  ) => {
    setFeedback({
      tone: outcome.status === 'committed' ? 'info' : 'error',
      text: outcome.message,
    })
  }

  return (
    <aside
      role="dialog"
      aria-label="Customize this view"
      data-slot="customize-drawer"
      className="flex h-full w-full max-w-md shrink-0 flex-col border-s border-separator bg-sheet text-xs text-ink shadow-lg"
    >
      <header className="flex items-center justify-between gap-2 border-b border-separator bg-raised px-3 py-2">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-medium text-ink">
            Customize this view
          </h2>
          <p className="truncate font-mono text-[11px] text-ink-muted">
            {store.activeRoleId} · instance {store.activeInstanceId}
          </p>
        </div>
        <button
          type="button"
          aria-label="Close customize drawer"
          onClick={onClose}
          className="rounded p-1 text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </header>

      <div
        role="tablist"
        aria-label="Customize sections"
        className="flex shrink-0 items-center gap-1 border-b border-separator bg-raised/70 px-3 py-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'variant'}
          data-slot="drawer-tab-variant"
          onClick={() => setActiveTab('variant')}
          className={
            activeTab === 'variant'
              ? 'flex items-center gap-1 rounded border border-separator bg-sheet px-2 py-1 text-[11px] font-medium text-ink focus-visible:outline-2 focus-visible:outline-focus'
              : 'flex items-center gap-1 rounded px-2 py-1 text-[11px] text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus'
          }
        >
          <FileCode2 aria-hidden="true" className="size-3" />
          Variant &amp; Settings
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'arrangement'}
          data-slot="drawer-tab-arrangement"
          onClick={() => setActiveTab('arrangement')}
          className={
            activeTab === 'arrangement'
              ? 'flex items-center gap-1 rounded border border-separator bg-sheet px-2 py-1 text-[11px] font-medium text-ink focus-visible:outline-2 focus-visible:outline-focus'
              : 'flex items-center gap-1 rounded px-2 py-1 text-[11px] text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus'
          }
        >
          <LayoutPanelLeft aria-hidden="true" className="size-3" />
          Arrangement &amp; Panels
        </button>
      </div>

      {activeTab === 'arrangement' ? (
        <div
          role="tabpanel"
          aria-label="Arrangement & Panels"
          data-slot="drawer-arrangement-panel"
          className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-auto p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-separator bg-raised/50 p-2">
            <div>
              <h3 className="font-medium text-ink">Arrangement &amp; Panels</h3>
              <p className="text-[11px] text-ink-muted">
                Inspect active panels &amp; owned commands, remove optional panels with reflow, or stage required-role replacements safely.
              </p>
            </div>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant={arrangementViewportWidth === 360 ? 'default' : 'outline'}
                size="xs"
                data-slot="drawer-arrangement-narrow"
                onClick={() => setArrangementViewportWidth(360)}
              >
                360px
              </Button>
              <Button
                type="button"
                variant={arrangementViewportWidth === 1440 ? 'default' : 'outline'}
                size="xs"
                data-slot="drawer-arrangement-wide"
                onClick={() => setArrangementViewportWidth(1440)}
              >
                1440px
              </Button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-auto rounded border border-separator">
            <ArrangementSurface
              key={store.arrangementVersion}
              controller={store.arrangementController}
              viewportWidth={arrangementViewportWidth}
              viewportHeight={460}
              onRemovalOutcome={handleArrangementRemovalOutcome}
              onRecover={() => {
                store.resetArrangement()
                onRecoverLayout?.()
                setFeedback({
                  tone: 'info',
                  text: 'Restored default workspace arrangement.',
                })
              }}
            />
          </div>

          {feedback && (
            <div
              role={feedback.tone === 'error' ? 'alert' : 'status'}
              data-slot="customize-drawer-feedback"
              className={
                feedback.tone === 'error'
                  ? 'rounded border border-separator bg-error-container p-2 text-error-ink'
                  : 'rounded border border-separator bg-raised p-2 text-ink-muted'
              }
            >
              {feedback.text}
            </div>
          )}
        </div>
      ) : (
      <>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3">
        {/* Role contract & Why this version */}
        <section className="rounded-md border border-separator bg-raised/50 p-2.5">
          <h3 className="font-medium text-ink">Why this version</h3>
          <p className="mt-1 text-ink-muted">
            {resolution
              ? describeWinningRule(resolution.winningRule, store.activeProjectName)
              : 'Shipped default (original)'}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">
            Contract: <span className="font-mono">{store.activeRoleId}@{REVIEW_ROLE_VERSION}</span> ·
            Required ops:{' '}
            <span className="font-mono">{REVIEW_REQUIRED_OPERATIONS.join(', ')}</span>
          </p>
          <p className="mt-0.5 text-[11px] text-ink-muted">
            Requested reads: <span className="font-mono">scm.read (authorized checkout only)</span>
          </p>
        </section>

        {/* Saved drafts list (reopenable independently of originating chat) */}
        {draftList.length > 0 && (
          <section aria-label="Saved customization drafts">
            <h3 className="mb-1 font-medium text-ink">Saved drafts</h3>
            <ul className="flex flex-col gap-1">
              {draftList.map((entry) => (
                <li key={entry.draft.draftId}>
                  <button
                    type="button"
                    data-draft-id={entry.draft.draftId}
                    onClick={() => store.selectDraft(entry.draft.draftId)}
                    className="flex w-full items-center justify-between gap-2 rounded border border-separator bg-sheet px-2 py-1 text-start hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    <span className="truncate font-mono text-[11px]">
                      {entry.bundle.moduleId}
                    </span>
                    <span className="shrink-0 text-[10px] text-ink-muted">
                      rev {entry.draft.draftRevision}
                      {entry.installed ? ' · installed' : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Draft source & manifest editor */}
        <section className="flex flex-col gap-2">
          <h3 className="flex items-center gap-1.5 font-medium text-ink">
            <FileCode2 aria-hidden="true" className="size-3.5" />
            Variant draft source
          </h3>

          <label htmlFor={`${idPrefix}-module-id`} className="flex flex-col gap-1">
            <span className="text-ink-muted">Module ID (must not start with theorem.)</span>
            <input
              id={`${idPrefix}-module-id`}
              type="text"
              value={moduleId}
              onChange={(e) => setModuleId(e.target.value)}
              className="h-7 rounded border border-separator bg-sheet px-2 font-mono text-xs text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus"
            />
          </label>

          <label htmlFor={`${idPrefix}-name`} className="flex flex-col gap-1">
            <span className="text-ink-muted">Description</span>
            <input
              id={`${idPrefix}-name`}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-7 rounded border border-separator bg-sheet px-2 text-xs text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus"
            />
          </label>

          <label htmlFor={`${idPrefix}-export`} className="flex flex-col gap-1">
            <span className="text-ink-muted">Exported pure function</span>
            <input
              id={`${idPrefix}-export`}
              type="text"
              value={exportFn}
              onChange={(e) => setExportFn(e.target.value)}
              className="h-7 rounded border border-separator bg-sheet px-2 font-mono text-xs text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus"
            />
          </label>

          <label htmlFor={`${idPrefix}-js`} className="flex flex-col gap-1">
            <span className="text-ink-muted">index.js</span>
            <textarea
              id={`${idPrefix}-js`}
              rows={6}
              value={indexJs}
              onChange={(e) => setIndexJs(e.target.value)}
              className="rounded border border-separator bg-sheet p-2 font-mono text-[11px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus"
            />
          </label>

          <label htmlFor={`${idPrefix}-html`} className="flex flex-col gap-1">
            <span className="text-ink-muted">index.html</span>
            <textarea
              id={`${idPrefix}-html`}
              rows={3}
              value={indexHtml}
              onChange={(e) => setIndexHtml(e.target.value)}
              className="rounded border border-separator bg-sheet p-2 font-mono text-[11px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus"
            />
          </label>

          <label htmlFor={`${idPrefix}-settings`} className="flex flex-col gap-1">
            <span className="text-ink-muted">Typed settings schema (JSON)</span>
            <textarea
              id={`${idPrefix}-settings`}
              rows={3}
              value={settingsSchemaJson}
              onChange={(e) => setSettingsSchemaJson(e.target.value)}
              className="rounded border border-separator bg-sheet p-2 font-mono text-[11px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus"
            />
          </label>
        </section>

        {/* Generated typed settings controls */}
        {activeDraft && activeDraft.bundle.settingsSchema.length > 0 && (
          <section
            data-slot="drawer-typed-settings"
            className="flex flex-col gap-2 rounded-md border border-separator bg-raised/40 p-2.5"
          >
            <h3 className="font-medium text-ink">View settings</h3>
            {activeDraft.bundle.settingsSchema.map((spec) => {
              const sid = `${idPrefix}-val-${spec.name}`
              const val = currentSettings[spec.name] ?? spec.default ?? ''
              return (
                <label key={spec.name} htmlFor={sid} className="flex flex-col gap-1">
                  <span className="text-ink-muted">{spec.label}</span>
                  <input
                    id={sid}
                    type={spec.kind === 'number' ? 'number' : 'text'}
                    value={String(val)}
                    onChange={(e) =>
                      void handleUpdateSetting(
                        spec.name,
                        spec.kind === 'number'
                          ? Number(e.target.value)
                          : e.target.value,
                      )
                    }
                    className="h-7 rounded border border-separator bg-sheet px-2 text-xs text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus"
                  />
                </label>
              )
            })}
          </section>
        )}

        {feedback && (
          <div
            role={feedback.tone === 'error' ? 'alert' : 'status'}
            data-slot="customize-drawer-feedback"
            className={
              feedback.tone === 'error'
                ? 'rounded border border-separator bg-error-container p-2 text-error-ink'
                : 'rounded border border-separator bg-raised p-2 text-ink-muted'
            }
          >
            {feedback.text}
          </div>
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-1.5 border-t border-separator bg-raised px-3 py-2">
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy}
          data-slot="drawer-save-draft"
          onClick={() => void handleSaveDraft()}
        >
          <Save aria-hidden="true" className="size-3" />
          Save draft
        </Button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy || !activeDraft}
          data-slot="drawer-evaluate"
          onClick={() => void handleEvaluate()}
        >
          <Play aria-hidden="true" className="size-3" />
          Evaluate
        </Button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy || !activeDraft}
          data-slot="drawer-compare-preview"
          onClick={() => void handleStartPreview()}
        >
          <Eye aria-hidden="true" className="size-3" />
          Compare preview
        </Button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy || !activeDraft?.evaluation}
          data-slot="drawer-save-for-later"
          onClick={() => void handleInstallOnly()}
        >
          Save for later
        </Button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy || !activeDraft}
          data-slot="drawer-use-here"
          onClick={() => void handleBind('use_here')}
        >
          <Check aria-hidden="true" className="size-3" />
          Use here
        </Button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy || !activeDraft}
          data-slot="drawer-extract-block"
          onClick={() => void handleExtractAsBlock()}
        >
          <Blocks aria-hidden="true" className="size-3" />
          Extract as block
        </Button>
        {store.activeProjectId && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={busy || !activeDraft}
            data-slot="drawer-use-project"
            onClick={() => void handleBind('my_project')}
          >
            My project{store.activeProjectName ? ` (${store.activeProjectName})` : ''}
          </Button>
        )}
      </footer>
      </>
      )}
    </aside>
  )
}
