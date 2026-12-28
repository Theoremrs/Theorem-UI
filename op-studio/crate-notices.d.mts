export interface CargoMetadataPackage {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly license: string | null
  readonly source: string | null
  readonly repository?: string | null
  readonly targets?: ReadonlyArray<{ readonly kind: ReadonlyArray<string> }>
}

export interface CargoMetadata {
  readonly packages: ReadonlyArray<CargoMetadataPackage>
  readonly resolve: {
    readonly root?: string | null
    readonly nodes: ReadonlyArray<{
      readonly id: string
      readonly deps: ReadonlyArray<{
        readonly pkg: string
        readonly dep_kinds: ReadonlyArray<{ readonly kind: string | null }>
      }>
    }>
  }
}

export function resolveRuntimeCrates(
  metadata: CargoMetadata,
): CargoMetadataPackage[]

export function formatCrateNotices(metadata: CargoMetadata): string
