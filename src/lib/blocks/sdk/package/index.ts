// SOURCING: none: `theorem.artifact-package/1` — an artifact's continuation as a
// directory (or a ZIP of one). This entry is the package's own surface: what it
// declares (`schema`), how it is written and read (`write`/`read`), how an older
// one is migrated (`migrate`), how its scene is opened (`open`), the archive and
// directory boundaries, the reference the runner opens, and the geometry a
// construction exports as beside the package (`geometry`), with the inventory
// that says which of its things a package keeps that a geometry document cannot.
//
// It is deliberately NOT exported from `@theorem/sdk`: the SDK is served to App
// builds as source with no npm dependencies, a package is exported and imported
// by the HOST, and the archive codec is a dependency. See PACKAGE-CONTRACT.md.
export {
  PACKAGE_DEFINITIONS_SCHEMA,
  PACKAGE_LIMITS,
  PACKAGE_MANIFEST,
  PACKAGE_PATHS,
  PACKAGE_RUNS_SCHEMA,
  PACKAGE_SCHEMA,
  PACKAGE_STATE_SCHEMA,
  credentialKeyIn,
} from './schema'
export type {
  AssetKind,
  ImportedPackage,
  PackageArtifact,
  PackageAsset,
  PackageDefinition,
  PackageDefinitionsFile,
  PackageDependencies,
  PackageEntry,
  PackageFileRecord,
  PackageFiles,
  PackageFixture,
  PackageIdentity,
  PackageLicense,
  PackageLimits,
  PackageManifest,
  PackageObservation,
  PackagePortability,
  PackageProvenance,
  PackageRequirement,
  PackageRun,
  PackageRunsFile,
  PackageSource,
  PackageStateFile,
  PortabilityReason,
  RecoveryMode,
} from './schema'
export { checkPath, pathsCollide } from './paths'
export type { PathRules, PathVerdict } from './paths'
export { limitsWith } from './files'
export {
  exportPackage,
  packageDigest,
  reintegrity,
  writePackage,
} from './write'
export type {
  ExportedAsset,
  ExportedFixture,
  PackageExport,
  PackageModule,
} from './write'
export { importPackage } from './read'
export type { ImportOptions, ImportResult } from './read'
export {
  DEFAULT_SIDES,
  EXPORT_CONCERNS,
  GEOMETRY_RETAINS,
  GEOMETRY_SCHEMA,
  GLTF_VERSION,
  absentFromGeometry,
  exportInventory,
  geometryExport,
} from './geometry'
export type {
  ExportConcern,
  ExportInventory,
  ExportInventoryRow,
  GeometryDocument,
  GeometryExport,
  GeometrySource,
  LostByGeometry,
  Retained,
} from './geometry'
export { openPackage } from './open'
export type { OpenedPackage } from './open'
export {
  PACKAGE_MIGRATIONS,
  identifyPackage,
  migratePackage,
  schemaAt,
  versionOf,
} from './migrate'
export type { PackageMigration } from './migrate'
export { unzipPackage, zipPackage } from './zip'
export { readDirectory, writeDirectory } from './directory'
