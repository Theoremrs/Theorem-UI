// SOURCING: public Customize authoring, evaluation, installation, activation,
// settings, and restoration pipeline over /api/customize/v1/* (v1-wire-contract.md).
// Zero hardcoded review presets: any authored HTML+JS bundle passes through the
// same content-addressed bundle, contract validation, and real fixture execution path.
import releaseSync from '@jitl/quickjs-wasmfile-release-sync'
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'
import type { QuickJSWASMModule } from 'quickjs-emscripten-core'
import { transform } from 'sucrase'
import { call, rpcOver } from '@/lib/blocks/sandbox/protocol'
import type { CustomizeClient } from './client'
import { isHostDrawn, validateGroups } from './grouping'
import type { GroupingOutcome } from './grouping'
import type { CustomizeEvalWorkerMethods } from './customize-eval.worker'
import {
  BUNDLE_EVAL_DEFAULT_DEADLINE_MS,
  runQuickJsBundleExport,
} from './quickjs-sandbox'
import type {
  PureBundleEvalResult,
  PureBundleEvalTask,
} from './quickjs-sandbox'
import {
  BROWSER_TARGET_PROFILE,
  CUSTOMIZE_SCHEMA_VERSION,
  REVIEW_REQUIRED_OPERATIONS,
  REVIEW_ROLE_ID,
  REVIEW_ROLE_VERSION,
  REVIEW_SHIPPED_ARTIFACT_DIGEST,
  computeBundleArtifactDigest,
  isBuiltinModuleId,
  sha256Hex,
  validateBundleAgainstRole,
} from './contracts'
import type {
  BindingChoice,
  BindingDelta,
  BindingSelector,
  BundleSettingSpec,
  CaseOutcome,
  CustomizeArtifactBundle,
  CustomizationDraft,
  EvaluationReport,
  ImplementationRef,
  ResolutionContext,
  RestoreKind,
  ScopeKey,
  SyncCursor,
  TargetProfile,
  VariantRevision,
  VariantRevisionRef,
} from './contracts'
import type { ScopedReviewProjection } from './review-bridge'

export interface AuthorBundleInput {
  readonly moduleId: string
  readonly version?: string
  readonly roleId?: string
  readonly roleVersion?: string
  readonly entryPoint?: string
  readonly exportFunction?: string
  readonly files: Readonly<Record<string, string>>
  readonly settingsSchema?: readonly BundleSettingSpec[]
  readonly requestedCapabilities?: readonly string[]
  readonly declaredOperations?: readonly string[]
}

/**
 * Builds a content-addressed `CustomizeArtifactBundle` with real SHA-256
 * `sourceDigest` and `artifactDigest`. Refuses built-in `theorem.*` module IDs.
 */
export async function buildArtifactBundle(
  input: AuthorBundleInput,
): Promise<CustomizeArtifactBundle> {
  if (isBuiltinModuleId(input.moduleId)) {
    throw new Error(
      `builtin_id_collision: "${input.moduleId}" may not shadow reserved theorem.* built-in IDs.`,
    )
  }
  const entryPoint = input.entryPoint ?? 'index.js'
  const files: Record<string, string> = { ...input.files }
  const sourceText = files[entryPoint] ?? files['index.html'] ?? ''
  const sourceDigest: `sha256:${string}` = `sha256:${await sha256Hex(sourceText)}`
  const compiled = compileEntry(entryPoint, files[entryPoint])

  const record: Omit<CustomizeArtifactBundle, 'artifactDigest'> = {
    sourceDigest,
    moduleId: input.moduleId,
    version: input.version ?? '1.0.0',
    roleId: input.roleId ?? REVIEW_ROLE_ID,
    roleVersion: input.roleVersion ?? REVIEW_ROLE_VERSION,
    entryPoint,
    ...(input.exportFunction ? { exportFunction: input.exportFunction } : {}),
    files,
    ...(compiled !== undefined ? { compiled: { [entryPoint]: compiled } } : {}),
    settingsSchema: [...(input.settingsSchema ?? [])],
    requestedCapabilities: [...(input.requestedCapabilities ?? ['scm.read'])],
    // Review itself provides these for a bundle it draws.
    declaredOperations: [
      ...(input.declaredOperations ??
        (isHostDrawn({ files }) ? REVIEW_REQUIRED_OPERATIONS : [])),
    ],
  }
  return {
    artifactDigest: await computeBundleArtifactDigest(record),
    ...record,
  }
}

/** JavaScript or TypeScript source to the CommonJS every host runs. */
function compileEntry(
  entryPoint: string,
  source: string | undefined,
): string | undefined {
  if (!source?.trim()) return undefined
  try {
    return transform(source, {
      transforms: ['typescript', 'imports'],
      disableESTransforms: true,
    }).code
  } catch (err: unknown) {
    throw new Error(
      `Syntax/transform error in "${entryPoint}": ${
        err instanceof Error ? err.message : String(err)
      }`,
    )
  }
}

/**
 * Composes the self-contained HTML document loaded inside `<iframe sandbox="allow-scripts">`
 * with `CSP connect-src 'none'`. Inlines the bundle's `entryPoint` script cleanly without
 * making any network or model calls.
 */
export function composeBundleDocumentHtml(
  bundle: CustomizeArtifactBundle,
  options: {
    previewMode?: boolean
    initialSettings?: Readonly<Record<string, unknown>>
  } = {},
): string {
  const html =
    bundle.files['index.html'] ??
    '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>'
  // The compiled output, with the CommonJS names it writes its exports to.
  const compiled = bundle.compiled?.[bundle.entryPoint]
  const entryCode =
    compiled === undefined
      ? (bundle.files[bundle.entryPoint] ?? '')
      : /\bexports\b/.test(compiled)
        ? `const exports = {};\nconst module = { exports };\n${compiled}`
        : compiled
  const bootstrapJson = JSON.stringify({
    moduleId: bundle.moduleId,
    version: bundle.version,
    artifactDigest: bundle.artifactDigest,
    previewMode: Boolean(options.previewMode),
    initialSettings: options.initialSettings ?? {},
  }).replaceAll('<', '\\u003c')

  const safeEntryCode = entryCode.replaceAll('</script', '<\\/script')
  const injected = [
    `<script>window.__THEOREM_CUSTOMIZE_BUNDLE__ = ${bootstrapJson};</script>`,
    safeEntryCode ? `<script type="module">\n${safeEntryCode}\n</script>` : '',
  ]
    .filter(Boolean)
    .join('\n')

  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${injected}\n</body>`)
  }
  return `${html}\n${injected}`
}

export interface HeadlessEvaluationResult {
  readonly ok: boolean
  readonly fixtureResults: Record<string, CaseOutcome>
  readonly requestChecks: Record<string, CaseOutcome>
  readonly output?: unknown
  readonly errors: readonly string[]
}

const DEFAULT_EVALUATION_FIXTURE: ScopedReviewProjection = {
  projectId: 'fixture-project',
  workspaceId: 'fixture-workspace',
  repoId: 'fixture-repo',
  worktreeId: 'fixture-worktree',
  headOid: '0000000000000000000000000000000000000001',
  sourceKind: 'working',
  attribution: null,
  files: [
    {
      path: 'README.md',
      status: 'modified',
      additions: 1,
      deletions: 1,
      hunks: [
        {
          oldStart: 1,
          oldLines: 3,
          newStart: 1,
          newLines: 3,
          lines: [
            { kind: 'context', oldLine: 1, newLine: 1, text: 'line 1' },
            { kind: 'del', oldLine: 2, text: 'old line 2' },
            { kind: 'add', newLine: 2, text: 'new line 2' },
          ],
        },
      ],
    },
    {
      path: 'src/core.rs',
      status: 'modified',
      additions: 1,
      deletions: 1,
      hunks: [
        {
          oldStart: 1,
          oldLines: 3,
          newStart: 1,
          newLines: 3,
          lines: [
            { kind: 'context', oldLine: 1, newLine: 1, text: 'fn main() {}' },
            { kind: 'del', oldLine: 2, text: '// old' },
            { kind: 'add', newLine: 2, text: '// new' },
          ],
        },
      ],
    },
  ],
}

let quickJsModulePromise: Promise<QuickJSWASMModule> | null = null

function getInProcessQuickJs(): Promise<QuickJSWASMModule> {
  quickJsModulePromise ??= newQuickJSWASMModuleFromVariant(releaseSync)
  return quickJsModulePromise
}

function shouldUseBrowserEvalWorker(): boolean {
  return (
    typeof Worker !== 'undefined' &&
    typeof (globalThis as { Bun?: unknown }).Bun === 'undefined'
  )
}

async function runInBrowserWorker(
  task: PureBundleEvalTask,
): Promise<PureBundleEvalResult> {
  const timeoutMs = task.timeoutMs ?? BUNDLE_EVAL_DEFAULT_DEADLINE_MS
  let worker: Worker
  try {
    worker = new Worker(
      new URL('./customize-eval.worker.ts', import.meta.url),
      {
        type: 'module',
        name: 'theorem-customize-eval',
      },
    )
  } catch {
    return runQuickJsBundleExport(await getInProcessQuickJs(), task)
  }

  const rpc = rpcOver(worker)
  let hardTimer: ReturnType<typeof setTimeout> | undefined
  try {
    const workerCall = call<CustomizeEvalWorkerMethods, 'customize.evalPure'>(
      rpc,
      'customize.evalPure',
      { task },
    )
    const timeoutGuard = new Promise<PureBundleEvalResult>((resolve) => {
      hardTimer = setTimeout(() => {
        resolve({
          ok: false,
          error: `Bundle execution timed out after ${timeoutMs}ms (worker terminated).`,
        })
      }, timeoutMs + 500)
    })
    return await Promise.race([workerCall, timeoutGuard])
  } finally {
    if (hardTimer !== undefined) clearTimeout(hardTimer)
    worker.terminate()
  }
}

/**
 * Extracts and runs the authored bundle's exported pure function inside a fresh
 * QuickJS WebAssembly sandbox (32 MiB memory cap, 512 KiB stack cap, hard deadline
 * interrupt, and zero host realm globals — no `new Function` in the host JS realm).
 * In the browser, runs off the main UI thread inside a dedicated Web Worker so
 * host keyboard recovery cannot be stalled.
 */
export async function executeBundleExportPure(
  bundle: CustomizeArtifactBundle,
  projection: ScopedReviewProjection,
  settings: Readonly<Record<string, unknown>> = {},
  options: { readonly timeoutMs?: number } = {},
): Promise<PureBundleEvalResult> {
  const task: PureBundleEvalTask = {
    bundle,
    projection,
    settings,
    timeoutMs: options.timeoutMs,
  }
  if (shouldUseBrowserEvalWorker()) {
    return runInBrowserWorker(task)
  }
  const quickjs = await getInProcessQuickJs()
  return runQuickJsBundleExport(quickjs, task)
}

/**
 * The one path that groups a review, for rendering, readiness and evaluation
 * alike: run the bundle's export, then check what it returned.
 */
export async function runBundleGrouping(
  bundle: CustomizeArtifactBundle,
  projection: ScopedReviewProjection,
  settings: Readonly<Record<string, unknown>> = {},
): Promise<GroupingOutcome> {
  const defaults: Record<string, unknown> = {}
  for (const spec of bundle.settingsSchema) {
    if (spec.default !== undefined) defaults[spec.name] = spec.default
  }
  const run = await executeBundleExportPure(bundle, projection, {
    ...defaults,
    ...settings,
  })
  if (!run.ok) return { ok: false, error: run.error }
  return validateGroups(
    run.value,
    new Set(projection.files.map((file) => file.path)),
  )
}

/**
 * Evaluates a bundle's contract compliance AND real runtime behavior on fixture
 * data before install/selection. Rejects silent no-op manifests, missing required
 * operations, incompatible role versions, and built-in ID collisions.
 */
export async function evaluateBundleOperations(
  bundle: CustomizeArtifactBundle,
  options: {
    fixture?: ScopedReviewProjection
    settings?: Readonly<Record<string, unknown>>
    expectedRoleId?: string
    expectedRoleVersion?: string
    requiredOperations?: readonly string[]
  } = {},
): Promise<HeadlessEvaluationResult> {
  const errors: string[] = []
  const fixtureResults: Record<string, CaseOutcome> = {}
  const requestChecks: Record<string, CaseOutcome> = {}

  const contractCheck = await validateBundleAgainstRole(bundle, {
    expectedRoleId: options.expectedRoleId ?? REVIEW_ROLE_ID,
    expectedRoleVersion: options.expectedRoleVersion ?? REVIEW_ROLE_VERSION,
    requiredOperations:
      options.requiredOperations ?? REVIEW_REQUIRED_OPERATIONS,
    renderers: ['web'],
  })
  if (!contractCheck.ok) {
    errors.push(contractCheck.reason)
    fixtureResults['review.git.unstaged.v1'] = 'failed'
    requestChecks['contract.validation'] = 'failed'
    return { ok: false, fixtureResults, requestChecks, errors }
  }
  requestChecks['contract.validation'] = 'passed'

  // Verify the guest source actually wires refresh/readiness or exports a working pure transform.
  const indexHtml = bundle.files['index.html'] ?? ''
  const indexJs = bundle.files[bundle.entryPoint] ?? ''
  const hasRealRuntimeCode =
    indexJs.trim().length > 0 || indexHtml.includes('<script')
  if (!hasRealRuntimeCode) {
    errors.push(
      'Bundle contains no executable guest implementation (silent no-op rejected).',
    )
    fixtureResults['review.git.unstaged.v1'] = 'failed'
    requestChecks['runtime.non_noop'] = 'failed'
    return { ok: false, fixtureResults, requestChecks, errors }
  }

  const fixture = options.fixture ?? DEFAULT_EVALUATION_FIXTURE
  const defaultSettings: Record<string, unknown> = {}
  for (const spec of bundle.settingsSchema) {
    if (spec.default !== undefined) defaultSettings[spec.name] = spec.default
  }
  const mergedSettings = { ...defaultSettings, ...(options.settings ?? {}) }

  // A host-drawn bundle is judged by the grouping the Review would draw.
  const execResult = isHostDrawn(bundle)
    ? await runBundleGrouping(bundle, fixture, mergedSettings).then(
        (grouping) =>
          grouping.ok
            ? { ok: true as const, value: { groups: grouping.groups } }
            : grouping,
      )
    : await executeBundleExportPure(bundle, fixture, mergedSettings)
  if (!execResult.ok) {
    errors.push(execResult.error)
    fixtureResults['review.git.unstaged.v1'] = 'failed'
    requestChecks['runtime.refresh_fixture'] = 'failed'
    return { ok: false, fixtureResults, requestChecks, errors }
  }

  fixtureResults['review.git.unstaged.v1'] = 'passed'
  requestChecks['runtime.refresh_fixture'] = 'passed'
  return {
    ok: true,
    fixtureResults,
    requestChecks,
    output: execResult.value,
    errors,
  }
}

export interface AuthorCustomizeDraftInput {
  readonly owner: string
  readonly instance: string
  readonly projectId?: string
  readonly roleId?: string
  readonly roleVersion?: string
  readonly name: string
  readonly requestText: string
  readonly variantId: string
  readonly revisionId?: string
  readonly draftId?: string
  readonly existingDraftRevision?: number
  readonly skipVariantFork?: boolean
  readonly expectedRoot: SyncCursor
  readonly scope?: ScopeKey
  readonly baseline?: ImplementationRef
  readonly bundleInput: AuthorBundleInput
}

export interface AuthoredDraftRecord {
  readonly bundle: CustomizeArtifactBundle
  readonly variantId: string
  readonly revisionId: string
  readonly revision: VariantRevision
  readonly draft: CustomizationDraft
  readonly root: SyncCursor
}

/**
 * Full public authoring path (`PUT /bundles/:digest` -> `variant.fork` -> `draft.update`)
 * producing a durable private draft that survives closing and reopening any chat.
 */
export async function authorCustomizeDraft(
  client: CustomizeClient,
  input: AuthorCustomizeDraftInput,
): Promise<AuthoredDraftRecord> {
  const roleId = input.roleId ?? REVIEW_ROLE_ID
  const roleVersion = input.roleVersion ?? REVIEW_ROLE_VERSION
  const bundle = await buildArtifactBundle({
    ...input.bundleInput,
    roleId,
    roleVersion,
  })
  const check = await validateBundleAgainstRole(bundle, {
    expectedRoleId: roleId,
    expectedRoleVersion: roleVersion,
  })
  if (!check.ok) {
    throw new Error(`${check.code}: ${check.reason}`)
  }

  // 1. Stage immutable bundle bytes first (SPEC §3: stage immutable assets before publishing references).
  await client.putBundle(bundle)

  const baseline: ImplementationRef = input.baseline ?? {
    moduleId: roleId,
    version: roleVersion,
    artifactDigest: REVIEW_SHIPPED_ARTIFACT_DIGEST,
  }

  // 2. Fork into private draft lineage unless updating an existing variant draft.
  let currentRoot = input.expectedRoot
  if (!input.skipVariantFork) {
    const forkRes = await client.variantFork({
      requestId: `fork-${input.variantId}-${Date.now()}`,
      expectedRoot: input.expectedRoot,
      variantId: input.variantId,
      name: input.name,
      role: roleId,
      base: baseline,
      // The fork starts from the shipped baseline, not from the candidate.
      baseSourceDigest: baseline.artifactDigest,
      lineageParent: null,
      visibility: 'private',
      source: {
        kind: 'composition_recipe',
        recipeId: 'theorem.code.review.recipe.v1',
      },
    })
    currentRoot = forkRes.root
  }

  const revisionId =
    input.revisionId ??
    `rev-${bundle.artifactDigest.slice('sha256:'.length, 'sha256:'.length + 12)}`
  const draftId = input.draftId ?? `draft-${input.variantId}`
  const expectedDraftRevision = input.existingDraftRevision ?? 0
  const scope: ScopeKey = input.scope ?? {
    kind: 'instance',
    owner: input.owner,
    instance: input.instance,
  }

  const draft: CustomizationDraft = {
    draftId,
    draftRevision: expectedDraftRevision,
    owner: input.owner,
    role: roleId,
    targetInstance: input.instance,
    baseline,
    variantId: input.variantId,
    request: input.requestText,
    sourceBranch: null,
    scope,
    stage: 'preview_ready',
    preview: 'live_read',
    inputRefs: [`bundle:${bundle.artifactDigest}`],
    candidate: revisionId,
    diagnostics: [],
  }

  // 3. Persist draft revision via customize.draft.update.
  const draftRes = await client.draftUpdate({
    requestId: `draft-${draftId}-${Date.now()}`,
    expectedRoot: currentRoot,
    draftId,
    expectedDraftRevision,
    draft,
  })

  const revision: VariantRevision = {
    revisionId,
    variantId: input.variantId,
    schemaVersion: CUSTOMIZE_SCHEMA_VERSION,
    sourceRef: bundle.moduleId,
    sourceDigest: bundle.sourceDigest,
    buildProfile: {
      runtime: 'browser',
      renderer: 'web',
      entryPoint: bundle.entryPoint,
    },
    artifacts: [
      {
        renderer: 'web',
        runtime: 'browser',
        artifactDigest: bundle.artifactDigest,
      },
    ],
    roleVersion,
    settingsSchemaVersion: '1.0.0',
    sourceLicense: null,
    modes: ['configure', 'replace_presentation'],
    operations: [...bundle.declaredOperations],
    fixtures: [
      {
        fixtureId: 'review.git.unstaged.v1',
        label: 'Tracked unstaged changes',
        synthetic: true,
      },
    ],
    createdBy: { kind: 'human' },
    summary: input.requestText,
  }

  return {
    bundle,
    variantId: input.variantId,
    revisionId,
    revision,
    draft: { ...draft, draftRevision: draftRes.draftRevision },
    root: draftRes.root,
  }
}

export async function evaluateCustomizeDraft(
  client: CustomizeClient,
  input: {
    bundle: CustomizeArtifactBundle
    revision: VariantRevision
    fixture?: ScopedReviewProjection
    settings?: Readonly<Record<string, unknown>>
  },
): Promise<{
  report: EvaluationReport
  installable: boolean
  root: SyncCursor
  localEvaluation: HeadlessEvaluationResult
}> {
  const local = await evaluateBundleOperations(input.bundle, {
    fixture: input.fixture,
    settings: input.settings,
  })
  const res = await client.evaluate({
    revision: input.revision,
    fixtureResults: local.fixtureResults,
    requestChecks: local.requestChecks,
  })
  const installable =
    local.ok && (res.installable ?? res.report.failed.length === 0)
  return {
    report: res.report,
    installable,
    root: res.root,
    localEvaluation: local,
  }
}

/**
 * Installs an evaluated variant revision (`Save for later`) WITHOUT selecting
 * or activating it at any scope (`V1-05`, `BS-006`).
 */
export async function installCustomizeVariant(
  client: CustomizeClient,
  input: {
    requestId?: string
    expectedRoot: SyncCursor
    revision: VariantRevision
    evaluation: EvaluationReport
    fromDraft?: { draftId: string; draftRevision: number } | null
  },
): Promise<{ root: SyncCursor; activated: false }> {
  const res = await client.variantInstall({
    requestId:
      input.requestId ?? `install-${input.revision.revisionId}-${Date.now()}`,
    expectedRoot: input.expectedRoot,
    revision: input.revision,
    evaluation: input.evaluation,
    fromDraft: input.fromDraft ?? null,
    grants: [],
  })
  return { root: res.root, activated: false }
}

/**
 * Publishes a selection binding at either `Use here` (`instance` scope, default)
 * or `My project` (`project` scope, explicit personal choice).
 */
export async function activateCustomizeBinding(
  client: CustomizeClient,
  input: {
    requestId?: string
    expectedRoot: SyncCursor
    owner: string
    instance: string
    roleId?: string
    projectId?: string
    scopeChoice: 'use_here' | 'my_project'
    revision: VariantRevisionRef
    attemptId?: string
  },
): Promise<{
  attemptId: string
  scope: ScopeKey
  selector: BindingSelector
  root: SyncCursor
  reverse?: BindingDelta
  delta?: BindingDelta
}> {
  const roleId = input.roleId ?? REVIEW_ROLE_ID
  let scope: ScopeKey
  let selector: BindingSelector
  if (input.scopeChoice === 'my_project') {
    if (!input.projectId) {
      throw new Error('Project scope requires an active projectId.')
    }
    scope = { kind: 'project', owner: input.owner, projectId: input.projectId }
    selector = { kind: 'role', role: roleId }
  } else {
    scope = { kind: 'instance', owner: input.owner, instance: input.instance }
    selector = { kind: 'instance', instance: input.instance }
  }
  const attemptId =
    input.attemptId ??
    `attempt-${input.instance}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const choice: BindingChoice = { kind: 'revision', revision: input.revision }
  const res = await client.bindingSet({
    requestId: input.requestId ?? `bind-${attemptId}`,
    expectedRoot: input.expectedRoot,
    scope,
    selector,
    choice,
    targets: [input.instance],
    attemptId,
  })
  const reverse = (res.reverse ?? res.delta ?? res.attempt?.reverseDelta) as
    BindingDelta | undefined
  return {
    attemptId,
    scope,
    selector,
    root: res.root,
    reverse,
    delta: reverse,
  }
}

export async function restoreCustomizeRole(
  client: CustomizeClient,
  input: {
    requestId?: string
    expectedRoot: SyncCursor
    kind: RestoreKind
    scope: ScopeKey
    selector: BindingSelector
    roleId?: string
    instance: string
    context: ResolutionContext
    target?: TargetProfile
  },
) {
  return client.restore({
    requestId: input.requestId ?? `restore-${input.kind.kind}-${Date.now()}`,
    expectedRoot: input.expectedRoot,
    kind: input.kind,
    scope: input.scope,
    selector: input.selector,
    role: input.roleId ?? REVIEW_ROLE_ID,
    instance: input.instance,
    context: input.context,
    target: input.target ?? BROWSER_TARGET_PROFILE,
  })
}
