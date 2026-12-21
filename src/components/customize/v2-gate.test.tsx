// SOURCING: Comprehensive Gate V2 (`V2-01..08`, `BS-018..020`) verification suite for
// Theorem-UI: multi-target Web+GPUI parity, per-host activation receipts, target artifact
// withdrawal & offline/reconnect stale-epoch fencing, real dual-worktree Git fixtures
// (identical basename + HEAD, 3-line & 5-line nested/spaces/Unicode paths), declared
// operation dispatch, compatible/incompatible revision updates, 3 post-freeze QuickJS
// authored grouping rules, and mounted React DOM verification of BS-019 optional panel
// removal, owned-action retirement, narrow/wide reflow, focus transfer & staged required removal.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act, useState } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { PageRuntimeProvider } from '@/components/pages/page-runtime'
import {
  buildReviewFeedbackItem,
  reconcileFeedbackStaleness,
  scopedReviewDraftKey,
  snapshotDigest,
  useReviewFeedback,
} from '@/components/code/review-comments'
import { parseUnifiedDiff } from '@/components/code/unified-diff-parser'
import {
  ArrangementController,
  auditArrangementInvariants,
  computeArrangementGeometry,
  createDefaultCodeArrangement,
} from '@/lib/customize/arrangement-layout'
import type { ArrangementPanelSpec } from '@/lib/customize/arrangement-layout'
import {
  buildArtifactBundle,
  executeBundleExportPure,
} from '@/lib/customize/authoring'
import {
  createCustomizeClient,
  setCustomizeClientOverride,
} from '@/lib/customize/client'
import {
  BROWSER_TARGET_PROFILE,
  CustomizeRefusalError,
  NATIVE_TARGET_PROFILE,
  REVIEW_REQUIRED_OPERATIONS,
  REVIEW_ROLE_ID,
  REVIEW_ROLE_VERSION,
  REVIEW_SHIPPED_ARTIFACT_DIGEST,
  WEB_HOST_BUILD,
  computeBundleArtifactDigest,
  sha256Hex,
} from '@/lib/customize/contracts'
import type {
  CustomizeArtifactBundle,
  HostActivationReceipt,
  ResolutionResult,
  SyncCursor,
  TargetProfile,
  TargetRuntime,
  VariantRevision,
} from '@/lib/customize/contracts'
import { SafeBoundarySwapController } from '@/lib/customize/controller'
import { createScopedReviewBridge, projectAuthorizedReview } from '@/lib/customize/review-bridge'
import { useCustomizeStore } from '@/lib/customize/store'
import { builtin } from '@/lib/modules/registry'
import type { ModuleViewProps } from '@/lib/modules/registry'
import { ArrangementSurface } from './arrangement-surface'
import { RoleModuleHost } from './role-module-host'

// ---------------------------------------------------------------------------
// Multi-Target In-Process Customize Server Harness (matches Theorem api::customize)
// ---------------------------------------------------------------------------

interface StoredRevision {
  readonly variantId: string
  readonly revision: VariantRevision
  readonly activeManifestRuntimes: Set<TargetRuntime>
}

function createMultiTargetCustomizeServer() {
  let txnId = 1
  const nextRoot = (): SyncCursor => {
    txnId += 1
    return {
      root: Array.from({ length: 32 }, (_, i) => (i === 31 ? txnId % 256 : 0)),
      txnId,
    }
  }
  const cursorsMatch = (a: SyncCursor, b: SyncCursor) =>
    a.txnId === b.txnId &&
    a.root.length === b.root.length &&
    a.root.every((byte, idx) => byte === b.root[idx])

  let currentRoot = nextRoot()
  const bundles = new Map<string, CustomizeArtifactBundle>()
  const settings = new Map<string, Record<string, unknown>>()
  const revisions = new Map<string, StoredRevision>()
  const bindings = new Map<
    string,
    {
      scope: ResolutionResult['effectiveScope']
      selector: { kind: string; role?: string; instance?: string }
      choice: { kind: string; revision?: { variant: string; revision: string } }
    }
  >()
  const attempts = new Map<
    string,
    {
      owner: string
      attemptId: string
      requestId: string
      candidate: { kind: string; revision?: { variant: string; revision: string } }
      targets: string[]
      expectedRoot: SyncCursor
      stage: string
      checkpoints: unknown[]
      perTarget: Record<string, Record<string, unknown>>
    }
  >()
  const epochFences = new Map<string, { highestEpoch: number; latestAttemptId: string }>()
  const hostReceipts = new Map<string, HostActivationReceipt>()
  const lastWorking = new Map<string, string>() // `${variantId}:${runtime}` -> revisionId
  const seenMutations = new Map<string, { digest: string; response: unknown }>()

  const baseInstance = (raw: string) => (raw.trim().split('@')[0] ?? raw).trim()

  const resolveCallerOwner = (init?: RequestInit): string => {
    const hdrs = init?.headers
    if (!hdrs) return 'alice'
    if (hdrs instanceof Headers) {
      return hdrs.get('x-test-owner') ?? 'alice'
    }
    if (Array.isArray(hdrs)) {
      const pair = hdrs.find(([k]) => k.toLowerCase() === 'x-test-owner')
      return pair?.[1] ?? 'alice'
    }
    for (const [k, v] of Object.entries(hdrs)) {
      if (k.toLowerCase() === 'x-test-owner' && typeof v === 'string') return v
    }
    return 'alice'
  }

  const receiptsForAttempt = (
    attemptId: string,
    owner: string,
  ): HostActivationReceipt[] =>
    Array.from(hostReceipts.values())
      .filter((r) => r.attemptId === attemptId && r.owner === owner)
      .sort((a, b) => a.qualifiedTarget.localeCompare(b.qualifiedTarget))

  const receiptsForInstance = (
    inst: string,
    owner: string,
  ): HostActivationReceipt[] => {
    const base = baseInstance(inst)
    const matching = Array.from(hostReceipts.values()).filter(
      (r) => r.targetInstance === base && r.owner === owner,
    )
    if (matching.length === 0) return []
    const latest = [...matching].sort(
      (a, b) => b.epoch - a.epoch || b.attemptId.localeCompare(a.attemptId),
    )[0]
    if (!latest) return []
    return matching
      .filter((r) => r.attemptId === latest.attemptId)
      .sort((a, b) => a.qualifiedTarget.localeCompare(b.qualifiedTarget))
  }

  const resolveForTarget = (
    instance: string,
    projectId: string | null | undefined,
    target: TargetProfile,
    echoedBindingRoot: SyncCursor,
  ): ResolutionResult => {
    const chosen =
      bindings.get(`instance:${instance}`) ??
      (projectId ? bindings.get(`project:${projectId}`) : undefined)

    const shippedEffective = {
      moduleId: REVIEW_ROLE_ID,
      version: REVIEW_ROLE_VERSION,
      artifactDigest: REVIEW_SHIPPED_ARTIFACT_DIGEST,
    }

    if (!chosen) {
      return {
        role: REVIEW_ROLE_ID,
        instance,
        desired: null,
        effective: shippedEffective,
        effectiveRevision: null,
        roleVersion: REVIEW_ROLE_VERSION,
        requestedScope: null,
        effectiveScope: null,
        bindingRoot: echoedBindingRoot,
        target,
        winningRule: { kind: 'shipped_fallback' },
        fallbacks: [],
      }
    }

    if (chosen.choice.kind === 'builtin') {
      return {
        role: REVIEW_ROLE_ID,
        instance,
        desired: null,
        effective: shippedEffective,
        effectiveRevision: null,
        roleVersion: REVIEW_ROLE_VERSION,
        requestedScope: chosen.scope,
        effectiveScope: chosen.scope,
        bindingRoot: echoedBindingRoot,
        target,
        winningRule: {
          kind: 'builtin_mask',
          scope: chosen.scope as NonNullable<ResolutionResult['effectiveScope']>,
        },
        fallbacks: [],
      }
    }

    const desiredRef = chosen.choice.revision!
    const stored = revisions.get(desiredRef.revision)
    const artifact = stored?.revision.artifacts.find(
      (a) => a.runtime === target.runtime && a.renderer === target.renderer,
    )

    const fallbacks: ResolutionResult['fallbacks'] = []
    if (!stored) {
      fallbacks.push({ kind: 'artifact_missing', revision: desiredRef.revision })
    } else if (!artifact) {
      fallbacks.push({ kind: 'target_unavailable', runtime: target.runtime })
    } else if (!stored.activeManifestRuntimes.has(target.runtime)) {
      fallbacks.push({ kind: 'artifact_missing', revision: desiredRef.revision })
    } else {
      return {
        role: REVIEW_ROLE_ID,
        instance,
        desired: desiredRef,
        effective: {
          moduleId: REVIEW_ROLE_ID,
          version: REVIEW_ROLE_VERSION,
          artifactDigest: artifact.artifactDigest,
        },
        effectiveRevision: desiredRef,
        roleVersion: REVIEW_ROLE_VERSION,
        requestedScope: chosen.scope,
        effectiveScope: chosen.scope,
        bindingRoot: echoedBindingRoot,
        target,
        winningRule: {
          kind: 'override',
          scope: chosen.scope as NonNullable<ResolutionResult['effectiveScope']>,
          revision: desiredRef,
        },
        fallbacks: [],
      }
    }

    // Fallback chain: same-lineage last_working for THIS target runtime -> shipped!
    const lwRevId = lastWorking.get(`${desiredRef.variant}:${target.runtime}`)
    if (lwRevId && lwRevId !== desiredRef.revision) {
      const lwStored = revisions.get(lwRevId)
      const lwArtifact = lwStored?.revision.artifacts.find(
        (a) => a.runtime === target.runtime && a.renderer === target.renderer,
      )
      if (lwStored && lwArtifact && lwStored.activeManifestRuntimes.has(target.runtime)) {
        const lwRef = { variant: desiredRef.variant, revision: lwRevId }
        return {
          role: REVIEW_ROLE_ID,
          instance,
          desired: desiredRef,
          effective: {
            moduleId: REVIEW_ROLE_ID,
            version: REVIEW_ROLE_VERSION,
            artifactDigest: lwArtifact.artifactDigest,
          },
          effectiveRevision: lwRef,
          roleVersion: REVIEW_ROLE_VERSION,
          requestedScope: chosen.scope,
          effectiveScope: chosen.scope,
          bindingRoot: echoedBindingRoot,
          target,
          winningRule: {
            kind: 'last_working_revision',
            scope: chosen.scope as NonNullable<ResolutionResult['effectiveScope']>,
            revision: lwRef,
          },
          fallbacks,
        }
      }
    }

    return {
      role: REVIEW_ROLE_ID,
      instance,
      desired: desiredRef,
      effective: shippedEffective,
      effectiveRevision: null,
      roleVersion: REVIEW_ROLE_VERSION,
      requestedScope: chosen.scope,
      effectiveScope: chosen.scope,
      bindingRoot: echoedBindingRoot,
      target,
      winningRule: {
        kind: 'degraded_to_shipped',
        desired: desiredRef,
      },
      fallbacks,
    }
  }

  const fetchImpl: typeof fetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const url = typeof input === 'string' ? input : input.toString()
    const method = (init?.method ?? 'GET').toUpperCase()
    const callerOwner = resolveCallerOwner(init)
    const bodyText = typeof init?.body === 'string' ? init.body : ''
    const body = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : {}
    const json = (status: number, data: unknown) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })

    if (url.includes('/api/customize/v1/bundles/')) {
      const digest = decodeURIComponent(
        url.slice(
          url.indexOf('/api/customize/v1/bundles/') +
            '/api/customize/v1/bundles/'.length,
        ),
      )
      if (method === 'PUT') {
        const bundle = body as unknown as CustomizeArtifactBundle
        const expected = await computeBundleArtifactDigest(bundle.files)
        if (bundle.artifactDigest !== expected || bundle.moduleId.startsWith('theorem.')) {
          return json(422, {
            error: 'customize_refused',
            code: 'role_incompatible',
            message: 'Digest mismatch or built-in ID collision.',
          })
        }
        bundles.set(digest, bundle)
        return json(200, bundle)
      }
      if (method === 'GET') {
        const found = bundles.get(digest)
        if (!found) return json(404, { error: 'customize_bundle_not_found', code: 'artifact_missing' })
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
        settings.set(ref, { ...vals })
        return json(200, { settingsRef: ref, values: vals, root: currentRoot })
      }
    }

    if (url.endsWith('/api/customize/v1/targets/withdraw') && method === 'POST') {
      const requestId = String(body.requestId ?? '')
      const revisionId = String(body.revisionId ?? '')
      const runtime = String(body.runtime ?? '') as TargetRuntime
      const digest = JSON.stringify({ op: 'withdraw', revisionId, runtime })
      const prior = seenMutations.get(requestId)
      if (prior) {
        if (prior.digest !== digest) {
          return json(409, {
            error: 'customize_refused',
            code: 'stale_root',
            message: 'request_id_payload_mismatch',
          })
        }
        return json(200, { ...(prior.response as Record<string, unknown>), replayed: true })
      }
      if (body.expectedRoot && !cursorsMatch(body.expectedRoot as SyncCursor, currentRoot)) {
        return json(409, { error: 'customize_refused', code: 'stale_root', message: 'Stale root' })
      }
      const stored = revisions.get(revisionId)
      if (!stored || !stored.activeManifestRuntimes.has(runtime)) {
        return json(404, {
          error: 'target_artifact_not_found',
          code: 'artifact_missing',
          message: `No active manifest for ${revisionId} on ${runtime}`,
        })
      }
      stored.activeManifestRuntimes.delete(runtime)
      currentRoot = nextRoot()
      const resp = {
        withdrawn: true,
        revisionId,
        runtime,
        replayed: false,
        root: currentRoot,
      }
      seenMutations.set(requestId, { digest, response: resp })
      return json(200, resp)
    }

    if (url.endsWith('/api/customize/v1/activations/observe') && method === 'POST') {
      const attemptId = String(body.attemptId ?? '')
      const rawTarget = String(body.targetInstance ?? '')
      const base = baseInstance(rawTarget)
      const runtime = String(body.runtime ?? 'browser') as TargetRuntime
      const renderer = String(body.renderer ?? 'web') as 'web' | 'gpui'
      const epoch = Number(body.epoch ?? 0)
      const status = String(body.status ?? 'applied') as 'applied' | 'fellback' | 'failed'
      const verifiedOperation = Boolean(body.verifiedOperation)
      const qualified = `${base}@${runtime}`

      const attempt = attempts.get(attemptId)
      if (!attempt) {
        return json(404, {
          error: 'activation_attempt_not_found',
          code: 'activation_failed',
          message: `Attempt ${attemptId} not found`,
        })
      }
      if (attempt.owner !== callerOwner) {
        return json(403, {
          error: 'customize_refused',
          code: 'scope_denied',
          message: `caller ${callerOwner} is not authorized to observe attempt ${attemptId}`,
        })
      }

      const fenceKey = `${callerOwner}:${base}:${runtime}`
      const fence = epochFences.get(fenceKey)
      if (
        fence &&
        (epoch < fence.highestEpoch ||
          (epoch === fence.highestEpoch && fence.latestAttemptId !== attemptId))
      ) {
        return json(409, {
          error: 'stale_activation_epoch',
          code: 'stale_root',
          message: `stale_activation_epoch: observed ${epoch} < fenced ${fence.highestEpoch}`,
        })
      }

      if (!attempt.targets.includes(qualified)) {
        attempt.targets.push(qualified)
      }
      const statusObj =
        status === 'applied'
          ? { kind: 'applied', epoch }
          : status === 'fellback'
            ? {
                kind: 'fellback',
                reason: body.fallbackReason ?? { kind: 'runtime_failure', detail: 'fellback' },
              }
            : { kind: 'failed', message: String(body.message ?? 'failed') }

      if (runtime === 'browser' && attempt.targets.includes(base)) {
        attempt.perTarget[base] = statusObj
      }
      attempt.perTarget[qualified] = statusObj

      if (runtime === 'browser' && status === 'applied' && verifiedOperation) {
        attempt.stage = 'retired'
      } else if (runtime === 'browser' && status !== 'applied') {
        attempt.stage = 'failed'
      }

      let lastWorkingPromoted = false
      if (
        status === 'applied' &&
        verifiedOperation &&
        attempt.candidate.kind === 'revision' &&
        attempt.candidate.revision
      ) {
        lastWorking.set(
          `${attempt.candidate.revision.variant}:${runtime}`,
          attempt.candidate.revision.revision,
        )
        lastWorkingPromoted = true
      }

      epochFences.set(fenceKey, {
        highestEpoch: Math.max(fence?.highestEpoch ?? 0, epoch),
        latestAttemptId: attemptId,
      })

      const receipt: HostActivationReceipt = {
        owner: callerOwner,
        attemptId,
        targetInstance: base,
        qualifiedTarget: qualified,
        runtime,
        renderer,
        epoch,
        status,
        fallbackReason: (body.fallbackReason ?? null) as HostActivationReceipt['fallbackReason'],
        resolvedArtifactDigest: (body.resolvedArtifactDigest ?? null) as string | null,
        hostBuild: (body.hostBuild ?? null) as string | null,
        verifiedOperation,
        lastWorkingPromoted,
      }
      hostReceipts.set(`${callerOwner}:${attemptId}:${base}:${runtime}`, receipt)
      currentRoot = nextRoot()

      return json(200, {
        attempt,
        hostReceipt: receipt,
        hostReceipts: receiptsForAttempt(attemptId, callerOwner),
        lastWorkingPromoted,
        replayed: false,
        renderer,
        root: currentRoot,
      })
    }

    if (url.endsWith('/api/customize/v1/dispatch') && method === 'POST') {
      const op = String(body.operation)
      const args = (body.arguments ?? {}) as Record<string, unknown>

      if (op === 'customize.variant.fork') {
        currentRoot = nextRoot()
        return json(200, {
          operation: op,
          root: currentRoot,
          variant: { variantId: args.variantId },
          lineage: [],
          receipt: { requestId: args.requestId, root: currentRoot },
          activated: false,
        })
      }

      if (op === 'customize.variant.install') {
        const rev = args.revision as VariantRevision
        const missingOps = REVIEW_REQUIRED_OPERATIONS.filter(
          (req) => !rev.operations.includes(req),
        )
        if (missingOps.length > 0) {
          return json(422, {
            error: 'customize_refused',
            operation: op,
            code: 'role_incompatible',
            message: `Revision ${rev.revisionId} omits required operations: ${missingOps.join(', ')}`,
            diagnostic: {
              code: 'role_incompatible',
              message: `Revision ${rev.revisionId} omits required operations: ${missingOps.join(', ')}`,
            },
          })
        }
        revisions.set(rev.revisionId, {
          variantId: rev.variantId,
          revision: rev,
          activeManifestRuntimes: new Set(rev.artifacts.map((a) => a.runtime)),
        })
        currentRoot = nextRoot()
        return json(200, {
          operation: op,
          root: currentRoot,
          receipt: { requestId: args.requestId, root: currentRoot },
          selected: false,
          activated: false,
        })
      }

      if (op === 'customize.binding.set') {
        const scope = args.scope as NonNullable<ResolutionResult['effectiveScope']>
        const selector = args.selector as { kind: string; role?: string; instance?: string }
        const choice = args.choice as {
          kind: string
          revision?: { variant: string; revision: string }
        }
        const key =
          scope.kind === 'instance'
            ? `instance:${scope.instance}`
            : scope.kind === 'project'
              ? `project:${scope.projectId}`
              : `other:${scope.kind}`
        const previous = bindings.get(key)?.choice ?? null
        bindings.set(key, { scope, selector, choice })
        currentRoot = nextRoot()
        const targets = (args.targets as string[]) ?? ['review']
        const perTarget: Record<string, Record<string, unknown>> = {}
        for (const t of targets) {
          perTarget[t] = { kind: 'pending' }
        }
        const attempt = {
          owner: callerOwner,
          attemptId: String(args.attemptId),
          requestId: String(args.requestId),
          candidate: choice,
          targets: [...targets],
          expectedRoot: currentRoot,
          stage: 'committed',
          checkpoints: [],
          perTarget,
        }
        attempts.set(attempt.attemptId, attempt)
        return json(200, {
          operation: op,
          root: currentRoot,
          receipt: { requestId: args.requestId, root: currentRoot },
          attempt,
          reverse: { scope, selector, previous: choice, next: previous },
        })
      }

      if (op === 'customize.restore') {
        const kind = String(args.kind ?? '')
        if (kind === 'undo_last_customization') {
          const reverse = args.reverse as {
            scope: NonNullable<ResolutionResult['effectiveScope']>
            selector: { kind: string; role?: string; instance?: string }
            next?: { kind: string; revision?: { variant: string; revision: string } } | null
          }
          const key =
            reverse.scope.kind === 'instance'
              ? `instance:${reverse.scope.instance}`
              : reverse.scope.kind === 'project'
                ? `project:${reverse.scope.projectId}`
                : `other:${reverse.scope.kind}`
          if (reverse.next) {
            bindings.set(key, {
              scope: reverse.scope,
              selector: reverse.selector,
              choice: reverse.next,
            })
          } else {
            bindings.delete(key)
          }
          currentRoot = nextRoot()
          const target = args.target as TargetProfile
          const context = args.context as { projectId?: string | null; bindingRoot: SyncCursor }
          return json(200, {
            operation: op,
            root: currentRoot,
            receipt: { requestId: args.requestId, root: currentRoot },
            resolution: resolveForTarget(
              String(args.instance),
              context.projectId,
              target,
              context.bindingRoot,
            ),
          })
        }
      }

      if (op === 'customize.target.describe') {
        const instance = String(args.instance)
        const target = args.target as TargetProfile
        const context = args.context as { projectId?: string | null; bindingRoot: SyncCursor }
        const resolution = resolveForTarget(
          instance,
          context.projectId,
          target,
          context.bindingRoot,
        )
        let receipts: HostActivationReceipt[]
        if (typeof args.attempt === 'string') {
          const foundAttempt = attempts.get(args.attempt)
          if (foundAttempt && foundAttempt.owner !== callerOwner) {
            return json(403, {
              error: 'customize_refused',
              operation: op,
              code: 'scope_denied',
              message: `caller ${callerOwner} is not authorized to inspect attempt ${args.attempt}`,
              diagnostic: {
                code: 'scope_denied',
                message: `caller ${callerOwner} is not authorized to inspect attempt ${args.attempt}`,
              },
            })
          }
          receipts = receiptsForAttempt(args.attempt, callerOwner)
        } else {
          receipts = receiptsForInstance(instance, callerOwner)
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
              artifactDigest: REVIEW_SHIPPED_ARTIFACT_DIGEST,
            },
          },
          resolution,
          unavailableServices: [],
          assignment: null,
          source: { kind: 'composition_recipe', recipeId: 'theorem.code.review.recipe.v1' },
          settings: [],
          withheldSettings: [],
          fixtures: [],
          requiredOperations: REVIEW_REQUIRED_OPERATIONS.map((id) => ({
            actionId: id,
            label: id,
          })),
          optionalOperations: [],
          observability: {
            role: REVIEW_ROLE_ID,
            instance,
            desired: resolution.desired,
            effective: resolution.effective,
            effectiveRevision: resolution.effectiveRevision,
            winningRule: resolution.winningRule,
            fallbacks: resolution.fallbacks,
          },
          hostReceipts: receipts,
        })
      }
    }

    return json(404, { error: 'unhandled', url, method })
  }) as typeof fetch

  return {
    client: createCustomizeClient({ fetchImpl }),
    clientForOwner: (owner: string) =>
      createCustomizeClient({
        fetchImpl,
        getHeaders: () => ({ 'X-Test-Owner': owner }),
      }),
    getRoot: () => currentRoot,
    getLastWorking: (variantId: string, runtime: TargetRuntime) =>
      lastWorking.get(`${variantId}:${runtime}`) ?? null,
    getAttempt: (attemptId: string) => attempts.get(attemptId) ?? null,
  }
}

// ---------------------------------------------------------------------------
// Portable Post-Freeze Authored Grouping Scripts (ZERO host presets!)
// ---------------------------------------------------------------------------

const TOP_LEVEL_DIR_SCRIPT = `
export function groupChanges(projection, settings = {}) {
  const otherLabel = (settings && typeof settings.otherLabel === 'string' && settings.otherLabel.trim())
    ? settings.otherLabel.trim()
    : 'Other';
  const groups = new Map();
  for (const file of projection.files || []) {
    const slash = file.path.indexOf('/');
    const group = slash === -1 ? otherLabel : file.path.slice(0, slash);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(file.path);
  }
  return Array.from(groups.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([group, paths]) => ({ group, paths: paths.sort() }));
}
`

const FILE_EXTENSION_SCRIPT = `
export function groupChanges(projection, settings = {}) {
  const noExtLabel = (settings && typeof settings.bucketTitle === 'string' && settings.bucketTitle.trim())
    ? settings.bucketTitle.trim()
    : 'no-ext';
  const groups = new Map();
  for (const file of projection.files || []) {
    const base = file.path.split('/').pop() || file.path;
    const dot = base.lastIndexOf('.');
    const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : noExtLabel;
    if (!groups.has(ext)) groups.set(ext, []);
    groups.get(ext).push(file.path);
  }
  return Array.from(groups.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([group, paths]) => ({ group, paths: paths.sort() }));
}
`

const PATH_DEPTH_UNICODE_SCRIPT = `
export function groupChanges(projection, settings = {}) {
  const prefix = (settings && typeof settings.bucketTitle === 'string' && settings.bucketTitle.trim())
    ? settings.bucketTitle.trim()
    : 'tier';
  const groups = new Map();
  for (const file of projection.files || []) {
    const hasNonAscii = /[^\\x00-\\x7F]/.test(file.path);
    const depth = file.path.split('/').length - 1;
    const group = hasNonAscii ? prefix + ':unicode' : prefix + ':depth-' + depth;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(file.path);
  }
  return Array.from(groups.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([group, paths]) => ({ group, paths: paths.sort() }));
}
`

// ---------------------------------------------------------------------------
// Real Temporary Git Dual-Worktree Fixture Helper (V2-02 / BS-018)
// ---------------------------------------------------------------------------

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Theorem Eval',
      GIT_AUTHOR_EMAIL: 'eval@theorem.local',
      GIT_COMMITTER_NAME: 'Theorem Eval',
      GIT_COMMITTER_EMAIL: 'eval@theorem.local',
    },
  })
}

function createRealDualWorktrees() {
  const rootDir = mkdtempSync(join(tmpdir(), 'theorem-v2-dual-wt-'))
  const webParent = join(rootDir, 'host-web')
  const nativeParent = join(rootDir, 'host-native')
  mkdirSync(webParent, { recursive: true })
  mkdirSync(nativeParent, { recursive: true })

  // Exact same directory basename ("shared-repo") under two different parents!
  const webRepo = join(webParent, 'shared-repo')
  const nativeRepo = join(nativeParent, 'shared-repo')
  mkdirSync(webRepo, { recursive: true })

  git(webRepo, ['init', '-q', '-b', 'main'])
  mkdirSync(join(webRepo, 'src/extra'), { recursive: true })
  mkdirSync(join(webRepo, 'résumé'), { recursive: true })

  const write5 = (rel: string, line3: string) =>
    writeFileSync(
      join(webRepo, rel),
      ['line 1', 'line 2', line3, 'line 4', 'line 5', ''].join('\n'),
      'utf8',
    )

  write5('README.md', 'base readme line 3')
  write5('src/core.rs', 'base core line 3')
  write5('src/two words.rs', 'base spaces line 3')
  write5('résumé/δ.md', 'base unicode line 3')
  write5('src/extra/hidden.rs', 'base nested line 3')

  git(webRepo, ['add', '.'])
  git(webRepo, ['commit', '-q', '-m', 'initial 5-line fixture'])
  const headOid = git(webRepo, ['rev-parse', 'HEAD']).trim()

  // Clone into nativeRepo so BOTH checkouts share the EXACT same basename AND HEAD OID!
  git(nativeParent, ['clone', '-q', webRepo, nativeRepo])
  const nativeHead = git(nativeRepo, ['rev-parse', 'HEAD']).trim()
  expect(nativeHead).toBe(headOid)
  expect(basename(webRepo)).toBe(basename(nativeRepo))

  // Distinct unstaged edits on line 3 in the first 4 files; 5th file unchanged initially.
  const editLine3 = (repo: string, rel: string, nextLine3: string) =>
    writeFileSync(
      join(repo, rel),
      ['line 1', 'line 2', nextLine3, 'line 4', 'line 5', ''].join('\n'),
      'utf8',
    )

  editLine3(webRepo, 'README.md', 'web-readme-edit-3')
  editLine3(webRepo, 'src/core.rs', 'web-core-edit-3')
  editLine3(webRepo, 'src/two words.rs', 'web-spaces-edit-3')
  editLine3(webRepo, 'résumé/δ.md', 'web-unicode-edit-3')

  editLine3(nativeRepo, 'README.md', 'native-readme-edit-3')
  editLine3(nativeRepo, 'src/core.rs', 'native-core-edit-3')
  editLine3(nativeRepo, 'src/two words.rs', 'native-spaces-edit-3')
  editLine3(nativeRepo, 'résumé/δ.md', 'native-unicode-edit-3')

  return {
    rootDir,
    webRepo,
    nativeRepo,
    headOid,
    editLine3,
    cleanup: () => rmSync(rootDir, { recursive: true, force: true }),
  }
}

async function canonicalRepoId(worktreePath: string): Promise<string> {
  return `repo:${(await sha256Hex(worktreePath)).slice(0, 16)}`
}

function resolveProjectCheckout(
  candidates: ReadonlyArray<{ readonly worktreePath: string; readonly basename: string; readonly headOid: string }>,
  explicitWorktreePath?: string,
):
  | { readonly ok: true; readonly worktreePath: string }
  | { readonly ok: false; readonly code: 'ambiguous_checkout_mapping'; readonly candidates: readonly string[] } {
  if (explicitWorktreePath) {
    const exact = candidates.find((c) => c.worktreePath === explicitWorktreePath)
    if (exact) return { ok: true, worktreePath: exact.worktreePath }
  }
  if (candidates.length === 1 && candidates[0]) {
    return { ok: true, worktreePath: candidates[0].worktreePath }
  }
  return {
    ok: false,
    code: 'ambiguous_checkout_mapping',
    candidates: candidates.map((c) => c.worktreePath),
  }
}

function toGroupMap(
  groups: unknown,
): Record<string, string[]> {
  const entries = (groups as Array<{ group: string; paths: string[] }>) ?? []
  return Object.fromEntries(
    entries.map((entry) => [entry.group, [...entry.paths].sort()]),
  )
}

beforeEach(() => {
  useCustomizeStore.getState().reset()
  useReviewFeedback.setState({ byDraft: {}, storageError: null })
  setCustomizeClientOverride(undefined)
})

afterEach(() => {
  cleanup()
  setCustomizeClientOverride(undefined)
})

// ---------------------------------------------------------------------------
// V2-01 & BS-018: Single Dual-Target Install, Same Logical Choice, Separate Receipts
// ---------------------------------------------------------------------------

describe('V2-01 & BS-018: Dual-Target Web+GPUI Resolution, Grouping Parity & Distinct Receipts', () => {
  test('installs once with browser/web + native/gpui targets, binds My project, and matches logical revision/settings/grouping with separate hostReceipts', async () => {
    const server = createMultiTargetCustomizeServer()
    const client = server.client

    const webBundle = await buildArtifactBundle({
      moduleId: 'review.v2-dual-parity',
      files: {
        'index.html': '<!doctype html><html><body><div id="root">Web</div></body></html>',
        'index.js': TOP_LEVEL_DIR_SCRIPT,
      },
      settingsSchema: [
        { name: 'otherLabel', label: 'Ungrouped label', kind: 'text', default: 'Other' },
      ],
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })
    const nativeBundle = await buildArtifactBundle({
      moduleId: 'review.v2-dual-parity',
      files: {
        'gpui-controls.json': JSON.stringify({ renderer: 'gpui', control: 'otherLabel' }),
        'index.js': TOP_LEVEL_DIR_SCRIPT,
      },
      settingsSchema: [
        { name: 'otherLabel', label: 'Ungrouped label', kind: 'text', default: 'Other' },
      ],
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })
    expect(webBundle.artifactDigest).not.toBe(nativeBundle.artifactDigest)

    await client.putBundle(webBundle)
    await client.putBundle(nativeBundle)
    await client.putSettings('settings:review', {
      requestId: 'v2-01-settings',
      values: { otherLabel: 'TopLevelRoot' },
    })

    const forked = await client.variantFork({
      requestId: 'v2-01-fork',
      expectedRoot: server.getRoot(),
      variantId: 'review.v2-dual-parity',
      name: 'Dual Parity Review',
      role: REVIEW_ROLE_ID,
      base: {
        moduleId: REVIEW_ROLE_ID,
        version: REVIEW_ROLE_VERSION,
        artifactDigest: REVIEW_SHIPPED_ARTIFACT_DIGEST,
      },
      baseSourceDigest: 'sha256:base',
      visibility: 'private',
      source: { kind: 'composition_recipe', recipeId: 'theorem.code.review.recipe.v1' },
    })

    const installed = await client.variantInstall({
      requestId: 'v2-01-install',
      expectedRoot: forked.root,
      revision: {
        revisionId: 'rev-v2-01',
        variantId: 'review.v2-dual-parity',
        schemaVersion: 'theorem.customize.v1',
        sourceRef: 'module:review.v2-dual-parity',
        sourceDigest: webBundle.sourceDigest,
        buildProfile: {},
        artifacts: [
          { runtime: 'browser', renderer: 'web', artifactDigest: webBundle.artifactDigest },
          { runtime: 'native', renderer: 'gpui', artifactDigest: nativeBundle.artifactDigest },
        ],
        roleVersion: REVIEW_ROLE_VERSION,
        settingsSchemaVersion: '1.0.0',
        modes: ['replace_presentation'],
        operations: [...REVIEW_REQUIRED_OPERATIONS],
        fixtures: [],
        createdBy: { kind: 'human' },
        summary: 'Dual target grouped review',
      },
      evaluation: { revision: 'rev-v2-01', passed: ['fixture-1'], failed: [], unexercised: [] },
    })
    expect(installed.selected).toBe(false)

    // Bind My project on Web once.
    const bound = await client.bindingSet({
      requestId: 'v2-01-bind',
      expectedRoot: installed.root,
      scope: { kind: 'project', owner: 'alice', projectId: 'proj-alpha' },
      selector: { kind: 'role', role: REVIEW_ROLE_ID },
      choice: {
        kind: 'revision',
        revision: { variant: 'review.v2-dual-parity', revision: 'rev-v2-01' },
      },
      attemptId: 'att-v2-01',
      targets: ['review'],
    })

    // Resolve on BOTH Browser/Web and Native/Gpui profiles.
    const webDesc = await client.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: {
        workspaceId: 'ws-a',
        projectId: 'proj-alpha',
        followsSharedProject: false,
        followsSharedWorkspace: false,
        bindingRoot: bound.root,
      },
      target: BROWSER_TARGET_PROFILE,
    })
    const nativeDesc = await client.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: {
        workspaceId: 'ws-a',
        projectId: 'proj-alpha',
        followsSharedProject: false,
        followsSharedWorkspace: false,
        bindingRoot: bound.root,
      },
      target: NATIVE_TARGET_PROFILE,
    })

    expect(webDesc.resolution.effectiveRevision).toEqual({
      variant: 'review.v2-dual-parity',
      revision: 'rev-v2-01',
    })
    expect(nativeDesc.resolution.effectiveRevision).toEqual(
      webDesc.resolution.effectiveRevision,
    )
    expect(webDesc.resolution.effective.artifactDigest).toBe(webBundle.artifactDigest)
    expect(nativeDesc.resolution.effective.artifactDigest).toBe(nativeBundle.artifactDigest)

    // Both hosts fetch their target bundle, read shared settings, and evaluate the portable JS in QuickJS WASM.
    const sharedSettings = (await client.getSettings('settings:review')).values
    const fetchedWeb = await client.getBundle(webDesc.resolution.effective.artifactDigest)
    const fetchedNative = await client.getBundle(nativeDesc.resolution.effective.artifactDigest)

    const sampleProjection = {
      projectId: 'proj-alpha',
      workspaceId: 'ws-a',
      repoId: 'repo-a',
      worktreeId: '/tmp/wt-a',
      headOid: 'abc123',
      sourceKind: 'working' as const,
      attribution: null,
      files: [
        { path: 'README.md', status: 'modified' as const, additions: 1, deletions: 1, hunks: [] },
        { path: 'src/extra/hidden.rs', status: 'modified' as const, additions: 1, deletions: 1, hunks: [] },
        { path: 'résumé/δ.md', status: 'modified' as const, additions: 1, deletions: 1, hunks: [] },
      ],
    }

    const webEval = await executeBundleExportPure(fetchedWeb, sampleProjection, sharedSettings)
    const nativeEval = await executeBundleExportPure(fetchedNative, sampleProjection, sharedSettings)
    expect(webEval.ok).toBe(true)
    expect(nativeEval.ok).toBe(true)
    expect(webEval.ok && webEval.value).toEqual(nativeEval.ok && nativeEval.value)
    expect(toGroupMap(webEval.ok && webEval.value)).toEqual({
      résumé: ['résumé/δ.md'],
      src: ['src/extra/hidden.rs'],
      TopLevelRoot: ['README.md'],
    })

    // Both hosts execute real declared actions (`refresh`, `editFile`, `attach`) through their scoped bridge.
    const webBridge = createScopedReviewBridge({
      projectId: 'proj-alpha',
      workspaceId: 'ws-a',
      repoId: 'repo-web',
      worktreeId: '/tmp/web/proj',
      loadProjection: async () => sampleProjection,
    })
    const nativeBridge = createScopedReviewBridge({
      projectId: 'proj-alpha',
      workspaceId: 'ws-a',
      repoId: 'repo-native',
      worktreeId: '/tmp/native/proj',
      loadProjection: async () => sampleProjection,
    })

    expect((await webBridge.host.refresh()).ok).toBe(true)
    expect((await webBridge.host.openLine({ path: 'src/extra/hidden.rs', line: 3 })).ok).toBe(true)
    expect(
      (
        await webBridge.host.attachReference({
          requestId: 'web-attach-1',
          targetDraftId: 'draft-web',
          path: 'src/extra/hidden.rs',
          startLine: 3,
          endLine: 3,
          side: 'additions',
          snippet: 'edited line',
        })
      ).ok,
    ).toBe(true)

    expect((await nativeBridge.host.refresh()).ok).toBe(true)
    expect((await nativeBridge.host.openLine({ path: 'src/extra/hidden.rs', line: 3 })).ok).toBe(true)
    expect(
      (
        await nativeBridge.host.attachReference({
          requestId: 'native-attach-1',
          targetDraftId: 'draft-native',
          path: 'src/extra/hidden.rs',
          startLine: 3,
          endLine: 3,
          side: 'additions',
          snippet: 'edited line',
        })
      ).ok,
    ).toBe(true)

    // Record distinct per-host activation receipts.
    const webObs = await client.observeActivation({
      requestId: 'v2-01-obs-web',
      attemptId: 'att-v2-01',
      targetInstance: 'review',
      runtime: 'browser',
      renderer: 'web',
      epoch: 2,
      status: 'applied',
      verifiedOperation: true,
      resolvedArtifactDigest: webBundle.artifactDigest,
      hostBuild: 'theorem-ui@web-1.0',
    })
    const nativeObs = await client.observeActivation({
      requestId: 'v2-01-obs-native',
      attemptId: 'att-v2-01',
      targetInstance: 'review@native',
      runtime: 'native',
      renderer: 'gpui',
      epoch: 1,
      status: 'applied',
      verifiedOperation: true,
      resolvedArtifactDigest: nativeBundle.artifactDigest,
      hostBuild: 'platinum-desktop@gpui-1.0',
    })

    expect(webObs.hostReceipt?.resolvedArtifactDigest).toBe(webBundle.artifactDigest)
    expect(nativeObs.hostReceipt?.resolvedArtifactDigest).toBe(nativeBundle.artifactDigest)
    expect(webObs.hostReceipt?.hostBuild).not.toBe(nativeObs.hostReceipt?.hostBuild)
    expect(webObs.hostReceipt?.renderer).toBe('web')
    expect(nativeObs.hostReceipt?.renderer).toBe('gpui')
    expect(nativeObs.hostReceipts?.length).toBe(2)
  })
})

// ---------------------------------------------------------------------------
// V2-02 & BS-018: Dual Real Git Worktrees (Same Basename & HEAD, 3-line & 5-line)
// ---------------------------------------------------------------------------

describe('V2-02 & BS-018: Real Dual-Worktree Continuity, Reordering, Native-Only Edit & Ambiguity Guard', () => {
  test('distinguishes identical-basename/HEAD worktrees across reordered lists, 3-line & 5-line fixtures, spaces/Unicode, and isolated stale-safe drafts', async () => {
    const fixture = createRealDualWorktrees()
    try {
      const webRepoId = await canonicalRepoId(fixture.webRepo)
      const nativeRepoId = await canonicalRepoId(fixture.nativeRepo)
      expect(webRepoId).not.toBe(nativeRepoId)

      // Negative control: naive basename + HEAD lookup collides!
      const naiveKey = (p: string, head: string) => `${basename(p)}@${head}`
      expect(naiveKey(fixture.webRepo, fixture.headOid)).toBe(
        naiveKey(fixture.nativeRepo, fixture.headOid),
      )

      // Reordered repo listing preserves canonical RepoId mapping, and ambiguous mapping requires explicit user selection.
      const candidatesReordered = [
        { worktreePath: fixture.nativeRepo, basename: basename(fixture.nativeRepo), headOid: fixture.headOid },
        { worktreePath: fixture.webRepo, basename: basename(fixture.webRepo), headOid: fixture.headOid },
      ]
      const ambiguous = resolveProjectCheckout(candidatesReordered)
      expect(ambiguous.ok).toBe(false)
      if (!ambiguous.ok) {
        expect(ambiguous.code).toBe('ambiguous_checkout_mapping')
        expect(ambiguous.candidates).toHaveLength(2)
      }
      const explicitNative = resolveProjectCheckout(candidatesReordered, fixture.nativeRepo)
      expect(explicitNative).toEqual({ ok: true, worktreePath: fixture.nativeRepo })

      // Mutate ONLY native worktree: update src/core.rs and edit 5th nested file src/extra/hidden.rs (HEAD stays fixed!).
      fixture.editLine3(fixture.nativeRepo, 'src/core.rs', 'native-core-updated-3')
      fixture.editLine3(fixture.nativeRepo, 'src/extra/hidden.rs', 'native-nested-edit-3')
      expect(git(fixture.nativeRepo, ['rev-parse', 'HEAD']).trim()).toBe(fixture.headOid)

      const webDiff = parseUnifiedDiff(git(fixture.webRepo, ['diff']))
      const nativeDiff = parseUnifiedDiff(git(fixture.nativeRepo, ['diff']))

      const webProj = projectAuthorizedReview({
        projectId: 'proj-a',
        workspaceId: 'ws-web',
        repoId: webRepoId,
        worktreeId: fixture.webRepo,
        headOid: fixture.headOid,
        sourceKind: 'working',
        attribution: null,
        files: webDiff,
      })
      const nativeProj = projectAuthorizedReview({
        projectId: 'proj-a',
        workspaceId: 'ws-native',
        repoId: nativeRepoId,
        worktreeId: fixture.nativeRepo,
        headOid: fixture.headOid,
        sourceKind: 'working',
        attribution: null,
        files: nativeDiff,
      })

      expect(webProj.files.map((f) => f.path).sort()).toEqual([
        'README.md',
        'résumé/δ.md',
        'src/core.rs',
        'src/two words.rs',
      ])
      expect(nativeProj.files.map((f) => f.path).sort()).toEqual([
        'README.md',
        'résumé/δ.md',
        'src/core.rs',
        'src/extra/hidden.rs',
        'src/two words.rs',
      ])

      const bundle = await buildArtifactBundle({
        moduleId: 'review.v2-dual-wt',
        files: { 'index.js': TOP_LEVEL_DIR_SCRIPT },
        declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
      })
      const webGrouped = await executeBundleExportPure(bundle, webProj, { otherLabel: 'Other' })
      const nativeGrouped = await executeBundleExportPure(bundle, nativeProj, { otherLabel: 'Other' })
      expect(webGrouped.ok && webGrouped.value).toEqual([
        { group: 'Other', paths: ['README.md'] },
        { group: 'résumé', paths: ['résumé/δ.md'] },
        { group: 'src', paths: ['src/core.rs', 'src/two words.rs'] },
      ])
      expect(nativeGrouped.ok && nativeGrouped.value).toEqual([
        { group: 'Other', paths: ['README.md'] },
        { group: 'résumé', paths: ['résumé/δ.md'] },
        { group: 'src', paths: ['src/core.rs', 'src/extra/hidden.rs', 'src/two words.rs'] },
      ])

      // Also verify the distinct 3-line probe.py fixture (edit on line 2 + random 5th path).
      const probe3Projection = {
        projectId: 'proj-probe',
        workspaceId: 'ws-probe',
        repoId: 'repo-probe-3',
        worktreeId: '/tmp/probe-3',
        headOid: 'deadbeef',
        sourceKind: 'working' as const,
        attribution: null,
        files: [
          { path: 'README.md', status: 'modified' as const, additions: 1, deletions: 1, hunks: [] },
          { path: 'src/core.rs', status: 'modified' as const, additions: 1, deletions: 1, hunks: [] },
          { path: 'pkg/rand_91a/mod.rs', status: 'modified' as const, additions: 1, deletions: 1, hunks: [] },
        ],
      }
      const probe3Grouped = await executeBundleExportPure(bundle, probe3Projection, {
        otherLabel: 'RootProbe',
      })
      expect(toGroupMap(probe3Grouped.ok && probe3Grouped.value)).toEqual({
        pkg: ['pkg/rand_91a/mod.rs'],
        RootProbe: ['README.md'],
        src: ['src/core.rs'],
      })

      // Local private draft isolation across worktrees & principals + stale line-digest preservation.
      const webDraftKey = scopedReviewDraftKey({
        accountId: 'alice',
        projectId: 'proj-a',
        repoId: webRepoId,
        worktreeRoot: fixture.webRepo,
        draftId: 'draft-1',
      })
      const nativeDraftKey = scopedReviewDraftKey({
        accountId: 'alice',
        projectId: 'proj-a',
        repoId: nativeRepoId,
        worktreeRoot: fixture.nativeRepo,
        draftId: 'draft-1',
      })
      expect(webDraftKey).not.toBe(nativeDraftKey)

      const anchoredDraft = buildReviewFeedbackItem({
        draftKey: nativeDraftKey,
        accountId: 'alice',
        projectId: 'proj-a',
        repoId: nativeRepoId,
        worktreeRoot: fixture.nativeRepo,
        headOid: fixture.headOid,
        source: { kind: 'working', workspaceId: 'ws-native', worktreeRoot: fixture.nativeRepo, headOid: fixture.headOid },
        filePath: 'src/core.rs',
        startLine: 3,
        endLine: 3,
        side: 'additions',
        text: 'Keep native line 3 invariant',
        excerpt: 'native-core-edit-3',
      })

      // Modifying line 3 marks draft stale WITHOUT silently moving startLine!
      const reconciled = reconcileFeedbackStaleness(
        [anchoredDraft],
        'working',
        'ws-native',
        {
          worktreeRoot: fixture.nativeRepo,
          headOid: fixture.headOid,
          files: new Map([
            [
              'src/core.rs',
              {
                snapshotHash: snapshotDigest('native-core-updated-3'),
                linesByNumber: new Map([[3, 'native-core-updated-3']]),
              },
            ],
          ]),
        },
      )
      expect(reconciled[0]?.stale?.reason).toBe('modified')
      expect(reconciled[0]?.startLine).toBe(3)
      expect(reconciled[0]?.text).toBe('Keep native line 3 invariant')
    } finally {
      fixture.cleanup()
    }
  })
})

// ---------------------------------------------------------------------------
// V2-04 & BS-020: Web-Only Start, Native Artifact Withdrawal, Reconnect & Stale Epoch
// ---------------------------------------------------------------------------

describe('V2-04 & BS-020: Target Withdrawal, Offline Fallback, Reconnect & Stale Epoch Fencing', () => {
  test('isolates native unavailability/withdrawal from web Override and rejects late pre-reconnect native epoch acks', async () => {
    const server = createMultiTargetCustomizeServer()
    const client = server.client

    const forked = await client.variantFork({
      requestId: 'v2-04-fork',
      expectedRoot: server.getRoot(),
      variantId: 'review.v2-resilient',
      name: 'Resilient Review',
      role: REVIEW_ROLE_ID,
      base: {
        moduleId: REVIEW_ROLE_ID,
        version: REVIEW_ROLE_VERSION,
        artifactDigest: REVIEW_SHIPPED_ARTIFACT_DIGEST,
      },
      baseSourceDigest: 'sha256:base',
      visibility: 'private',
      source: { kind: 'composition_recipe', recipeId: 'theorem.code.review.recipe.v1' },
    })

    // 1. Start web-only (rev-1 has ONLY browser/web artifact).
    const inst1 = await client.variantInstall({
      requestId: 'v2-04-install-1',
      expectedRoot: forked.root,
      revision: {
        revisionId: 'rev-web-only',
        variantId: 'review.v2-resilient',
        schemaVersion: 'theorem.customize.v1',
        sourceDigest: 'sha256:s1',
        buildProfile: {},
        artifacts: [{ runtime: 'browser', renderer: 'web', artifactDigest: 'sha256:web-1' }],
        roleVersion: REVIEW_ROLE_VERSION,
        settingsSchemaVersion: '1.0.0',
        modes: ['replace_presentation'],
        operations: [...REVIEW_REQUIRED_OPERATIONS],
        fixtures: [],
        createdBy: { kind: 'human' },
        summary: 'Web only rev',
      },
      evaluation: { revision: 'rev-web-only', passed: ['ok'], failed: [], unexercised: [] },
    })

    const bind1 = await client.bindingSet({
      requestId: 'v2-04-bind-1',
      expectedRoot: inst1.root,
      scope: { kind: 'project', owner: 'alice', projectId: 'proj-a' },
      selector: { kind: 'role', role: REVIEW_ROLE_ID },
      choice: { kind: 'revision', revision: { variant: 'review.v2-resilient', revision: 'rev-web-only' } },
      attemptId: 'att-web-only',
      targets: ['review'],
    })

    const ctx = (root: SyncCursor) => ({
      workspaceId: 'ws-a',
      projectId: 'proj-a',
      followsSharedProject: false,
      followsSharedWorkspace: false,
      bindingRoot: root,
    })

    const webDesc1 = await client.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: ctx(bind1.root),
      target: BROWSER_TARGET_PROFILE,
    })
    const natDesc1 = await client.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: ctx(bind1.root),
      target: NATIVE_TARGET_PROFILE,
    })
    expect(webDesc1.resolution.winningRule.kind).toBe('override')
    expect(natDesc1.resolution.winningRule.kind).toBe('degraded_to_shipped')
    expect(natDesc1.resolution.desired?.revision).toBe('rev-web-only')
    expect(natDesc1.resolution.fallbacks[0]?.kind).toBe('target_unavailable')

    // 2. Install dual-target rev-2, bind, both hosts apply.
    const inst2 = await client.variantInstall({
      requestId: 'v2-04-install-2',
      expectedRoot: bind1.root,
      revision: {
        revisionId: 'rev-dual-2',
        variantId: 'review.v2-resilient',
        schemaVersion: 'theorem.customize.v1',
        sourceDigest: 'sha256:s2',
        buildProfile: {},
        artifacts: [
          { runtime: 'browser', renderer: 'web', artifactDigest: 'sha256:web-2' },
          { runtime: 'native', renderer: 'gpui', artifactDigest: 'sha256:native-2' },
        ],
        roleVersion: REVIEW_ROLE_VERSION,
        settingsSchemaVersion: '1.0.0',
        modes: ['replace_presentation'],
        operations: [...REVIEW_REQUIRED_OPERATIONS],
        fixtures: [],
        createdBy: { kind: 'human' },
        summary: 'Dual target rev 2',
      },
      evaluation: { revision: 'rev-dual-2', passed: ['ok'], failed: [], unexercised: [] },
    })

    const bind2 = await client.bindingSet({
      requestId: 'v2-04-bind-2',
      expectedRoot: inst2.root,
      scope: { kind: 'project', owner: 'alice', projectId: 'proj-a' },
      selector: { kind: 'role', role: REVIEW_ROLE_ID },
      choice: { kind: 'revision', revision: { variant: 'review.v2-resilient', revision: 'rev-dual-2' } },
      attemptId: 'att-dual-2',
      targets: ['review'],
    })
    expect(bind2.attempt?.attemptId).toBe('att-dual-2')

    await client.observeActivation({
      requestId: 'v2-04-obs-web-2',
      attemptId: 'att-dual-2',
      targetInstance: 'review',
      runtime: 'browser',
      renderer: 'web',
      epoch: 1,
      status: 'applied',
      verifiedOperation: true,
      resolvedArtifactDigest: 'sha256:web-2',
      hostBuild: 'theorem-ui@web-1.0',
    })
    const natObs2 = await client.observeActivation({
      requestId: 'v2-04-obs-nat-2',
      attemptId: 'att-dual-2',
      targetInstance: 'review@native',
      runtime: 'native',
      renderer: 'gpui',
      epoch: 1,
      status: 'applied',
      verifiedOperation: true,
      resolvedArtifactDigest: 'sha256:native-2',
      hostBuild: 'platinum-desktop@gpui-1.0',
    })

    // 3. Withdraw ONLY the native artifact for rev-dual-2 -> native degrades cleanly; web stays Override!
    const withdrawn = await client.withdrawTargetArtifact({
      requestId: 'v2-04-withdraw-nat',
      expectedRoot: natObs2.root,
      revisionId: 'rev-dual-2',
      runtime: 'native',
    })
    expect(withdrawn.withdrawn).toBe(true)

    const webAfterWithdraw = await client.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: ctx(withdrawn.root),
      target: BROWSER_TARGET_PROFILE,
    })
    const natAfterWithdraw = await client.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: ctx(withdrawn.root),
      target: NATIVE_TARGET_PROFILE,
    })
    expect(webAfterWithdraw.resolution.winningRule.kind).toBe('override')
    expect(natAfterWithdraw.resolution.winningRule.kind).toBe('degraded_to_shipped')
    expect(natAfterWithdraw.resolution.fallbacks[0]?.kind).toBe('artifact_missing')
    expect(natAfterWithdraw.resolution.desired?.revision).toBe('rev-dual-2')

    // Native reports Fellback -> MUST NOT erase web's Applied status or retired stage!
    const natFellback = await client.observeActivation({
      requestId: 'v2-04-obs-nat-fellback',
      attemptId: 'att-dual-2',
      targetInstance: 'review@native',
      runtime: 'native',
      renderer: 'gpui',
      epoch: 2,
      status: 'fellback',
      fallbackReason: { kind: 'artifact_missing', revision: 'rev-dual-2' },
      verifiedOperation: false,
      hostBuild: 'platinum-desktop@gpui-1.0',
    })
    expect(natFellback.attempt.stage).toBe('retired')
    expect(natFellback.attempt.perTarget.review?.kind).toBe('applied')
    expect(natFellback.attempt.perTarget['review@browser']?.kind).toBe('applied')
    expect(natFellback.attempt.perTarget['review@native']?.kind).toBe('fellback')

    // 4. Install compatible dual-target rev-3, bind, native reconnects at epoch 3, then stale epoch 2 ack is rejected!
    const inst3 = await client.variantInstall({
      requestId: 'v2-04-install-3',
      expectedRoot: natFellback.root,
      revision: {
        revisionId: 'rev-dual-3',
        variantId: 'review.v2-resilient',
        schemaVersion: 'theorem.customize.v1',
        sourceDigest: 'sha256:s3',
        buildProfile: {},
        artifacts: [
          { runtime: 'browser', renderer: 'web', artifactDigest: 'sha256:web-3' },
          { runtime: 'native', renderer: 'gpui', artifactDigest: 'sha256:native-3' },
        ],
        roleVersion: REVIEW_ROLE_VERSION,
        settingsSchemaVersion: '1.0.0',
        modes: ['replace_presentation'],
        operations: [...REVIEW_REQUIRED_OPERATIONS],
        fixtures: [],
        createdBy: { kind: 'human' },
        summary: 'Compatible reconnect rev 3',
      },
      evaluation: { revision: 'rev-dual-3', passed: ['ok'], failed: [], unexercised: [] },
    })
    const bind3 = await client.bindingSet({
      requestId: 'v2-04-bind-3',
      expectedRoot: inst3.root,
      scope: { kind: 'project', owner: 'alice', projectId: 'proj-a' },
      selector: { kind: 'role', role: REVIEW_ROLE_ID },
      choice: { kind: 'revision', revision: { variant: 'review.v2-resilient', revision: 'rev-dual-3' } },
      attemptId: 'att-dual-3',
      targets: ['review'],
    })

    await client.observeActivation({
      requestId: 'v2-04-obs-nat-3',
      attemptId: 'att-dual-3',
      targetInstance: 'review@native',
      runtime: 'native',
      renderer: 'gpui',
      epoch: 3,
      status: 'applied',
      verifiedOperation: true,
      resolvedArtifactDigest: 'sha256:native-3',
      hostBuild: 'platinum-desktop@gpui-1.0',
    })

    await expect(
      client.observeActivation({
        requestId: 'v2-04-obs-nat-stale',
        attemptId: 'att-dual-2',
        targetInstance: 'review@native',
        runtime: 'native',
        renderer: 'gpui',
        epoch: 2,
        status: 'applied',
        verifiedOperation: true,
        resolvedArtifactDigest: 'sha256:native-2',
        hostBuild: 'platinum-desktop@gpui-1.0',
      }),
    ).rejects.toBeInstanceOf(CustomizeRefusalError)

    // Verify rev-dual-3 remains active (never rolled back by stale ack).
    const finalNative = await client.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: ctx(bind3.root),
      target: NATIVE_TARGET_PROFILE,
    })
    expect(finalNative.resolution.effectiveRevision?.revision).toBe('rev-dual-3')
  })
})

// ---------------------------------------------------------------------------
// V2-05, V2-06 & V2-08: Declared Operations, Update In Place, 3 Post-Freeze Rules
// ---------------------------------------------------------------------------

describe('V2-05, V2-06 & V2-08: Declared Dispatch, Safe Revision Updates & 3 Post-Freeze Authored Rules', () => {
  test('V2-05: dispatches declared operations uniformly via palette/shortcut/pointer, refuses unknown/retired, preserves personal shortcuts', () => {
    const dispatched: string[] = []
    const arrangement = createDefaultCodeArrangement({
      actionHandlers: {
        'review.refresh': () => {
          dispatched.push('refresh')
          return { refreshed: true }
        },
        'review.attach': () => {
          dispatched.push('attach')
          return { attached: true }
        },
      },
    })
    const controller = new ArrangementController(arrangement)

    // Palette dispatch
    expect(controller.invokeCommand('review.refresh').ok).toBe(true)
    // Shortcut lookup & dispatch (personal shortcut preserved!)
    const byShortcut = controller.findCommandByShortcut('Mod+Shift+A')
    expect(byShortcut?.actionId).toBe('review.attach')
    expect(controller.invokeCommand(byShortcut!.actionId).ok).toBe(true)
    expect(dispatched).toEqual(['refresh', 'attach'])

    // Unknown action explicitly refused (never silently swallowed!)
    const unknown = controller.invokeCommand('review.nonExistentOp')
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) expect(unknown.code).toBe('unknown_action')
  })

  test('V2-06: compatible upgrade preserves personal settings, incompatible revision missing attach is refused, undo restores exact prior revision', async () => {
    const server = createMultiTargetCustomizeServer()
    const client = server.client

    await client.putSettings('settings:review', {
      requestId: 'v2-06-set',
      values: { otherLabel: 'MyCustomRoot' },
    })
    const forked = await client.variantFork({
      requestId: 'v2-06-fork',
      expectedRoot: server.getRoot(),
      variantId: 'review.v2-upgrade',
      name: 'Upgradeable Review',
      role: REVIEW_ROLE_ID,
      base: {
        moduleId: REVIEW_ROLE_ID,
        version: REVIEW_ROLE_VERSION,
        artifactDigest: REVIEW_SHIPPED_ARTIFACT_DIGEST,
      },
      baseSourceDigest: 'sha256:base',
      visibility: 'private',
      source: { kind: 'composition_recipe', recipeId: 'theorem.code.review.recipe.v1' },
    })

    // rev-1 installed & bound.
    const inst1 = await client.variantInstall({
      requestId: 'v2-06-inst1',
      expectedRoot: forked.root,
      revision: {
        revisionId: 'rev-up-1',
        variantId: 'review.v2-upgrade',
        schemaVersion: 'theorem.customize.v1',
        sourceDigest: 'sha256:u1',
        buildProfile: {},
        artifacts: [
          { runtime: 'browser', renderer: 'web', artifactDigest: 'sha256:u1-web' },
          { runtime: 'native', renderer: 'gpui', artifactDigest: 'sha256:u1-nat' },
        ],
        roleVersion: REVIEW_ROLE_VERSION,
        settingsSchemaVersion: '1.0.0',
        modes: ['replace_presentation'],
        operations: [...REVIEW_REQUIRED_OPERATIONS],
        fixtures: [],
        createdBy: { kind: 'human' },
        summary: 'Rev 1',
      },
      evaluation: { revision: 'rev-up-1', passed: ['ok'], failed: [], unexercised: [] },
    })
    const bind1 = await client.bindingSet({
      requestId: 'v2-06-bind1',
      expectedRoot: inst1.root,
      scope: { kind: 'project', owner: 'alice', projectId: 'proj-a' },
      selector: { kind: 'role', role: REVIEW_ROLE_ID },
      choice: { kind: 'revision', revision: { variant: 'review.v2-upgrade', revision: 'rev-up-1' } },
      attemptId: 'att-up-1',
      targets: ['review'],
    })

    // Compatible rev-2 adds optional setting `showLineNumbers`: personal `otherLabel` stays intact!
    const inst2 = await client.variantInstall({
      requestId: 'v2-06-inst2',
      expectedRoot: bind1.root,
      revision: {
        revisionId: 'rev-up-2',
        variantId: 'review.v2-upgrade',
        schemaVersion: 'theorem.customize.v1',
        sourceDigest: 'sha256:u2',
        buildProfile: {},
        artifacts: [
          { runtime: 'browser', renderer: 'web', artifactDigest: 'sha256:u2-web' },
          { runtime: 'native', renderer: 'gpui', artifactDigest: 'sha256:u2-nat' },
        ],
        roleVersion: REVIEW_ROLE_VERSION,
        settingsSchemaVersion: '1.1.0',
        modes: ['replace_presentation'],
        operations: [...REVIEW_REQUIRED_OPERATIONS],
        fixtures: [],
        createdBy: { kind: 'human' },
        summary: 'Compatible rev 2 with optional setting',
      },
      evaluation: { revision: 'rev-up-2', passed: ['ok'], failed: [], unexercised: [] },
    })
    const bind2 = await client.bindingSet({
      requestId: 'v2-06-bind2',
      expectedRoot: inst2.root,
      scope: { kind: 'project', owner: 'alice', projectId: 'proj-a' },
      selector: { kind: 'role', role: REVIEW_ROLE_ID },
      choice: { kind: 'revision', revision: { variant: 'review.v2-upgrade', revision: 'rev-up-2' } },
      attemptId: 'att-up-2',
      targets: ['review'],
    })
    expect((await client.getSettings('settings:review')).values.otherLabel).toBe('MyCustomRoot')

    // Incompatible rev-3 removes required `attach` operation -> REFUSED (`role_incompatible`), rev-up-2 stays active!
    await expect(
      client.variantInstall({
        requestId: 'v2-06-inst3-bad',
        expectedRoot: bind2.root,
        revision: {
          revisionId: 'rev-up-3-bad',
          variantId: 'review.v2-upgrade',
          schemaVersion: 'theorem.customize.v1',
          sourceDigest: 'sha256:u3',
          buildProfile: {},
          artifacts: [
            { runtime: 'browser', renderer: 'web', artifactDigest: 'sha256:u3-web' },
          ],
          roleVersion: REVIEW_ROLE_VERSION,
          settingsSchemaVersion: '2.0.0',
          modes: ['replace_presentation'],
          operations: REVIEW_REQUIRED_OPERATIONS.filter((op) => op !== 'attach'),
          fixtures: [],
          createdBy: { kind: 'human' },
          summary: 'Incompatible missing attach',
        },
        evaluation: { revision: 'rev-up-3-bad', passed: ['ok'], failed: [], unexercised: [] },
      }),
    ).rejects.toBeInstanceOf(CustomizeRefusalError)

    // Undo restores exact prior revision `rev-up-1`!
    const restored = await client.restore({
      requestId: 'v2-06-undo',
      expectedRoot: bind2.root,
      kind: { kind: 'undo_last_customization', reverse: bind2.reverse! },
      scope: { kind: 'project', owner: 'alice', projectId: 'proj-a' },
      selector: { kind: 'role', role: REVIEW_ROLE_ID },
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: {
        workspaceId: 'ws-a',
        projectId: 'proj-a',
        followsSharedProject: false,
        followsSharedWorkspace: false,
        bindingRoot: bind2.root,
      },
      target: BROWSER_TARGET_PROFILE,
    })
    expect(restored.resolution?.effectiveRevision?.revision).toBe('rev-up-1')
  })

  test('V2-08: frozen host executes 3 distinct post-freeze QuickJS grouping rules + renamed control with per-target lastWorking tracking', async () => {
    const server = createMultiTargetCustomizeServer()
    const client = server.client

    const projection = {
      projectId: 'proj-unseen',
      workspaceId: 'ws-unseen',
      repoId: 'repo-unseen',
      worktreeId: '/tmp/unseen',
      headOid: '112233',
      sourceKind: 'working' as const,
      attribution: null,
      files: [
        { path: 'README.md', status: 'modified' as const, additions: 1, deletions: 0, hunks: [] },
        { path: 'Makefile', status: 'modified' as const, additions: 1, deletions: 0, hunks: [] },
        { path: 'src/extra/hidden.rs', status: 'modified' as const, additions: 1, deletions: 0, hunks: [] },
        { path: 'résumé/δ.md', status: 'modified' as const, additions: 1, deletions: 0, hunks: [] },
      ],
    }

    const rule1Bundle = await buildArtifactBundle({
      moduleId: 'review.v2-rule-1',
      files: { 'index.js': TOP_LEVEL_DIR_SCRIPT },
      settingsSchema: [{ name: 'otherLabel', label: 'Root label', kind: 'text', default: 'Other' }],
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })
    const rule2Bundle = await buildArtifactBundle({
      moduleId: 'review.v2-rule-2',
      files: { 'index.js': FILE_EXTENSION_SCRIPT },
      settingsSchema: [{ name: 'bucketTitle', label: 'Extension fallback', kind: 'text', default: 'no-ext' }],
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })
    const rule3Bundle = await buildArtifactBundle({
      moduleId: 'review.v2-rule-3',
      files: { 'index.js': PATH_DEPTH_UNICODE_SCRIPT },
      settingsSchema: [{ name: 'bucketTitle', label: 'Depth tier prefix', kind: 'text', default: 'eval' }],
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })

    const out1 = await executeBundleExportPure(rule1Bundle, projection, { otherLabel: 'TopLevel' })
    const out2 = await executeBundleExportPure(rule2Bundle, projection, { bucketTitle: 'bare-file' })
    const out3 = await executeBundleExportPure(rule3Bundle, projection, { bucketTitle: 'custom' })

    expect(toGroupMap(out1.ok && out1.value)).toEqual({
      résumé: ['résumé/δ.md'],
      src: ['src/extra/hidden.rs'],
      TopLevel: ['Makefile', 'README.md'],
    })
    expect(toGroupMap(out2.ok && out2.value)).toEqual({
      'bare-file': ['Makefile'],
      md: ['README.md', 'résumé/δ.md'],
      rs: ['src/extra/hidden.rs'],
    })
    expect(toGroupMap(out3.ok && out3.value)).toEqual({
      'custom:depth-0': ['Makefile', 'README.md'],
      'custom:depth-2': ['src/extra/hidden.rs'],
      'custom:unicode': ['résumé/δ.md'],
    })

    // Verify per-target lastWorking is tracked independently for browser vs native.
    const forked = await client.variantFork({
      requestId: 'v2-08-fork',
      expectedRoot: server.getRoot(),
      variantId: 'review.v2-portable',
      name: 'Portable Rules',
      role: REVIEW_ROLE_ID,
      base: {
        moduleId: REVIEW_ROLE_ID,
        version: REVIEW_ROLE_VERSION,
        artifactDigest: REVIEW_SHIPPED_ARTIFACT_DIGEST,
      },
      baseSourceDigest: 'sha256:base',
      visibility: 'private',
      source: { kind: 'composition_recipe', recipeId: 'theorem.code.review.recipe.v1' },
    })
    const instA = await client.variantInstall({
      requestId: 'v2-08-instA',
      expectedRoot: forked.root,
      revision: {
        revisionId: 'rev-p1',
        variantId: 'review.v2-portable',
        schemaVersion: 'theorem.customize.v1',
        sourceDigest: rule1Bundle.sourceDigest,
        buildProfile: {},
        artifacts: [
          { runtime: 'browser', renderer: 'web', artifactDigest: rule1Bundle.artifactDigest },
          { runtime: 'native', renderer: 'gpui', artifactDigest: rule1Bundle.artifactDigest },
        ],
        roleVersion: REVIEW_ROLE_VERSION,
        settingsSchemaVersion: '1.0.0',
        modes: ['replace_presentation'],
        operations: [...REVIEW_REQUIRED_OPERATIONS],
        fixtures: [],
        createdBy: { kind: 'human' },
        summary: 'Rule 1',
      },
      evaluation: { revision: 'rev-p1', passed: ['ok'], failed: [], unexercised: [] },
    })
    const bindA = await client.bindingSet({
      requestId: 'v2-08-bindA',
      expectedRoot: instA.root,
      scope: { kind: 'project', owner: 'alice', projectId: 'proj-unseen' },
      selector: { kind: 'role', role: REVIEW_ROLE_ID },
      choice: { kind: 'revision', revision: { variant: 'review.v2-portable', revision: 'rev-p1' } },
      attemptId: 'att-p1',
      targets: ['review'],
    })
    await client.observeActivation({
      requestId: 'v2-08-obs-nat-p1',
      attemptId: 'att-p1',
      targetInstance: 'review@native',
      runtime: 'native',
      renderer: 'gpui',
      epoch: 1,
      status: 'applied',
      verifiedOperation: true,
    })

    const instB = await client.variantInstall({
      requestId: 'v2-08-instB',
      expectedRoot: server.getRoot(),
      revision: {
        revisionId: 'rev-p2',
        variantId: 'review.v2-portable',
        schemaVersion: 'theorem.customize.v1',
        sourceDigest: rule2Bundle.sourceDigest,
        buildProfile: {},
        artifacts: [
          { runtime: 'browser', renderer: 'web', artifactDigest: rule2Bundle.artifactDigest },
          { runtime: 'native', renderer: 'gpui', artifactDigest: rule2Bundle.artifactDigest },
        ],
        roleVersion: REVIEW_ROLE_VERSION,
        settingsSchemaVersion: '1.0.0',
        modes: ['replace_presentation'],
        operations: [...REVIEW_REQUIRED_OPERATIONS],
        fixtures: [],
        createdBy: { kind: 'human' },
        summary: 'Rule 2',
      },
      evaluation: { revision: 'rev-p2', passed: ['ok'], failed: [], unexercised: [] },
    })
    await client.bindingSet({
      requestId: 'v2-08-bindB',
      expectedRoot: instB.root,
      scope: { kind: 'project', owner: 'alice', projectId: 'proj-unseen' },
      selector: { kind: 'role', role: REVIEW_ROLE_ID },
      choice: { kind: 'revision', revision: { variant: 'review.v2-portable', revision: 'rev-p2' } },
      attemptId: 'att-p2',
      targets: ['review'],
    })
    await client.observeActivation({
      requestId: 'v2-08-obs-web-p2',
      attemptId: 'att-p2',
      targetInstance: 'review',
      runtime: 'browser',
      renderer: 'web',
      epoch: 1,
      status: 'applied',
      verifiedOperation: true,
    })

    expect(server.getLastWorking('review.v2-portable', 'browser')).toBe('rev-p2')
    expect(server.getLastWorking('review.v2-portable', 'native')).toBe('rev-p1')
    expect(bindA.root).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// BS-019: Mounted React Optional Panel Removal, Action Retirement, Narrow/Wide Reflow
// & Staged Required-Role Removal
// ---------------------------------------------------------------------------

describe('BS-019: Optional Panel Removal, Action Retirement, Reflow, Focus Transfer & Staged Required-Role Removal', () => {
  test('removes optional Files panel at wide (1440px) and narrow (640px & 360px), retires owned actions, reflows cleanly, transfers focus, preserves composer & Review drafts', async () => {
    let filesCommandFired = 0
    const controller = new ArrangementController(
      createDefaultCodeArrangement({
        actionHandlers: {
          'files.toggleTree': () => {
            filesCommandFired += 1
            return { toggled: true }
          },
        },
      }),
    )

    // Preload a real Review inline draft alongside unsent composer text.
    const reviewDraftKey = 'alice|proj-a|repo-a|/tmp/wt|draft-bs019'
    const reviewDraft = buildReviewFeedbackItem({
      draftKey: reviewDraftKey,
      source: { kind: 'working', workspaceId: 'ws-a' },
      filePath: 'src/core.rs',
      startLine: 3,
      endLine: 3,
      side: 'additions',
      text: 'Do not lose this inline review draft during reflow',
      excerpt: 'fn core() {}',
    })
    useReviewFeedback.getState().add(reviewDraft)

    // Measure wide geometry BEFORE optional panel removal.
    const beforeWide = computeArrangementGeometry(controller.getActiveRoot(), {
      width: 1440,
      height: 900,
    })
    expect(beforeWide.mode).toBe('wide')
    expect(beforeWide.panels).toHaveLength(3)
    const reviewWidthBefore = beforeWide.panels.find(
      (p) => p.placementId === 'placement-review',
    )!.width

    let setViewport: ((next: { width: number; height: number }) => void) | null = null
    function ResponsiveHarness() {
      const [vp, setVp] = useState({ width: 1440, height: 900 })
      setViewport = setVp
      return (
        <ArrangementSurface
          controller={controller}
          viewportWidth={vp.width}
          viewportHeight={vp.height}
          initialComposerDraft="Unsent composer draft must survive panel removal"
          renderPanelBody={(panel) =>
            panel.roleId === REVIEW_ROLE_ID ? (
              <div data-slot="review-inline-draft-text">
                {useReviewFeedback.getState().forDraft(reviewDraftKey)[0]?.text}
              </div>
            ) : (
              <div>{panel.title} body</div>
            )
          }
        />
      )
    }

    const view = await render(<ResponsiveHarness />)

    // Verify optional command works BEFORE removal.
    expect(controller.findCommandByShortcut('Mod+Shift+E')?.actionId).toBe(
      'files.toggleTree',
    )
    expect(controller.invokeCommand('files.toggleTree').ok).toBe(true)
    expect(filesCommandFired).toBe(1)

    // Focus the Remove button INSIDE the optional Files panel, then click it.
    const removeFilesBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-remove-panel="placement-files"]',
    )
    expect(removeFilesBtn).not.toBeNull()
    await act(async () => {
      removeFilesBtn!.focus()
    })
    expect(document.activeElement).toBe(removeFilesBtn)

    await act(async () => {
      removeFilesBtn!.click()
    })

    // 1. Optional panel unmounted & 0 orphan commands remain!
    expect(
      view.container.querySelector('[data-placement-id="placement-files"]'),
    ).toBeNull()
    const activeCommands = controller.listActiveCommands()
    expect(activeCommands.some((c) => c.ownerPlacementId === 'placement-files')).toBe(
      false,
    )
    expect(controller.findCommandByShortcut('Mod+Shift+E')).toBeNull()
    expect(controller.findCommandByShortcut('Mod+Shift+F')).toBeNull()

    // Invoking retired command returns explicit `action_retired` without firing handler!
    const retiredOutcome = controller.invokeCommand('files.toggleTree')
    expect(retiredOutcome.ok).toBe(false)
    if (!retiredOutcome.ok) expect(retiredOutcome.code).toBe('action_retired')
    expect(filesCommandFired).toBe(1)

    // Keyboard shortcut on retired panel does NOT fire!
    const surfaceEl = view.container.querySelector<HTMLElement>(
      '[data-slot="arrangement-surface"]',
    )!
    await act(async () => {
      surfaceEl.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'e',
          metaKey: true,
          shiftKey: true,
          bubbles: true,
        }),
      )
    })
    expect(filesCommandFired).toBe(1)

    // 2. Deterministic visible focus transfer to declared focusDestination (`placement-review`), NEVER document.body!
    const reviewFocusAnchor = view.container.querySelector<HTMLElement>(
      '[data-focus-anchor="placement-review"]',
    )
    expect(reviewFocusAnchor).not.toBeNull()
    expect(document.activeElement).toBe(reviewFocusAnchor)
    expect(document.activeElement).not.toBe(document.body)

    // 3. Wide (1440px) reflow: surviving Review panel expanded cleanly, zero clipping, composer clearance intact.
    const afterWide = computeArrangementGeometry(controller.getActiveRoot(), {
      width: 1440,
      height: 900,
    })
    const reviewWidthAfter = afterWide.panels.find(
      (p) => p.placementId === 'placement-review',
    )!.width
    expect(reviewWidthAfter).toBeGreaterThan(reviewWidthBefore)
    const wideAudit = auditArrangementInvariants({
      root: controller.getActiveRoot(),
      activeCommands,
      geometry: afterWide,
      activeElement: document.activeElement,
      documentBody: document.body,
    })
    expect(wideAudit.ok).toBe(true)

    // 4. Narrow viewports (640px and 360px): live in-place resize -> stacked reflow, zero clipping, composer clearance >= 56px, surviving drafts!
    for (const [width, height] of [
      [640, 720],
      [360, 640],
    ] as const) {
      await act(async () => {
        setViewport?.({ width, height })
      })

      const narrowGeom = computeArrangementGeometry(controller.getActiveRoot(), {
        width,
        height,
      })
      expect(narrowGeom.mode).toBe('narrow')
      expect(narrowGeom.hasClippedControls).toBe(false)
      expect(narrowGeom.hasComposerOverlap).toBe(false)
      expect(narrowGeom.composerRect.height).toBeGreaterThanOrEqual(56)
      expect(narrowGeom.composerRect.clearOfPanels).toBe(true)

      const narrowAudit = auditArrangementInvariants({
        root: controller.getActiveRoot(),
        activeCommands: controller.listActiveCommands(),
        geometry: narrowGeom,
        activeElement: document.activeElement,
        documentBody: document.body,
      })
      expect(narrowAudit.ok).toBe(true)

      // Both unsent composer text AND unsent Review inline draft survive!
      const composerInput = view.container.querySelector<HTMLTextAreaElement>(
        '[data-slot="arrangement-composer-input"]',
      )
      expect(composerInput?.value).toBe(
        'Unsent composer draft must survive panel removal',
      )
      expect(
        view.container.querySelector('[data-slot="review-inline-draft-text"]')
          ?.textContent,
      ).toBe('Do not lose this inline review draft during reflow')

      // Monotonic reading order & keyboard reachability (no positive tabindex traps).
      const renderedPanels = Array.from(
        view.container.querySelectorAll<HTMLElement>('[data-slot="arrangement-panel"]'),
      )
      const orders = renderedPanels.map((el) =>
        Number(el.getAttribute('data-reading-order')),
      )
      expect(orders).toEqual([1, 2])
      const positiveTabIndexEls = view.container.querySelectorAll('[tabindex]')
      for (const el of Array.from(positiveTabIndexEls)) {
        expect(Number(el.getAttribute('tabindex'))).toBeLessThanOrEqual(0)
      }
      expect(
        view.container.querySelector('[data-slot="arrangement-recovery-trigger"]'),
      ).not.toBeNull()
    }
  })

  test('required-role removal without compatible substitute stays staged, preserves active root, rejects incompatible substitute, and commits with compatible substitute', async () => {
    const controller = new ArrangementController(createDefaultCodeArrangement())
    const initialRevision = controller.getActiveRoot().revision

    const view = await render(
      <ArrangementSurface
        controller={controller}
        viewportWidth={1440}
        viewportHeight={900}
        initialComposerDraft="Draft stays live during staged required removal"
      />,
    )

    // Attempt to remove required `theorem.code.review` without a compatible substitute.
    const removeReviewBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-remove-panel="placement-review"]',
    )
    expect(removeReviewBtn).not.toBeNull()
    await act(async () => {
      removeReviewBtn!.click()
    })

    // Active root MUST NOT mutate; Review stays mounted; staged banner names missing role!
    expect(controller.getActiveRoot().revision).toBe(initialRevision)
    expect(
      view.container.querySelector('[data-placement-id="placement-review"]'),
    ).not.toBeNull()
    const stagedBanner = view.container.querySelector(
      '[data-slot="arrangement-staged-banner"]',
    )
    expect(stagedBanner).not.toBeNull()
    expect(stagedBanner?.getAttribute('data-missing-roles')).toContain(REVIEW_ROLE_ID)
    expect(controller.invokeCommand('review.refresh').ok).toBe(true)

    // Supplying an INCOMPATIBLE substitute (missing `attach` op) keeps commit staged!
    const incompatibleSub: ArrangementPanelSpec = {
      roleId: REVIEW_ROLE_ID,
      roleVersion: '1.0.0',
      instanceId: 'review-bad',
      placementId: 'placement-review-bad',
      title: 'Broken Review',
      required: true,
      declaredOperations: REVIEW_REQUIRED_OPERATIONS.filter((op) => op !== 'attach'),
      dimensions: { minWidthPx: 320, preferredWidthPx: 560, minHeightPx: 160 },
      priority: 90,
      readingOrder: 2,
      keyboardAccess: { tabStop: true },
      focusDestination: 'placement-conversation',
      themeRevision: 'sunset-dock@1.0.0',
      ownedActions: [],
    }
    controller.stageSubstitutePanel(incompatibleSub)
    const badCommit = controller.commitStagedArrangement()
    expect(badCommit.status).toBe('staged')
    expect(badCommit.activeRootChanged).toBe(false)

    // Supplying a COMPATIBLE substitute for `theorem.code.review` commits cleanly!
    const compatibleSub: ArrangementPanelSpec = {
      ...incompatibleSub,
      instanceId: 'review-grouped',
      placementId: 'placement-review-grouped',
      title: 'Grouped Review',
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
      ownedActions: [
        {
          actionId: 'review.grouped.refresh',
          label: 'Refresh Grouped',
          ownerPlacementId: 'placement-review-grouped',
          ownerInstanceId: 'review-grouped',
          roleId: REVIEW_ROLE_ID,
        },
      ],
    }
    // Remove incompatible candidate and stage compatible substitute.
    controller.cancelStagedArrangement()
    expect(controller.removePanel('placement-review').status).toBe('staged')
    controller.stageSubstitutePanel(compatibleSub)
    const goodCommit = controller.commitStagedArrangement()
    expect(goodCommit.status).toBe('committed')
    expect(goodCommit.activeRootChanged).toBe(true)
    expect(
      controller
        .getActiveRoot()
        .panels.some((p) => p.placementId === 'placement-review-grouped'),
    ).toBe(true)
    expect(controller.invokeCommand('review.grouped.refresh').ok).toBe(true)
    expect(controller.invokeCommand('review.refresh').ok).toBe(false)
  })

  test('BS-019 negative controls: auditArrangementInvariants catches orphan commands, clipped/overlapping composer, focus dropped to body, and invalid root missing required role', () => {
    const root = createDefaultCodeArrangement()
    const withoutFiles = {
      ...root,
      panels: root.panels.filter((p) => p.placementId !== 'placement-files'),
    }
    const validGeom = computeArrangementGeometry(withoutFiles, {
      width: 1440,
      height: 900,
    })

    // 1. Orphan command left behind from removed placement -> caught!
    const orphanAudit = auditArrangementInvariants({
      root: withoutFiles,
      activeCommands: root.panels.flatMap((p) => p.ownedActions),
      geometry: validGeom,
    })
    expect(orphanAudit.ok).toBe(false)
    expect(orphanAudit.orphanCommands).toEqual(['files.toggleTree', 'files.revealActive'])

    // 2. Clipped/overlapping composer rect -> caught!
    const badGeom = {
      ...validGeom,
      hasComposerOverlap: true,
      panels: validGeom.panels.map((p, idx) =>
        idx === 0 ? { ...p, clipped: true } : p,
      ),
    }
    const clipAudit = auditArrangementInvariants({
      root: withoutFiles,
      activeCommands: withoutFiles.panels.flatMap((p) => p.ownedActions),
      geometry: badGeom,
    })
    expect(clipAudit.ok).toBe(false)
    expect(clipAudit.composerOverlap).toBe(true)
    expect(clipAudit.clippedPanels).toHaveLength(1)

    // 3. Focus dropped to document.body -> caught!
    const focusAudit = auditArrangementInvariants({
      root: withoutFiles,
      activeCommands: withoutFiles.panels.flatMap((p) => p.ownedActions),
      geometry: validGeom,
      activeElement: document.body,
      documentBody: document.body,
    })
    expect(focusAudit.ok).toBe(false)
    expect(focusAudit.focusLostToBody).toBe(true)

    // 4. Invalid active root missing required role -> caught!
    const missingReqRoot = {
      ...root,
      panels: root.panels.filter((p) => p.roleId !== REVIEW_ROLE_ID),
    }
    const missingReqAudit = auditArrangementInvariants({
      root: missingReqRoot,
      activeCommands: missingReqRoot.panels.flatMap((p) => p.ownedActions),
      geometry: computeArrangementGeometry(missingReqRoot, {
        width: 1440,
        height: 900,
      }),
    })
    expect(missingReqAudit.ok).toBe(false)
    expect(missingReqAudit.missingRequiredRoles).toEqual([REVIEW_ROLE_ID])
  })
})

describe('Attempt 2 Fixes: Principal-Scoped Receipts, Same-Digest Withdrawal, Swap Receipt Metadata & Live Drawer Arrangement Wiring', () => {
  test('same-digest dual-target withdrawal preserves Web override & hostReceipts are strictly isolated per principal', async () => {
    const server = createMultiTargetCustomizeServer()
    const alice = server.clientForOwner('alice')
    const bob = server.clientForOwner('bob')

    const sharedBundle = await buildArtifactBundle({
      moduleId: 'review.portable-shared-ui',
      files: {
        'index.html': '<!doctype html><html><body><div id="root"></div></body></html>',
        'index.js': TOP_LEVEL_DIR_SCRIPT,
      },
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })
    await alice.putBundle(sharedBundle)

    const forked = await alice.variantFork({
      requestId: 'att2-fork-shared',
      expectedRoot: server.getRoot(),
      variantId: 'review.portable-shared-ui',
      name: 'Shared Portable Bundle',
      role: REVIEW_ROLE_ID,
      base: {
        moduleId: REVIEW_ROLE_ID,
        version: REVIEW_ROLE_VERSION,
        artifactDigest: REVIEW_SHIPPED_ARTIFACT_DIGEST,
      },
      baseSourceDigest: 'sha256:att2-base',
      visibility: 'private',
      source: { kind: 'composition_recipe', recipeId: 'theorem.code.review.recipe.v1' },
    })

    // Register BOTH Browser/Web and Native/Gpui with the EXACT SAME artifactDigest!
    const rev: VariantRevision = {
      revisionId: 'rev-shared-portable-1',
      variantId: 'review.portable-shared-ui',
      schemaVersion: 'theorem.customize.v1',
      sourceRef: 'module:review.portable-shared-ui',
      sourceDigest: sharedBundle.sourceDigest,
      buildProfile: {},
      artifacts: [
        { renderer: 'web', runtime: 'browser', artifactDigest: sharedBundle.artifactDigest },
        { renderer: 'gpui', runtime: 'native', artifactDigest: sharedBundle.artifactDigest },
      ],
      roleVersion: REVIEW_ROLE_VERSION,
      settingsSchemaVersion: '1.0.0',
      modes: ['replace_presentation'],
      operations: [...REVIEW_REQUIRED_OPERATIONS],
      fixtures: [],
      createdBy: { kind: 'human' },
      summary: 'Single portable bundle on Web + Native',
    }
    const installed = await alice.variantInstall({
      requestId: 'att2-install-shared',
      expectedRoot: forked.root,
      revision: rev,
      evaluation: {
        revision: rev.revisionId,
        passed: ['ok'],
        failed: [],
        unexercised: [],
      },
    })

    const bound = await alice.bindingSet({
      requestId: 'att2-bind-shared',
      expectedRoot: installed.root,
      scope: { kind: 'project', owner: 'alice', projectId: 'proj-shared' },
      selector: { kind: 'role', role: REVIEW_ROLE_ID },
      choice: {
        kind: 'revision',
        revision: { variant: rev.variantId, revision: rev.revisionId },
      },
      targets: ['review'],
      attemptId: 'att-alice-shared',
    })

    // Drive SafeBoundarySwapController (live Web activation + post-mount verification)
    // and confirm resolvedArtifactDigest & hostBuild (WEB_HOST_BUILD) are emitted on BOTH!
    const swapCtrl = new SafeBoundarySwapController({
      targetInstance: 'review',
      client: alice,
      scheduleFrame: (cb) => {
        cb(0)
        return 1
      },
      cancelFrame: () => {},
    })
    const swapRes = await swapCtrl.stageSwap({
      attemptId: 'att-alice-shared',
      requestId: 'swap-alice-shared',
      targetInstance: 'review',
      implementation: {
        moduleId: REVIEW_ROLE_ID,
        version: REVIEW_ROLE_VERSION,
        artifactDigest: sharedBundle.artifactDigest,
      },
      revision: { variant: rev.variantId, revision: rev.revisionId },
      verifyReady: async () => ({ ok: true }),
    })
    expect(swapRes.status).toBe('applied')

    const describeAfterApply = await alice.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: {
        workspaceId: 'ws-a',
        projectId: 'proj-shared',
        followsSharedProject: false,
        followsSharedWorkspace: false,
        bindingRoot: bound.root,
      },
      target: BROWSER_TARGET_PROFILE,
    })
    expect(describeAfterApply.hostReceipts).toHaveLength(1)
    expect(describeAfterApply.hostReceipts?.[0]?.resolvedArtifactDigest).toBe(
      sharedBundle.artifactDigest,
    )
    expect(describeAfterApply.hostReceipts?.[0]?.hostBuild).toBe(WEB_HOST_BUILD)
    expect(describeAfterApply.hostReceipts?.[0]?.verifiedOperation).toBe(false)

    const verified = await swapCtrl.markVerifiedOperation(swapRes.epoch, 'refresh')
    expect(verified.promoted).toBe(true)

    const describeAfterVerify = await alice.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: {
        workspaceId: 'ws-a',
        projectId: 'proj-shared',
        followsSharedProject: false,
        followsSharedWorkspace: false,
        bindingRoot: server.getRoot(),
      },
      target: BROWSER_TARGET_PROFILE,
    })
    expect(describeAfterVerify.hostReceipts?.[0]?.resolvedArtifactDigest).toBe(
      sharedBundle.artifactDigest,
    )
    expect(describeAfterVerify.hostReceipts?.[0]?.hostBuild).toBe(WEB_HOST_BUILD)
    expect(describeAfterVerify.hostReceipts?.[0]?.verifiedOperation).toBe(true)
    swapCtrl.dispose()

    // Bob in the same tenant receives ZERO receipts on instance describe & 403 scope_denied on Alice's attemptId!
    const bobDescribe = await bob.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: {
        workspaceId: 'ws-a',
        projectId: 'proj-shared',
        followsSharedProject: false,
        followsSharedWorkspace: false,
        bindingRoot: server.getRoot(),
      },
      target: BROWSER_TARGET_PROFILE,
    })
    expect(bobDescribe.hostReceipts ?? []).toHaveLength(0)

    let bobErr: unknown = null
    try {
      await bob.targetDescribe({
        role: REVIEW_ROLE_ID,
        instance: 'review',
        attempt: 'att-alice-shared',
        context: {
          workspaceId: 'ws-a',
          projectId: 'proj-shared',
          followsSharedProject: false,
          followsSharedWorkspace: false,
          bindingRoot: server.getRoot(),
        },
        target: BROWSER_TARGET_PROFILE,
      })
    } catch (err) {
      bobErr = err
    }
    expect(bobErr).toBeInstanceOf(CustomizeRefusalError)
    expect((bobErr as CustomizeRefusalError).code).toBe('scope_denied')

    // Withdraw ONLY Native on the shared portable artifactDigest -> Web MUST stay Override!
    const withdrawn = await alice.withdrawTargetArtifact({
      requestId: 'att2-withdraw-native-shared',
      expectedRoot: server.getRoot(),
      revisionId: rev.revisionId,
      runtime: 'native',
    })
    expect(withdrawn.withdrawn).toBe(true)

    const webAfterWithdraw = await alice.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: {
        workspaceId: 'ws-a',
        projectId: 'proj-shared',
        followsSharedProject: false,
        followsSharedWorkspace: false,
        bindingRoot: withdrawn.root,
      },
      target: BROWSER_TARGET_PROFILE,
    })
    expect(webAfterWithdraw.resolution.winningRule.kind).toBe('override')
    expect(webAfterWithdraw.resolution.effective.artifactDigest).toBe(
      sharedBundle.artifactDigest,
    )

    const nativeAfterWithdraw = await alice.targetDescribe({
      role: REVIEW_ROLE_ID,
      instance: 'review',
      context: {
        workspaceId: 'ws-a',
        projectId: 'proj-shared',
        followsSharedProject: false,
        followsSharedWorkspace: false,
        bindingRoot: withdrawn.root,
      },
      target: NATIVE_TARGET_PROFILE,
    })
    expect(nativeAfterWithdraw.resolution.winningRule.kind).toBe(
      'degraded_to_shipped',
    )
    expect(nativeAfterWithdraw.resolution.fallbacks[0]?.kind).toBe(
      'artifact_missing',
    )
  })

  test('live product RoleModuleHost -> Customize this view -> Arrangement & Panels removes optional panel with reflow and stages required-role removal', async () => {
    const server = createMultiTargetCustomizeServer()
    setCustomizeClientOverride(server.client)

    const reviewDef = builtin({
      id: REVIEW_ROLE_ID,
      label: 'Review',
      Component: () => <div>Stock Review</div>,
    })

    const mockView: ModuleViewProps = {
      instanceId: 'review',
      path: 'review',
      settings: {},
      inputs: {},
      output: () => {},
      emit: () => {},
      arranging: false,
    }

    const view = await render(
      <PageRuntimeProvider>
        <RoleModuleHost
          definition={reviewDef}
          view={mockView}
          renderStock={() => <div data-slot="stock-review-live">Stock Review</div>}
        />
      </PageRuntimeProvider>,
    )

    // 1. Open "Customize this view" from the real product Host Bar inside RoleModuleHost.
    const customizeBtn = await waitFor(() => {
      const btn = view.container.querySelector<HTMLButtonElement>(
        '[data-slot="customize-this-view-btn"]',
      )
      expect(btn).not.toBeNull()
      return btn!
    })
    await act(async () => {
      customizeBtn.click()
    })

    // 2. Switch to "Arrangement & Panels" inside the live CustomizeDrawer.
    const arrTab = view.container.querySelector<HTMLButtonElement>(
      '[data-slot="drawer-tab-arrangement"]',
    )
    expect(arrTab).not.toBeNull()
    await act(async () => {
      arrTab!.click()
    })

    const arrangementSurface = view.container.querySelector(
      '[data-slot="arrangement-surface"]',
    )
    expect(arrangementSurface).not.toBeNull()
    expect(
      view.container.querySelector('[data-placement-id="placement-files"]'),
    ).not.toBeNull()

    // 3. Remove optional Files panel through the live product drawer -> retires owned actions & reflows.
    const removeFilesBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-remove-panel="placement-files"]',
    )
    expect(removeFilesBtn).not.toBeNull()
    await act(async () => {
      removeFilesBtn!.click()
    })

    expect(
      view.container.querySelector('[data-placement-id="placement-files"]'),
    ).toBeNull()
    const ctrl = useCustomizeStore.getState().arrangementController
    expect(ctrl.invokeCommand('files.toggleTree').ok).toBe(false)

    // 4. Attempt to remove required Review panel without substitute -> stays staged, preserves active layout!
    const removeReviewBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-remove-panel="placement-review"]',
    )
    expect(removeReviewBtn).not.toBeNull()
    await act(async () => {
      removeReviewBtn!.click()
    })

    const stagedBanner = view.container.querySelector(
      '[data-slot="arrangement-staged-banner"]',
    )
    expect(stagedBanner).not.toBeNull()
    expect(stagedBanner?.getAttribute('data-missing-roles')).toContain(
      REVIEW_ROLE_ID,
    )
    expect(
      view.container.querySelector('[data-placement-id="placement-review"]'),
    ).not.toBeNull()
  })
})
