/**
 * Deterministic E2E fixture artifact (`author: 'e2e-fixture'`, NOT agent-authored):
 * Architectural Courtyard Daylight, Solar Irradiance & Wind Flow Study.
 *
 * Uses ONLY the public `@theorem/procedural` and `@theorem/luma` contracts
 * (zero domain-specific code in the core engine, zero story-only loaders).
 * Keeps illustrative CPU JS model assumptions, units, and provenance strictly
 * distinct from measured data and visual presentation, and derives field
 * samples, semantic selection readings, and thermal comfort proxy overlays from
 * ONE single typed numerical authority.
 */

export const COURTYARD_ILLUSTRATIVE_ASSUMPTIONS = Object.freeze({
  nominalClearSkyDniWm2: 840,
  ambientTempC: 26.5,
  solarGainCoeffCPerWm2: 0.0055,
  windCoolingCoeffCPerMs: 0.45,
  southWallHeightM: 4.2,
  computeEngine: 'cpu-js',
  calibrationStatus: 'illustrative-assumed-not-measured',
  provenanceLabel:
    'Illustrative didactic model (CPU JS, assumed nominal DNI 840 W/m², ambient 26.5 °C, stylized shadow & potential-flow proxies; not measured data or standards-compliant)',
  uncertaintyLabel: 'uncalibrated illustrative model (assumed parameters)',
})

export const COURTYARD_ZONES = Object.freeze([
  Object.freeze({
    id: 'zone:north-cloister',
    label: 'North Cloister',
    x: 0,
    z: -6.4,
    windFactor: 0.48,
    basinCoolC: 0.4,
  }),
  Object.freeze({
    id: 'zone:central-basin',
    label: 'Central Basin',
    x: 0,
    z: 0,
    windFactor: 1.0,
    basinCoolC: 2.4,
  }),
  Object.freeze({
    id: 'zone:west-arcade',
    label: 'West Arcade',
    x: -8.2,
    z: 0.5,
    windFactor: 0.78,
    basinCoolC: 0.6,
  }),
  Object.freeze({
    id: 'zone:south-terrace',
    label: 'South Terrace',
    x: 0.5,
    z: 6.2,
    windFactor: 0.92,
    basinCoolC: 0.2,
  }),
  Object.freeze({
    id: 'zone:east-pavilion',
    label: 'East Pavilion',
    x: 8.2,
    z: -0.4,
    windFactor: 0.84,
    basinCoolC: 0.5,
  }),
])

/**
 * Single typed numerical model shared across the 2D irradiance grid, semantic
 * selection readings, and thermal comfort proxy overlay (illustrative CPU JS).
 */
export function evaluateCourtyardIrradianceAt(
  x,
  z,
  solarAltitudeDeg,
  louvreAngleDeg,
  nominalDniWm2 = COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.nominalClearSkyDniWm2,
) {
  const altRad = (solarAltitudeDeg * Math.PI) / 180
  const tanAlt = Math.max(0.25, Math.tan(altRad))
  const louvreTrans = Math.max(0.14, Math.cos((louvreAngleDeg * Math.PI) / 180))
  const dni = nominalDniWm2 * Math.max(0.2, Math.sin(altRad))
  let factor = 1.0
  // Stylized south parapet shadow cast northward (assumed 4.2m effective obstruction)
  const southDist = 8.4 - z
  if (southDist >= 0 && southDist < COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.southWallHeightM / tanAlt) {
    factor *= 0.34
  }
  // Stylized west arcade deep shade
  if (x < -7.2) factor *= 0.38
  // East pavilion louvre transmittance (cosine projection)
  if (x > 6.6) factor *= louvreTrans
  // Stylized north wall diffuse bounce bonus
  if (z < -5.8) factor = Math.min(1.08, factor * 1.08)
  return Number((dni * factor).toFixed(1))
}

export function evaluateCourtyardZoneMetrics({
  solarAltitudeDeg = 42,
  louvreAngleDeg = 30,
  windSpeedMs = 3.2,
  ambientTempC = COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.ambientTempC,
  solarGainCoeff = COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.solarGainCoeffCPerWm2,
  windCoolingCoeff = COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.windCoolingCoeffCPerMs,
} = {}) {
  return COURTYARD_ZONES.map((z) => {
    const irradianceWm2 = evaluateCourtyardIrradianceAt(
      z.x,
      z.z,
      solarAltitudeDeg,
      louvreAngleDeg,
    )
    const windMs = Number((Math.max(0.4, windSpeedMs) * z.windFactor).toFixed(2))
    const operativeTempProxyC = Number(
      (
        ambientTempC +
        irradianceWm2 * solarGainCoeff -
        windMs * windCoolingCoeff -
        z.basinCoolC
      ).toFixed(1),
    )
    return {
      id: z.id,
      label: z.label,
      x: z.x,
      z: z.z,
      irradianceWm2,
      windMs,
      basinCoolC: z.basinCoolC,
      operativeTempProxyC,
      provenance: COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.provenanceLabel,
      uncertainty: COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.uncertaintyLabel,
      computeEngine: COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.computeEngine,
    }
  })
}

export const THERMAL_COMFORT_PROXY_OPERATOR_SPEC = Object.freeze({
  id: 'op:courtyard-thermal-comfort-proxy',
  opType: 'courtyard.thermalComfortProxy',
  family: 'GEOMETRY',
  label: 'Thermal Comfort Relief Proxy Overlay',
  description:
    'Illustrative CPU JS proxy computing simplified zone operative temperature (°C, uncalibrated assumed coefficients; not standards-compliant) from upstream microclimate zoneMetrics and projecting relief beacons above comfortable zones.',
  inputs: [
    { name: 'geometry', kind: 'geometry', optional: true },
    { name: 'zoneMetrics', kind: 'table', optional: true },
  ],
  outputs: [
    { name: 'geometry', kind: 'geometry' },
    { name: 'comfortSummary', kind: 'table' },
  ],
  defaultParams: {
    comfortTargetC: 26.0,
    ambientTempC: 26.5,
    windCoolingCoeff: 0.45,
    solarGainCoeff: 0.0055,
    solarAltitudeDeg: 42,
    louvreAngleDeg: 30,
    windSpeedMs: 3.2,
  },
  license: 'MIT',
  author: 'e2e-fixture',
  source: `
const base = inputs.geometry && inputs.geometry.kind === 'geometry' ? inputs.geometry : ctx.geometry.empty();
const targetC = Number(params.comfortTargetC ?? 26.0);
const ambientC = Number(params.ambientTempC ?? 26.5);
const windCoeff = Number(params.windCoolingCoeff ?? 0.45);
const solarCoeff = Number(params.solarGainCoeff ?? 0.0055);
const altRad = (Number(params.solarAltitudeDeg ?? 42) * Math.PI) / 180;
const wind = Math.max(0.4, Number(params.windSpeedMs ?? 3.2));
const upstreamMetrics = Array.isArray(inputs.zoneMetrics) ? inputs.zoneMetrics : null;
const fallbackZones = Array.isArray(params.zones) ? params.zones : [];
const rows = upstreamMetrics && upstreamMetrics.length > 0 ? upstreamMetrics : fallbackZones;
const streams = [base];
const summary = [];
const proxyProvenance = 'Illustrative didactic thermal proxy (CPU JS, assumed coefficients; not measured data or standards-compliant)';

for (const z of rows) {
  let irr;
  let localWind;
  let opTemp;
  if (typeof z.irradianceWm2 === 'number' && typeof z.windMs === 'number') {
    // Derive directly from the single upstream microclimate authority (zero duplicated shade formula)
    irr = Number(z.irradianceWm2);
    localWind = Number(z.windMs);
    const basinCoolC = Number(z.basinCoolC ?? 0);
    opTemp = Number((ambientC + irr * solarCoeff - localWind * windCoeff - basinCoolC).toFixed(1));
  } else {
    // Standalone reuse in another construction supplying custom params.zones
    const dni = 840 * Math.max(0.2, Math.sin(altRad));
    irr = Number(Math.max(45, dni * Number(z.shadeFactor ?? 0.8)).toFixed(1));
    localWind = Number((wind * Number(z.windFactor ?? 0.8)).toFixed(2));
    opTemp = Number((ambientC + irr * solarCoeff - localWind * windCoeff - Number(z.basinCoolC ?? 0)).toFixed(1));
  }
  const comfortable = opTemp <= targetC;
  summary.push({
    id: z.id,
    label: z.label,
    irradianceWm2: irr,
    windMs: localWind,
    operativeTempProxyC: opTemp,
    uncertaintyLabel: 'uncalibrated illustrative model (assumed parameters)',
    comfortable,
    computeEngine: 'cpu-js',
    provenance: proxyProvenance,
  });
  const beaconColor = comfortable ? [0.22, 0.92, 0.68] : [0.98, 0.52, 0.22];
  const h = comfortable ? 2.4 : 1.5;
  if (ctx.geometry.cylinder) {
    streams.push(ctx.geometry.cylinder({
      id: 'comfort:' + z.id,
      groupId: z.id,
      radiusTop: 0.22,
      radiusBottom: 0.32,
      height: h,
      radialSegments: 12,
      center: [Number(z.x ?? 0), 2.2 + h * 0.5, Number(z.z ?? 0)],
      color: beaconColor,
      fillColor: comfortable ? [0.06, 0.24, 0.18] : [0.28, 0.12, 0.06],
      alpha: 0.92,
    }));
  }
}
return {
  geometry: ctx.geometry.merge(streams),
  comfortSummary: summary,
};
`,
})

export function buildCourtyardStudyMainTsx() {
  return `import React, { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ProceduralStageView,
  ProceduralWorld,
} from '@theorem/procedural'
import type {
  AuthoredOperatorSpec,
  GraphEvaluationResult,
  SemanticGraphData,
  StageDirectHandle,
} from '@theorem/procedural'
import { probeLumaWebGpuReadiness } from '@theorem/luma'

const ILLUSTRATIVE_PROVENANCE =
  'Illustrative didactic model (CPU JS): assumed nominal DNI 840 W/m², ambient 26.5 °C, stylized shadow & potential-flow proxies — not measured data'
const ILLUSTRATIVE_UNCERTAINTY = 'uncalibrated illustrative model'

interface CourtyardZoneMetricRow {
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

function buildSemanticGraphFromZoneMetrics(
  metrics: ReadonlyArray<CourtyardZoneMetricRow>,
  windSpeedMs: number,
): SemanticGraphData {
  const nodes = metrics.map((m) => ({
    id: m.id,
    label: m.label,
    value: m.irradianceWm2,
    unit: 'W/m²',
    uncertainty: m.uncertainty,
    provenance: m.provenance,
    operativeTempProxyC: m.operativeTempProxyC,
    windSpeedMs: m.windMs,
    computeEngine: m.computeEngine,
    position: [m.x, 1.4, m.z],
  }))
  return {
    nodes,
    edges: [
      {
        id: 'flow:west-to-basin',
        source: 'zone:west-arcade',
        target: 'zone:central-basin',
        weight: Number((windSpeedMs * 0.82).toFixed(2)),
        unit: 'm/s',
        label: 'WSW inflow (assumed)',
        provenance: ILLUSTRATIVE_PROVENANCE,
        uncertainty: ILLUSTRATIVE_UNCERTAINTY,
      },
      {
        id: 'flow:basin-to-east',
        source: 'zone:central-basin',
        target: 'zone:east-pavilion',
        weight: Number((windSpeedMs * 0.74).toFixed(2)),
        unit: 'm/s',
        label: 'Cooled plume (assumed)',
        provenance: ILLUSTRATIVE_PROVENANCE,
        uncertainty: ILLUSTRATIVE_UNCERTAINTY,
      },
      {
        id: 'flow:basin-to-north',
        source: 'zone:central-basin',
        target: 'zone:north-cloister',
        weight: Number((windSpeedMs * 0.42).toFixed(2)),
        unit: 'm/s',
        label: 'Thermal updraft (assumed)',
        provenance: ILLUSTRATIVE_PROVENANCE,
        uncertainty: ILLUSTRATIVE_UNCERTAINTY,
      },
      {
        id: 'flow:south-to-basin',
        source: 'zone:south-terrace',
        target: 'zone:central-basin',
        weight: Number((windSpeedMs * 0.65).toFixed(2)),
        unit: 'm/s',
        label: 'Cross-breeze (assumed)',
        provenance: ILLUSTRATIVE_PROVENANCE,
        uncertainty: ILLUSTRATIVE_UNCERTAINTY,
      },
    ],
  }
}

const COURTYARD_MASSING_OP: AuthoredOperatorSpec = {
  id: 'op:courtyard-massing',
  opType: 'courtyard.massing',
  family: 'GEOMETRY',
  label: 'Courtyard Architecture & Sensor Monuments',
  description:
    'Builds the 24m x 18m masonry courtyard wings, colonnade piers, evaporative basin, louvre canopy, and 5 pickable sensor monuments.',
  inputs: [],
  outputs: [{ name: 'geometry', kind: 'geometry' }],
  defaultParams: {
    louvreAngleDeg: 30,
    solarAltitudeDeg: 42,
    windSpeedMs: 3.2,
  },
  license: 'MIT',
  author: 'e2e-fixture',
  source: \`
const louvreDeg = Number(params.louvreAngleDeg ?? 30);
const altDeg = Number(params.solarAltitudeDeg ?? 42);
const parts = [];
const wallFill = [0.22, 0.24, 0.30];
const stoneEdge = [0.90, 0.85, 0.76];

// Courtyard Plinth & Travertine Paving Slab (24m x 18m)
parts.push(ctx.geometry.box({
  id: 'site:courtyard-plinth',
  groupId: 'architecture',
  width: 24.4,
  height: 0.24,
  depth: 18.4,
  center: [0, -0.12, 0],
  color: [0.58, 0.66, 0.78],
  fillColor: [0.16, 0.19, 0.25],
  alpha: 0.94,
}));

// North Wing (9.5m tall shelter wall)
parts.push(ctx.geometry.box({
  id: 'wing:north',
  groupId: 'architecture',
  width: 24,
  height: 9.5,
  depth: 2.2,
  center: [0, 4.75, -9.2],
  color: stoneEdge,
  fillColor: [0.25, 0.26, 0.32],
  alpha: 0.96,
}));

// South Wing (1.8m low solar-admitting parapet so interior courtyard & monuments stay open)
parts.push(ctx.geometry.box({
  id: 'wing:south',
  groupId: 'architecture',
  width: 24,
  height: 1.8,
  depth: 1.6,
  center: [0, 0.9, 9.2],
  color: [0.88, 0.78, 0.62],
  fillColor: wallFill,
  alpha: 0.94,
}));

// West Arcade backing wall + 5 limestone piers
parts.push(ctx.geometry.box({
  id: 'wing:west',
  groupId: 'architecture',
  width: 1.8,
  height: 6.0,
  depth: 16.4,
  center: [-11.4, 3.0, 0],
  color: stoneEdge,
  fillColor: wallFill,
  alpha: 0.95,
}));
for (let i = -2; i <= 2; i++) {
  parts.push(ctx.geometry.cylinder({
    id: 'pier:west-' + (i + 3),
    groupId: 'zone:west-arcade',
    radiusTop: 0.34,
    radiusBottom: 0.38,
    height: 5.4,
    radialSegments: 14,
    center: [-8.6, 2.7, i * 3.2],
    color: [0.94, 0.87, 0.72],
    fillColor: [0.30, 0.29, 0.31],
    alpha: 0.96,
  }));
}

// East Pavilion + adjustable solar louvre canopy fins
parts.push(ctx.geometry.box({
  id: 'wing:east',
  groupId: 'architecture',
  width: 1.8,
  height: 5.4,
  depth: 16.4,
  center: [11.4, 2.7, 0],
  color: stoneEdge,
  fillColor: wallFill,
  alpha: 0.95,
}));
const finPitch = 0.22 + (louvreDeg / 75) * 0.55;
for (let k = -2; k <= 2; k++) {
  parts.push(ctx.geometry.box({
    id: 'louvre:fin-' + (k + 3),
    groupId: 'zone:east-pavilion',
    width: 3.4,
    height: finPitch,
    depth: 1.5,
    center: [8.6, 4.9, k * 2.7],
    color: [0.98, 0.78, 0.36],
    fillColor: [0.36, 0.29, 0.18],
    alpha: 0.94,
  }));
}

// Central Evaporative Reflecting Basin (6m x 4m)
parts.push(ctx.geometry.box({
  id: 'basin:water',
  groupId: 'zone:central-basin',
  width: 6.0,
  height: 0.36,
  depth: 4.0,
  center: [0, 0.18, 0],
  color: [0.30, 0.86, 0.98],
  fillColor: [0.10, 0.34, 0.46],
  alpha: 0.96,
}));

// Five pickable Microclimate Sensor Monuments with distinct semantic IDs
const monuments = [
  { id: 'zone:north-cloister', x: 0, z: -6.4, color: [0.98, 0.78, 0.38] },
  { id: 'zone:central-basin', x: 0, z: 0, color: [0.34, 0.92, 0.98] },
  { id: 'zone:west-arcade', x: -8.2, z: 0.5, color: [0.66, 0.80, 0.98] },
  { id: 'zone:south-terrace', x: 0.5, z: 6.2, color: [0.99, 0.66, 0.28] },
  { id: 'zone:east-pavilion', x: 8.2, z: -0.4, color: [0.96, 0.85, 0.40] },
];
for (const m of monuments) {
  parts.push(ctx.geometry.box({
    id: m.id,
    groupId: m.id,
    width: 1.5,
    height: 1.85,
    depth: 1.5,
    center: [m.x, 0.95, m.z],
    color: m.color,
    fillColor: [m.color[0] * 0.38, m.color[1] * 0.38, m.color[2] * 0.42],
    alpha: 0.98,
    highlight: true,
  }));
}

// Live Solar Altitude Sightline Ray (originating above North Cloister edge, clear of Central Basin monument)
const altRad = (altDeg * Math.PI) / 180;
const rayLen = 15;
const sunTip = [
  Math.cos(altRad) * 0.26 * rayLen,
  2.8 + Math.sin(altRad) * rayLen,
  -2.2 + Math.cos(altRad) * 0.96 * rayLen,
];
parts.push(ctx.geometry.curve({
  id: 'solar:sightline',
  groupId: 'solar',
  points: [[0, 2.8, -2.2], sunTip],
  color: [1.0, 0.86, 0.36],
  alpha: 0.95,
}));

return { geometry: ctx.geometry.merge(parts) };
\`,
}

const COURTYARD_MICROCLIMATE_OP: AuthoredOperatorSpec = {
  id: 'op:courtyard-microclimate-field',
  opType: 'courtyard.microclimateField',
  family: 'FIELD',
  label: 'Irradiance Contours & Wind Streamlines (CPU JS)',
  description:
    'Single CPU JS numerical authority computing the 2D illustrative irradiance scalar field (W/m²), matching zoneMetrics at the 5 zone monuments, marching-squares isolines via ctx.field.contour, and wind streamlines via ctx.field.streamline.',
  inputs: [{ name: 'time', kind: 'number', optional: true }],
  outputs: [
    { name: 'geometry', kind: 'geometry' },
    { name: 'field', kind: 'field' },
    { name: 'zoneMetrics', kind: 'table' },
  ],
  defaultParams: {
    solarAltitudeDeg: 42,
    louvreAngleDeg: 30,
    windSpeedMs: 3.2,
  },
  license: 'MIT',
  author: 'e2e-fixture',
  source: \`
const altDeg = Number(params.solarAltitudeDeg ?? 42);
const louvreDeg = Number(params.louvreAngleDeg ?? 30);
const windSpeed = Math.max(0.4, Number(params.windSpeedMs ?? 3.2));
const t = Number(inputs.time ?? ctx.time.time ?? 0);
const altRad = (altDeg * Math.PI) / 180;
const tanAlt = Math.max(0.25, Math.tan(altRad));
const louvreTrans = Math.max(0.14, Math.cos((louvreDeg * Math.PI) / 180));
const nominalDni = 840;
const dni = nominalDni * Math.max(0.2, Math.sin(altRad));
const provenance = 'Illustrative didactic model (CPU JS): assumed nominal DNI 840 W/m², ambient 26.5 °C, stylized shadow & potential-flow proxies — not measured data';
const uncertainty = 'uncalibrated illustrative model';

function irradianceAt(x, z) {
  let factor = 1.0;
  const southDist = 8.4 - z;
  if (southDist >= 0 && southDist < 4.2 / tanAlt) factor *= 0.34;
  if (x < -7.2) factor *= 0.38;
  if (x > 6.6) factor *= louvreTrans;
  if (z < -5.8) factor = Math.min(1.08, factor * 1.08);
  return Number((dni * factor).toFixed(1));
}

const gw = 16;
const gh = 12;
const values = [];
const samplePoints = [];
const sampleColors = [];

for (let iy = 0; iy < gh; iy++) {
  const z = -8.0 + (iy / (gh - 1)) * 16.0;
  for (let ix = 0; ix < gw; ix++) {
    const x = -10.5 + (ix / (gw - 1)) * 21.0;
    const irr = irradianceAt(x, z);
    values.push(irr);
    const norm = ctx.math.clamp(irr / 800, 0, 1);
    samplePoints.push([x, 0.14 + norm * 0.22, z]);
    sampleColors.push([0.2 + norm * 0.8, 0.42 + norm * 0.44, 0.92 - norm * 0.65]);
  }
}

const zoneDefs = [
  { id: 'zone:north-cloister', label: 'North Cloister', x: 0, z: -6.4, windFactor: 0.48, basinCoolC: 0.4 },
  { id: 'zone:central-basin', label: 'Central Basin', x: 0, z: 0, windFactor: 1.0, basinCoolC: 2.4 },
  { id: 'zone:west-arcade', label: 'West Arcade', x: -8.2, z: 0.5, windFactor: 0.78, basinCoolC: 0.6 },
  { id: 'zone:south-terrace', label: 'South Terrace', x: 0.5, z: 6.2, windFactor: 0.92, basinCoolC: 0.2 },
  { id: 'zone:east-pavilion', label: 'East Pavilion', x: 8.2, z: -0.4, windFactor: 0.84, basinCoolC: 0.5 },
];
const zoneMetrics = zoneDefs.map((z) => {
  const irr = irradianceAt(z.x, z.z);
  const localWind = Number((windSpeed * z.windFactor).toFixed(2));
  const opTemp = Number((26.5 + irr * 0.0055 - localWind * 0.45 - z.basinCoolC).toFixed(1));
  return {
    id: z.id,
    label: z.label,
    x: z.x,
    z: z.z,
    irradianceWm2: irr,
    windMs: localWind,
    basinCoolC: z.basinCoolC,
    operativeTempProxyC: opTemp,
    provenance,
    uncertainty,
    computeEngine: 'cpu-js',
  };
});

const field = {
  kind: 'field',
  id: 'field:courtyard-irradiance',
  width: gw,
  height: gh,
  values,
  units: 'W/m²',
  bounds: [-10.5, -8.0, 10.5, 8.0],
  provenance,
  uncertainty,
};

const parts = [
  ctx.geometry.pointField({
    id: 'field:irradiance-samples',
    groupId: 'irradiance',
    points: samplePoints,
    colors: sampleColors,
    size: 5.5,
    alpha: 0.78,
  }),
];

// Marching-squares solar irradiance isolines at 260, 440, 620 W/m²
const levels = [
  { threshold: 260, color: [0.38, 0.72, 0.98] },
  { threshold: 440, color: [0.98, 0.82, 0.32] },
  { threshold: 620, color: [0.99, 0.48, 0.24] },
];
for (const lvl of levels) {
  const verts = ctx.field.contour(gw, gh, values, lvl.threshold);
  for (let i = 0; i + 1 < verts.length; i += 2) {
    const a = verts[i];
    const b = verts[i + 1];
    const ax = -10.5 + (a[0] / (gw - 1)) * 21.0;
    const az = -8.0 + (a[1] / (gh - 1)) * 16.0;
    const bx = -10.5 + (b[0] / (gw - 1)) * 21.0;
    const bz = -8.0 + (b[1] / (gh - 1)) * 16.0;
    parts.push(ctx.geometry.curve({
      id: 'contour:' + lvl.threshold + ':' + i,
      groupId: 'irradiance',
      points: [[ax, 0.28, az], [bx, 0.28, bz]],
      color: lvl.color,
      alpha: 0.9,
    }));
  }
}

// Deflected wind streamlines integrated via ctx.field.streamline
const phase = Math.sin(t * 0.9) * 0.28;
for (let s = 0; s < 5; s++) {
  const startZ = -5.8 + s * 2.9;
  const sl = ctx.field.streamline({
    id: 'wind:' + s,
    bounds: [-9.8, -7.2, 9.8, 7.2],
    start: [-9.4, startZ],
    vector: [windSpeed * 0.9, -0.35 + phase + (s - 2) * 0.14],
    step: 0.45,
    maxSteps: 18,
  });
  if (sl.points.length >= 2) {
    parts.push(ctx.geometry.curve({
      id: 'wind-stream:' + s,
      groupId: 'wind',
      points: sl.points.map((pt, idx) => [
        pt.x,
        1.15 + Math.sin(t * 1.4 + idx * 0.35 + s) * 0.18,
        pt.y,
      ]),
      color: [0.24, 0.88, 0.96],
      alpha: 0.85,
    }));
  }
}

return { geometry: ctx.geometry.merge(parts), field, zoneMetrics };
\`,
}

function buildCourtyardWorld(): ProceduralWorld {
  const world = new ProceduralWorld({
    id: 'courtyard-daylight-study',
    title: 'Courtyard Daylight & Microclimate Study',
    description:
      '24m × 18m masonry courtyard illustrative solar irradiance (W/m²) and wind flow (m/s) study computed on CPU JS with explicitly assumed clear-sky parameters.',
    outputNodeId: 'render',
    timeline: {
      duration: 24,
      fps: 30,
      seed: 104,
      currentTime: 0,
      playing: false,
      continuous: true,
    },
  })

  world.installAuthoredOperator(COURTYARD_MASSING_OP)
  world.installAuthoredOperator(COURTYARD_MICROCLIMATE_OP)

  world.addNode({
    id: 'clock',
    opType: 'time.clock',
    family: 'TIMING',
    label: 'Breeze & Sun Clock',
    params: { timeScale: 1, offset: 0 },
  })
  world.addNode({
    id: 'datum_grid',
    opType: 'geom.grid',
    family: 'GEOMETRY',
    label: '24m × 18m Site Datum Grid',
    params: {
      width: 24,
      depth: 18,
      divisionsX: 12,
      divisionsZ: 9,
      y: 0.02,
      color: '#5b7799',
      alpha: 0.38,
    },
  })
  world.addNode({
    id: 'courtyard_massing',
    opType: 'courtyard.massing',
    family: 'GEOMETRY',
    label: 'Courtyard Architecture',
    params: {
      solarAltitudeDeg: 42,
      louvreAngleDeg: 30,
      windSpeedMs: 3.2,
    },
  })
  world.addNode({
    id: 'microclimate_field',
    opType: 'courtyard.microclimateField',
    family: 'FIELD',
    label: 'Solar Irradiance & Wind Field (CPU JS)',
    params: {
      solarAltitudeDeg: 42,
      louvreAngleDeg: 30,
      windSpeedMs: 3.2,
    },
  })
  world.addNode({
    id: 'scene_merge',
    opType: 'geom.merge',
    family: 'GEOMETRY',
    label: 'Combine Courtyard Scene',
    params: {},
  })
  world.addNode({
    id: 'camera',
    opType: 'camera.orbit',
    family: 'CAMERA',
    label: 'Architectural 3/4 Camera',
    params: {
      radius: 27,
      elevation: 18.5,
      startAngleDeg: 42,
      angularSpeedDeg: 1.5,
      target: [0, 1.8, 0],
      fovDeg: 44,
    },
  })
  world.addNode({
    id: 'render',
    opType: 'render.lineScene',
    family: 'RENDER',
    label: 'Courtyard Stage Render',
    params: {
      backgroundColor: [0.06, 0.085, 0.13],
      lineBrightness: 1.25,
      pointScale: 1.2,
      showHiddenLines: true,
      occludedLineAlpha: 0.14,
    },
  })

  world.connect({ id: 'e:clock-field', fromNode: 'clock', fromPort: 'time', toNode: 'microclimate_field', toPort: 'time' })
  world.connect({ id: 'e:grid-merge', fromNode: 'datum_grid', fromPort: 'geometry', toNode: 'scene_merge', toPort: 'g0' })
  world.connect({ id: 'e:massing-merge', fromNode: 'courtyard_massing', fromPort: 'geometry', toNode: 'scene_merge', toPort: 'g1' })
  world.connect({ id: 'e:field-merge', fromNode: 'microclimate_field', fromPort: 'geometry', toNode: 'scene_merge', toPort: 'g2' })
  world.connect({ id: 'e:merge-render', fromNode: 'scene_merge', fromPort: 'geometry', toNode: 'render', toPort: 'geometry' })
  world.connect({ id: 'e:camera-render', fromNode: 'camera', fromPort: 'camera', toNode: 'render', toPort: 'camera' })

  let syncingGraph = false
  let lastGraphKey = ''
  const syncGraph = () => {
    const fieldNode = world.getNode('microclimate_field')
    const alt = Number(fieldNode?.params.solarAltitudeDeg ?? 42)
    const louvre = Number(fieldNode?.params.louvreAngleDeg ?? 30)
    const wind = Number(fieldNode?.params.windSpeedMs ?? 3.2)
    const key = \`\${alt}:\${louvre}:\${wind}\`
    if (syncingGraph || key === lastGraphKey) return
    syncingGraph = true
    lastGraphKey = key
    try {
      const evaluated = world.evaluateAt(world.getTimeline().currentTime)
      const metrics = evaluated.nodeOutputs.get('microclimate_field')?.zoneMetrics as
        | ReadonlyArray<CourtyardZoneMetricRow>
        | undefined
      if (Array.isArray(metrics) && metrics.length > 0) {
        world.setSemanticGraph(buildSemanticGraphFromZoneMetrics(metrics, wind))
      }
    } finally {
      syncingGraph = false
    }
  }
  syncGraph()
  world.subscribe(syncGraph)
  world.evaluateAt(0)
  return world
}

function CourtyardApp() {
  const world = useMemo(() => buildCourtyardWorld(), [])
  const [lumaProbe, setLumaProbe] = useState<string>('checking')

  useEffect(() => {
    void probeLumaWebGpuReadiness()
      .then((probe) => setLumaProbe(probe.available ? 'webgpu-capable' : probe.reason ?? 'webgpu-unavailable'))
      .catch(() => setLumaProbe('webgpu-unavailable'))
  }, [])

  const resolveHandles = (_eval: GraphEvaluationResult, w: ProceduralWorld): ReadonlyArray<StageDirectHandle> => {
    const fieldNode = w.getNode('microclimate_field')
    const alt = Number(fieldNode?.params.solarAltitudeDeg ?? 42)
    const louvre = Number(fieldNode?.params.louvreAngleDeg ?? 30)
    const wind = Number(fieldNode?.params.windSpeedMs ?? 3.2)
    return [
      {
        id: 'solarAltitudeDeg',
        label: 'Solar Altitude',
        worldPoint: [0, 5.2, 6.2],
        value: alt,
        valueLabel: \`\${alt.toFixed(0)}°\`,
        min: 15,
        max: 75,
        step: 3,
        unit: '°',
        description: 'Assumed solar altitude angle (illustrative CPU JS nominal DNI 840 W/m²)',
        onChange: (next) => {
          w.setNodeParams('microclimate_field', { solarAltitudeDeg: next }, 'Adjust solar altitude')
          w.setNodeParams('courtyard_massing', { solarAltitudeDeg: next }, 'Sync solar ray')
        },
      },
      {
        id: 'louvreAngleDeg',
        label: 'East Louvre Tilt',
        worldPoint: [8.2, 5.2, -0.4],
        value: louvre,
        valueLabel: \`\${louvre.toFixed(0)}°\`,
        min: 0,
        max: 75,
        step: 5,
        unit: '°',
        description: 'East Pavilion solar shading louvre angle',
        onChange: (next) => {
          w.setNodeParams('courtyard_massing', { louvreAngleDeg: next }, 'Adjust east louvre tilt')
          w.setNodeParams('microclimate_field', { louvreAngleDeg: next }, 'Recompute louvre transmittance')
        },
      },
      {
        id: 'windSpeedMs',
        label: 'Ambient Wind',
        worldPoint: [-8.2, 3.2, 0.5],
        value: wind,
        valueLabel: \`\${wind.toFixed(1)} m/s\`,
        min: 0.5,
        max: 8.0,
        step: 0.5,
        unit: 'm/s',
        description: 'Incoming WSW wind speed (stylized potential-flow assumption)',
        onChange: (next) => {
          w.setNodeParams('microclimate_field', { windSpeedMs: next }, 'Adjust wind velocity')
          w.setNodeParams('courtyard_massing', { windSpeedMs: next }, 'Sync wind parameter')
        },
      },
    ]
  }

  return (
    <div
      data-courtyard-study=""
      data-irradiance-compute="cpu-js"
      data-luma-gpu-probe={lumaProbe}
      style={{ width: '100%', height: '100vh' }}
    >
      <ProceduralStageView
        world={world}
        resolveHandles={resolveHandles}
        autoPlay={true}
        subjectHint="Click any courtyard zone to inspect illustrative irradiance (W/m²), wind (m/s), and model assumptions"
      />
    </div>
  )
}

const mount = document.getElementById('root')
if (mount) {
  createRoot(mount).render(<CourtyardApp />)
}
`
}

export function buildCourtyardStudyHtml(title = 'Courtyard Daylight & Microclimate Study') {
  const mainTsx = buildCourtyardStudyMainTsx()
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theorem:uses" content='state("procedural-world")' />
  <title>${title}</title>
  <style>
    html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; background: #0f1621; overflow: hidden; }
  </style>
</head>
<body>
  <div id="root"></div>
  <script type="text/theorem-source" data-path="main.tsx" data-entry="true">
${mainTsx}
  </script>
</body>
</html>`
}

export function buildBrokenCourtyardPatchSource() {
  return `import React from 'react'
import { ProceduralWorld } from '@theorem/procedural'
import { nonexistentExport } from '@theorem/nonexistent-module'
export function brokenCourtyardPatch(): number {
  const wrong: number = 'intentional-type-error-for-last-good-retention'
  return wrong + nonexistentExport() + new ProceduralWorld({ id: 'broken', title: 'Broken' }).revision
}
`
}
