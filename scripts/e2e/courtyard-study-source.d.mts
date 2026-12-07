import type { AuthoredOperatorSpec } from '../../src/lib/blocks/procedural/types'

export interface CourtyardZoneMetricRow {
  readonly id: string
  readonly label: string
  readonly x: number
  readonly z: number
  readonly irradianceWm2: number
  readonly windMs: number
  readonly basinCoolC: number
  readonly operativeTempProxyC: number
  readonly provenance: string
  readonly uncertainty: string
  readonly computeEngine: string
}

export declare const COURTYARD_ILLUSTRATIVE_ASSUMPTIONS: Readonly<{
  nominalClearSkyDniWm2: number
  ambientTempC: number
  solarGainCoeffCPerWm2: number
  windCoolingCoeffCPerMs: number
  southWallHeightM: number
  computeEngine: 'cpu-js'
  calibrationStatus: 'illustrative-assumed-not-measured'
  provenanceLabel: string
  uncertaintyLabel: string
}>

export declare const COURTYARD_ZONES: ReadonlyArray<
  Readonly<{
    id: string
    label: string
    x: number
    z: number
    windFactor: number
    basinCoolC: number
  }>
>

export declare function evaluateCourtyardIrradianceAt(
  x: number,
  z: number,
  solarAltitudeDeg: number,
  louvreAngleDeg: number,
  nominalDniWm2?: number,
): number

export declare function evaluateCourtyardZoneMetrics(params?: {
  solarAltitudeDeg?: number
  louvreAngleDeg?: number
  windSpeedMs?: number
  ambientTempC?: number
  solarGainCoeff?: number
  windCoolingCoeff?: number
}): Array<CourtyardZoneMetricRow>

export declare const THERMAL_COMFORT_PROXY_OPERATOR_SPEC: AuthoredOperatorSpec
export declare function buildCourtyardStudyMainTsx(): string
export declare function buildCourtyardStudyHtml(title?: string): string
export declare function buildBrokenCourtyardPatchSource(): string
