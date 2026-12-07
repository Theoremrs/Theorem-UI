// SOURCING: none: the package's own version chain (TR-18). A package written by
// an older writer is read by DECLARED steps, one version at a time; a package
// written by a newer one is refused and stays identifiable, so it can still be
// reported, copied and handed to a reader that knows it. Nothing here edits the
// files it was given: a step answers NEW files, so a step that fails leaves the
// original package exactly as it was, and the last good copy is still the one
// on disk.
import { decodeText } from './files'
import { refuse } from '../refusal'
import type { PackageFiles, PackageIdentity } from './schema'
import { PACKAGE_MANIFEST, PACKAGE_SCHEMA } from './schema'

/** One declared step from a package version to the next. */
export interface PackageMigration {
  from: string
  to: string
  /**
   * A pure step: it reads the files and answers new ones, with the manifest's
   * `schema` raised to `to`. A step that changes a file also updates the
   * manifest's integrity (`reintegrity` in `write.ts`), because a package is
   * exactly the files it declares.
   */
  migrate: (files: PackageFiles) => PackageFiles | Promise<PackageFiles>
}

/**
 * The steps this reader knows. Empty for `theorem.artifact-package/1`, which is
 * the first version: there is no older package to read, so there is nothing to
 * migrate from — and a version that has no step here is refused by name, never
 * guessed at. The state a package holds has its own chain (each codec's declared
 * steps), and `openPackage` walks that one.
 */
export const PACKAGE_MIGRATIONS: ReadonlyArray<PackageMigration> = []

/** The version a schema string names: `theorem.artifact-package/1` → `1`. */
export const versionOf = (schema: string): string =>
  schema.slice(schema.lastIndexOf('/') + 1)

/** The schema a version of this package family is written in. */
export const schemaAt = (version: string): string =>
  `${PACKAGE_SCHEMA.slice(0, PACKAGE_SCHEMA.lastIndexOf('/') + 1)}${version}`

/**
 * What a package says it is, read from its manifest alone and tolerantly: a
 * version this reader cannot import is still one it can name, so a person is
 * told `theorem.artifact-package/2` rather than "not a package".
 */
export function identifyPackage(
  files: PackageFiles,
): PackageIdentity | undefined {
  const held = files.get(PACKAGE_MANIFEST)
  if (!held) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(decodeText(held))
  } catch {
    return undefined
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    return undefined
  const manifest = parsed as { schema?: unknown; artifact?: unknown }
  if (typeof manifest.schema !== 'string') return undefined
  const artifact =
    manifest.artifact &&
    typeof manifest.artifact === 'object' &&
    !Array.isArray(manifest.artifact)
      ? (manifest.artifact as { id?: unknown; title?: unknown })
      : undefined
  return {
    schema: manifest.schema,
    version: versionOf(manifest.schema),
    supported: manifest.schema === PACKAGE_SCHEMA,
    ...(typeof artifact?.id === 'string' &&
      typeof artifact.title === 'string' && {
        artifact: { id: artifact.id, title: artifact.title },
      }),
  }
}

/**
 * `files` migrated from `given.from` to the version this reader knows, one
 * declared step at a time. Every step's answer is checked: it must be a package
 * of the version the step said it produces, or the chain has broken and the
 * original is what the caller still has.
 */
export async function migratePackage(
  files: PackageFiles,
  given: {
    from: string
    to?: string
    migrations?: ReadonlyArray<PackageMigration>
  },
): Promise<PackageFiles> {
  const migrations = given.migrations ?? PACKAGE_MIGRATIONS
  const target = given.to ?? versionOf(PACKAGE_SCHEMA)
  let version = given.from
  let held = files
  let steps = 0
  while (version !== target) {
    if (steps > migrations.length)
      throw refuse(
        'version-unsupported',
        `This reader knows package version ${target}; ${given.from} is more steps away than the ${migrations.length} step(s) declared.`,
        { from: given.from, to: target },
      )
    const step = migrations.find((candidate) => candidate.from === version)
    if (!step)
      throw refuse(
        'version-unsupported',
        `This reader knows package version ${target}; the package is version ${version} and no declared step reads it.`,
        { from: version, to: target },
      )
    try {
      held = await step.migrate(held)
    } catch (error) {
      throw refuse(
        'migration-failed',
        `The step from package version ${step.from} to ${step.to} failed: ${error instanceof Error ? error.message : String(error)}. The package was not changed.`,
        { from: step.from, to: step.to },
      )
    }
    const written = identifyPackage(held)
    if (written?.schema !== schemaAt(step.to))
      throw refuse(
        'migration-failed',
        `The step from ${step.from} to ${step.to} answered a package of ${written?.schema ?? 'no version'}; it must answer one of version ${step.to}.`,
        { from: step.from, to: step.to, answered: written?.schema },
      )
    version = step.to
    steps += 1
  }
  return held
}
