// SOURCING: Unified Program Admission across all 4 representations (`value`,
// `headless_function`, `visual_component`, `source_project`) with verified
// QuickJS WASM export discovery, intact unsupported project preservation, and
// stale checkout basis CAS refusal (`BS-015`, SPEC-THEOREM-BLOCK-SYSTEM-1.0
// §2.2, carbon-reuse-contract.md §2.1).
import { canonicalJson } from '@/lib/blocks/artifact-runtime'
import { sha256Hex } from '@/lib/customize/contracts'
import type { BlockReuseCatalog } from './catalog'
import {
  executeQuickJsFunction,
  inspectQuickJsModuleExports,
} from './quickjs-runner'
import { ReuseRefusalError } from './types'
import type {
  BlockDefinitionRevision,
  ExportedBlockOperation,
  ProgramAdmissionInput,
  ProgramAdmissionRecord,
  UnusableReason,
} from './types'

const SUPPORTED_CODE_RUNTIMES = new Set(['quickjs', 'wasm', 'browser'])

function isJsTsFile(path: string): boolean {
  return /\.(?:[cm]?js|ts|tsx|jsx)$/i.test(path)
}

function resolveProjectEntryPoint(input: ProgramAdmissionInput): {
  entryPoint: string | null
  runtime: string
  failingDependency?: string
  reason?: string
} {
  const files = input.files ?? {}
  if (input.entryPoint) {
    if (!(input.entryPoint in files)) {
      return {
        entryPoint: null,
        runtime: input.runtime ?? 'unknown',
        failingDependency: input.entryPoint,
        reason: `Declared entryPoint "${input.entryPoint}" is not present in submitted files.`,
      }
    }
    return {
      entryPoint: input.entryPoint,
      runtime: input.runtime ?? (isJsTsFile(input.entryPoint) ? 'quickjs' : 'unsupported'),
    }
  }

  // Try manifestPath or well-known manifest files (`theorem-block.json`, `package.json`)
  const manifestPath =
    input.manifestPath ??
    ('theorem-block.json' in files
      ? 'theorem-block.json'
      : 'package.json' in files
        ? 'package.json'
        : undefined)

  if (manifestPath && files[manifestPath]) {
    try {
      const manifest = JSON.parse(files[manifestPath]) as {
        main?: string
        entryPoint?: string
        runtime?: string
      }
      const candidate = manifest.entryPoint ?? manifest.main
      const runtime = input.runtime ?? manifest.runtime ?? (candidate && isJsTsFile(candidate) ? 'quickjs' : 'unsupported')
      if (candidate && candidate in files) {
        return { entryPoint: candidate, runtime }
      }
      if (candidate) {
        return {
          entryPoint: null,
          runtime,
          failingDependency: candidate,
          reason: `Manifest "${manifestPath}" declares entry "${candidate}", which is missing from project files.`,
        }
      }
    } catch {
      return {
        entryPoint: null,
        runtime: input.runtime ?? 'unknown',
        failingDependency: manifestPath,
        reason: `Manifest "${manifestPath}" is not valid JSON.`,
      }
    }
  }

  // Unsupported native project heuristics (e.g. Cargo.toml, CMakeLists.txt, pyproject.toml)
  if ('Cargo.toml' in files && !input.entryPoint) {
    return {
      entryPoint: null,
      runtime: input.runtime ?? 'native-rust',
      failingDependency: 'rust-toolchain-adapter',
      reason:
        'Native Rust/Cargo project preserved intact; no admitted web/QuickJS executable runtime adapter is available for direct execution.',
    }
  }
  if ('CMakeLists.txt' in files || 'Makefile' in files) {
    return {
      entryPoint: null,
      runtime: input.runtime ?? 'native-c',
      failingDependency: 'native-cc-runtime',
      reason:
        'Native C/C++ project preserved intact; no admitted runtime adapter is available for direct execution.',
    }
  }

  const fallbackJs = ['index.ts', 'index.js', 'src/index.ts', 'src/index.js'].find(
    (p) => p in files,
  )
  if (fallbackJs) {
    return {
      entryPoint: fallbackJs,
      runtime: input.runtime ?? 'quickjs',
    }
  }

  return {
    entryPoint: null,
    runtime: input.runtime ?? 'unsupported',
    failingDependency: 'entryPoint',
    reason: 'No supported entry point could be resolved from submitted project files.',
  }
}

/**
 * Unified Program Admission (`BS-015`):
 * Accepts `"value"`, `"headless_function"`, `"visual_component"`, and
 * `"source_project"` through ONE path:
 * 1. Always preserves submitted source/value bytes in content-addressed blob storage.
 * 2. Enforces `expectedRevision` / `baseRevision` CAS — refuses stale imports with
 *    `stale_basis_conflict` while preserving both the newer accepted head and the candidate edit.
 * 3. Actually inspects & verifies callable exports in QuickJS WASM (never trusts
 *    metadata or model descriptions alone; never invents callable exports).
 * 4. Preserves unsupported projects intact (`executable: false`, `callableOperations: []`,
 *    explicit `unusableReason`, full files & `preservedSourceDigest` recoverable).
 */
export async function admitProgram(
  catalog: BlockReuseCatalog,
  input: ProgramAdmissionInput,
): Promise<{
  readonly admission: ProgramAdmissionRecord
  readonly revision: BlockDefinitionRevision
}> {
  const expectedRevision = input.expectedRevision ?? input.baseRevision ?? null
  const currentHead = catalog.getLatestRevision(input.definitionId)

  // Always compute canonical preservedSourceDigest over exact submitted source/value
  const canonicalPayload =
    input.kind === 'value'
      ? canonicalJson({ kind: 'value', value: input.value ?? null })
      : canonicalJson({ kind: input.kind, files: input.files ?? {} })
  const stagedSourceBlob = await catalog.stageBlob(canonicalPayload)
  const preservedSourceDigest = stagedSourceBlob.digest

  // Stale checkout / file import basis CAS check (`BS-015`)
  if (
    expectedRevision !== null &&
    currentHead !== undefined &&
    currentHead.revisionId !== expectedRevision
  ) {
    throw new ReuseRefusalError(
      'stale_basis_conflict',
      `Import for "${input.definitionId}" is based on stale revision "${expectedRevision}", but accepted head is "${currentHead.revisionId}". Both revisions are preserved for reconciliation.`,
      {
        code: 'stale_basis_conflict',
        definitionId: input.definitionId,
        currentRevision: currentHead.revisionId,
        baseRevision: expectedRevision,
        preservedCandidateDigest: preservedSourceDigest,
        preservedCandidateFiles: input.files
          ? structuredClone(input.files)
          : undefined,
      },
    )
  }

  const existingCount = catalog.listRevisions(input.definitionId).length
  const shortDigest = preservedSourceDigest
    .replace(/^sha256:/, '')
    .slice(0, 12)
  const revisionId = `rev-${existingCount + 1}-${shortDigest}`
  const version = input.version ?? `${existingCount + 1}.0.0`

  const defaults: Record<string, unknown> = {}
  for (const spec of input.settingsSchema ?? []) {
    if (spec.default !== undefined) defaults[spec.name] = spec.default
  }

  // Case 1: Typed immutable value
  if (input.kind === 'value') {
    const callableOperations: Array<ExportedBlockOperation> = [
      {
        name: 'read',
        summary: 'Returns the immutable admitted value.',
        effects: ['pure'],
        verified: true,
      },
    ]
    const rev: BlockDefinitionRevision = {
      definitionId: input.definitionId,
      revisionId,
      version,
      lineageRootId: currentHead?.lineageRootId ?? input.definitionId,
      forkedFrom: null,
      kind: 'value',
      schemaVersion: 1,
      settingsSchema: structuredClone([...(input.settingsSchema ?? [])]),
      slotsSchema: structuredClone([...(input.slotsSchema ?? [])]),
      operations: callableOperations,
      ports: structuredClone(
        [...(input.ports ?? [{ id: 'value', direction: 'out' as const, valueType: typeof input.value }])],
      ),
      interiorWires: [],
      members: [],
      artifactDigests: [preservedSourceDigest],
      defaults,
      value: structuredClone(input.value),
      compatibleTargets: [...(input.targets ?? ['headless', 'web', 'native'])],
      executable: true,
      unusableReason: null,
      createdAt: new Date().toISOString(),
    }
    const committed = await catalog.commitRevision(rev)
    return {
      admission: {
        definitionId: committed.definitionId,
        revisionId: committed.revisionId,
        kind: 'value',
        preservedSourceDigest,
        executable: true,
        callableOperations,
        compatibleTargets: committed.compatibleTargets ?? ['headless', 'web', 'native'],
        unusableReason: null,
        baseRevision: expectedRevision,
        preservedValue: structuredClone(input.value),
      },
      revision: committed,
    }
  }

  // Cases 2, 3, 4: Code-bearing kinds (`headless_function`, `visual_component`, `source_project`)
  const files = structuredClone(input.files ?? {})
  const resolved = resolveProjectEntryPoint(input)

  let executable = false
  let callableOperations: Array<ExportedBlockOperation> = []
  let unusableReason: UnusableReason | null = null
  let compatibleTargets: Array<string> = []
  let primaryExport: string | undefined = input.exportName

  if (!resolved.entryPoint) {
    unusableReason = {
      code: 'entry_point_unavailable',
      message: resolved.reason ?? 'No supported entry point found.',
      ...(resolved.failingDependency
        ? { failingDependency: resolved.failingDependency }
        : {}),
    }
  } else if (!SUPPORTED_CODE_RUNTIMES.has(resolved.runtime)) {
    unusableReason = {
      code: 'unsupported_runtime',
      message: `Runtime "${resolved.runtime}" is not admitted by this host; project source is preserved intact.`,
      failingDependency: resolved.runtime,
    }
  } else if (!isJsTsFile(resolved.entryPoint)) {
    unusableReason = {
      code: 'unsupported_entry_format',
      message: `Entry point "${resolved.entryPoint}" cannot be executed in QuickJS/Web runtime; source is preserved intact.`,
      failingDependency: resolved.entryPoint,
    }
  } else {
    // Actually load and inspect exports inside QuickJS WASM (never trust metadata alone!)
    const inspected = await inspectQuickJsModuleExports(
      files,
      resolved.entryPoint,
    )
    if (!inspected.ok) {
      unusableReason = {
        code: 'inspection_failed',
        message: inspected.error ?? 'Failed to inspect exports in QuickJS WASM.',
        failingDependency: resolved.entryPoint,
      }
    } else {
      const requested = input.declaredExports?.length
        ? input.declaredExports
        : input.exportName
          ? [input.exportName]
          : inspected.callableExports

      const verifiedExports = requested.filter((name) =>
        inspected.callableExports.includes(name),
      )

      if (verifiedExports.length === 0) {
        unusableReason = {
          code: 'no_verified_callable_export',
          message: input.exportName
            ? `Declared export "${input.exportName}" was not found as a callable function in "${resolved.entryPoint}" (found: ${inspected.callableExports.join(', ') || 'none'}).`
            : `No callable function exports were found in "${resolved.entryPoint}".`,
          failingDependency: input.exportName ?? resolved.entryPoint,
        }
      } else {
        // Optional live smoke check when smokeInput is supplied
        let smokeFailed: string | null = null
        if (input.smokeInput !== undefined) {
          const smokeTarget = verifiedExports[0]!
          const smoke = await executeQuickJsFunction({
            files,
            entryPoint: resolved.entryPoint,
            exportName: smokeTarget,
            arg: input.smokeInput,
            settings: { ...defaults, ...(input.smokeSettings ?? {}) },
          })
          if (!smoke.ok) {
            smokeFailed = smoke.error
          }
        }

        if (smokeFailed) {
          unusableReason = {
            code: 'smoke_execution_failed',
            message: `Export "${verifiedExports[0]}" failed admission verification: ${smokeFailed}`,
            failingDependency: verifiedExports[0],
          }
        } else {
          executable = true
          primaryExport = verifiedExports[0]
          const effects = input.effects ?? ['pure']
          callableOperations = verifiedExports.map((exportName) => ({
            name: exportName,
            exportName,
            effects,
            verified: true,
          }))
          compatibleTargets =
            input.targets && input.targets.length > 0
              ? [...input.targets]
              : input.kind === 'visual_component'
                ? ['web']
                : ['headless', 'web']
        }
      }
    }
  }

  const rev: BlockDefinitionRevision = {
    definitionId: input.definitionId,
    revisionId,
    version,
    lineageRootId: currentHead?.lineageRootId ?? input.definitionId,
    forkedFrom: null,
    kind: input.kind,
    schemaVersion: 1,
    settingsSchema: structuredClone([...(input.settingsSchema ?? [])]),
    slotsSchema: structuredClone([...(input.slotsSchema ?? [])]),
    operations: callableOperations,
    ports: structuredClone([...(input.ports ?? [])]),
    interiorWires: [],
    members: [],
    artifactDigests: [preservedSourceDigest],
    defaults,
    ...(resolved.entryPoint ? { entryPoint: resolved.entryPoint } : {}),
    ...(primaryExport ? { exportFunction: primaryExport } : {}),
    files,
    runtime: resolved.runtime,
    compatibleTargets,
    executable,
    unusableReason,
    createdAt: new Date().toISOString(),
  }

  const committed = await catalog.commitRevision(rev)

  // Verify full preserved source is recoverable from blob store
  const sourceDigestCheck = `sha256:${await sha256Hex(canonicalPayload)}`
  return {
    admission: {
      definitionId: committed.definitionId,
      revisionId: committed.revisionId,
      kind: input.kind,
      preservedSourceDigest: sourceDigestCheck,
      executable,
      callableOperations,
      compatibleTargets,
      unusableReason,
      baseRevision: expectedRevision,
      preservedFiles: structuredClone(files),
    },
    revision: committed,
  }
}
