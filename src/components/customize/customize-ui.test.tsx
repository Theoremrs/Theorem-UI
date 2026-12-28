// SOURCING: Mounted React UI integration tests for Gate V1 (`V1-02`, `V1-04`,
// `V1-06`, `V1-10`, `V1-12`, `V1-17`, `V1-18`, `BS-004`, `BS-005`, `BS-011`).
// Verifies CustomizeHostBar outside guest iframe, CustomizeDrawer, ComparePreview
// zero-effect journal, live typed settings, access revocation banner, storage
// warning banner, and keyboard-reachable recovery even when guest/storage fails.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { act, useState } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import * as hostedAppMod from '@/lib/blocks/hosted-app'
import {
  READY_MESSAGE,
  call as rpcCall,
  rpcOver,
} from '@/lib/blocks/sandbox/protocol'
import type { PageMethods } from '@/lib/blocks/sandbox/protocol'
import {
  buildReviewFeedbackItem,
  setReviewDraftStorage,
  useReviewFeedback,
} from '@/components/code/review-comments'
import type { DurableStorageAdapter } from '@/components/code/review-comments'
import { PageRuntimeProvider } from '@/components/pages/page-runtime'
import { buildArtifactBundle } from '@/lib/customize/authoring'
import {
  BROWSER_TARGET_PROFILE,
  GENESIS_CURSOR,
  REVIEW_REQUIRED_OPERATIONS,
  REVIEW_ROLE_ID,
  REVIEW_ROLE_VERSION,
} from '@/lib/customize/contracts'
import type { CustomizeArtifactBundle } from '@/lib/customize/contracts'
import { createScopedReviewBridge } from '@/lib/customize/review-bridge'
import { useCustomizeStore } from '@/lib/customize/store'
import { setCustomizeClientOverride } from '@/lib/customize/client'
import type { CustomizeClient } from '@/lib/customize/client'
import { builtin } from '@/lib/modules/registry'
import type { ModuleViewProps } from '@/lib/modules/registry'
import { BundleSandboxedView } from './bundle-sandbox'
import { ComparePreview } from './compare-preview'
import { CustomizeDrawer } from './customize-drawer'
import { CustomizeHostBar } from './customize-host-bar'
import { RoleModuleHost } from './role-module-host'

beforeEach(() => {
  useCustomizeStore.getState().reset()
  setCustomizeClientOverride(undefined)
})

afterEach(() => {
  cleanup()
  setCustomizeClientOverride(undefined)
})

describe('V1-02, V1-17 & BS-011: Trusted Out-of-Guest CustomizeHostBar & Keyboard Recovery', () => {
  test('renders Customize this view, Why this version, typed settings, and keyboard-reachable Recovery controls outside guest area', async () => {
    let openedCustomize = false
    let usedOriginal = false
    let inherited = false
    let undid = false
    let recoveredSession = false
    const updatedSettings: Record<string, unknown> = {}

    const view = await render(
      <CustomizeHostBar
        roleId={REVIEW_ROLE_ID}
        instanceId="review"
        projectName="Project Alpha"
        activeModuleId="review.grouped-db49b7d4"
        isCustomized
        sessionRecoveryActive={false}
        hasUndoDelta
        pendingSwap={false}
        settingsSchema={[
          {
            name: 'otherLabel',
            label: 'Ungrouped label',
            kind: 'text',
            default: 'Other',
          },
        ]}
        settingsValues={{ otherLabel: 'Other' }}
        onOpenCustomize={() => {
          openedCustomize = true
        }}
        onUseOriginal={() => {
          usedOriginal = true
        }}
        onInherit={() => {
          inherited = true
        }}
        onUndo={() => {
          undid = true
        }}
        onRecoverSession={() => {
          recoveredSession = true
        }}
        onSettingChange={(name, value) => {
          updatedSettings[name] = value
        }}
      />,
    )

    // Customize this view button is reachable
    const customizeBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-slot="customize-this-view-btn"]',
    )
    expect(customizeBtn).not.toBeNull()
    expect(customizeBtn?.textContent).toContain('Customize this view')
    await act(async () => {
      customizeBtn?.click()
    })
    expect(openedCustomize).toBe(true)

    // Why this version toggles scope explanation
    const whyBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-slot="customize-why-toggle"]',
    )
    await act(async () => {
      whyBtn?.click()
    })
    expect(
      view.container.querySelector('[data-slot="customize-why-panel"]'),
    ).not.toBeNull()

    // Auto-generated typed setting control updates immediately (no model call!)
    const settingInput = view.container.querySelector<HTMLInputElement>(
      'input[data-setting-name="otherLabel"]',
    )
    expect(settingInput).not.toBeNull()
    expect(settingInput?.value).toBe('Other')
    await act(async () => {
      if (settingInput) {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set
        setter?.call(settingInput, 'Root-db49b7d4')
        settingInput.dispatchEvent(new Event('input', { bubbles: true }))
        settingInput.dispatchEvent(new Event('change', { bubbles: true }))
      }
    })
    expect(updatedSettings.otherLabel).toBe('Root-db49b7d4')

    // Recovery menu exposes all 4 escape hatches outside any guest iframe
    const recoveryToggle = view.container.querySelector<HTMLButtonElement>(
      '[data-slot="customize-recovery-toggle"]',
    )
    await act(async () => {
      recoveryToggle?.click()
    })
    const useOrigBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-slot="recovery-use-original"]',
    )
    const inheritBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-slot="recovery-inherit"]',
    )
    const undoBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-slot="recovery-undo"]',
    )
    const recoverBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-slot="recovery-recover-session"]',
    )
    expect(useOrigBtn).not.toBeNull()
    expect(inheritBtn).not.toBeNull()
    expect(undoBtn).not.toBeNull()
    expect(recoverBtn).not.toBeNull()

    await act(async () => {
      useOrigBtn?.click()
      inheritBtn?.click()
      undoBtn?.click()
      recoverBtn?.click()
    })
    expect(usedOriginal).toBe(true)
    expect(inherited).toBe(true)
    expect(undid).toBe(true)
    expect(recoveredSession).toBe(true)
  })
})

describe('V1-04 & BS-005: Side-by-Side ComparePreview Zero-Effect Isolation UI', () => {
  test('renders stock alongside candidate, counts the effects it blocked, and Cancel closes cleanly', async () => {
    const bundle = await buildArtifactBundle({
      moduleId: 'review.grouped-compare',
      files: {
        'index.html':
          '<!doctype html><html><body><div id="root">Candidate</div></body></html>',
        'index.js': 'export function groupChanges(p) { return p.files }',
      },
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })

    const bridge = createScopedReviewBridge({
      projectId: 'proj-a',
      workspaceId: 'ws-a',
      repoId: 'repo-a',
      worktreeId: '/tmp/web/project',
      previewMode: true,
    })

    // Trigger a blocked stage attempt in preview mode
    await bridge.host.forbidden('stage', { path: 'src/core.rs' })

    let cancelled = false
    const view = await render(
      <ComparePreview
        stockView={
          <div data-slot="stock-review-stub">Stock Review Content</div>
        }
        candidateBundle={bundle}
        candidateBridge={bridge.host}
        candidateSettings={{ otherLabel: 'Other' }}
        journal={bridge.previewJournal}
        projectId="proj-a"
        projectName="Project Alpha"
        installable
        onSaveForLater={() => {}}
        onUseHere={() => {}}
        onUseInProject={() => {}}
        onCancel={() => {
          cancelled = true
        }}
      />,
    )

    expect(
      view.container.querySelector('[data-slot="compare-stock-pane"]')
        ?.textContent,
    ).toContain('Stock Review Content')
    expect(
      view.container.querySelector('[data-slot="compare-candidate-pane"]')
        ?.textContent,
    ).toContain('review.grouped-compare')
    expect(
      view.container.querySelector('[data-slot="preview-isolation-badge"]')
        ?.textContent,
    ).toContain('Blocked effects: 1')
    expect(
      view.container.querySelector('[data-slot="preview-journal"]')
        ?.textContent,
    ).toContain('[BLOCKED] stage')

    const cancelBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-slot="preview-cancel"]',
    )
    await act(async () => {
      cancelBtn?.click()
    })
    expect(cancelled).toBe(true)
  })
})

describe('V1-10 & BS-011: Access Revocation UI in BundleSandboxedView', () => {
  test('immediately withholds guest iframe and shows explicit reauthorize UI when access is revoked', async () => {
    const bundle = await buildArtifactBundle({
      moduleId: 'review.grouped-revoked',
      files: {
        'index.html':
          '<!doctype html><html><body><div id="root"></div></body></html>',
        'index.js': 'export function groupChanges(p) { return p.files }',
      },
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })
    const bridge = createScopedReviewBridge({
      projectId: 'proj-a',
      workspaceId: 'ws-a',
      repoId: 'repo-a',
      worktreeId: '/tmp/web/project',
    })

    let reauthorized = false
    const view = await render(
      <BundleSandboxedView
        bundle={bundle}
        reviewBridge={bridge.host}
        settings={{}}
        revokedReason="403 Forbidden: project read grant revoked"
        onReauthorize={() => {
          reauthorized = true
        }}
      />,
    )

    const revokedEl = view.container.querySelector(
      '[data-slot="review-access-revoked"]',
    )
    expect(revokedEl).not.toBeNull()
    expect(revokedEl?.textContent).toContain('Access revoked')
    expect(revokedEl?.textContent).toContain('403 Forbidden')
    // Must NOT mount any guest iframe while revoked!
    expect(view.container.querySelector('iframe')).toBeNull()

    const reauthBtn = revokedEl?.querySelector('button')
    await act(async () => {
      reauthBtn?.click()
    })
    expect(reauthorized).toBe(true)
  })
})

describe('V1-02 & BS-004: CustomizeDrawer Contract Display & Scope Controls', () => {
  test('displays role contract, required operations, requested reads, Use here default, and explicit My project with project name', async () => {
    useCustomizeStore.getState().openDrawer({
      roleId: REVIEW_ROLE_ID,
      instanceId: 'review',
      projectId: 'proj-alpha',
      projectName: 'Alpha Workspace',
      workspaceId: 'ws-alpha',
      owner: 'alice',
    })

    const view = await render(<CustomizeDrawer open onClose={() => {}} />)

    const drawer = view.container.querySelector(
      '[data-slot="customize-drawer"]',
    )
    expect(drawer).not.toBeNull()
    expect(drawer?.textContent).toContain('theorem.code.review@1.0.0')
    expect(drawer?.textContent).toContain('showDiff')
    expect(drawer?.textContent).toContain('attach')
    expect(drawer?.textContent).toContain('scm.read')
    expect(
      view.container.querySelector('[data-slot="drawer-use-here"]')
        ?.textContent,
    ).toContain('Use here')
    expect(
      view.container.querySelector('[data-slot="drawer-use-project"]')
        ?.textContent,
    ).toContain('My project (Alpha Workspace)')
  })
})

describe('V1-17 & BS-011: Mounted RoleModuleHost resolves stock & authored variant via same path and recovers when storage fails', () => {
  test('resolves authored variant through theorem-customize and recovers to original via out-of-guest Recovery even when customize store throws', async () => {
    const bundle: CustomizeArtifactBundle = await buildArtifactBundle({
      moduleId: 'review.author-mounted',
      files: {
        'index.html':
          '<!doctype html><html><body><div id="root">Mounted Custom</div></body></html>',
        'index.js': 'export function groupChanges(p) { return p.files }',
      },
      settingsSchema: [
        {
          name: 'otherLabel',
          label: 'Ungrouped label',
          kind: 'text',
          default: 'Other',
        },
      ],
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })

    let failRestoreStorage = false
    const fakeClient = {
      ensureInstance: async () => ({
        assignment: {
          instance: 'review',
          role: REVIEW_ROLE_ID,
          contractVersion: REVIEW_ROLE_VERSION,
          original: {
            moduleId: REVIEW_ROLE_ID,
            version: REVIEW_ROLE_VERSION,
            artifactDigest: 'sha256:theorem.code.review.shipped.v1',
          },
        },
        root: GENESIS_CURSOR,
      }),
      targetDescribe: async () => ({
        operation: 'customize.target.describe' as const,
        root: GENESIS_CURSOR,
        contract: {
          roleId: REVIEW_ROLE_ID,
          version: REVIEW_ROLE_VERSION,
          label: 'Review',
          requiredOperations: REVIEW_REQUIRED_OPERATIONS.map((id) => ({
            actionId: id,
            label: id,
          })),
          fallback: {
            moduleId: REVIEW_ROLE_ID,
            version: REVIEW_ROLE_VERSION,
            artifactDigest: 'sha256:theorem.code.review.shipped.v1',
          },
        },
        resolution: {
          role: REVIEW_ROLE_ID,
          instance: 'review',
          desired: { variant: 'review.author-mounted', revision: 'rev-1' },
          // Matches real Rust `theorem_customize::resolve` (`effective.moduleId === REVIEW_ROLE_ID`)!
          effective: {
            moduleId: REVIEW_ROLE_ID,
            version: bundle.version,
            artifactDigest: bundle.artifactDigest,
          },
          effectiveRevision: {
            variant: 'review.author-mounted',
            revision: 'rev-1',
          },
          roleVersion: REVIEW_ROLE_VERSION,
          requestedScope: null,
          effectiveScope: {
            kind: 'instance' as const,
            owner: 'alice',
            instance: 'review',
          },
          bindingRoot: GENESIS_CURSOR,
          target: BROWSER_TARGET_PROFILE,
          winningRule: {
            kind: 'override' as const,
            scope: {
              kind: 'instance' as const,
              owner: 'alice',
              instance: 'review',
            },
            revision: { variant: 'review.author-mounted', revision: 'rev-1' },
          },
          fallbacks: [],
        },
        unavailableServices: [],
        assignment: null,
        source: {
          kind: 'composition_recipe' as const,
          recipeId: 'theorem.code.review.recipe.v1',
        },
        settings: [],
        withheldSettings: [],
        fixtures: [],
        requiredOperations: [],
        optionalOperations: [],
        observability: {
          role: REVIEW_ROLE_ID,
          instance: 'review',
          effective: {
            moduleId: REVIEW_ROLE_ID,
            version: bundle.version,
            artifactDigest: bundle.artifactDigest,
          },
          winningRule: {
            kind: 'override' as const,
            scope: {
              kind: 'instance' as const,
              owner: 'alice',
              instance: 'review',
            },
            revision: { variant: 'review.author-mounted', revision: 'rev-1' },
          },
          fallbacks: [],
        },
      }),
      getBundle: async () => bundle,
      getSettings: async () => ({
        settingsRef: 'settings:review',
        values: { otherLabel: 'Other' },
        root: GENESIS_CURSOR,
      }),
      reconcileActivations: async () => ({
        reconciled: [],
        root: GENESIS_CURSOR,
      }),
      restore: async () => {
        if (failRestoreStorage) throw new Error('customize_store_unavailable')
        return { operation: 'customize.restore' as const, root: GENESIS_CURSOR }
      },
    } as unknown as CustomizeClient

    setCustomizeClientOverride(fakeClient)

    const def = builtin({
      id: REVIEW_ROLE_ID,
      label: 'Review',
      Component: () => <div>Stock Review</div>,
    })
    const moduleView: ModuleViewProps = {
      instanceId: 'review',
      path: 'review',
      settings: {},
      inputs: {},
      output: () => {},
      emit: () => {},
      arranging: false,
    }

    const rendered = await render(
      <PageRuntimeProvider>
        <RoleModuleHost
          definition={def}
          view={moduleView}
          renderStock={() => (
            <div data-slot="stock-review-live">Stock Review Live</div>
          )}
        />
      </PageRuntimeProvider>,
    )

    // Resolves to authored variant `review.author-mounted`
    await waitFor(
      () =>
        rendered.container
          .querySelector('[data-slot="role-module-host"]')
          ?.getAttribute('data-active-module-id') === 'review.author-mounted',
    )

    // Inject backend storage failure and trigger out-of-guest Use original recovery!
    failRestoreStorage = true
    const recoveryToggle = rendered.container.querySelector<HTMLButtonElement>(
      '[data-slot="customize-recovery-toggle"]',
    )
    await act(async () => {
      recoveryToggle?.click()
    })
    const useOriginal = rendered.container.querySelector<HTMLButtonElement>(
      '[data-slot="recovery-use-original"]',
    )
    await act(async () => {
      useOriginal?.click()
    })

    // Host immediately recovers to shipped stock Review even though storage threw!
    await waitFor(
      () =>
        rendered.container.querySelector('[data-slot="stock-review-live"]') !==
        null,
    )
    expect(
      rendered.container
        .querySelector('[data-slot="role-module-host"]')
        ?.getAttribute('data-active-module-id'),
    ).toBe(REVIEW_ROLE_ID)
  })

  test('V1-01 negative control: withheld role contract surfaces unknown-role diagnostic with zero hardcoded stock success', async () => {
    const { CustomizeRefusalError } = await import('@/lib/customize/contracts')
    const withheldClient = {
      ensureInstance: async () => {
        throw new CustomizeRefusalError(422, {
          error: 'customize_refused',
          operation: 'customize.instances.ensure',
          code: 'role_incompatible',
          message: 'no contract is published for role theorem.code.review',
        })
      },
      targetDescribe: async () => {
        throw new CustomizeRefusalError(422, {
          error: 'customize_refused',
          operation: 'customize.target.describe',
          code: 'role_incompatible',
          message: 'no contract is published for role theorem.code.review',
        })
      },
      reconcileActivations: async () => ({
        reconciled: [],
        root: GENESIS_CURSOR,
      }),
    } as unknown as CustomizeClient

    setCustomizeClientOverride(withheldClient)

    const def = builtin({
      id: REVIEW_ROLE_ID,
      label: 'Review',
      Component: () => <div>Stock Review</div>,
    })
    const moduleView: ModuleViewProps = {
      instanceId: 'review',
      path: 'review',
      settings: {},
      inputs: {},
      output: () => {},
      emit: () => {},
      arranging: false,
    }

    const rendered = await render(
      <PageRuntimeProvider>
        <RoleModuleHost
          definition={def}
          view={moduleView}
          renderStock={() => (
            <div data-slot="stock-review-live">Stock Review Live</div>
          )}
        />
      </PageRuntimeProvider>,
    )

    await waitFor(
      () =>
        rendered.container.querySelector(
          '[data-slot="customize-unknown-role"]',
        ) !== null,
    )
    expect(
      rendered.container.querySelector('[data-slot="stock-review-live"]'),
    ).toBeNull()
    expect(
      rendered.container.querySelector('[data-slot="customize-unknown-role"]')
        ?.textContent,
    ).toContain('no contract is published for role theorem.code.review')
  })

  test('V1-12 & BS-008: Mounted RoleModuleHost aborts swap and keeps stock Review live when local draft checkpoint write fails', async () => {
    let failCheckpointWrites = false
    const backing = new Map<string, string>()
    const fakeStorage: DurableStorageAdapter = {
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => {
        if (failCheckpointWrites)
          throw new Error('QuotaExceededError: checkpoint disk full')
        backing.set(k, v)
      },
      removeItem: (k) => {
        backing.delete(k)
      },
    }
    setReviewDraftStorage(fakeStorage)
    useReviewFeedback.getState().hydrateForAccount('alice')
    useReviewFeedback.getState().add(
      buildReviewFeedbackItem({
        id: 'fb-ckpt-live',
        draftKey: 'draft-ckpt',
        accountId: 'alice',
        source: { kind: 'working', workspaceId: 'ws-a' },
        filePath: 'src/core.rs',
        startLine: 2,
        endLine: 2,
        side: 'additions',
        text: 'Unsent draft protected by pre-swap checkpoint',
        excerpt: '+protected',
      }),
    )

    // Force checkpoint failure BEFORE mounting custom variant swap
    failCheckpointWrites = true

    const bundle: CustomizeArtifactBundle = await buildArtifactBundle({
      moduleId: 'review.ckpt-abort-test',
      files: {
        'index.html':
          '<!doctype html><html><body><div id="root">Should Abort</div></body></html>',
        'index.js': 'export function groupChanges(p) { return p.files }',
      },
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })

    const fakeClient = {
      ensureInstance: async () => ({
        assignment: {
          instance: 'review',
          role: REVIEW_ROLE_ID,
          contractVersion: REVIEW_ROLE_VERSION,
          original: {
            moduleId: REVIEW_ROLE_ID,
            version: REVIEW_ROLE_VERSION,
            artifactDigest: 'sha256:theorem.code.review.shipped.v1',
          },
        },
        root: GENESIS_CURSOR,
      }),
      targetDescribe: async () => ({
        operation: 'customize.target.describe' as const,
        root: GENESIS_CURSOR,
        contract: {
          roleId: REVIEW_ROLE_ID,
          version: REVIEW_ROLE_VERSION,
          label: 'Review',
          requiredOperations: REVIEW_REQUIRED_OPERATIONS.map((id) => ({
            actionId: id,
            label: id,
          })),
          fallback: {
            moduleId: REVIEW_ROLE_ID,
            version: REVIEW_ROLE_VERSION,
            artifactDigest: 'sha256:theorem.code.review.shipped.v1',
          },
        },
        resolution: {
          role: REVIEW_ROLE_ID,
          instance: 'review',
          desired: { variant: 'review.ckpt-abort-test', revision: 'rev-1' },
          effective: {
            moduleId: REVIEW_ROLE_ID,
            version: bundle.version,
            artifactDigest: bundle.artifactDigest,
          },
          effectiveRevision: {
            variant: 'review.ckpt-abort-test',
            revision: 'rev-1',
          },
          roleVersion: REVIEW_ROLE_VERSION,
          requestedScope: null,
          effectiveScope: {
            kind: 'instance' as const,
            owner: 'alice',
            instance: 'review',
          },
          bindingRoot: GENESIS_CURSOR,
          target: BROWSER_TARGET_PROFILE,
          winningRule: {
            kind: 'override' as const,
            scope: {
              kind: 'instance' as const,
              owner: 'alice',
              instance: 'review',
            },
            revision: { variant: 'review.ckpt-abort-test', revision: 'rev-1' },
          },
          fallbacks: [],
        },
        unavailableServices: [],
        assignment: null,
        source: {
          kind: 'composition_recipe' as const,
          recipeId: 'theorem.code.review.recipe.v1',
        },
        settings: [],
        withheldSettings: [],
        fixtures: [],
        requiredOperations: [],
        optionalOperations: [],
        observability: {
          role: REVIEW_ROLE_ID,
          instance: 'review',
          effective: {
            moduleId: REVIEW_ROLE_ID,
            version: bundle.version,
            artifactDigest: bundle.artifactDigest,
          },
          winningRule: {
            kind: 'override' as const,
            scope: {
              kind: 'instance' as const,
              owner: 'alice',
              instance: 'review',
            },
            revision: { variant: 'review.ckpt-abort-test', revision: 'rev-1' },
          },
          fallbacks: [],
        },
      }),
      getBundle: async () => bundle,
      getSettings: async () => ({
        settingsRef: 'settings:review',
        values: {},
        root: GENESIS_CURSOR,
      }),
      reconcileActivations: async () => ({
        reconciled: [],
        root: GENESIS_CURSOR,
      }),
      observeActivation: async () => ({
        attempt: {
          attemptId: 'att-abort',
          requestId: 'req-abort',
          candidate: { kind: 'builtin' as const },
          targets: ['review'],
          expectedRoot: GENESIS_CURSOR,
          stage: 'failed' as const,
          checkpoints: [],
          perTarget: {},
        },
        lastWorkingPromoted: false,
        root: GENESIS_CURSOR,
      }),
    } as unknown as CustomizeClient

    setCustomizeClientOverride(fakeClient)

    const def = builtin({
      id: REVIEW_ROLE_ID,
      label: 'Review',
      Component: () => <div>Stock Review</div>,
    })
    const moduleView: ModuleViewProps = {
      instanceId: 'review',
      path: 'review',
      settings: {},
      inputs: {},
      output: () => {},
      emit: () => {},
      arranging: false,
    }

    const rendered = await render(
      <PageRuntimeProvider>
        <RoleModuleHost
          definition={def}
          view={moduleView}
          renderStock={() => (
            <div data-slot="stock-review-live">Stock Review Live</div>
          )}
        />
      </PageRuntimeProvider>,
    )

    // Allow async targetDescribe + stageSwap checkpoint attempt to run
    await new Promise((r) => setTimeout(r, 80))

    // Swap aborted before replacing stock Review; stock remains live & draft survives!
    expect(
      rendered.container.querySelector('[data-slot="stock-review-live"]'),
    ).not.toBeNull()
    expect(
      rendered.container
        .querySelector('[data-slot="role-module-host"]')
        ?.getAttribute('data-active-module-id'),
    ).toBe(REVIEW_ROLE_ID)
    expect(useReviewFeedback.getState().forDraft('draft-ckpt')).toHaveLength(1)
    failCheckpointWrites = false
  })

  test('V1-02, V1-04 & V1-15: RoleModuleHost hydrates authoritative server root on initial describe, preserves new root across restore (never clobbered by echoed context.bindingRoot), and live-updates ComparePreview journal', async () => {
    let serverRoot: typeof GENESIS_CURSOR = {
      root: Array.from({ length: 32 }, (_, i) => (i === 0 ? 0xaa : 0x11)),
      txnId: 0,
    }
    const nextServerRoot = () => {
      serverRoot = {
        root: Array.from({ length: 32 }, (_, i) =>
          i === 0 ? 0xbb : (serverRoot.txnId + 1) & 0xff,
        ),
        txnId: serverRoot.txnId + 1,
      }
      return serverRoot
    }

    const bundle = await buildArtifactBundle({
      moduleId: 'review.root-and-journal',
      files: {
        'index.html':
          '<!doctype html><html><body><div id="root">Preview</div></body></html>',
        'index.js': 'export function groupChanges(p) { return p.files }',
      },
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })

    const fakeClient = {
      ensureInstance: async () => ({
        assignment: {
          instance: 'review',
          role: REVIEW_ROLE_ID,
          contractVersion: REVIEW_ROLE_VERSION,
          original: {
            moduleId: REVIEW_ROLE_ID,
            version: REVIEW_ROLE_VERSION,
            artifactDigest: 'sha256:theorem.code.review.shipped.v1',
          },
        },
        root: serverRoot,
      }),
      targetDescribe: async (input: {
        context: { bindingRoot: typeof GENESIS_CURSOR }
      }) => ({
        operation: 'customize.target.describe' as const,
        root: serverRoot,
        contract: {
          roleId: REVIEW_ROLE_ID,
          version: REVIEW_ROLE_VERSION,
          label: 'Review',
          requiredOperations: REVIEW_REQUIRED_OPERATIONS.map((id) => ({
            actionId: id,
            label: id,
          })),
          fallback: {
            moduleId: REVIEW_ROLE_ID,
            version: REVIEW_ROLE_VERSION,
            artifactDigest: 'sha256:theorem.code.review.shipped.v1',
          },
        },
        resolution: {
          role: REVIEW_ROLE_ID,
          instance: 'review',
          desired: null,
          effective: {
            moduleId: REVIEW_ROLE_ID,
            version: REVIEW_ROLE_VERSION,
            artifactDigest: 'sha256:theorem.code.review.shipped.v1',
          },
          effectiveRevision: null,
          roleVersion: REVIEW_ROLE_VERSION,
          requestedScope: null,
          effectiveScope: null,
          // Echoes caller's context.bindingRoot just like real Rust `resolve.rs:439`!
          bindingRoot: input.context.bindingRoot,
          target: BROWSER_TARGET_PROFILE,
          winningRule: { kind: 'shipped_fallback' as const },
          fallbacks: [],
        },
        unavailableServices: [],
        assignment: null,
        source: {
          kind: 'composition_recipe' as const,
          recipeId: 'theorem.code.review.recipe.v1',
        },
        settings: [],
        withheldSettings: [],
        fixtures: [],
        requiredOperations: [],
        optionalOperations: [],
        observability: {
          role: REVIEW_ROLE_ID,
          instance: 'review',
          effective: {
            moduleId: REVIEW_ROLE_ID,
            version: REVIEW_ROLE_VERSION,
            artifactDigest: 'sha256:theorem.code.review.shipped.v1',
          },
          winningRule: { kind: 'shipped_fallback' as const },
          fallbacks: [],
        },
      }),
      reconcileActivations: async () => ({ reconciled: [], root: serverRoot }),
      restore: async (input: {
        expectedRoot: typeof GENESIS_CURSOR
        context: { bindingRoot: typeof GENESIS_CURSOR }
      }) => {
        if (
          input.expectedRoot.txnId !== serverRoot.txnId ||
          input.expectedRoot.root[0] !== serverRoot.root[0]
        ) {
          throw new Error('409 stale_root')
        }
        const newRoot = nextServerRoot()
        return {
          operation: 'customize.restore' as const,
          root: newRoot,
          resolution: {
            role: REVIEW_ROLE_ID,
            instance: 'review',
            desired: null,
            effective: {
              moduleId: REVIEW_ROLE_ID,
              version: REVIEW_ROLE_VERSION,
              artifactDigest: 'sha256:theorem.code.review.shipped.v1',
            },
            effectiveRevision: null,
            roleVersion: REVIEW_ROLE_VERSION,
            requestedScope: null,
            effectiveScope: null,
            // Echoes pre-restore context.bindingRoot!
            bindingRoot: input.context.bindingRoot,
            target: BROWSER_TARGET_PROFILE,
            winningRule: { kind: 'shipped_fallback' as const },
            fallbacks: [],
          },
        }
      },
    } as unknown as CustomizeClient

    setCustomizeClientOverride(fakeClient)

    const def = builtin({
      id: REVIEW_ROLE_ID,
      label: 'Review',
      Component: () => <div>Stock Review</div>,
    })
    const moduleView: ModuleViewProps = {
      instanceId: 'review',
      path: 'review',
      settings: {},
      inputs: {},
      output: () => {},
      emit: () => {},
      arranging: false,
    }

    const rendered = await render(
      <PageRuntimeProvider>
        <RoleModuleHost
          definition={def}
          view={moduleView}
          renderStock={() => (
            <div data-slot="stock-review-live">Stock Review Live</div>
          )}
        />
      </PageRuntimeProvider>,
    )

    // 1. Initial load hydrates store.root to non-zero `serverRoot` (NOT GENESIS_CURSOR)!
    await waitFor(() => useCustomizeStore.getState().root.root[0] === 0xaa)

    // 2. Clicking Use original advances store.root to txnId=1 (0xbb) and NEVER clobbers it back to 0xaa!
    const recoveryToggle = rendered.container.querySelector<HTMLButtonElement>(
      '[data-slot="customize-recovery-toggle"]',
    )
    await act(async () => {
      recoveryToggle?.click()
    })
    const useOriginal = rendered.container.querySelector<HTMLButtonElement>(
      '[data-slot="recovery-use-original"]',
    )
    await act(async () => {
      useOriginal?.click()
    })
    await waitFor(() => useCustomizeStore.getState().root.txnId === 1)
    expect(useCustomizeStore.getState().root.root[0]).toBe(0xbb)

    // 3. Live ComparePreview updates Blocked effects badge & journal when appendPreviewJournal fires!
    await act(async () => {
      useCustomizeStore.getState().startComparePreview({
        sessionId: 'sess-live-j',
        surfaceId: `compare-${rendered.container
          .querySelector('[data-slot="role-module-host"]')
          ?.getAttribute('data-instance-id')}`,
        mode: 'live_read',
        draftId: 'draft-live-j',
        bundle,
        revision: {
          revisionId: 'rev-live-j',
          variantId: 'review.root-and-journal',
          schemaVersion: 'theorem.customize.v1',
          sourceRef: bundle.moduleId,
          sourceDigest: bundle.sourceDigest,
          buildProfile: {},
          artifacts: [
            {
              renderer: 'web',
              runtime: 'browser',
              artifactDigest: bundle.artifactDigest,
            },
          ],
          roleVersion: REVIEW_ROLE_VERSION,
          settingsSchemaVersion: '1.0.0',
          sourceLicense: null,
          modes: ['replace_presentation'],
          operations: [...REVIEW_REQUIRED_OPERATIONS],
          fixtures: [],
          createdBy: { kind: 'human' },
          summary: 'live journal check',
        },
        journal: [],
      })
    })
    expect(
      rendered.container.querySelector('[data-slot="preview-isolation-badge"]')
        ?.textContent,
    ).toContain('Blocked effects: 0')
    await act(async () => {
      useCustomizeStore.getState().appendPreviewJournal({
        timestamp: Date.now(),
        action: 'stage',
        blocked: true,
        simulated: true,
        reason: 'Preview mode refused "stage" with zero owner effects.',
      })
    })
    expect(
      rendered.container.querySelector('[data-slot="preview-isolation-badge"]')
        ?.textContent,
    ).toContain('Blocked effects: 1')
    expect(
      rendered.container.querySelector('[data-slot="preview-journal"]')
        ?.textContent,
    ).toContain('[BLOCKED] stage')
  })

  test('ComparePreview and live RoleModuleHost keep the exact <BlockFrame> <iframe> across preview journal updates and parent PlacedModule re-renders', async () => {
    const hostedSpy = spyOn(
      hostedAppMod,
      'hostedAppDocument',
    ).mockImplementation(
      // The real builder always writes the `net: []` policy the wrapper needs.
      async (html) =>
        `<meta http-equiv="Content-Security-Policy" content="default-src 'none'">${html}`,
    )
    try {
      const bundle = await buildArtifactBundle({
        moduleId: 'review.iframe-stability',
        files: {
          'index.html': '<div id="root"></div>',
          'index.js': 'export function groupChanges(p) { return p.files }',
        },
        declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
      })
      const serverRoot = {
        root: Array.from({ length: 32 }, (_, idx) => (idx === 0 ? 0x55 : 0)),
        txnId: 1,
      }
      const fakeClient = {
        ensureInstance: async () => ({
          assignment: {
            instance: 'review',
            role: REVIEW_ROLE_ID,
            contractVersion: REVIEW_ROLE_VERSION,
            original: {
              moduleId: REVIEW_ROLE_ID,
              version: REVIEW_ROLE_VERSION,
              artifactDigest: 'sha256:theorem.code.review.shipped.v1',
            },
          },
          root: serverRoot,
        }),
        targetDescribe: async (input: {
          context: { bindingRoot: typeof GENESIS_CURSOR }
        }) => ({
          operation: 'customize.target.describe' as const,
          root: serverRoot,
          contract: {
            roleId: REVIEW_ROLE_ID,
            version: REVIEW_ROLE_VERSION,
            category: 'primary' as const,
            fallback: {
              moduleId: REVIEW_ROLE_ID,
              version: REVIEW_ROLE_VERSION,
              artifactDigest: 'sha256:theorem.code.review.shipped.v1',
            },
            modes: ['replace_presentation' as const],
            requiredOperations: [],
            optionalOperations: [],
            ports: [],
            capabilities: [],
            dataProtection: 'workspace' as const,
            targets: [BROWSER_TARGET_PROFILE],
            settings: [],
            fixtures: [],
          },
          resolution: {
            role: REVIEW_ROLE_ID,
            instance: 'review',
            desired: { variant: bundle.moduleId, revision: 'rev-1' },
            effective: {
              moduleId: REVIEW_ROLE_ID,
              version: '1.0.0',
              artifactDigest: bundle.artifactDigest,
            },
            effectiveRevision: { variant: bundle.moduleId, revision: 'rev-1' },
            roleVersion: REVIEW_ROLE_VERSION,
            requestedScope: {
              kind: 'instance' as const,
              owner: 'local',
              instance: 'review',
            },
            effectiveScope: {
              kind: 'instance' as const,
              owner: 'local',
              instance: 'review',
            },
            bindingRoot: input.context.bindingRoot,
            target: BROWSER_TARGET_PROFILE,
            winningRule: {
              kind: 'override' as const,
              scope: {
                kind: 'instance' as const,
                owner: 'local',
                instance: 'review',
              },
              revision: { variant: bundle.moduleId, revision: 'rev-1' },
            },
            fallbacks: [],
          },
          unavailableServices: [],
          assignment: null,
          source: {
            kind: 'composition_recipe' as const,
            recipeId: 'theorem.code.review.recipe.v1',
          },
          settings: [],
          withheldSettings: [],
          fixtures: [],
          requiredOperations: [],
          optionalOperations: [],
          observability: {
            role: REVIEW_ROLE_ID,
            instance: 'review',
            effective: {
              moduleId: REVIEW_ROLE_ID,
              version: '1.0.0',
              artifactDigest: bundle.artifactDigest,
            },
            winningRule: {
              kind: 'override' as const,
              scope: {
                kind: 'instance' as const,
                owner: 'local',
                instance: 'review',
              },
              revision: { variant: bundle.moduleId, revision: 'rev-1' },
            },
            fallbacks: [],
          },
        }),
        getBundle: async () => bundle,
        getSettings: async () => ({
          settingsRef: 'settings:review',
          values: {},
          root: serverRoot,
        }),
        reconcileActivations: async () => ({
          reconciled: [],
          root: serverRoot,
        }),
        observeActivation: async () => ({
          attempt: {
            attemptId: 'att-1',
            requestId: 'req-1',
            candidate: { kind: 'builtin' as const },
            targets: ['review'],
            expectedRoot: serverRoot,
            stage: 'committed' as const,
            checkpoints: [],
            perTarget: {},
          },
          lastWorkingPromoted: false,
          root: serverRoot,
        }),
      } as unknown as CustomizeClient
      setCustomizeClientOverride(fakeClient)

      const def = builtin({
        id: REVIEW_ROLE_ID,
        label: 'Review',
        Component: () => <div>Stock Review</div>,
      })
      const stableOutput = () => {}
      const stableEmit = () => {}
      const renderStock = () => <div>Stock Review</div>
      let triggerParentRender: (() => void) | null = null
      function PlacedWrapper() {
        const [, setTick] = useState(0)
        triggerParentRender = () => setTick((t) => t + 1)
        const freshView: ModuleViewProps = {
          instanceId: 'review',
          path: 'review',
          settings: {},
          inputs: {},
          output: stableOutput,
          emit: stableEmit,
          arranging: false,
        }
        return (
          <RoleModuleHost
            definition={def}
            view={freshView}
            renderStock={renderStock}
          />
        )
      }

      const rendered = await render(
        <PageRuntimeProvider>
          <PlacedWrapper />
        </PageRuntimeProvider>,
      )

      // 1. Live customized RoleModuleHost mounts iframe and preserves exact DOM node across parent re-renders!
      await waitFor(
        () =>
          rendered.container.querySelector(
            '[data-slot="customize-bundle-sandbox"] iframe',
          ) !== null,
      )
      const liveIframeBefore =
        rendered.container.querySelector<HTMLIFrameElement>(
          '[data-slot="customize-bundle-sandbox"] iframe',
        )!
      expect(liveIframeBefore.isConnected).toBe(true)

      await act(async () => {
        triggerParentRender?.()
        triggerParentRender?.()
      })
      const liveIframeAfter =
        rendered.container.querySelector<HTMLIFrameElement>(
          '[data-slot="customize-bundle-sandbox"] iframe',
        )!
      expect(liveIframeBefore.isConnected).toBe(true)
      expect(liveIframeAfter).toBe(liveIframeBefore)

      // 2. ComparePreview candidate iframe stays mounted across guest RPC forbidden calls & journal updates!
      await act(async () => {
        useCustomizeStore.getState().startComparePreview({
          sessionId: 'sess-stable-iframe',
          surfaceId: `compare-${rendered.container
            .querySelector('[data-slot="role-module-host"]')
            ?.getAttribute('data-instance-id')}`,
          mode: 'live_read',
          draftId: 'draft-stable-iframe',
          bundle,
          revision: {
            revisionId: 'rev-1',
            variantId: bundle.moduleId,
            schemaVersion: 'theorem.customize.v1',
            sourceRef: bundle.moduleId,
            sourceDigest: bundle.sourceDigest,
            buildProfile: {},
            artifacts: [
              {
                renderer: 'web',
                runtime: 'browser',
                artifactDigest: bundle.artifactDigest,
              },
            ],
            roleVersion: REVIEW_ROLE_VERSION,
            settingsSchemaVersion: '1.0.0',
            sourceLicense: null,
            modes: ['replace_presentation'],
            operations: [...REVIEW_REQUIRED_OPERATIONS],
            fixtures: [],
            createdBy: { kind: 'human' },
            summary: 'stable iframe check',
          },
          journal: [],
        })
      })

      await waitFor(
        () =>
          rendered.container.querySelector(
            '[data-slot="compare-candidate-pane"] iframe',
          ) !== null,
      )
      const previewIframeBefore =
        rendered.container.querySelector<HTMLIFrameElement>(
          '[data-slot="compare-candidate-pane"] iframe',
        )!
      expect(previewIframeBefore.isConnected).toBe(true)

      let port: MessagePort | undefined
      const fakeContentWindow = {
        postMessage: (
          _msg: unknown,
          _origin: string,
          transfer?: Transferable[],
        ) => {
          port = transfer?.[0] as MessagePort
        },
      }
      Object.defineProperty(previewIframeBefore, 'contentWindow', {
        value: fakeContentWindow,
      })
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            source: fakeContentWindow as unknown as Window,
            data: { type: READY_MESSAGE },
          }),
        )
      })
      await waitFor(() => port !== undefined)
      const guestRpc = rpcOver(port!)

      await act(async () => {
        await rpcCall<PageMethods, 'review.forbidden'>(
          guestRpc,
          'review.forbidden',
          { action: 'stage' },
        )
        await rpcCall<PageMethods, 'review.forbidden'>(
          guestRpc,
          'review.forbidden',
          { action: 'sendChat' },
        )
      })

      const previewIframeAfter =
        rendered.container.querySelector<HTMLIFrameElement>(
          '[data-slot="compare-candidate-pane"] iframe',
        )!
      expect(previewIframeBefore.isConnected).toBe(true)
      expect(previewIframeAfter).toBe(previewIframeBefore)
      expect(
        rendered.container.querySelector(
          '[data-slot="preview-isolation-badge"]',
        )?.textContent,
      ).toContain('Blocked effects: 2')
    } finally {
      hostedSpy.mockRestore()
    }
  })
})
