// SOURCING: SPEC-THEOREM-IDE-0.1 rev 0.3 §15.5 (three-class resource routing) and §15.9 (idempotent legacy IDE link/layout migration).

/** Explicit resource owner classes (SPEC-THEOREM-IDE-0.1 §15.5). */
export type ResourceClass =
  | 'source_file'
  | 'native_block_document'
  | 'native_export_projection'

export interface ResourceDescriptor {
  resourceId: string
  workspaceId?: string
  /** Canonical owner kind from Theorem's object/file metadata — governs over filename suffix. */
  ownerKind: 'file' | 'block_document' | 'export_snapshot' | 'bound_projection'
  /** Display title or relative path (a `.md` suffix never overrides `ownerKind`). */
  name: string
  /** Encoding hint for source files; non-UTF-8 or binary routes to alternate handler. */
  encoding?: 'utf-8' | 'binary' | 'unsupported'
  /** Bound projection metadata when `ownerKind === 'bound_projection'`. */
  projection?: {
    sourceDocumentId: string
    sourceRevision: string
    schemaVersion: string
    writable?: boolean
  }
}

export type RouteDecision =
  | {
      resourceClass: 'source_file'
      editor: 'terminal_ide_source' | 'non_editable_binary_viewer'
      owner: 'documents_source_authority'
      previewAllowed: boolean
      canWriteSource: boolean
      reason?: string
    }
  | {
      resourceClass: 'native_block_document'
      editor: 'native_block_editor'
      owner: 'document_engine_loro'
      previewAllowed: false
      canWriteSource: false
      reason: string
    }
  | {
      resourceClass: 'native_export_projection'
      editor: 'terminal_ide_projection_view'
      owner: 'document_engine_projection' | 'export_artifact_readonly'
      previewAllowed: true
      canWriteSource: boolean
      canReplaceCanonicalDocument: false
      reason: string
    }

const SUPPORTED_PROJECTION_SCHEMA = 'theorem-doc-projection/1'

/**
 * Resolve a resource into one of the three explicit classes before mounting an editor.
 * A `.md` suffix never overrides canonical native document metadata (`IDE-052`, `IDE-056`).
 */
export function classifyResource(descriptor: ResourceDescriptor): RouteDecision {
  if (descriptor.ownerKind === 'block_document') {
    return {
      resourceClass: 'native_block_document',
      editor: 'native_block_editor',
      owner: 'document_engine_loro',
      previewAllowed: false,
      canWriteSource: false,
      reason:
        'Canonical Loro block documents open in the block editor and cannot be rewritten as raw Markdown files.',
    }
  }

  if (
    descriptor.ownerKind === 'export_snapshot' ||
    descriptor.ownerKind === 'bound_projection'
  ) {
    const validBinding =
      descriptor.ownerKind === 'bound_projection' &&
      Boolean(descriptor.projection?.sourceDocumentId?.trim()) &&
      Boolean(descriptor.projection?.sourceRevision?.trim()) &&
      descriptor.projection?.schemaVersion === SUPPORTED_PROJECTION_SCHEMA

    if (validBinding && descriptor.projection?.writable === true) {
      return {
        resourceClass: 'native_export_projection',
        editor: 'terminal_ide_projection_view',
        owner: 'document_engine_projection',
        previewAllowed: true,
        canWriteSource: true,
        canReplaceCanonicalDocument: false,
        reason:
          'Validated bound projection; edits apply only through the document owner projection protocol.',
      }
    }

    return {
      resourceClass: 'native_export_projection',
      editor: 'terminal_ide_projection_view',
      owner: 'export_artifact_readonly',
      previewAllowed: true,
      canWriteSource: false,
      canReplaceCanonicalDocument: false,
      reason:
        descriptor.ownerKind === 'bound_projection'
          ? 'Unrecognized or read-only projection binding; refused for direct writes and never imported as a replacement document.'
          : 'Explicit export snapshot is a separate artifact and cannot replace the canonical block document.',
    }
  }

  if (descriptor.encoding === 'binary' || descriptor.encoding === 'unsupported') {
    return {
      resourceClass: 'source_file',
      editor: 'non_editable_binary_viewer',
      owner: 'documents_source_authority',
      previewAllowed: false,
      canWriteSource: false,
      reason:
        'Binary or unsupported encoding opens in an explicit non-editing alternate handler rather than lossy UTF-8 decode.',
    }
  }

  const isMarkdown = descriptor.name.toLowerCase().endsWith('.md')
  return {
    resourceClass: 'source_file',
    editor: 'terminal_ide_source',
    owner: 'documents_source_authority',
    previewAllowed: isMarkdown,
    canWriteSource: true,
  }
}

/**
 * Guard a bound projection save so missing/malformed metadata is explicitly refused
 * rather than falling through to generic import-as-new (`IDE-056`, `P07`).
 */
export function validateBoundProjectionSave(params: {
  expectedDocumentId: string
  expectedRevision: string
  metadata?: {
    sourceDocumentId?: string
    sourceRevision?: string
    schemaVersion?: string
  }
}): { ok: true } | { ok: false; code: string; reason: string } {
  const { expectedDocumentId, expectedRevision, metadata } = params
  if (!metadata || metadata.schemaVersion !== SUPPORTED_PROJECTION_SCHEMA) {
    return {
      ok: false,
      code: 'projection_metadata_unrecognized',
      reason:
        'Missing or unrecognized projection metadata; refused without creating a substitute document.',
    }
  }
  if (metadata.sourceDocumentId !== expectedDocumentId) {
    return {
      ok: false,
      code: 'projection_document_mismatch',
      reason:
        'Projection targets a different canonical document id; refused to protect document identity.',
    }
  }
  if (metadata.sourceRevision !== expectedRevision) {
    return {
      ok: false,
      code: 'stale_projection_revision',
      reason:
        'Canonical document revision advanced since projection was created; reconcile before saving.',
    }
  }
  return { ok: true }
}

/** Versioned, idempotent legacy Theia link/layout migration (`IDE-062`). */
export const MIGRATION_SCHEMA_VERSION = 2

export interface LegacyIdeRecord {
  schemaVersion?: number
  appId?: string
  url?: string
  workspaceId?: string
  resourcePath?: string
  placement?: 'full' | 'side' | 'bottom'
  /** Preserved recoverable pre-migration copy for rollback (`IDE-062`). */
  rollbackSnapshot?: Omit<LegacyIdeRecord, 'rollbackSnapshot'>
}

export interface MigratedIdeRecord {
  schemaVersion: typeof MIGRATION_SCHEMA_VERSION
  appId: 'theorem.ide'
  target: 'terminal_ide'
  workspaceId: string
  resourcePath?: string
  placement: 'full' | 'side' | 'bottom'
  migratedFromTheia: boolean
  rollbackSnapshot: Omit<LegacyIdeRecord, 'rollbackSnapshot'>
}

/**
 * Migrate a saved Theia URL/layout record to the terminal IDE target idempotently.
 * Running migration twice yields an identical canonical record and retains the original
 * pre-migration `rollbackSnapshot`.
 */
export function migrateLegacyIdeRecord(
  input: LegacyIdeRecord,
): MigratedIdeRecord {
  if (
    input.schemaVersion === MIGRATION_SCHEMA_VERSION &&
    input.rollbackSnapshot &&
    input.appId === 'theorem.ide' &&
    input.workspaceId
  ) {
    return {
      schemaVersion: MIGRATION_SCHEMA_VERSION,
      appId: 'theorem.ide',
      target: 'terminal_ide',
      workspaceId: input.workspaceId,
      resourcePath: input.resourcePath,
      placement: input.placement ?? 'full',
      migratedFromTheia: Boolean(input.rollbackSnapshot.url?.startsWith('/theia')),
      rollbackSnapshot: { ...input.rollbackSnapshot },
    }
  }

  let workspaceId = input.workspaceId
  let resourcePath = input.resourcePath
  let migratedFromTheia = false

  if (input.url && input.url.startsWith('/theia')) {
    migratedFromTheia = true
    const parsed = new URL(input.url, 'https://theorem.local')
    workspaceId = workspaceId ?? parsed.searchParams.get('workspace') ?? 'default'
    resourcePath = resourcePath ?? parsed.searchParams.get('file') ?? undefined
  }

  const snapshot: Omit<LegacyIdeRecord, 'rollbackSnapshot'> = {
    schemaVersion: input.schemaVersion ?? 1,
    appId: input.appId,
    url: input.url,
    workspaceId: input.workspaceId,
    resourcePath: input.resourcePath,
    placement: input.placement,
  }

  return {
    schemaVersion: MIGRATION_SCHEMA_VERSION,
    appId: 'theorem.ide',
    target: 'terminal_ide',
    workspaceId: workspaceId ?? 'default',
    resourcePath,
    placement: input.placement ?? 'full',
    migratedFromTheia,
    rollbackSnapshot: snapshot,
  }
}

/** Restore the pre-migration layout record during an authorized rollback (`IDE-062`). */
export function rollbackMigratedIdeRecord(
  migrated: MigratedIdeRecord,
): LegacyIdeRecord {
  return { ...migrated.rollbackSnapshot }
}
