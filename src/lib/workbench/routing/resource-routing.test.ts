import { describe, expect, test } from 'bun:test'
import {
  MIGRATION_SCHEMA_VERSION,
  classifyResource,
  migrateLegacyIdeRecord,
  rollbackMigratedIdeRecord,
  validateBoundProjectionSave,
} from './resource-routing'

describe('IDE-052 / IDE-056: three-class resource routing', () => {
  test('actual repository .md file routes to terminal IDE source view with preview', () => {
    const decision = classifyResource({
      resourceId: 'docs/README.md',
      workspaceId: 'ws-1',
      ownerKind: 'file',
      name: 'README.md',
    })
    expect(decision).toEqual({
      resourceClass: 'source_file',
      editor: 'terminal_ide_source',
      owner: 'documents_source_authority',
      previewAllowed: true,
      canWriteSource: true,
    })
  })

  test('native block document with a .md title stays in block editor, never raw source', () => {
    const decision = classifyResource({
      resourceId: 'doc-loro-42',
      ownerKind: 'block_document',
      name: 'Architecture.md',
    })
    expect(decision.resourceClass).toBe('native_block_document')
    expect(decision.editor).toBe('native_block_editor')
    expect(decision.owner).toBe('document_engine_loro')
    expect(decision.canWriteSource).toBe(false)
  })

  test('explicit export snapshot is read-only and never replaces canonical block doc', () => {
    const decision = classifyResource({
      resourceId: 'export-99',
      ownerKind: 'export_snapshot',
      name: 'Architecture-export.md',
    })
    expect(decision.resourceClass).toBe('native_export_projection')
    expect(decision.canWriteSource).toBe(false)
    if (decision.resourceClass === 'native_export_projection') {
      expect(decision.canReplaceCanonicalDocument).toBe(false)
    }
  })

  test('unrecognized or malformed bound projection refuses writes without import-as-new', () => {
    const decision = classifyResource({
      resourceId: 'proj-bad',
      ownerKind: 'bound_projection',
      name: 'Note.md',
      projection: {
        sourceDocumentId: 'doc-1',
        sourceRevision: 'rev-1',
        schemaVersion: 'unknown/0',
        writable: true,
      },
    })
    expect(decision.resourceClass).toBe('native_export_projection')
    expect(decision.canWriteSource).toBe(false)

    const refused = validateBoundProjectionSave({
      expectedDocumentId: 'doc-1',
      expectedRevision: 'rev-2',
      metadata: {
        sourceDocumentId: 'doc-1',
        sourceRevision: 'rev-1',
        schemaVersion: 'theorem-doc-projection/1',
      },
    })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.code).toBe('stale_projection_revision')
  })

  test('binary or unsupported encoding opens in non-editing handler', () => {
    const decision = classifyResource({
      resourceId: 'assets/logo.bin',
      ownerKind: 'file',
      name: 'logo.bin',
      encoding: 'binary',
    })
    expect(decision.editor).toBe('non_editable_binary_viewer')
    expect(decision.canWriteSource).toBe(false)
  })
})

describe('IDE-062: idempotent legacy Theia migration and rollback', () => {
  test('migrating twice is strictly idempotent and preserves rollback snapshot', () => {
    const legacy = {
      schemaVersion: 1,
      appId: 'theorem.ide',
      url: '/theia/?workspace=ws-alpha&file=docs/guide.md',
      placement: 'side' as const,
    }
    const once = migrateLegacyIdeRecord(legacy)
    const twice = migrateLegacyIdeRecord(once)

    expect(once.schemaVersion).toBe(MIGRATION_SCHEMA_VERSION)
    expect(once.target).toBe('terminal_ide')
    expect(once.workspaceId).toBe('ws-alpha')
    expect(once.resourcePath).toBe('docs/guide.md')
    expect(once.migratedFromTheia).toBe(true)
    expect(twice).toEqual(once)

    const rolledBack = rollbackMigratedIdeRecord(twice)
    expect(rolledBack).toEqual(legacy)
  })
})
