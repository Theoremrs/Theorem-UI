// Versioned portable canvas/program/app JSON bundle export & import
// (SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0 B-07, B-08, O-04; CAN-013, AC-19).
//
// Serializes selected canvases, program definitions, document-block/object/instance
// references, component configuration, pins, layout, asset manifests, and environment
// requirements. Credentials and ambient grants are stripped; unknown extensions and
// opaque Editor.js payloads are preserved inert without bypassing canonical execution
// schemas; import NEVER triggers automatic execution.

export const CANVAS_BUNDLE_SCHEMA = 'theorem.canvas-bundle/1'

const FORBIDDEN_CREDENTIAL_KEYS = new Set([
  'apiKey',
  'api_key',
  'authorization',
  'Authorization',
  'bearer',
  'token',
  'accessToken',
  'access_token',
  'refreshToken',
  'refresh_token',
  'secret',
  'password',
  'cookie',
  'ambientGrants',
  'ambient_grants',
  'credentials',
])

export type BundleResourceLink = {
  id: string
  kind: string
  linkage: 'linked_external' | 'copied_remapped'
  revision?: string
  blockId?: string
}

export type BundleAssetRef = {
  assetId: string
  mediaType: string
  digest: string
  byteLength: number
  packagedInline: false
}

export type PortableCanvasBundle = {
  schema: typeof CANVAS_BUNDLE_SCHEMA
  exportedAt: string
  canvases: Array<{
    canvasId: string
    title: string
    layout: Record<string, unknown>
    placements: Array<Record<string, unknown>>
    edgeColors: Record<string, string>
  }>
  programs: Array<{
    programId: string
    contentId: string
    definition: Record<string, unknown>
    pinnedDependencies: Record<string, string>
  }>
  resources: BundleResourceLink[]
  assets: BundleAssetRef[]
  environmentRequirements: Array<{
    capabilityId: string
    requiredRevision?: string
  }>
  /** Unknown extensions or opaque Editor.js block payloads kept strictly inert (B-08). */
  unknownExtensions: Array<{
    namespace: string
    kind: string
    payload: Record<string, unknown>
  }>
}

export type BundleImportReport = {
  valid: boolean
  /** Always false: importing a bundle never executes programs or effects automatically (B-08). */
  autoExecuted: false
  bundle: PortableCanvasBundle
  strippedCredentialPaths: string[]
  missingCapabilities: string[]
  preservedUnknownExtensions: number
  diagnostics: Array<{
    severity: 'error' | 'warning'
    code: string
    message: string
  }>
}

function stripSecretsDeep(
  value: unknown,
  path: string,
  stripped: string[],
): unknown {
  if (Array.isArray(value)) {
    return value.map((item, idx) => stripSecretsDeep(item, `${path}[${idx}]`, stripped))
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = path ? `${path}.${key}` : key
      if (FORBIDDEN_CREDENTIAL_KEYS.has(key)) {
        stripped.push(nextPath)
        continue
      }
      out[key] = stripSecretsDeep(entry, nextPath, stripped)
    }
    return out
  }
  return value
}

/**
 * Export a sanitized portable canvas/program bundle, stripping any credentials
 * or ambient grants so saved JSON can never persist or recreate authority (O-04).
 */
export function exportPortableCanvasBundle(
  input: Omit<PortableCanvasBundle, 'schema' | 'exportedAt'>,
): { bundle: PortableCanvasBundle; strippedCredentialPaths: string[] } {
  const strippedCredentialPaths: string[] = []
  const sanitized = stripSecretsDeep(input, '', strippedCredentialPaths) as Omit<
    PortableCanvasBundle,
    'schema' | 'exportedAt'
  >
  return {
    bundle: {
      schema: CANVAS_BUNDLE_SCHEMA,
      exportedAt: new Date().toISOString(),
      ...sanitized,
    },
    strippedCredentialPaths,
  }
}

/**
 * Validate and import a portable canvas bundle without ever running imported
 * content automatically. Reports missing providers/capabilities and preserves
 * unknown extensions strictly as inert source data (B-07, B-08, AC-19).
 */
export function importPortableCanvasBundle(params: {
  rawJson: string
  availableCapabilities: ReadonlySet<string>
}): BundleImportReport {
  let parsed: unknown
  try {
    parsed = JSON.parse(params.rawJson)
  } catch (err) {
    return {
      valid: false,
      autoExecuted: false,
      bundle: {
        schema: CANVAS_BUNDLE_SCHEMA,
        exportedAt: '',
        canvases: [],
        programs: [],
        resources: [],
        assets: [],
        environmentRequirements: [],
        unknownExtensions: [],
      },
      strippedCredentialPaths: [],
      missingCapabilities: [],
      preservedUnknownExtensions: 0,
      diagnostics: [
        {
          severity: 'error',
          code: 'invalid_json',
          message: err instanceof Error ? err.message : 'Invalid JSON',
        },
      ],
    }
  }

  const diagnostics: BundleImportReport['diagnostics'] = []
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    (parsed as { schema?: unknown }).schema !== CANVAS_BUNDLE_SCHEMA
  ) {
    diagnostics.push({
      severity: 'error',
      code: 'unsupported_bundle_schema',
      message: `Expected schema "${CANVAS_BUNDLE_SCHEMA}"`,
    })
  }

  const strippedCredentialPaths: string[] = []
  const cleaned = stripSecretsDeep(parsed, '', strippedCredentialPaths) as Partial<PortableCanvasBundle>

  if (strippedCredentialPaths.length > 0) {
    diagnostics.push({
      severity: 'warning',
      code: 'credentials_stripped_on_import',
      message: `Stripped ${strippedCredentialPaths.length} credential/grant field(s) from imported bundle`,
    })
  }

  const bundle: PortableCanvasBundle = {
    schema: CANVAS_BUNDLE_SCHEMA,
    exportedAt: typeof cleaned.exportedAt === 'string' ? cleaned.exportedAt : '',
    canvases: Array.isArray(cleaned.canvases) ? cleaned.canvases : [],
    programs: Array.isArray(cleaned.programs) ? cleaned.programs : [],
    resources: Array.isArray(cleaned.resources) ? cleaned.resources : [],
    assets: Array.isArray(cleaned.assets) ? cleaned.assets : [],
    environmentRequirements: Array.isArray(cleaned.environmentRequirements)
      ? cleaned.environmentRequirements
      : [],
    unknownExtensions: Array.isArray(cleaned.unknownExtensions) ? cleaned.unknownExtensions : [],
  }

  const missingCapabilities = bundle.environmentRequirements
    .map((req) => req.capabilityId)
    .filter((id) => !params.availableCapabilities.has(id))

  for (const capId of missingCapabilities) {
    diagnostics.push({
      severity: 'warning',
      code: 'missing_capability_adapter',
      message: `Required capability "${capId}" is unavailable in this environment; execution stays disabled until installed`,
    })
  }

  if (bundle.unknownExtensions.length > 0) {
    diagnostics.push({
      severity: 'warning',
      code: 'unknown_extensions_preserved_inert',
      message: `Preserved ${bundle.unknownExtensions.length} unknown extension(s) as inert read-only data`,
    })
  }

  const hasError = diagnostics.some((d) => d.severity === 'error')
  return {
    valid: !hasError,
    autoExecuted: false,
    bundle,
    strippedCredentialPaths,
    missingCapabilities,
    preservedUnknownExtensions: bundle.unknownExtensions.length,
    diagnostics,
  }
}
