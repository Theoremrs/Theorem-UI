// SOURCING: none: `theorem.artifact-package/1`'s vocabulary (SPEC 10.2/10.3,
// TR-17/18). Every durable thing here is a record that already has an owner —
// `@theorem/runtime`'s refs, the SDK's definition header, port and relationship
// kinds, the construction snapshot `durable.ts` writes — and this file is the
// envelope around them: what a package declares, what it may claim, and the
// limits a reader enforces before it reads a byte.
//
// Nothing here serializes a closure or a second copy of a state: a definition's
// `initial` and an operation's `run` are the authored module the package
// includes, and a state is `StoredState` written by its own codec.
import type {
  ArtifactSourceRef,
  CheckpointRef,
  Digest,
  EngineCapability,
  IntegerText,
  ObservationRef,
  RunRef,
} from '@theorem/runtime'
import type { SemanticOperationDescriptor } from '../operations'
import type {
  DependencyClosure,
  PhysicalConstraint,
  PortDescriptor,
  SignalConnection,
  VisualContainment,
} from '../types'
import type { ConstructionSnapshot } from '../durable'

/** The version a package is written in. A reader refuses another, or migrates from one it knows. */
export const PACKAGE_SCHEMA = 'theorem.artifact-package/1'

/** The manifest's fixed name: the one file a reader finds without being told where it is. */
export const PACKAGE_MANIFEST = 'theorem-package.json'

/** The state file's own version, apart from the construction snapshot it wraps. */
export const PACKAGE_STATE_SCHEMA = 'theorem.package-state/1'

/** The definitions file's own version. */
export const PACKAGE_DEFINITIONS_SCHEMA = 'theorem.package-definitions/1'

/** The runs file's own version. */
export const PACKAGE_RUNS_SCHEMA = 'theorem.package-runs/1'

/** Where each part of a package is, by the convention every reader shares. */
export const PACKAGE_PATHS = {
  manifest: PACKAGE_MANIFEST,
  definitions: 'definitions.json',
  state: 'state/construction.json',
  runs: 'runs.json',
  continuation: 'continuation.md',
  /** A prefix, not a file: authored modules, assets, fixtures and extension files. */
  source: 'source/',
  assets: 'assets/',
  fixtures: 'fixtures/',
  extensions: 'x/',
} as const

/** What a reader refuses before it reads anything, so a package cannot be a bomb or a flood. */
export interface PackageLimits {
  /** Files in one package, the manifest included; also the most entries an archive may have. */
  files: number
  /** Bytes of one file, uncompressed. */
  fileBytes: number
  /** Bytes of the whole package, uncompressed. */
  totalBytes: number
  /** Bytes of the archive itself. */
  archiveBytes: number
  /** Characters in one path. */
  pathLength: number
  /** Segments in one path. */
  pathDepth: number
}

/**
 * Generous for a reference construction and far below what a hostile archive
 * would need: a scene's state, a handful of modules, its assets and its
 * observations.
 */
export const PACKAGE_LIMITS: PackageLimits = {
  files: 4096,
  fileBytes: 32 * 1024 * 1024,
  totalBytes: 128 * 1024 * 1024,
  archiveBytes: 64 * 1024 * 1024,
  pathLength: 512,
  pathDepth: 16,
}

/** One file of a package: its path inside the package, and its bytes. */
export type PackageFiles = ReadonlyMap<string, Uint8Array>

/** What the integrity list says about one file. */
export interface PackageFileRecord {
  digest: Digest
  bytes: IntegerText
}

/** The artifact a package continues. */
export interface PackageArtifact {
  /** Stable: the document the artifact is written in, or its repository path. */
  id: string
  title: string
}

/** Where the artifact's source is, and whether its bytes travel. */
export interface PackageSource {
  /** The immutable revision the package was exported at. */
  ref: ArtifactSourceRef
  /**
   * `bytes`: the authored modules are in `source/`. `reference-only`: they are
   * not, so the package is not an offline dependency and says so.
   */
  included: 'bytes' | 'reference-only'
  /** The modules in this package, by their path in it. */
  modules: Array<string>
}

/** Where to begin reading a package. */
export interface PackageEntry {
  /** The module that builds the scene. */
  module: string
  /** The operations the artifact offers, by name. */
  operations: Array<string>
}

/** What a package needs from its environment, and what happens without it. */
export interface PackageRequirement {
  /** `bun`, `node>=20`, `rapier3d@0.21.0`, `theorem.compute/python`, `network`. */
  id: string
  why: string
  /** `inspection-only`: absent, the package can still be read and edited. `cannot-run`: absent, nothing in it runs. */
  effect: 'inspection-only' | 'cannot-run'
}

/** The versions the package was written against, and how to build it again. */
export interface PackageDependencies {
  /** Pinned versions, by name: `theorem-ui`, `@theorem/sdk`, `@theorem/runtime`. */
  runtimes: Record<string, string>
  /** The engines the included runs name, pinned. Verified against the runs, never merely claimed. */
  engines: Array<{ kind: string; version: string; executable?: Digest }>
  /** The build recipe, in `BuildRef`'s own terms; a plan, not a claim that a build happened. */
  build?: {
    recipe: string
    toolchain: Record<string, string>
    locks?: Record<string, Digest>
    target: string
  }
  environment: Array<PackageRequirement>
}

/** Who exported the package, with what, and when. Never who is signed in. */
export interface PackageProvenance {
  exporter: string
  exporterVersion: string
  /** An ISO instant. */
  exported: string
  /** The package this one continues, when it continues one. */
  continuedFrom?: { artifact: string; digest: Digest }
}

/** What may be done with the contents. */
export interface PackageLicense {
  /** Stable: `MIT`, `CC-BY-4.0`, `all-rights-reserved`. */
  id: string
  spdx?: string
  /** The text, when it is short enough to travel inside the manifest. */
  text?: string
}

/** What an asset is, for a reader deciding whether it can draw it. */
export type AssetKind =
  'image' | 'geometry' | 'audio' | 'dataset' | 'font' | 'model' | 'other'

/**
 * An asset that travels, or one that does not and says so. `included: false`
 * is the ONLY way to name material the package does not hold: a digest with no
 * bytes is not an offline dependency, so it carries a locator and the effect
 * of not having it, and it is never counted as included.
 */
export type PackageAsset =
  | {
      id: string
      kind: AssetKind
      digest: Digest
      bytes: IntegerText
      included: true
      /** Its path in this package, under `assets/`. */
      path: string
      license?: string
    }
  | {
      id: string
      kind: AssetKind
      digest: Digest
      bytes?: IntegerText
      included: false
      /** Where it may be had: a URL, a package, a path in another checkout. */
      locator: string
      /** What having it would need. */
      portability:
        'requires-network' | 'requires-install' | 'requires-source-access'
      license?: string
      note?: string
    }

/** One validation fixture: a file a reader may check the package against. */
export interface PackageFixture {
  /** Its path in this package, under `fixtures/`. */
  path: string
  what: string
  /** The operation whose reference output it is, when it is one. */
  operation?: string
}

/** The one file a reader finds without being told where it is. */
export interface PackageManifest {
  schema: typeof PACKAGE_SCHEMA
  artifact: PackageArtifact
  source: PackageSource
  entry: PackageEntry
  /** What the included runs claim, as their engines claim it. Verified against them on read. */
  capabilities: Array<EngineCapability>
  dependencies: PackageDependencies
  provenance: PackageProvenance
  licenses: Array<PackageLicense>
  assets: Array<PackageAsset>
  fixtures: Array<PackageFixture>
  /** The continuation guide's path in this package. */
  continuation: string
  /**
   * Every file in the package except this manifest, by digest and length. The
   * manifest's own integrity is the package's: a digest of it cannot be inside
   * it.
   */
  integrity: { algorithm: 'sha256'; files: Record<string, PackageFileRecord> }
  /** An extension an adapter defines, carried unread and written back. */
  [extension: `x-${string}`]: unknown
}

/** One component as a package holds it: its header, its codec, and where its code is. */
export interface PackageDefinition {
  id: string
  version: string
  /** The state schema's name, and the codec that writes and reads it. */
  state: { schema: string; codec: { name: string; version: string } }
  /** The operation names an instance offers. */
  operations: Array<string>
  ports: Array<PortDescriptor>
  dependencies: DependencyClosure
  /** The module in this package that declares it; absent when the source did not travel. */
  module?: string
}

/** `definitions.json`: the definitions, and the operations they offer. */
export interface PackageDefinitionsFile {
  schema: typeof PACKAGE_DEFINITIONS_SCHEMA
  definitions: Array<PackageDefinition>
  /** As discovery answers them (`Operations.list()`), so an example is never duplicated. */
  operations: Array<SemanticOperationDescriptor>
}

/** How a package's state can be recovered, each mode verified to have its material. */
export type RecoveryMode =
  /** The snapshot in this file: the scene as it stood when it was exported. */
  | 'snapshot'
  /** The construction log in `runs.json`: every acknowledged revision in order. */
  | 'construction-log'
  /** A run whose observations each keep their state, so a moment can be read again. */
  | 'observation-replay'

/** `state/construction.json`: the scene, its relationships, and how to recover it. */
export interface PackageStateFile {
  schema: typeof PACKAGE_STATE_SCHEMA
  /** The construction's own snapshot, verbatim (`theorem.construction/1`). */
  construction: ConstructionSnapshot
  /** The three relationship graphs over the snapshot's objects, kept distinct (SPEC 3.3). */
  relationships: {
    containment: Array<VisualContainment>
    constraints: Array<PhysicalConstraint>
    connections: Array<SignalConnection>
  }
  recovery: Array<RecoveryMode>
  /** Coherent engine states, where an adapter captured one (TR-16). */
  checkpoints?: Array<CheckpointRef>
}

/** One moment of one run, with the state it shows when the bytes travel. */
export interface PackageObservation {
  ref: ObservationRef
  /** The state, as canonical JSON text; checked against `ref.stateDigest` on read. */
  state?: string
}

/** One selected run, with the observations a reader may rely on. */
export interface PackageRun {
  run: RunRef
  observations: Array<PackageObservation>
}

/** `runs.json`: history, kept as it was recorded. */
export interface PackageRunsFile {
  schema: typeof PACKAGE_RUNS_SCHEMA
  runs: Array<PackageRun>
}

/** What a package is not self-contained for, and what still works. */
export interface PortabilityReason {
  code:
    | 'external-asset'
    | 'source-reference-only'
    | 'requirement-missing'
    | 'observation-without-state'
  /** What is missing, exactly: an asset id, a module, a requirement. */
  what: string
  /** What a reader can still do without it. */
  effect: 'inspection-only' | 'cannot-run'
}

/** Whether a package is enough on its own, and every reason it is not. */
export interface PackagePortability {
  offline: boolean
  reasons: Array<PortabilityReason>
}

/** A package as a reader holds it: validated records, and the bytes they came from. */
export interface ImportedPackage {
  manifest: PackageManifest
  definitions: PackageDefinitionsFile
  state: PackageStateFile
  runs: Array<PackageRun>
  /** The continuation guide's text. */
  continuation: string
  fixtures: Array<{ fixture: PackageFixture; bytes: Uint8Array }>
  /** Each asset with its bytes when they travel, and without them when they do not. */
  assets: Array<{ asset: PackageAsset; bytes?: Uint8Array }>
  /** Files under `x/`, carried unread: path → bytes. */
  extensions: ReadonlyMap<string, Uint8Array>
  portability: PackagePortability
  /** The requirements this reader declared it does not have. */
  missing: Array<PackageRequirement>
  /** Exactly the files that were read: a re-export that changes nothing reproduces them. */
  files: PackageFiles
}

/** What a reader could learn about a package it cannot import. */
export interface PackageIdentity {
  /** As the manifest names itself, whatever version it is. */
  schema: string
  artifact?: PackageArtifact
  /** The version this reader would have to know to import it. */
  version: string
  supported: boolean
}

/**
 * Keys that mean authority, so a package that carries one is refused: no
 * credential, cookie, token or inherited authority travels in a package. A key
 * matches when it IS one of these (after lowercasing and dropping `_`/`-`), so
 * `x-lab-token-count` is not a token.
 */
export const CREDENTIAL_KEYS: ReadonlyArray<string> = [
  'accesstoken',
  'apikey',
  'authorization',
  'bearer',
  'cookie',
  'cookies',
  'credential',
  'credentials',
  'csrf',
  'csrftoken',
  'idtoken',
  'jwt',
  'oauth',
  'passphrase',
  'password',
  'privatekey',
  'refreshtoken',
  'secret',
  'sessiontoken',
  'token',
]

/** The first credential-shaped key in a value, by its path, or undefined. */
export function credentialKeyIn(value: unknown, path = ''): string | undefined {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const found = credentialKeyIn(item, `${path}[${index}]`)
      if (found) return found
    }
    return undefined
  }
  if (!value || typeof value !== 'object') return undefined
  for (const [key, item] of Object.entries(value)) {
    const normalized = key.toLowerCase().replace(/[_-]/g, '')
    if (CREDENTIAL_KEYS.includes(normalized))
      return path ? `${path}.${key}` : key
    const found = credentialKeyIn(item, path ? `${path}.${key}` : key)
    if (found) return found
  }
  return undefined
}
