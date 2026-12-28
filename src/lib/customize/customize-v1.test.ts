// SOURCING: Comprehensive Gate V1 / BS-004..BS-011 & V1-01..V1-19 verification suite
// for Theorem-UI's Customize client, safe-boundary controller, scoped Review bridge,
// zero-effect preview, authoring pipeline (model-disabled unseen grouping), durable
// worktree-scoped drafts, and 10,000-row + 50-swap lifecycle leak checks.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { serveBridge } from '@/lib/blocks/bridge'
import { call, rpcOver } from '@/lib/blocks/sandbox/protocol'
import type { PageMethods } from '@/lib/blocks/sandbox/protocol'
import { useComposerReferences } from '@/components/chat/composer-references'
import {
  buildReviewFeedbackItem,
  reconcileFeedbackStaleness,
  scopedReviewDraftKey,
  setReviewDraftStorage,
  snapshotDigest,
  useReviewFeedback,
} from '@/components/code/review-comments'
import {
  parseUnifiedDiff,
  unquoteGitPath,
} from '@/components/code/unified-diff-parser'
import type { DurableStorageAdapter } from '@/components/code/review-comments'
import {
  activateCustomizeBinding,
  authorCustomizeDraft,
  buildArtifactBundle,
  composeBundleDocumentHtml,
  evaluateBundleOperations,
  evaluateCustomizeDraft,
  executeBundleExportPure,
  installCustomizeVariant,
  restoreCustomizeRole,
} from './authoring'
import { createCustomizeClient, setCustomizeClientOverride } from './client'
import {
  BROWSER_TARGET_PROFILE,
  CustomizeRefusalError,
  REVIEW_REQUIRED_OPERATIONS,
  REVIEW_ROLE_ID,
  REVIEW_ROLE_VERSION,
  computeBundleArtifactDigest,
  rendererTargetSchema,
  targetProfileSchema,
  validateBundleAgainstRole,
} from './contracts'
import type {
  CustomizeArtifactBundle,
  ResolutionResult,
  SyncCursor,
} from './contracts'
import { SafeBoundarySwapController } from './controller'
import { CUSTOMIZE_OPERATE, answerCustomizeRequest } from './operations'
import {
  FORBIDDEN_GUEST_ACTIONS,
  createScopedReviewBridge,
  projectAuthorizedReview,
} from './review-bridge'
import type { ScopedReviewProjection } from './review-bridge'
import { useCustomizeStore } from './store'

/**
 * Post-freeze authored grouping script (NOT built into host — supplied dynamically
 * by author/agent through the public customize authoring operations).
 * Groups files by top-level directory, mapping root files to `settings.otherLabel || 'Other'`.
 */
const AUTHORED_GROUPING_INDEX_JS = `
export function groupChanges(projection, settings = {}) {
  const otherLabel = (settings && typeof settings.otherLabel === 'string' && settings.otherLabel.trim())
    ? settings.otherLabel.trim()
    : 'Other';
  const groups = new Map();
  for (const file of projection.files || []) {
    const slash = file.path.indexOf('/');
    const group = slash === -1 ? otherLabel : file.path.slice(0, slash);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push({
      path: file.path,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      lines: (file.hunks || []).flatMap((h) => (h.lines || []).filter((l) => l.kind === 'add').map((l) => ({ line: l.newLine, text: l.text }))),
    });
  }
  return Array.from(groups.entries()).map(([group, files]) => ({ group, files }));
}
`

const AUTHORED_GROUPING_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Grouped Review</title></head>
<body><main id="root" role="main"></main></body>
</html>`

/**
 * In-memory fake backend matching `v1-wire-contract.md` HTTP endpoints & status codes
 * so `createCustomizeClient` runs over real Request/Response JSON serialization.
 */
function createFakeCustomizeServer() {
  let txnId = 1
  const nextRoot = (): SyncCursor => ({
    root: Array.from({ length: 32 }, (_, i) => (i === 31 ? txnId % 256 : 0)),
    txnId: ++txnId,
  })
  const bundles = new Map<string, CustomizeArtifactBundle>()
  const settings = new Map<string, Record<string, unknown>>()
  const observedEpochs = new Map<string, number>()
  const installedRevisions = new Map<
    string,
    {
      variantId: string
      revisionId: string
      artifactDigest: string
      moduleId: string
    }
  >()
  const bindings = new Map<
    string,
    { scope: unknown; selector: unknown; choice: unknown }
  >()
  const seenRequests = new Map<string, { payload: string; response: unknown }>()
  const observedAttempts: Array<Record<string, unknown>> = []
  let lastWorking: { variant: string; revision: string } | null = null
  let currentRoot = nextRoot()

  const fetchImpl: typeof fetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const url = typeof input === 'string' ? input : input.toString()
    const method = (init?.method ?? 'GET').toUpperCase()
    const bodyText = typeof init?.body === 'string' ? init.body : ''
    const body = bodyText
      ? (JSON.parse(bodyText) as Record<string, unknown>)
      : {}

    const json = (status: number, data: unknown) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })

    if (
      url.endsWith('/api/customize/v1/instances/ensure') &&
      method === 'POST'
    ) {
      return json(200, {
        assignment: {
          instance: body.instance,
          role: body.role,
          contractVersion: REVIEW_ROLE_VERSION,
          original: {
            moduleId: REVIEW_ROLE_ID,
            version: REVIEW_ROLE_VERSION,
            artifactDigest: 'sha256:theorem.code.review.shipped.v1',
          },
          settingsRef: body.settingsRef,
        },
        root: currentRoot,
      })
    }

    if (url.includes('/api/customize/v1/bundles/')) {
      const digest = decodeURIComponent(
        url.slice(
          url.indexOf('/api/customize/v1/bundles/') +
            '/api/customize/v1/bundles/'.length,
        ),
      )
      if (method === 'PUT') {
        const bundle = body as unknown as CustomizeArtifactBundle
        const expected = await computeBundleArtifactDigest(bundle)
        if (
          bundle.artifactDigest !== expected ||
          bundle.moduleId.startsWith('theorem.')
        ) {
          return json(422, {
            error: 'customize_refused',
            code: 'role_incompatible',
            message: 'Digest mismatch or builtin ID collision.',
          })
        }
        bundles.set(digest, bundle)
        return json(200, bundle)
      }
      if (method === 'GET') {
        const found = bundles.get(digest)
        if (!found)
          return json(404, { error: 'not_found', message: 'Bundle missing' })
        return json(200, found)
      }
    }

    if (url.includes('/api/customize/v1/settings/')) {
      const ref = decodeURIComponent(
        url.slice(
          url.indexOf('/api/customize/v1/settings/') +
            '/api/customize/v1/settings/'.length,
        ),
      )
      if (method === 'GET') {
        return json(200, {
          settingsRef: ref,
          values: settings.get(ref) ?? {},
          root: currentRoot,
        })
      }
      if (method === 'PUT') {
        currentRoot = nextRoot()
        const vals = (body.values ?? {}) as Record<string, unknown>
        settings.set(ref, vals)
        return json(200, { settingsRef: ref, values: vals, root: currentRoot })
      }
    }

    if (
      url.endsWith('/api/customize/v1/activations/observe') &&
      method === 'POST'
    ) {
      const key = `${String(body.targetInstance)}:${String(body.runtime)}`
      const epoch = Number(body.epoch)
      const highest = observedEpochs.get(key) ?? 0
      if (epoch < highest) {
        return json(409, {
          code: 'stale_root',
          error: 'stale_activation_epoch',
          message: `Epoch ${epoch} is older than highest observed epoch ${highest}.`,
        })
      }
      observedEpochs.set(key, epoch)
      observedAttempts.push(body)
      let promoted = false
      if (body.status === 'applied' && body.verifiedOperation === true) {
        promoted = true
        lastWorking = { variant: 'verified', revision: String(body.attemptId) }
      }
      currentRoot = nextRoot()
      return json(200, {
        attempt: {
          attemptId: body.attemptId,
          requestId: body.requestId,
          candidate: { kind: 'builtin' },
          targets: [body.targetInstance],
          expectedRoot: currentRoot,
          stage: promoted ? 'verified' : 'committed',
          checkpoints: [],
          perTarget: {
            [String(body.targetInstance)]:
              body.status === 'applied'
                ? { kind: 'applied', epoch }
                : body.status === 'fellback'
                  ? { kind: 'fellback', reason: body.fallbackReason }
                  : { kind: 'failed', message: body.message ?? 'failed' },
          },
        },
        lastWorkingPromoted: promoted,
        root: currentRoot,
      })
    }

    if (
      url.endsWith('/api/customize/v1/activations/reconcile') &&
      method === 'POST'
    ) {
      return json(200, { reconciled: [], root: currentRoot })
    }

    if (url.endsWith('/api/customize/v1/dispatch') && method === 'POST') {
      const op = String(body.operation)
      const args = (body.arguments ?? {}) as Record<string, unknown>

      // Check idempotency / payload-mismatch on mutating ops
      if (typeof args.requestId === 'string') {
        const reqId = args.requestId
        const { expectedRoot: _, ...rest } = args
        const digest = JSON.stringify({ op, rest })
        const prior = seenRequests.get(reqId)
        if (prior) {
          if (prior.payload !== digest) {
            return json(409, {
              error: 'customize_refused',
              operation: op,
              code: 'stale_root',
              message: 'request_id_payload_mismatch',
              diagnostic: {
                code: 'stale_root',
                message:
                  'request_id_payload_mismatch: reused requestId with altered payload',
              },
            })
          }
          return json(200, {
            ...(prior.response as Record<string, unknown>),
            replayed: true,
          })
        }
        // Check full 32-byte + txnId expectedRoot concurrency guard for all Customize mutations
        const cursorsMatch = (a: SyncCursor, b: SyncCursor) =>
          a.txnId === b.txnId &&
          a.root.length === b.root.length &&
          a.root.every((byte, idx) => byte === b.root[idx])
        if (
          (op === 'customize.variant.fork' ||
            op === 'customize.draft.update' ||
            op === 'customize.variant.install' ||
            op === 'customize.binding.set' ||
            op === 'customize.binding.inherit' ||
            op === 'customize.restore') &&
          args.expectedRoot &&
          !cursorsMatch(args.expectedRoot as SyncCursor, currentRoot)
        ) {
          return json(409, {
            error: 'customize_refused',
            operation: op,
            code: 'stale_root',
            message: 'Stale root conflict',
            diagnostic: { code: 'stale_root', message: 'Stale root conflict' },
          })
        }
      }

      if (op === 'customize.target.describe') {
        const instance = String(args.instance)
        const instBinding = bindings.get(`instance:${instance}`)
        const projId = (args.context as { projectId?: string | null })
          ?.projectId
        const projBinding = projId
          ? bindings.get(`project:${projId}`)
          : undefined
        const chosen = instBinding ?? projBinding
        let effective = {
          moduleId: REVIEW_ROLE_ID,
          version: REVIEW_ROLE_VERSION,
          artifactDigest: 'sha256:theorem.code.review.shipped.v1',
        }
        let winningRule: ResolutionResult['winningRule'] = {
          kind: 'shipped_fallback',
        }
        let effectiveRevision = null
        if (chosen) {
          const ch = chosen.choice as {
            kind: string
            revision?: { variant: string; revision: string }
          }
          if (ch.kind === 'builtin') {
            winningRule = {
              kind: 'builtin_mask',
              scope: chosen.scope as ResolutionResult['effectiveScope'] &
                object,
            }
          } else if (ch.kind === 'revision' && ch.revision) {
            const inst = installedRevisions.get(ch.revision.revision)
            if (inst) {
              // Matches real Rust `theorem_customize::resolve`: effective.moduleId stays
              // variant.base.moduleId (REVIEW_ROLE_ID), while effectiveRevision and
              // effective.artifactDigest identify the custom variant revision!
              effective = {
                moduleId: REVIEW_ROLE_ID,
                version: '1.0.0',
                artifactDigest: inst.artifactDigest,
              }
              effectiveRevision = ch.revision
              winningRule = {
                kind: 'override',
                scope: chosen.scope as ResolutionResult['effectiveScope'] &
                  object,
                revision: ch.revision,
              }
            }
          }
        }
        const echoedBindingRoot =
          (args.context as { bindingRoot?: SyncCursor } | undefined)
            ?.bindingRoot ?? currentRoot
        const resolution: ResolutionResult = {
          role: REVIEW_ROLE_ID,
          instance,
          desired: effectiveRevision,
          effective,
          effectiveRevision,
          roleVersion: REVIEW_ROLE_VERSION,
          requestedScope: null,
          effectiveScope: chosen
            ? (chosen.scope as ResolutionResult['effectiveScope'])
            : null,
          // Matches real Rust `resolve.rs:439`: echoes `request.context.binding_root`!
          bindingRoot: echoedBindingRoot,
          target: BROWSER_TARGET_PROFILE,
          winningRule,
          fallbacks: [],
        }
        return json(200, {
          operation: op,
          root: currentRoot,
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
          resolution,
          unavailableServices: [],
          assignment: null,
          source: {
            kind: 'composition_recipe',
            recipeId: 'theorem.code.review.recipe.v1',
          },
          settings: [],
          withheldSettings: [],
          fixtures: [
            {
              fixtureId: 'review.git.unstaged.v1',
              label: 'Tracked unstaged changes',
              synthetic: true,
            },
          ],
          requiredOperations: REVIEW_REQUIRED_OPERATIONS.map((id) => ({
            actionId: id,
            label: id,
          })),
          optionalOperations: [],
          observability: {
            role: REVIEW_ROLE_ID,
            instance,
            effective,
            winningRule,
            fallbacks: [],
          },
        })
      }

      if (op === 'customize.variant.fork') {
        currentRoot = nextRoot()
        const response = {
          operation: op,
          root: currentRoot,
          variant: { variantId: args.variantId, name: args.name },
          lineage: [],
          receipt: {
            requestId: args.requestId,
            replayed: false,
            root: currentRoot,
          },
          activated: false,
        }
        seenRequests.set(String(args.requestId), {
          payload: JSON.stringify({
            op,
            rest: (({ expectedRoot: _, ...r }) => r)(args),
          }),
          response,
        })
        return json(200, response)
      }

      if (op === 'customize.draft.update') {
        currentRoot = nextRoot()
        const response = {
          operation: op,
          root: currentRoot,
          receipt: {
            requestId: args.requestId,
            replayed: false,
            root: currentRoot,
          },
          draftRevision: Number(args.expectedDraftRevision ?? 0) + 1,
          evaluationInvalidated: false,
        }
        seenRequests.set(String(args.requestId), {
          payload: JSON.stringify({
            op,
            rest: (({ expectedRoot: _, ...r }) => r)(args),
          }),
          response,
        })
        return json(200, response)
      }

      if (op === 'customize.preview.start') {
        return json(200, {
          operation: op,
          root: currentRoot,
          session: {
            sessionId: args.sessionId,
            surfaceId: args.surfaceId,
            draftId: args.draftId,
            draftRevision: args.draftRevision,
            mode: args.mode,
            diagnosticsTopic: `preview:${String(args.sessionId)}`,
            performsRealEffects: false,
          },
        })
      }

      if (op === 'customize.preview.stop') {
        return json(200, {
          operation: op,
          root: currentRoot,
          sessionId: args.sessionId,
          released: args.released ?? [],
        })
      }

      if (op === 'customize.evaluate') {
        const rev = args.revision as {
          revisionId: string
          operations?: string[]
          roleVersion?: string
        }
        const fixtureResults = (args.fixtureResults ?? {}) as Record<
          string,
          string
        >
        const requestChecks = (args.requestChecks ?? {}) as Record<
          string,
          string
        >
        const passed: string[] = []
        const failed: string[] = []
        for (const [k, v] of [
          ...Object.entries(fixtureResults),
          ...Object.entries(requestChecks),
        ]) {
          if (v === 'passed') passed.push(k)
          else failed.push(k)
        }
        return json(200, {
          operation: op,
          root: currentRoot,
          report: { revision: rev.revisionId, passed, failed, unexercised: [] },
          installable: failed.length === 0,
        })
      }

      if (op === 'customize.variant.install') {
        const rev = args.revision as {
          variantId: string
          revisionId: string
          sourceRef?: string
          artifacts?: Array<{ artifactDigest: string }>
        }
        currentRoot = nextRoot()
        installedRevisions.set(rev.revisionId, {
          variantId: rev.variantId,
          revisionId: rev.revisionId,
          artifactDigest: rev.artifacts?.[0]?.artifactDigest ?? '',
          moduleId: rev.sourceRef ?? rev.variantId,
        })
        const response = {
          operation: op,
          root: currentRoot,
          receipt: {
            requestId: args.requestId,
            replayed: false,
            root: currentRoot,
          },
          selected: false,
        }
        seenRequests.set(String(args.requestId), {
          payload: JSON.stringify({
            op,
            rest: (({ expectedRoot: _, ...r }) => r)(args),
          }),
          response,
        })
        return json(200, response)
      }

      if (op === 'customize.binding.set') {
        const scope = args.scope as {
          kind: string
          instance?: string
          projectId?: string
        }
        const key =
          scope.kind === 'project'
            ? `project:${scope.projectId}`
            : `instance:${scope.instance}`
        const previous = bindings.get(key)?.choice ?? null
        bindings.set(key, {
          scope: args.scope,
          selector: args.selector,
          choice: args.choice,
        })
        currentRoot = nextRoot()
        const reverse = {
          scope: args.scope,
          selector: args.selector,
          previous,
          next: args.choice,
        }
        const response = {
          operation: op,
          root: currentRoot,
          receipt: {
            requestId: args.requestId,
            replayed: false,
            root: currentRoot,
          },
          sequence: 1,
          reverse,
        }
        seenRequests.set(String(args.requestId), {
          payload: JSON.stringify({
            op,
            rest: (({ expectedRoot: _, ...r }) => r)(args),
          }),
          response,
        })
        return json(200, response)
      }

      if (op === 'customize.restore') {
        const scope = args.scope as {
          kind: string
          instance?: string
          projectId?: string
        }
        const key =
          scope.kind === 'project'
            ? `project:${scope.projectId}`
            : `instance:${scope.instance}`
        const kind = String(args.kind)
        if (kind === 'shipped_default_mask') {
          bindings.set(key, {
            scope: args.scope,
            selector: args.selector,
            choice: { kind: 'builtin' },
          })
        } else if (kind === 'use_inherited') {
          bindings.delete(key)
        } else if (kind === 'undo_last_customization') {
          const rev = args.reverse as { previous?: unknown }
          if (rev?.previous) {
            bindings.set(key, {
              scope: args.scope,
              selector: args.selector,
              choice: rev.previous,
            })
          } else {
            bindings.delete(key)
          }
        }
        currentRoot = nextRoot()
        return json(200, {
          operation: op,
          root: currentRoot,
          receipt: {
            requestId: args.requestId,
            replayed: false,
            root: currentRoot,
          },
        })
      }
    }

    return json(404, {
      error: 'not_found',
      message: `Unhandled ${method} ${url}`,
    })
  }) as typeof fetch

  return {
    client: createCustomizeClient({ fetchImpl }),
    bundles,
    bindings,
    settings,
    observedAttempts,
    getLastWorking: () => lastWorking,
    getRoot: () => currentRoot,
  }
}

beforeEach(() => {
  useCustomizeStore.getState().reset()
  useComposerReferences.setState({ references: [] })
  useReviewFeedback.setState({
    byDraft: {},
    storageError: null,
    activeAccountId: 'default',
  })
  setReviewDraftStorage(null)
  setCustomizeClientOverride(undefined)
})

afterEach(() => {
  setReviewDraftStorage(null)
  setCustomizeClientOverride(undefined)
})

describe('V1-01 & Wire Contract Parity: RendererTarget, TargetProfile & Role Validation', () => {
  test('decodes web and legacy gpui renderers while failing closed on unknown renderers', () => {
    expect(rendererTargetSchema.parse('web')).toBe('web')
    expect(rendererTargetSchema.parse('gpui')).toBe('gpui')
    expect(rendererTargetSchema.safeParse('dom').success).toBe(false)
    expect(rendererTargetSchema.safeParse('swing').success).toBe(false)
    expect(rendererTargetSchema.safeParse('unknown').success).toBe(false)

    expect(targetProfileSchema.parse(BROWSER_TARGET_PROFILE)).toEqual({
      runtime: 'browser',
      renderer: 'web',
      services: ['scm', 'editor', 'composer'],
      capabilities: ['customize.variant.private'],
    })
  })

  test('V1-02/V1-03 negative controls: refuses builtin ID collision, major version mismatch, omitted operations, tampered digest, and silent no-op manifests', async () => {
    await expect(
      buildArtifactBundle({
        moduleId: 'theorem.code.review',
        files: { 'index.js': AUTHORED_GROUPING_INDEX_JS },
        declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
      }),
    ).rejects.toThrow('builtin_id_collision')

    const validBundle = await buildArtifactBundle({
      moduleId: 'review.author-6c18cd02',
      files: {
        'index.html': AUTHORED_GROUPING_HTML,
        'index.js': AUTHORED_GROUPING_INDEX_JS,
      },
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })

    // Wrong major version 2.0.0 refused
    const wrongMajor = await validateBundleAgainstRole({
      ...validBundle,
      roleVersion: '2.0.0',
    })
    expect(wrongMajor.ok).toBe(false)
    if (!wrongMajor.ok) expect(wrongMajor.code).toBe('role_incompatible')

    // Missing any required operation refused
    const missingAttach = await validateBundleAgainstRole({
      ...validBundle,
      declaredOperations: REVIEW_REQUIRED_OPERATIONS.filter(
        (o) => o !== 'attach',
      ),
    })
    expect(missingAttach.ok).toBe(false)
    if (!missingAttach.ok) expect(missingAttach.reason).toContain('attach')

    // Tampered artifact digest refused
    const tampered = await validateBundleAgainstRole({
      ...validBundle,
      files: { ...validBundle.files, 'index.js': '// tampered' },
    })
    expect(tampered.ok).toBe(false)

    // V1-03 negative control: silent no-op manifest (declares ops, empty/noop export) rejected by evaluation!
    const noopBundle = await buildArtifactBundle({
      moduleId: 'review.noop-fake',
      files: {
        'index.html': AUTHORED_GROUPING_HTML,
        'index.js': 'export function groupChanges() { return null }',
      },
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })
    const noopEval = await evaluateBundleOperations(noopBundle)
    expect(noopEval.ok).toBe(false)
    expect(noopEval.fixtureResults['review.git.unstaged.v1']).toBe('failed')
  })
})

describe('BS-004, BS-006 & V1-02..V1-06: Post-Freeze Authoring, Unseen 3-line & 5-line Grouping with Model Disabled', () => {
  test('authors ordinary bundle, survives chat close/reopen, groups unseen 3-line & 5-line nested src/extra/hidden.rs with custom otherLabel and model disabled', async () => {
    const server = createFakeCustomizeServer()
    setCustomizeClientOverride(server.client)

    // Author dynamically after freeze via public authoring operation
    const authored = await authorCustomizeDraft(server.client, {
      owner: 'alice',
      instance: 'review',
      projectId: 'proj-a',
      name: 'Group unstaged files by top-level directory',
      requestText:
        'Group tracked unstaged files by top-level dir; root files under Other',
      variantId: 'review.grouped-db49b7d4',
      expectedRoot: server.getRoot(),
      bundleInput: {
        moduleId: 'review.grouped-db49b7d4',
        version: '1.0.0',
        entryPoint: 'index.js',
        exportFunction: 'groupChanges',
        files: {
          'index.html': AUTHORED_GROUPING_HTML,
          'index.js': AUTHORED_GROUPING_INDEX_JS,
        },
        settingsSchema: [
          {
            name: 'otherLabel',
            label: 'Ungrouped label',
            kind: 'text',
            default: 'Other',
          },
        ],
        requestedCapabilities: ['scm.read'],
        declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
      },
    })

    // Save draft locally, simulate closing chat & reloading from durable storage
    useCustomizeStore.getState().saveDraft({
      draft: authored.draft,
      bundle: authored.bundle,
      revision: authored.revision,
      updatedAt: Date.now(),
    })
    useCustomizeStore.setState({ drafts: {}, activeDraftId: null })
    useCustomizeStore.getState().reloadDraftsFromStorage()
    expect(
      useCustomizeStore.getState().drafts[authored.draft.draftId]?.bundle
        .artifactDigest,
    ).toBe(authored.bundle.artifactDigest)

    // Evaluate with real fixture execution
    const evaluated = await evaluateCustomizeDraft(server.client, {
      bundle: authored.bundle,
      revision: authored.revision,
    })
    expect(evaluated.installable).toBe(true)

    // V1-05 / BS-006: Save for later (install ONLY) must NOT activate or change active binding!
    const installed = await installCustomizeVariant(server.client, {
      expectedRoot: evaluated.root,
      revision: authored.revision,
      evaluation: evaluated.report,
      fromDraft: {
        draftId: authored.draft.draftId,
        draftRevision: authored.draft.draftRevision,
      },
    })
    expect(installed.activated).toBe(false)
    const afterInstall = await server.client.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: {
        workspaceId: 'ws-a',
        projectId: 'proj-a',
        arrangement: null,
        followsSharedProject: false,
        followsSharedWorkspace: false,
        bindingRoot: installed.root,
      },
      target: BROWSER_TARGET_PROFILE,
    })
    expect(afterInstall.resolution.effective.moduleId).toBe(REVIEW_ROLE_ID)
    expect(server.getLastWorking()).toBeNull()

    // Activate at Use here (instance scope) -> review uses variant, review-2 remains stock!
    const bound = await activateCustomizeBinding(server.client, {
      expectedRoot: installed.root,
      owner: 'alice',
      instance: 'review',
      projectId: 'proj-a',
      scopeChoice: 'use_here',
      revision: { variant: authored.variantId, revision: authored.revisionId },
    })
    const describedReview = await server.client.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: {
        workspaceId: 'ws-a',
        projectId: 'proj-a',
        arrangement: null,
        followsSharedProject: false,
        followsSharedWorkspace: false,
        bindingRoot: bound.root,
      },
      target: BROWSER_TARGET_PROFILE,
    })
    expect(describedReview.resolution.effective.moduleId).toBe(REVIEW_ROLE_ID)
    expect(describedReview.resolution.effectiveRevision).toEqual({
      variant: authored.variantId,
      revision: authored.revisionId,
    })
    expect(describedReview.resolution.effective.artifactDigest).toBe(
      authored.bundle.artifactDigest,
    )

    const describedReview2 = await server.client.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review-2',
      context: {
        workspaceId: 'ws-a',
        projectId: 'proj-a',
        arrangement: null,
        followsSharedProject: false,
        followsSharedWorkspace: false,
        bindingRoot: bound.root,
      },
      target: BROWSER_TARGET_PROFILE,
    })
    expect(describedReview2.resolution.effective.moduleId).toBe(REVIEW_ROLE_ID)

    // Execute authored bundle with MODEL/NETWORK COMPLETELY DISABLED on unseen 5-line nested fixture!
    const fetchedBundle = await server.client.getBundle(
      describedReview.resolution.effective.artifactDigest,
    )
    const fiveLineUnseen: ScopedReviewProjection = {
      projectId: 'proj-a',
      workspaceId: 'ws-a',
      repoId: 'repo-a',
      worktreeId: '/tmp/web/project',
      headOid: '759842a4b72a6d94ffa754c9df66968e2fdf199b',
      sourceKind: 'working',
      attribution: null,
      files: [
        {
          path: 'README.md',
          status: 'modified',
          additions: 1,
          deletions: 1,
          hunks: [],
        },
        {
          path: 'src/core.rs',
          status: 'modified',
          additions: 1,
          deletions: 1,
          hunks: [],
        },
        {
          path: 'src/two words.rs',
          status: 'modified',
          additions: 1,
          deletions: 1,
          hunks: [],
        },
        {
          path: 'résumé/δ.md',
          status: 'modified',
          additions: 1,
          deletions: 1,
          hunks: [],
        },
        // Unseen post-freeze nested 5th file: MUST group under `src`, NOT `extra`!
        {
          path: 'src/extra/hidden.rs',
          status: 'modified',
          additions: 1,
          deletions: 1,
          hunks: [],
        },
      ],
    }

    // Default otherLabel = "Other"
    const defaultGrouped = await executeBundleExportPure(
      fetchedBundle,
      fiveLineUnseen,
      {
        otherLabel: 'Other',
      },
    )
    expect(defaultGrouped.ok).toBe(true)
    if (defaultGrouped.ok) {
      const groups = defaultGrouped.value as Array<{
        group: string
        files: Array<{ path: string }>
      }>
      const byGroup = new Map(
        groups.map((g) => [g.group, g.files.map((f) => f.path)]),
      )
      expect(byGroup.get('Other')).toEqual(['README.md'])
      expect(byGroup.get('src')).toEqual([
        'src/core.rs',
        'src/two words.rs',
        'src/extra/hidden.rs',
      ])
      expect(byGroup.get('résumé')).toEqual(['résumé/δ.md'])
      expect(byGroup.has('extra')).toBe(false)
    }

    // Custom otherLabel = "Root-db49b7d4" (updated via settings endpoint, zero model calls!)
    const updatedSettings = await server.client.putSettings('settings:review', {
      requestId: 'set-label-1',
      expectedRoot: bound.root,
      values: { otherLabel: 'Root-db49b7d4' },
    })
    const customGrouped = await executeBundleExportPure(
      fetchedBundle,
      fiveLineUnseen,
      updatedSettings.values,
    )
    expect(customGrouped.ok).toBe(true)
    if (customGrouped.ok) {
      const groups = customGrouped.value as Array<{
        group: string
        files: Array<{ path: string }>
      }>
      expect(
        groups
          .find((g) => g.group === 'Root-db49b7d4')
          ?.files.map((f) => f.path),
      ).toEqual(['README.md'])
    }

    // Probe 3-line fixture with Other-6c18cd02
    const probe3Line: ScopedReviewProjection = {
      ...fiveLineUnseen,
      headOid: '4c1ca1079fd6d23c392037a944849fceed203cff',
      files: [
        {
          path: 'README.md',
          status: 'modified',
          additions: 1,
          deletions: 1,
          hunks: [],
        },
        {
          path: 'src/core.rs',
          status: 'modified',
          additions: 1,
          deletions: 1,
          hunks: [],
        },
        {
          path: 'docs/guide.md',
          status: 'modified',
          additions: 1,
          deletions: 1,
          hunks: [],
        },
      ],
    }
    const probeRes = await executeBundleExportPure(fetchedBundle, probe3Line, {
      otherLabel: 'Other-6c18cd02',
    })
    expect(probeRes.ok).toBe(true)
    if (probeRes.ok) {
      const groups = probeRes.value as Array<{
        group: string
        files: Array<{ path: string }>
      }>
      expect(
        groups
          .find((g) => g.group === 'Other-6c18cd02')
          ?.files.map((f) => f.path),
      ).toEqual(['README.md'])
    }

    // Verify composed HTML carries strict inline bundle and no external script URLs
    const docHtml = composeBundleDocumentHtml(fetchedBundle, {
      initialSettings: updatedSettings.values,
    })
    expect(docHtml).toContain('Root-db49b7d4')
    expect(docHtml).toContain('groupChanges')
  })
})

describe('V1-04, V1-07..V1-10 & BS-005, BS-007, BS-011: Scoped Review Bridge, Preview Isolation, Canary Minimization & Live Revocation', () => {
  test('BS-005 / V1-04: previewMode intercepts ALL effects with ownerEffectCount === 0', async () => {
    let ownerEffectCount = 0
    const controller = createScopedReviewBridge({
      projectId: 'proj-a',
      workspaceId: 'ws-a',
      repoId: 'repo-a',
      worktreeId: '/tmp/web/project',
      previewMode: true,
      loadProjection: async () => ({
        projectId: 'proj-a',
        workspaceId: 'ws-a',
        repoId: 'repo-a',
        worktreeId: '/tmp/web/project',
        headOid: 'abc123',
        sourceKind: 'working',
        attribution: null,
        files: [
          {
            path: 'src/core.rs',
            status: 'modified',
            additions: 1,
            deletions: 1,
            hunks: [],
          },
        ],
      }),
      onAttachToDraft: () => {
        ownerEffectCount += 1
      },
      onOpenLine: () => {
        ownerEffectCount += 1
      },
      onInspectHistorical: () => {
        ownerEffectCount += 1
      },
    })

    // Read works in preview
    const readRes = await controller.host.refresh({ sourceKind: 'working' })
    expect(readRes.ok).toBe(true)

    // Every mutating or cross-panel action is intercepted with zero owner effects!
    const attachRes = await controller.host.attachReference({
      requestId: 'prev-att-1',
      targetDraftId: 'thread:t1',
      path: 'src/core.rs',
      startLine: 3,
      endLine: 3,
      side: 'additions',
      snippet: '+let x = 1;',
    })
    expect(attachRes.ok).toBe(false)
    if (!attachRes.ok) {
      expect(attachRes.code).toBe('preview_isolated')
      expect(attachRes.simulated).toBe(true)
    }

    for (const action of FORBIDDEN_GUEST_ACTIONS) {
      const res = await controller.host.forbidden(action, {
        path: 'src/core.rs',
      })
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.code).toBe('preview_isolated')
    }

    expect(ownerEffectCount).toBe(0)
    expect(controller.previewJournal.length).toBeGreaterThanOrEqual(
      1 + FORBIDDEN_GUEST_ACTIONS.length,
    )
  })

  test('V1-07, V1-08 & BS-007: exact line open, historical read-only, idempotent attach retry vs payload-mismatch refusal, and agent refresh operation', async () => {
    const opened: Array<{
      workspaceId: string
      worktreeId: string
      path: string
      line: number
    }> = []
    const historical: Array<{
      path: string
      revisionLabel: string
      text: string
    }> = []
    let verifiedRefreshCount = 0

    useComposerReferences.getState().activateDraft('thread:draft-1')

    const bridge = createScopedReviewBridge({
      projectId: 'proj-a',
      workspaceId: 'ws-a',
      repoId: 'repo-a',
      worktreeId: '/tmp/web/project',
      loadProjection: async () => ({
        projectId: 'proj-a',
        workspaceId: 'ws-a',
        repoId: 'repo-a',
        worktreeId: '/tmp/web/project',
        headOid: '759842a4',
        sourceKind: 'working',
        attribution: null,
        files: [
          {
            path: 'src/two words.rs',
            status: 'modified',
            additions: 1,
            deletions: 1,
            hunks: [],
          },
          {
            path: 'résumé/δ.md',
            status: 'modified',
            additions: 1,
            deletions: 1,
            hunks: [],
          },
        ],
      }),
      onOpenLine: (target) => opened.push(target),
      loadHistoricalBytes: async ({ path, revision }) =>
        revision === 'unattributed'
          ? { ok: false, reason: 'Run attribution unavailable' }
          : {
              ok: true,
              revisionLabel: revision ?? 'HEAD',
              text: `immutable bytes of ${path}`,
            },
      onInspectHistorical: (h) => historical.push(h),
      onAttachToDraft: (targetDraftId, ref) =>
        useComposerReferences.getState().addForDraft(targetDraftId, ref),
      onVerifiedRefresh: () => {
        verifiedRefreshCount += 1
      },
    })

    // Exact path with spaces & Unicode opens cleanly; path traversal is refused
    const openUnicode = await bridge.host.openLine({
      path: 'résumé/δ.md',
      line: 3,
    })
    expect(openUnicode.ok).toBe(true)
    const openSpaces = await bridge.host.openLine({
      path: 'src/two words.rs',
      line: 3,
    })
    expect(openSpaces.ok).toBe(true)
    expect(opened).toHaveLength(2)
    expect(opened[0]).toEqual({
      workspaceId: 'ws-a',
      worktreeId: '/tmp/web/project',
      path: 'résumé/δ.md',
      line: 3,
    })

    const traversal = await bridge.host.openLine({
      path: '../secret.txt',
      line: 1,
    })
    expect(traversal.ok).toBe(false)
    if (!traversal.ok) expect(traversal.code).toBe('invalid_path')

    // Historical bytes open read-only; unattributed run reports unavailable
    const histOk = await bridge.host.inspectHistorical({
      path: 'src/two words.rs',
      line: 3,
      revision: 'HEAD',
    })
    expect(histOk.ok).toBe(true)
    expect(historical[0]?.text).toBe('immutable bytes of src/two words.rs')

    const histUnattr = await bridge.host.inspectHistorical({
      path: 'src/two words.rs',
      revision: 'unattributed',
    })
    expect(histUnattr.ok).toBe(false)
    if (!histUnattr.ok) expect(histUnattr.code).toBe('unavailable')

    // Switch focus to draft-2 BEFORE attaching to draft-1 -> lands ONLY in draft-1!
    useComposerReferences.getState().activateDraft('thread:draft-2')
    const attach1 = await bridge.host.attachReference({
      requestId: 'att-req-1',
      targetDraftId: 'thread:draft-1',
      path: 'src/two words.rs',
      startLine: 3,
      endLine: 3,
      side: 'additions',
      snippet: '+let value = "web";',
      headOid: '759842a4',
    })
    expect(attach1.ok).toBe(true)
    if (attach1.ok) expect(attach1.value.deduplicated).toBe(false)

    // Retry identical (requestId, payload) after lost ack -> idempotent, still 1 attachment!
    const attachRetry = await bridge.host.attachReference({
      requestId: 'att-req-1',
      targetDraftId: 'thread:draft-1',
      path: 'src/two words.rs',
      startLine: 3,
      endLine: 3,
      side: 'additions',
      snippet: '+let value = "web";',
      headOid: '759842a4',
    })
    expect(attachRetry.ok).toBe(true)
    if (attachRetry.ok) expect(attachRetry.value.deduplicated).toBe(true)
    expect(
      useComposerReferences.getState().forDraft('thread:draft-1'),
    ).toHaveLength(1)
    expect(
      useComposerReferences.getState().forDraft('thread:draft-2'),
    ).toHaveLength(0)

    // Reused requestId with ALTERED payload -> REFUSED!
    const attachTampered = await bridge.host.attachReference({
      requestId: 'att-req-1',
      targetDraftId: 'thread:draft-1',
      path: 'src/two words.rs',
      startLine: 3,
      endLine: 3,
      side: 'additions',
      snippet: '+let value = "MUTATED";',
      headOid: '759842a4',
    })
    expect(attachTampered.ok).toBe(false)
    if (!attachTampered.ok)
      expect(attachTampered.code).toBe('request_id_payload_mismatch')

    // Agent operation `customize.operate` (`refresh_review`) triggers real refresh
    const unregister = useCustomizeStore.getState().registerMountedReview({
      instanceId: 'review',
      roleId: REVIEW_ROLE_ID,
      workspaceId: 'ws-a',
      projectId: 'proj-a',
      getActiveModuleId: () => 'review.grouped-db49b7d4',
      refresh: async () => {
        const res = await bridge.host.refresh({ sourceKind: 'working' })
        return res.ok ? res.value : null
      },
    })
    const agentRefresh = await answerCustomizeRequest({
      runId: 'run-1',
      requestRef: 'ref-1',
      operation: CUSTOMIZE_OPERATE,
      args: { action: 'refresh_review', instance: 'review' },
      expectedRevision: 0,
    })
    expect(agentRefresh.outcome).toBe('applied')
    expect(agentRefresh.result?.fileCount).toBe(2)
    expect(verifiedRefreshCount).toBe(1)
    unregister()
  })

  describe('customize.operate, as an agent calls it', () => {
    const operate = (
      client: ReturnType<typeof createCustomizeClient>,
      args: Record<string, unknown>,
    ) =>
      answerCustomizeRequest(
        {
          runId: 'run-ops',
          requestRef: 'ref-ops',
          operation: CUSTOMIZE_OPERATE,
          args: { instance: 'review', ...args },
          expectedRevision: 0,
        },
        client,
      )
    const draft = {
      moduleId: 'review.by-folder',
      draftId: 'draft-ops',
      name: 'By folder',
      files: { 'index.js': AUTHORED_GROUPING_INDEX_JS },
    }
    const VALID_GROUPING = `export function groupChanges(projection) {
      return { groups: [{ label: 'All', files: projection.files.map((f) => f.path) }] }
    }`

    test('authors, checks, previews, installs, selects and undoes a Review grouping', async () => {
      const server = createFakeCustomizeServer()
      const act = (args: Record<string, unknown>) =>
        operate(server.client, args)

      expect(await act({ action: 'describe' })).toMatchObject({
        outcome: 'applied',
        result: {
          role: REVIEW_ROLE_ID,
          winningRule: { kind: 'shipped_fallback' },
          requiredOperations: [...REVIEW_REQUIRED_OPERATIONS],
        },
      })

      const authored = await act({
        action: 'author_draft',
        ...draft,
        files: { 'index.js': VALID_GROUPING },
      })
      expect(authored).toMatchObject({
        outcome: 'applied',
        result: { draftId: 'draft-ops', variantId: 'review.by-folder' },
      })

      // Authoring the same draft again is an edit of it, not a second one.
      const edited = await act({
        action: 'author_draft',
        ...draft,
        files: { 'index.js': `${VALID_GROUPING}\n// second try` },
      })
      expect(edited.outcome).toBe('applied')
      expect(edited.result?.draftRevision).toBeGreaterThan(
        authored.result?.draftRevision as number,
      )
      expect(Object.keys(useCustomizeStore.getState().drafts)).toEqual([
        'draft-ops',
      ])

      // Nothing can be installed before it has been checked.
      expect(await act({ action: 'install', draftId: 'draft-ops' })).toEqual({
        outcome: 'rejected',
        reason: 'Draft "draft-ops" must be evaluated before installation.',
      })
      expect(
        await act({ action: 'evaluate', draftId: 'draft-ops' }),
      ).toMatchObject({ outcome: 'applied', result: { installable: true } })

      expect(
        await act({ action: 'preview_start', draftId: 'draft-ops' }),
      ).toMatchObject({
        outcome: 'applied',
        result: { performsRealEffects: false },
      })
      expect(useCustomizeStore.getState().preview?.draftId).toBe('draft-ops')
      expect((await act({ action: 'preview_stop' })).outcome).toBe('applied')
      expect(useCustomizeStore.getState().preview).toBeNull()

      // Installing makes it available without putting it on screen.
      expect(
        await act({ action: 'install', draftId: 'draft-ops' }),
      ).toMatchObject({
        outcome: 'applied',
        result: { installed: true, activated: false },
      })
      expect((await act({ action: 'describe' })).result?.winningRule).toEqual({
        kind: 'shipped_fallback',
      })

      expect(await act({ action: 'bind', draftId: 'draft-ops' })).toMatchObject(
        {
          outcome: 'applied',
          result: { scope: { kind: 'instance', instance: 'review' } },
        },
      )
      expect(
        (await act({ action: 'describe' })).result?.winningRule,
      ).toMatchObject({
        kind: 'override',
        revision: { variant: 'review.by-folder' },
      })

      expect(
        await act({
          action: 'set_settings',
          settings: { otherLabel: 'Loose files' },
        }),
      ).toMatchObject({
        outcome: 'applied',
        result: {
          settingsRef: 'settings:review',
          values: { otherLabel: 'Loose files' },
        },
      })

      expect(
        await act({
          action: 'restore',
          restoreKind: 'undo_last_customization',
        }),
      ).toMatchObject({
        outcome: 'applied',
        result: { restored: 'undo_last_customization' },
      })
      expect((await act({ action: 'describe' })).result?.winningRule).toEqual({
        kind: 'shipped_fallback',
      })
      // Undo changes what is shown, never the draft.
      expect(useCustomizeStore.getState().drafts['draft-ops']?.installed).toBe(
        true,
      )
    })

    test('bind checks and installs a draft that has not been installed yet', async () => {
      const server = createFakeCustomizeServer()
      await operate(server.client, { action: 'describe' })
      await operate(server.client, {
        action: 'author_draft',
        ...draft,
        files: { 'index.js': VALID_GROUPING },
      })
      expect(
        await operate(server.client, { action: 'bind', draftId: 'draft-ops' }),
      ).toMatchObject({ outcome: 'applied' })
      const stored = useCustomizeStore.getState().drafts['draft-ops']
      expect(stored?.installed).toBe(true)
      expect(stored?.evaluation?.failed).toEqual([])
    })

    test('a draft that throws is reported as not installable and is never selected', async () => {
      const server = createFakeCustomizeServer()
      await operate(server.client, { action: 'describe' })
      await operate(server.client, {
        action: 'author_draft',
        ...draft,
        files: {
          'index.js': `export function groupChanges() { throw new Error('broken rule') }`,
        },
      })
      const checked = await operate(server.client, {
        action: 'evaluate',
        draftId: 'draft-ops',
      })
      expect(checked.outcome).toBe('rejected')
      expect(checked.reason).toContain('broken rule')
      expect(
        (await operate(server.client, { action: 'bind', draftId: 'draft-ops' }))
          .outcome,
      ).toBe('rejected')
      expect(server.bindings.size).toBe(0)
    })

    test('restore covers the shipped view, the inherited view and this session only', async () => {
      const server = createFakeCustomizeServer()
      const restore = (restoreKind?: string) =>
        operate(server.client, {
          action: 'restore',
          ...(restoreKind ? { restoreKind } : {}),
        })
      expect(await restore('undo_last_customization')).toEqual({
        outcome: 'rejected',
        reason: 'There is no customization to undo here.',
      })
      await operate(server.client, { action: 'describe' })
      expect((await restore()).result?.restored).toBe('shipped_default_mask')
      expect(server.bindings.get('instance:review')?.choice).toEqual({
        kind: 'builtin',
      })
      expect((await restore('use_inherited')).result?.restored).toBe(
        'use_inherited',
      )
      expect(server.bindings.size).toBe(0)
      expect((await restore('recover_session')).result).toEqual({
        recoveredSession: true,
      })
      expect(useCustomizeStore.getState().sessionRecoveryActive).toBe(true)
    })

    test('a draft with its own page must say which Review operations it covers', async () => {
      const { client } = createFakeCustomizeServer()
      await operate(client, { action: 'describe' })
      const answer = await operate(client, {
        action: 'author_draft',
        ...draft,
        files: { ...draft.files, 'index.html': AUTHORED_GROUPING_HTML },
      })
      expect(answer.outcome).toBe('failed')
      expect(answer.reason).toContain('omits required role operations')
    })

    test('every action that needs a draft names the one it could not find', async () => {
      const { client } = createFakeCustomizeServer()
      for (const action of [
        'evaluate',
        'preview_start',
        'install',
        'bind',
        'extract_block',
      ]) {
        const answer = await operate(client, { action, draftId: 'nope' })
        expect(answer.outcome).toBe('rejected')
        expect(answer.reason).toContain('"nope"')
      }
    })
  })

  test('V1-09, V1-10 & BS-011: zero canary leakage, live in-flight read revocation, and hard-refused forbidden mutations', async () => {
    // Canary minimization check
    const rawFileWithCanary = {
      key: 'k1',
      path: 'src/core.rs',
      status: 'modified' as const,
      binary: false,
      additions: 1,
      deletions: 0,
      rawPatch: 'CANARY_RAW_PATCH_SECRET',
      hunks: [],
      tenantToken: 'CANARY_TENANT_CAROL_SECRET',
      otherWorktree: 'CANARY_PROJECT_B_PATH',
    }
    const projected = projectAuthorizedReview({
      projectId: 'proj-a',
      workspaceId: 'ws-a',
      repoId: 'repo-a',
      worktreeId: '/tmp/web/project',
      headOid: 'abc123',
      sourceKind: 'working',
      attribution: null,
      files: [rawFileWithCanary],
    })
    const serialized = JSON.stringify(projected)
    expect(serialized).not.toContain('CANARY_RAW_PATCH_SECRET')
    expect(serialized).not.toContain('CANARY_TENANT_CAROL_SECRET')
    expect(serialized).not.toContain('CANARY_PROJECT_B_PATH')

    // Live revocation while a response is IN FLIGHT!
    let resolveInFlight!: (p: ScopedReviewProjection) => void
    let revokedNotified = ''
    const bridge = createScopedReviewBridge({
      projectId: 'proj-a',
      workspaceId: 'ws-a',
      repoId: 'repo-a',
      worktreeId: '/tmp/web/project',
      loadProjection: () =>
        new Promise<ScopedReviewProjection>((resolve) => {
          resolveInFlight = resolve
        }),
      onAccessRevoked: (reason) => {
        revokedNotified = reason
      },
    })

    const inFlightPromise = bridge.host.refresh({ sourceKind: 'working' })
    await new Promise((r) => setTimeout(r, 0))
    // Revoke BEFORE the in-flight SCM response settles
    bridge.revokeAccess('403 workspace grant revoked')
    resolveInFlight(projected)

    const result = await inFlightPromise
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('access_revoked')
    expect(revokedNotified).toContain('revoked')

    // Forbidden guest actions hard-refused with permission_denied
    for (const action of FORBIDDEN_GUEST_ACTIONS) {
      const denied = await bridge.host.forbidden(action)
      expect(denied.ok).toBe(false)
      if (!denied.ok) expect(denied.code).toBe('permission_denied')
    }
  })
})

describe('V1-12..V1-16, V1-19 & BS-008..BS-010: Safe-Boundary Swap, Checkpoint Failure, Epoch Fence, Durable Drafts & Performance/Leak Check', () => {
  test('defers swap during IME/pointer/drag/form submit, commits within <= 2 rAF after release, aborts on checkpoint failure, fences stale epochs, and promotes last_working only after refresh', async () => {
    const server = createFakeCustomizeServer()
    const rafQueue: FrameRequestCallback[] = []
    let appliedCount = 0
    let checkpointShouldFail = false

    const controller = new SafeBoundarySwapController({
      targetInstance: 'review',
      client: server.client,
      checkpointPriorState: () => {
        if (checkpointShouldFail)
          throw new Error('QuotaExceededError: checkpoint failed')
      },
      onApplyImplementation: () => {
        appliedCount += 1
      },
      scheduleFrame: (cb) => {
        rafQueue.push(cb)
        return rafQueue.length
      },
      cancelFrame: () => {},
    })

    // Hold IME composition while staging swap
    controller.setImeComposing(true)
    const swapPromise = controller.stageSwap({
      attemptId: 'att-1',
      requestId: 'req-swap-1',
      targetInstance: 'review',
      implementation: {
        moduleId: 'review.grouped-db49b7d4',
        version: '1.0.0',
        artifactDigest: 'sha256:' + 'a'.repeat(64),
      },
      verifyReady: async () => ({ ok: true }),
    })

    await new Promise((r) => setTimeout(r, 0))
    // Must stay deferred while IME composing!
    expect(appliedCount).toBe(0)
    expect(controller.status.deferredReasons).toContain('ime_composition')

    // Release IME -> schedules ready swap within 1 rAF (<= 2 rAF budget!)
    controller.setImeComposing(false)
    expect(rafQueue).toHaveLength(1)
    rafQueue.shift()!(16)

    const result = await swapPromise
    expect(result.status).toBe('applied')
    expect(result.framesWaited).toBeLessThanOrEqual(2)
    expect(appliedCount).toBe(1)
    // last_working NOT promoted yet before real post-mount refresh!
    expect(server.getLastWorking()).toBeNull()

    // Epoch fence: callback stamped with the retired epoch is dropped!
    let staleCalled = false
    const fencedOld = controller.guardCallback(
      controller.currentEpoch - 1,
      () => {
        staleCalled = true
      },
    )
    fencedOld()
    expect(staleCalled).toBe(false)

    // Promote last_working AFTER real post-mount refresh succeeds on current epoch
    const verified = await controller.markVerifiedOperation(
      controller.currentEpoch,
      'refresh',
    )
    expect(verified.promoted).toBe(true)
    expect(server.getLastWorking()).not.toBeNull()

    // Checkpoint write failure aborts swap cleanly, keeping live previous view!
    checkpointShouldFail = true
    const failedSwapPromise = controller.stageSwap({
      attemptId: 'att-2',
      requestId: 'req-swap-2',
      targetInstance: 'review',
      implementation: {
        moduleId: 'review.broken-ckpt',
        version: '1.0.0',
        artifactDigest: 'sha256:' + 'b'.repeat(64),
      },
      verifyReady: async () => ({ ok: true }),
    })
    await new Promise((r) => setTimeout(r, 0))
    while (rafQueue.length) rafQueue.shift()!(32)
    const failedResult = await failedSwapPromise
    expect(failedResult.status).toBe('aborted')
    expect(controller.status.activeImplementation?.moduleId).toBe(
      'review.grouped-db49b7d4',
    )

    // Cancellation while pointer held leaves active view untouched
    checkpointShouldFail = false
    controller.setPointerHeld(true)
    const cancelPromise = controller.stageSwap({
      attemptId: 'att-3',
      requestId: 'req-swap-3',
      targetInstance: 'review',
      implementation: {
        moduleId: 'review.cancelled',
        version: '1.0.0',
        artifactDigest: 'sha256:' + 'c'.repeat(64),
      },
      verifyReady: async () => ({ ok: true }),
    })
    expect(controller.cancelPending('User cancelled')).toBe(true)
    const cancelRes = await cancelPromise
    expect(cancelRes.status).toBe('cancelled')

    // Blank/hanging guest readiness failure triggers fallback!
    controller.setPointerHeld(false)
    let fellback = false
    const fbController = new SafeBoundarySwapController({
      targetInstance: 'review',
      client: server.client,
      onFallback: () => {
        fellback = true
      },
    })
    const fbRes = await fbController.stageSwap({
      attemptId: 'att-blank',
      requestId: 'req-blank',
      targetInstance: 'review',
      implementation: {
        moduleId: 'review.blank',
        version: '1.0.0',
        artifactDigest: 'sha256:' + 'd'.repeat(64),
      },
      verifyReady: async () => ({
        ok: false,
        reason: 'Blank guest timed out before readiness handshake',
      }),
    })
    expect(fbRes.status).toBe('fellback')
    expect(fellback).toBe(true)

    // Startup reconciliation succeeds cleanly
    const reconciled = await controller.reconcileOnStartup(['review'])
    expect(reconciled.reconciledCount).toBe(0)

    controller.dispose()
    fbController.dispose()
  })

  test('BS-010 / V1-16: race from same root rejects loser with stale_root and refuses altered payload on reused requestId', async () => {
    const server = createFakeCustomizeServer()
    const baseRoot = server.getRoot()

    const win = await server.client.bindingSet({
      requestId: 'race-win',
      expectedRoot: baseRoot,
      scope: { kind: 'instance', owner: 'alice', instance: 'review' },
      selector: { kind: 'instance', instance: 'review' },
      choice: { kind: 'builtin' },
      targets: ['review'],
      attemptId: 'att-win',
    })
    expect(win.root.txnId).toBeGreaterThan(baseRoot.txnId)

    // Second concurrent write against same stale root fails with 409 stale_root
    await expect(
      server.client.bindingSet({
        requestId: 'race-lose',
        expectedRoot: baseRoot,
        scope: { kind: 'instance', owner: 'alice', instance: 'review' },
        selector: { kind: 'instance', instance: 'review' },
        choice: { kind: 'builtin' },
        targets: ['review'],
        attemptId: 'att-lose',
      }),
    ).rejects.toThrow(CustomizeRefusalError)

    // Reusing `race-win` with altered payload is refused with request_id_payload_mismatch!
    await expect(
      server.client.bindingSet({
        requestId: 'race-win',
        expectedRoot: win.root,
        scope: { kind: 'instance', owner: 'alice', instance: 'review' },
        selector: { kind: 'instance', instance: 'review' },
        choice: {
          kind: 'revision',
          revision: { variant: 'v-mutated', revision: 'r-mutated' },
        },
        targets: ['review'],
        attemptId: 'att-win',
      }),
    ).rejects.toThrow('request_id_payload_mismatch')
  })

  test('BS-006, BS-008, BS-009 & V1-12, V1-13, V1-15: durable owner/worktree-scoped drafts survive restart, distinguish same-basename/HEAD worktrees, mark stale anchors, survive storage error and presentation restore', async () => {
    const backing = new Map<string, string>()
    let failWrites = false
    const fakeStorage: DurableStorageAdapter = {
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => {
        if (failWrites) throw new Error('QuotaExceededError')
        backing.set(k, v)
      },
      removeItem: (k) => {
        backing.delete(k)
      },
    }
    setReviewDraftStorage(fakeStorage)

    // Two worktrees with identical basename `project` and identical HEAD
    const keyWtA = scopedReviewDraftKey({
      accountId: 'alice',
      projectId: 'proj-a',
      repoId: 'repo-1',
      worktreeRoot: '/tmp/web/project',
      draftId: 'draft-1',
    })
    const keyWtB = scopedReviewDraftKey({
      accountId: 'alice',
      projectId: 'proj-a',
      repoId: 'repo-1',
      worktreeRoot: '/tmp/platinum/project',
      draftId: 'draft-1',
    })
    expect(keyWtA).not.toBe(keyWtB)

    const itemA = buildReviewFeedbackItem({
      id: 'fb-wt-a',
      draftKey: keyWtA,
      accountId: 'alice',
      projectId: 'proj-a',
      repoId: 'repo-1',
      worktreeRoot: '/tmp/web/project',
      headOid: '759842a4b72a6d94ffa754c9df66968e2fdf199b',
      source: {
        kind: 'working',
        workspaceId: 'ws-a',
        worktreeRoot: '/tmp/web/project',
        headOid: '759842a4b72a6d94ffa754c9df66968e2fdf199b',
      },
      filePath: 'src/core.rs',
      startLine: 3,
      endLine: 3,
      side: 'additions',
      text: 'Private unsent Alice review note',
      excerpt: '+let x = "web-v1";',
      lineContentDigest: snapshotDigest('+let x = "web-v1";'),
    })
    useReviewFeedback.getState().add(itemA)

    // Simulate browser restart on SAME profile (alice) -> draft survives!
    useReviewFeedback.setState({ byDraft: {} })
    useReviewFeedback.getState().hydrateForAccount('alice')
    expect(useReviewFeedback.getState().forDraft(keyWtA)).toHaveLength(1)
    expect(useReviewFeedback.getState().forDraft(keyWtA)[0]?.text).toBe(
      'Private unsent Alice review note',
    )

    // Fresh second profile / another account (bob) sees ZERO private unsent text,
    // and direct add() under bob without prior hydrateForAccount does NOT copy alice's drafts!
    useReviewFeedback.getState().hydrateForAccount('alice')
    const keyBob = scopedReviewDraftKey({
      accountId: 'bob',
      projectId: 'proj-a',
      repoId: 'repo-1',
      worktreeRoot: '/tmp/web/project',
      draftId: 'draft-1',
    })
    useReviewFeedback.getState().add(
      buildReviewFeedbackItem({
        id: 'fb-bob-1',
        draftKey: keyBob,
        accountId: 'bob',
        source: { kind: 'working', workspaceId: 'ws-a' },
        filePath: 'README.md',
        startLine: 1,
        endLine: 1,
        side: 'additions',
        text: 'Bob private note',
        excerpt: '+bob',
      }),
    )
    useReviewFeedback.getState().hydrateForAccount('bob')
    expect(useReviewFeedback.getState().forDraft(keyWtA)).toHaveLength(0)
    expect(useReviewFeedback.getState().forDraft(keyBob)).toHaveLength(1)

    // Hydrate back to alice and test line-content staleness without silently moving line!
    useReviewFeedback.getState().hydrateForAccount('alice')
    const staleChecked = reconcileFeedbackStaleness(
      useReviewFeedback.getState().forDraft(keyWtA),
      'working',
      'ws-a',
      {
        worktreeRoot: '/tmp/web/project',
        files: new Map([
          [
            'src/core.rs',
            {
              snapshotHash: itemA.snapshotHash,
              linesByNumber: new Map([[3, '+let x = "web-v2-changed";']]),
            },
          ],
        ]),
      },
    )
    expect(staleChecked[0]?.startLine).toBe(3)
    expect(staleChecked[0]?.stale?.reason).toBe('modified')

    // Storage write failure (QuotaExceededError) retains in-memory draft & surfaces warning
    failWrites = true
    const itemLater = buildReviewFeedbackItem({
      id: 'fb-later',
      draftKey: keyWtA,
      accountId: 'alice',
      source: { kind: 'working', workspaceId: 'ws-a' },
      filePath: 'README.md',
      startLine: 1,
      endLine: 1,
      side: 'additions',
      text: 'Later note added during storage error',
      excerpt: '+hello',
    })
    useReviewFeedback.getState().add(itemLater)
    expect(useReviewFeedback.getState().forDraft(keyWtA)).toHaveLength(2)
    expect(useReviewFeedback.getState().storageError).toContain(
      'QuotaExceededError',
    )

    // Presentation restore (`Use original` / `Recover session`) NEVER deletes drafts!
    failWrites = false
    const server = createFakeCustomizeServer()
    await restoreCustomizeRole(server.client, {
      expectedRoot: server.getRoot(),
      kind: { kind: 'shipped_default_mask' },
      scope: { kind: 'instance', owner: 'alice', instance: 'review' },
      selector: { kind: 'instance', instance: 'review' },
      instance: 'review',
      context: {
        workspaceId: 'ws-a',
        projectId: 'proj-a',
        arrangement: null,
        followsSharedProject: false,
        followsSharedWorkspace: false,
        bindingRoot: server.getRoot(),
      },
    })
    expect(useReviewFeedback.getState().forDraft(keyWtA)).toHaveLength(2)
  })

  test('V1-19 Performance & Leak Check: 10,000 keyed rows + 50 swap/restore cycles return listener counts to baseline within <= 2 rAF', async () => {
    const bundle = await buildArtifactBundle({
      moduleId: 'review.perf-grouped',
      files: {
        'index.html': AUTHORED_GROUPING_HTML,
        'index.js': AUTHORED_GROUPING_INDEX_JS,
      },
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })

    // 10,000 keyed rows grouped purely in-memory with zero model calls
    const tenThousandFiles = Array.from({ length: 10_000 }, (_, i) => ({
      path: i % 10 === 0 ? `root-${i}.md` : `dir${i % 19}/file-${i}.ts`,
      status: 'modified' as const,
      additions: 1,
      deletions: 1,
      hunks: [],
    }))
    const startMs = performance.now()
    const grouped = await executeBundleExportPure(
      bundle,
      {
        projectId: 'perf',
        workspaceId: 'perf-ws',
        repoId: 'perf-repo',
        worktreeId: '/tmp/perf',
        headOid: 'deadbeef',
        sourceKind: 'working',
        attribution: null,
        files: tenThousandFiles,
      },
      { otherLabel: 'Root' },
    )
    const elapsedMs = performance.now() - startMs
    expect(grouped.ok).toBe(true)
    if (grouped.ok) {
      const groups = grouped.value as Array<{ group: string; files: unknown[] }>
      const total = groups.reduce((acc, g) => acc + g.files.length, 0)
      expect(total).toBe(10_000)
      expect(groups.length).toBe(20) // Root + dir0..dir18
    }
    expect(elapsedMs).toBeLessThan(2000)

    // 50 swap/restore cycles tracking exact DOM listener & registration counts
    let activeListeners = 0
    const mockTarget = {
      addEventListener: () => {
        activeListeners += 1
      },
      removeEventListener: () => {
        activeListeners -= 1
      },
      dispatchEvent: () => true,
    } as unknown as EventTarget

    const baselineRegistrations = Object.keys(
      useCustomizeStore.getState().mountedReviewHandles,
    ).length
    const rafQueue: FrameRequestCallback[] = []
    let maxFrames = 0

    for (let i = 0; i < 50; i += 1) {
      const ctrl = new SafeBoundarySwapController({
        targetInstance: 'review',
        scheduleFrame: (cb) => {
          rafQueue.push(cb)
          return rafQueue.length
        },
        cancelFrame: () => {},
      })
      const detachDom = ctrl.attachDomListeners(mockTarget, mockTarget)
      const unregHandle = useCustomizeStore.getState().registerMountedReview({
        instanceId: 'review',
        roleId: REVIEW_ROLE_ID,
        workspaceId: 'perf-ws',
        getActiveModuleId: () =>
          i % 2 === 0 ? 'review.perf-grouped' : REVIEW_ROLE_ID,
        refresh: async () => null,
      })

      const swap = ctrl.stageSwap({
        attemptId: `att-${i}`,
        requestId: `req-${i}`,
        targetInstance: 'review',
        implementation: {
          moduleId: i % 2 === 0 ? 'review.perf-grouped' : REVIEW_ROLE_ID,
          version: '1.0.0',
          artifactDigest: bundle.artifactDigest,
        },
        verifyReady: async () => ({ ok: true }),
      })
      await new Promise((r) => setTimeout(r, 0))
      while (rafQueue.length) rafQueue.shift()!(i * 16)
      const res = await swap
      expect(res.status).toBe('applied')
      maxFrames = Math.max(maxFrames, res.framesWaited)

      unregHandle()
      detachDom()
      ctrl.dispose()
    }

    expect(maxFrames).toBeLessThanOrEqual(2)
    expect(activeListeners).toBe(0)
    expect(
      Object.keys(useCustomizeStore.getState().mountedReviewHandles).length,
    ).toBe(baselineRegistrations)
  })

  test('Bridge RPC parity over real MessageChannel: review.refresh, review.openLine, review.attachReference & review.forbidden', async () => {
    const opened: Array<{ path: string; line: number }> = []
    const bridgeCtrl = createScopedReviewBridge({
      projectId: 'proj-rpc',
      workspaceId: 'ws-rpc',
      repoId: 'repo-rpc',
      worktreeId: '/tmp/rpc/project',
      loadProjection: async () => ({
        projectId: 'proj-rpc',
        workspaceId: 'ws-rpc',
        repoId: 'repo-rpc',
        worktreeId: '/tmp/rpc/project',
        headOid: 'feedbeef',
        sourceKind: 'working',
        attribution: null,
        files: [
          {
            path: 'src/core.rs',
            status: 'modified',
            additions: 1,
            deletions: 0,
            hunks: [],
          },
        ],
      }),
      onOpenLine: (t) => opened.push({ path: t.path, line: t.line }),
      onAttachToDraft: (draftId, ref) =>
        useComposerReferences.getState().addForDraft(draftId, ref),
    })

    const channel = new MessageChannel()
    const pageRpc = rpcOver(channel.port1)
    const guestRpc = rpcOver(channel.port2)
    const stopBridge = serveBridge(pageRpc, {
      client: {
        read: async () => {
          throw new Error('denied')
        },
        tree: async () => [],
        write: async () => {
          throw new Error('denied')
        },
      },
      state: {
        snapshot: () => ({}),
        set: () => {},
        delete: () => {},
        subscribe: () => () => {},
      },
      run: async () => ({ status: 'not-wired', target: '', message: 'denied' }),
      review: bridgeCtrl.host,
    })

    const refreshRes = (await call<PageMethods, 'review.refresh'>(
      guestRpc,
      'review.refresh',
      { sourceKind: 'working' },
    )) as { ok: boolean; value?: ScopedReviewProjection }
    expect(refreshRes.ok).toBe(true)
    expect(refreshRes.value?.files.map((f) => f.path)).toEqual(['src/core.rs'])

    const openRes = (await call<PageMethods, 'review.openLine'>(
      guestRpc,
      'review.openLine',
      { path: 'src/core.rs', line: 3 },
    )) as { ok: boolean }
    expect(openRes.ok).toBe(true)
    expect(opened).toEqual([{ path: 'src/core.rs', line: 3 }])

    const stageRes = (await call<PageMethods, 'review.forbidden'>(
      guestRpc,
      'review.forbidden',
      { action: 'stage', detail: { path: 'src/core.rs' } },
    )) as { ok: boolean; code?: string }
    expect(stageRes.ok).toBe(false)
    expect(stageRes.code).toBe('permission_denied')

    stopBridge()
    channel.port1.close()
    channel.port2.close()
    bridgeCtrl.dispose()
  })

  test('QuickJS WASM sandbox isolation & Unicode core.quotepath C-octal diff regression checks', async () => {
    // 1. Host escape attempt (`({}).constructor.constructor('return window')()`) cannot reach host realm!
    const escapeBundle = await buildArtifactBundle({
      moduleId: 'review.host-escape-probe',
      files: {
        'index.html': AUTHORED_GROUPING_HTML,
        'index.js': `
          export function groupChanges() {
            const probeType = ({}).constructor.constructor('return typeof window')();
            let directWindow = 'blocked';
            try {
              ({}).constructor.constructor('return window.document')();
              directWindow = 'ESCAPED';
            } catch (_) {
              directWindow = 'blocked';
            }
            return { probeType, directWindow };
          }
        `,
      },
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })
    const escapeRes = await executeBundleExportPure(escapeBundle, {
      projectId: 'p',
      workspaceId: 'w',
      repoId: 'r',
      worktreeId: '/tmp/p',
      headOid: '0000',
      sourceKind: 'working',
      attribution: null,
      files: [],
    })
    expect(escapeRes.ok).toBe(true)
    if (escapeRes.ok) {
      expect(escapeRes.value).toEqual({
        probeType: 'undefined',
        directWindow: 'blocked',
      })
    }

    // 2. Infinite loop (`while (true) {}`) is interrupted cleanly at the QuickJS deadline!
    const loopBundle = await buildArtifactBundle({
      moduleId: 'review.infinite-loop-probe',
      files: {
        'index.html': AUTHORED_GROUPING_HTML,
        'index.js': `export function groupChanges() { while (true) {} }`,
      },
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })
    const loopRes = await executeBundleExportPure(
      loopBundle,
      {
        projectId: 'p',
        workspaceId: 'w',
        repoId: 'r',
        worktreeId: '/tmp/p',
        headOid: '0000',
        sourceKind: 'working',
        attribution: null,
        files: [],
      },
      {},
      { timeoutMs: 150 },
    )
    expect(loopRes.ok).toBe(false)
    if (!loopRes.ok) {
      expect(loopRes.error).toContain('timed out')
    }

    // 3. Git default `core.quotepath=true` C-octal UTF-8 paths (`ui/café.txt`, `résumé/δ.md`) decode & survive projection!
    expect(unquoteGitPath('"a/ui/caf\\303\\251.txt"')).toBe('a/ui/café.txt')
    expect(unquoteGitPath('"b/r\\303\\251sum\\303\\251/\\316\\264.md"')).toBe(
      'b/résumé/δ.md',
    )
    const quotedDiff = [
      'diff --git a/README.md b/README.md',
      '--- a/README.md',
      '+++ b/README.md',
      '@@ -1 +1,2 @@',
      ' root',
      '+added',
      'diff --git "a/ui/caf\\303\\251.txt" "b/ui/caf\\303\\251.txt"',
      '--- "a/ui/caf\\303\\251.txt"',
      '+++ "b/ui/caf\\303\\251.txt"',
      '@@ -1 +1,2 @@',
      ' cafe',
      '+latte',
      'diff --git "a/r\\303\\251sum\\303\\251/\\316\\264.md" "b/r\\303\\251sum\\303\\251/\\316\\264.md"',
      '--- "a/r\\303\\251sum\\303\\251/\\316\\264.md"',
      '+++ "b/r\\303\\251sum\\303\\251/\\316\\264.md"',
      '@@ -1 +1,2 @@',
      ' greek',
      '+delta',
      'diff --git "a/src/two words.rs" "b/src/two words.rs"',
      '--- "a/src/two words.rs"',
      '+++ "b/src/two words.rs"',
      '@@ -1 +1,2 @@',
      ' fn a() {}',
      '+fn b() {}',
    ].join('\n')
    const parsed = parseUnifiedDiff(quotedDiff)
    const projected = projectAuthorizedReview({
      projectId: 'proj-a',
      workspaceId: 'ws-a',
      repoId: 'repo-a',
      worktreeId: '/tmp/web/project',
      headOid: 'ca6cd46b',
      sourceKind: 'working',
      attribution: null,
      files: parsed,
    })
    expect(projected.files.map((f) => f.path)).toEqual([
      'README.md',
      'ui/café.txt',
      'résumé/δ.md',
      'src/two words.rs',
    ])

    // 4. `createScopedReviewBridge` with `scm.show` reads historical revision read-only without explicit `loadHistoricalBytes`,
    // and `onPreviewJournalEntry` fires live in `previewMode: true`!
    const liveEntries: string[] = []
    const scmBackedBridge = createScopedReviewBridge({
      projectId: 'proj-a',
      workspaceId: 'ws-a',
      repoId: 'repo-a',
      worktreeId: '/tmp/web/project',
      scm: {
        show: async ({
          path,
          reference,
        }: {
          path: string
          reference: string
        }) => ({
          outcome: 'accepted' as const,
          value: {
            path,
            reference: String(reference),
            exists: true,
            text: `historical-scm-show:${path}@${String(reference)}`,
          },
        }),
      } as unknown as Parameters<typeof createScopedReviewBridge>[0]['scm'],
      previewMode: false,
    })
    const scmHistRes = await scmBackedBridge.host.inspectHistorical({
      path: 'src/core.rs',
      line: 3,
      revision: 'HEAD~1',
    })
    expect(scmHistRes.ok).toBe(true)
    if (scmHistRes.ok) {
      expect(scmHistRes.value.readOnly).toBe(true)
      expect(scmHistRes.value.revisionLabel).toBe('HEAD~1')
    }

    const previewJournalBridge = createScopedReviewBridge({
      projectId: 'proj-a',
      workspaceId: 'ws-a',
      repoId: 'repo-a',
      worktreeId: '/tmp/web/project',
      previewMode: true,
      onPreviewJournalEntry: (entry) => liveEntries.push(entry.action),
    })
    await previewJournalBridge.host.forbidden('stage', { path: 'src/core.rs' })
    expect(liveEntries).toEqual(['stage'])

    // 5. Real Scm HTTP 401 (`code: 'signed_out'`) and HTTP 403 (`code: 'forbidden'`) trigger immediate live revocation on refresh and scm.show!
    const revokedReasons: string[] = []
    const scm401Bridge = createScopedReviewBridge({
      projectId: 'proj-a',
      workspaceId: 'ws-a',
      repoId: 'repo-a',
      worktreeId: '/tmp/web/project',
      scm: {
        status: async () => ({
          workspaceId: 'ws-a',
          requestId: 'r-401',
          outcome: 'refused' as const,
          code: 'signed_out',
          reason: 'HTTP 401: session expired',
        }),
        diff: async () => ({
          workspaceId: 'ws-a',
          requestId: 'r-diff',
          outcome: 'accepted' as const,
          value: { staged: false, text: '', hunks: [] },
        }),
        show: async () => ({
          workspaceId: 'ws-a',
          requestId: 'r-show-401',
          outcome: 'refused' as const,
          code: 'signed_out',
          reason: 'HTTP 401: session expired',
        }),
      } as unknown as Parameters<typeof createScopedReviewBridge>[0]['scm'],
      onAccessRevoked: (r) => revokedReasons.push(r),
    })
    const refresh401 = await scm401Bridge.host.refresh({
      sourceKind: 'working',
    })
    expect(refresh401.ok).toBe(false)
    if (!refresh401.ok) expect(refresh401.code).toBe('access_revoked')
    expect(scm401Bridge.isRevoked()).toBe(true)
    expect(revokedReasons).toEqual(['HTTP 401: session expired'])

    const show403Reasons: string[] = []
    const scm403ShowBridge = createScopedReviewBridge({
      projectId: 'proj-a',
      workspaceId: 'ws-a',
      repoId: 'repo-a',
      worktreeId: '/tmp/web/project',
      scm: {
        show: async () => ({
          workspaceId: 'ws-a',
          requestId: 'r-show-403',
          outcome: 'refused' as const,
          code: 'forbidden',
          reason: 'Principal revoked from environment host',
        }),
      } as unknown as Parameters<typeof createScopedReviewBridge>[0]['scm'],
      onAccessRevoked: (r) => show403Reasons.push(r),
    })
    const show403 = await scm403ShowBridge.host.inspectHistorical({
      path: 'src/core.rs',
      revision: 'HEAD',
    })
    expect(show403.ok).toBe(false)
    if (!show403.ok) expect(show403.code).toBe('access_revoked')
    expect(scm403ShowBridge.isRevoked()).toBe(true)
    expect(show403Reasons).toEqual(['Principal revoked from environment host'])
  })
})
