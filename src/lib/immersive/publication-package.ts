// SOURCING: the artifact package format, `theorem.artifact-package/1`
// (lib/blocks/sdk/package: export, integrity, credential refusal, read, ZIP),
// the artifact runtime's SHA-256 and canonical JSON. An immersive publication
// travels as an ordinary package: the App's source is its one authored module
// (`source/index.html`), and the publication's portable manifest is an
// extension file the package's integrity list covers, so a tampered byte in
// either is refused by the package reader before this file reads anything.
//
// What travels: the manifest's author fields (title, description, runtime
// versions, grants, initial scene, fallback, entry), the source, the digest of
// the source, the digest of the App revision it was published from, and the
// runtime contracts it depends on. What never travels: a slug, a tenant, a
// document id, a position, a credential. A package is staged again under any
// slug by first saving its source as an App (which gives the new home its own
// document id, position and digest) and then filling those into the manifest:
// see `manifestForStaging`.
//
// The package's `source.ref` must be an ArtifactSourceRef. A publication has
// no document to name in public, so it is named as an immutable,
// content-addressed snapshot: `{ kind: 'commit', repository:
// 'theorem.immersive-publication', commit: <publication revision> }`.
import { digestBytes } from '@/lib/blocks/artifact-runtime'
import type { ArtifactSourceRef } from '@/lib/blocks/artifact-runtime'
import { Construction } from '@/lib/blocks/sdk/construction'
import {
  PACKAGE_PATHS,
  credentialKeyIn,
  exportPackage,
  importPackage,
  unzipPackage,
  zipPackage,
} from '@/lib/blocks/sdk/package'
import {
  decodeText,
  encodeText,
  jsonBytes,
} from '@/lib/blocks/sdk/package/files'
import { reasonOf, refuse } from '@/lib/blocks/sdk/refusal'
import {
  ARTIFACT_RUNTIME_VERSION,
  IMMERSIVE_PUBLICATION_SCHEMA,
  MAX_PUBLICATION_SOURCE_BYTES,
  validateManifest,
} from '@/lib/theorem/immersive-publication'
import type {
  ImmersiveManifest,
  PublicProjection,
} from '@/lib/theorem/immersive-publication'
import { isRecord } from './bounds'
import { IMMERSIVE_SURFACES_SCHEMA } from './surfaces'

/** The extension record's own version, apart from the package's and the manifest's. */
export const IMMERSIVE_PACKAGE_SCHEMA = 'theorem.immersive-package/1'
/** The manifest key that says a package is a publication, and where its record is. */
export const IMMERSIVE_PACKAGE_EXTENSION = 'x-theorem-immersive-publication'
export const PUBLICATION_RECORD_PATH =
  'x/theorem-immersive-publication/publication.json'
export const PUBLICATION_SOURCE_PATH = `${PACKAGE_PATHS.source}index.html`

/** A manifest without the App it pins: a new home saves the source and pins its own revision. */
export type PortableManifest = Omit<ImmersiveManifest, 'artifact'>

/** The record a publication package carries beside its source. */
export interface PublicationRecord {
  schema: typeof IMMERSIVE_PACKAGE_SCHEMA
  manifest: PortableManifest
  artifact: {
    /** The source's path in the package. */
    source: typeof PUBLICATION_SOURCE_PATH
    /** SHA-256 of the source's UTF-8 bytes; checked on import. */
    sourceDigest: string
    bytes: string
    /** The digest of the App revision it was published from, as that store reported it. Provenance only. */
    publishedContentDigest: string
  }
  /** The publication revision it was exported from: a content address, not an address on any host. */
  exportedFrom: { revision: string }
}

/** A package read back and checked: ready to stage under any slug. */
export interface ImportedPublication {
  manifest: PortableManifest
  source: string
  sourceDigest: string
  record: PublicationRecord
}

/** Why an import was refused: the package reader's code, or one of this file's. */
export type ImportRefusal = { code: string; message: string }

const SOURCE_REF = (revision: string): ArtifactSourceRef => ({
  kind: 'commit',
  repository: 'theorem.immersive-publication',
  commit: revision,
})

const CONTINUATION = `# Republishing this immersive publication

This package is one immersive publication (\`${IMMERSIVE_PUBLICATION_SCHEMA}\`):
the App source in \`${PUBLICATION_SOURCE_PATH}\` and its manifest in
\`${PUBLICATION_RECORD_PATH}\`.

1. Import it with \`importImmersivePackage\`; a changed byte is refused.
2. Save the source as an App in the workspace that will publish it. That App
   revision's document id, position and content digest are the manifest's
   \`artifact\`: fill them with \`manifestForStaging\`.
3. Stage the manifest under any slug, then activate the revision it returns.

Nothing here names a slug, tenant or document, so the same package publishes
under a second slug unchanged.
`

/** The author fields of a projection, as a portable manifest. */
function portableManifestOf(projection: PublicProjection): PortableManifest {
  return {
    schema: IMMERSIVE_PUBLICATION_SCHEMA,
    title: projection.title,
    description: projection.description,
    runtime: {
      artifactRuntime: projection.runtime.artifactRuntime,
      surfaces: projection.runtime.surfaces,
    } as PortableManifest['runtime'],
    grants: {
      surfaces: [...projection.grants.surfaces],
      ...(projection.grants.operations && {
        operations: [...projection.grants.operations],
      }),
    } as PortableManifest['grants'],
    initialScene: projection.initialScene ?? null,
    fallback: { text: projection.fallback.text },
    entry: { guided: projection.entry.guided },
  }
}

/** A placeholder pin, so a portable manifest is checked by the one manifest rule. */
const PLACEHOLDER_ARTIFACT: ImmersiveManifest['artifact'] = {
  documentId: 'portable',
  position: '1',
  contentDigest: `sha256:${'0'.repeat(64)}`,
}

function checkPortable(manifest: unknown): PortableManifest {
  if (!isRecord(manifest))
    throw refuse('record-invalid', 'The publication record holds no manifest.')
  if ('artifact' in manifest)
    throw refuse(
      'record-invalid',
      'A portable manifest pins no App: its new home pins its own revision.',
    )
  const verdict = validateManifest({
    ...manifest,
    artifact: PLACEHOLDER_ARTIFACT,
  })
  if (!verdict.ok)
    throw refuse(verdict.code, verdict.issues.join('; '), {
      issues: verdict.issues,
    })
  const { artifact: _pinned, ...portable } = verdict.manifest
  return portable
}

/**
 * A public projection as `theorem.artifact-package/1` ZIP bytes. Refused when
 * the projection's manifest would not stage (an unknown version or grant), when
 * the source is over the 1 MiB a revision may snapshot, or when anything in the
 * record has a credential-shaped key.
 */
export async function exportImmersivePackage(
  projection: PublicProjection,
  options: { exported?: string } = {},
): Promise<Uint8Array> {
  const manifest = checkPortable(portableManifestOf(projection))
  const sourceBytes = encodeText(projection.artifact.source)
  if (sourceBytes.byteLength > MAX_PUBLICATION_SOURCE_BYTES)
    throw refuse(
      'publish_artifact_too_large',
      `The App source is ${sourceBytes.byteLength} bytes; a publication carries at most ${MAX_PUBLICATION_SOURCE_BYTES}.`,
    )
  const sourceDigest = await digestBytes(sourceBytes)
  if (sourceDigest !== projection.artifact.sourceDigest)
    throw refuse(
      'publish_dependency_mismatch',
      'The App source does not match the digest Theorem recorded for this revision; nothing was packaged.',
    )
  const record: PublicationRecord = {
    schema: IMMERSIVE_PACKAGE_SCHEMA,
    manifest,
    artifact: {
      source: PUBLICATION_SOURCE_PATH,
      sourceDigest,
      bytes: String(sourceBytes.byteLength),
      publishedContentDigest: projection.artifact.contentDigest,
    },
    exportedFrom: { revision: projection.revision },
  }
  const credential = credentialKeyIn(record)
  if (credential)
    throw refuse(
      'credential-shaped-key',
      `${credential} in the publication looks like a credential; no credential travels in a package.`,
      { key: credential },
    )
  const ref = SOURCE_REF(projection.revision)
  const files = await exportPackage({
    artifact: {
      id: `immersive-publication:${sourceDigest}`,
      title: manifest.title,
    },
    source: ref,
    sourceIncluded: 'bytes',
    modules: [
      { path: PUBLICATION_SOURCE_PATH, text: projection.artifact.source },
    ],
    // A publication's App is a page, not a construction: an empty scene, so the
    // package's own records stay well formed and claim nothing.
    construction: new Construction({ definitions: [], source: ref }),
    definitions: [],
    entry: { module: PUBLICATION_SOURCE_PATH },
    runs: [],
    assets: [],
    dependencies: {
      // Each contract by name, pinned at the version the manifest names.
      runtimes: Object.fromEntries(
        [
          IMMERSIVE_PUBLICATION_SCHEMA,
          ARTIFACT_RUNTIME_VERSION,
          IMMERSIVE_SURFACES_SCHEMA,
        ].map((contract) => contract.split('/') as [string, string]),
      ),
      engines: [],
      environment: [
        {
          id: ARTIFACT_RUNTIME_VERSION,
          why: 'Runs the App source in a sandboxed frame.',
          effect: 'cannot-run',
        },
        {
          id: IMMERSIVE_SURFACES_SCHEMA,
          why: 'Mounts the host surfaces the publication declares.',
          effect: 'inspection-only',
        },
      ],
    },
    continuation: CONTINUATION,
    fixtures: [],
    licenses: [],
    provenance: {
      exporter: 'theorem-ui',
      exporterVersion: '1',
      ...(options.exported && { exported: options.exported }),
    },
    extensions: {
      manifest: {
        [IMMERSIVE_PACKAGE_EXTENSION]: {
          schema: IMMERSIVE_PACKAGE_SCHEMA,
          record: PUBLICATION_RECORD_PATH,
        },
      },
      files: new Map([[PUBLICATION_RECORD_PATH, jsonBytes(record)]]),
    },
  })
  return zipPackage(files)
}

function recordOf(value: unknown): PublicationRecord {
  if (!isRecord(value) || value.schema !== IMMERSIVE_PACKAGE_SCHEMA)
    throw refuse(
      'record-invalid',
      `${PUBLICATION_RECORD_PATH} is not a ${IMMERSIVE_PACKAGE_SCHEMA} record.`,
    )
  const artifact = value.artifact
  if (
    !isRecord(artifact) ||
    artifact.source !== PUBLICATION_SOURCE_PATH ||
    typeof artifact.sourceDigest !== 'string' ||
    typeof artifact.bytes !== 'string' ||
    typeof artifact.publishedContentDigest !== 'string'
  )
    throw refuse('record-invalid', 'The publication record names no source.')
  if (
    !isRecord(value.exportedFrom) ||
    typeof value.exportedFrom.revision !== 'string'
  )
    throw refuse('record-invalid', 'The publication record names no revision.')
  return value as unknown as PublicationRecord
}

/**
 * Reads publication package bytes and checks them before anything is used:
 * the package reader's limits, paths and integrity list; that it is a
 * publication; that its source is the digest its record names; and that its
 * manifest would stage. Answers the manifest and source, or why not.
 */
export async function importImmersivePackage(
  bytes: Uint8Array,
): Promise<
  | { status: 'imported'; publication: ImportedPublication }
  | { status: 'refused'; reason: ImportRefusal }
> {
  try {
    const read = await importPackage(unzipPackage(bytes))
    if (read.status !== 'imported')
      return {
        status: 'refused',
        reason: { code: read.reason.code, message: read.reason.message },
      }
    const pkg = read.package
    const declared = pkg.manifest[IMMERSIVE_PACKAGE_EXTENSION]
    if (!isRecord(declared) || declared.record !== PUBLICATION_RECORD_PATH)
      throw refuse(
        'not-a-publication',
        'This package is not an immersive publication.',
      )
    const held = pkg.extensions.get(PUBLICATION_RECORD_PATH)
    if (!held)
      throw refuse('record-invalid', `${PUBLICATION_RECORD_PATH} is missing.`)
    const record = recordOf(JSON.parse(decodeText(held)) as unknown)
    if (credentialKeyIn(record))
      throw refuse(
        'credential-shaped-key',
        'The publication record carries a credential-shaped key.',
      )
    const sourceBytes = pkg.files.get(PUBLICATION_SOURCE_PATH)
    if (!sourceBytes || pkg.manifest.entry.module !== PUBLICATION_SOURCE_PATH)
      throw refuse('record-invalid', 'The package carries no App source.')
    if (sourceBytes.byteLength > MAX_PUBLICATION_SOURCE_BYTES)
      throw refuse(
        'publish_artifact_too_large',
        `The App source is ${sourceBytes.byteLength} bytes; a publication carries at most ${MAX_PUBLICATION_SOURCE_BYTES}.`,
      )
    const sourceDigest = await digestBytes(sourceBytes)
    if (
      sourceDigest !== record.artifact.sourceDigest ||
      String(sourceBytes.byteLength) !== record.artifact.bytes
    )
      throw refuse(
        'digest-mismatch',
        `The App source is ${sourceDigest}, not the ${record.artifact.sourceDigest} the publication names.`,
      )
    const manifest = checkPortable(record.manifest)
    return {
      status: 'imported',
      publication: {
        manifest,
        source: decodeText(sourceBytes),
        sourceDigest,
        record,
      },
    }
  } catch (error) {
    const reason = reasonOf(error)
    return {
      status: 'refused',
      reason: { code: reason.code, message: reason.message },
    }
  }
}

/** A portable manifest pinned to the App revision its new home saved. */
export function manifestForStaging(
  manifest: PortableManifest,
  artifact: ImmersiveManifest['artifact'],
): ImmersiveManifest {
  return { ...manifest, artifact: { ...artifact } }
}
