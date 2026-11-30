/**
 * Roof character for the GLB building library.
 *
 * The Blender placements replace procedural wall geometry, so the city-kit details collected
 * from those volumes no longer exist. Deriving a small set of roof props directly from each
 * placement keeps real Catastro footprints and heights while restoring the dense silhouettes
 * that make the historic blocks readable from the street and from above.
 */

import { BLENDER_MODEL_SPECS } from './blender-geo-adapter';
import { stableBuildingHash } from './building-styles';
import type {
  BlenderBuildingPlacement,
  BlenderModelKey,
  BuildingDetailBatch,
  BuildingRoofAnchor,
} from './types';

type RoofDetailKind =
  'chimney' | 'dormer_roof' | 'rooftop_hvac' | 'rooftop_solar' | 'rooftop_penthouse';

interface MutableBatch {
  readonly kind: RoofDetailKind;
  readonly positions: number[];
  readonly headings: number[];
  readonly scales: number[];
}

const PITCHED_KEYS: ReadonlySet<BlenderModelKey> = new Set<BlenderModelKey>([
  '01_casco_house',
  '03_chalet',
  '05_extremadura_traditional',
  '05b_lowrise_village',
  '06_casco_palace',
  '07b_midrise_gabled',
  '07c_midrise_attic',
]);

const CAPS: Readonly<Record<RoofDetailKind, number>> = {
  chimney: 180,
  dormer_roof: 120,
  rooftop_hvac: 120,
  rooftop_solar: 100,
  rooftop_penthouse: 80,
};

export interface BlenderRoofDetails {
  readonly roofAnchors: readonly BuildingRoofAnchor[];
  readonly detailBatches: readonly BuildingDetailBatch[];
}

/** Build capped, deterministic city-kit batches from GLB building placements. */
export function buildBlenderRoofDetails(
  placements: readonly BlenderBuildingPlacement[],
  instanceCapScale = 1,
): BlenderRoofDetails {
  const batches = new Map<RoofDetailKind, MutableBatch>();
  const roofAnchors: BuildingRoofAnchor[] = [];

  for (const placement of placements) {
    const spec = BLENDER_MODEL_SPECS[placement.modelKey];
    if (!spec) continue;
    const hash = stableBuildingHash(placement.buildingId);
    const topY = placement.y + spec.nominalHeightMeters * placement.scaleY;
    const cos = Math.cos(placement.heading);
    const sin = Math.sin(placement.heading);
    const width = spec.nominalWidthMeters * placement.scaleX;
    const depth = spec.nominalDepthMeters * placement.scaleZ;
    const pitched = PITCHED_KEYS.has(placement.modelKey);

    const push = (kind: RoofDetailKind, localX: number, localZ: number, scale: number): void => {
      const cap = Math.max(1, Math.round(CAPS[kind] * instanceCapScale));
      let batch = batches.get(kind);
      if (!batch) {
        batch = { kind, positions: [], headings: [], scales: [] };
        batches.set(kind, batch);
      }
      if (batch.headings.length >= cap) return;
      const x = placement.x + localX * cos + localZ * sin;
      const z = placement.z - localX * sin + localZ * cos;
      const y = kind === 'dormer_roof' ? topY - 0.35 : topY;
      batch.positions.push(x, y, z);
      batch.headings.push(placement.heading);
      batch.scales.push(scale);
      roofAnchors.push({
        buildingId: placement.buildingId,
        position: [x, y, z],
        roofShape: pitched ? 'pitched' : 'flat',
      });
    };

    if (pitched) {
      const side = hash % 2 === 0 ? 1 : -1;
      push('chimney', side * width * 0.12, depth * 0.08, 0.9 + (hash % 3) * 0.08);
      if (hash % 3 === 0) push('chimney', -side * width * 0.18, -depth * 0.12, 0.85);
      push('dormer_roof', side * width * 0.24, -depth * 0.26, 1);
      if (hash % 5 === 0) push('dormer_roof', -side * width * 0.24, depth * 0.22, 0.9);
    } else {
      push('rooftop_hvac', -width * 0.2, depth * 0.18, 0.9 + (hash % 3) * 0.08);
      push('rooftop_solar', width * 0.22, -depth * 0.12, 0.95);
      if (hash % 4 === 0) push('rooftop_penthouse', 0, -depth * 0.2, 1.05);
    }
  }

  const detailBatches: BuildingDetailBatch[] = [];
  for (const batch of batches.values()) {
    detailBatches.push({
      kind: batch.kind,
      maxLod: 1,
      positions: Float32Array.from(batch.positions),
      headings: Float32Array.from(batch.headings),
      scales: Float32Array.from(batch.scales),
    });
  }
  return { roofAnchors, detailBatches };
}

type FacadeDetailKind =
  | 'portal_casco'
  | 'portal_modern'
  | 'shopfront_awning'
  | 'industrial_door'
  | 'balcony'
  | 'balcony_modern'
  | 'pilaster_corner'
  | 'corner_turret'
  | 'heraldic_crest';

interface MutableFacadeBatch {
  readonly kind: FacadeDetailKind;
  readonly positions: number[];
  readonly headings: number[];
  readonly scales: number[];
}

const HISTORIC_KEYS: ReadonlySet<BlenderModelKey> = new Set<BlenderModelKey>([
  '01_casco_house',
  '03_chalet',
  '05_extremadura_traditional',
  '05b_lowrise_village',
  '06_casco_palace',
]);

const COMMERCIAL_KEYS: ReadonlySet<BlenderModelKey> = new Set<BlenderModelKey>([
  '02_modern_residential',
  '02b_modern_setback',
  '04_commercial',
  '07_midrise_residential',
  '07b_midrise_gabled',
  '07c_midrise_attic',
]);

const FACADE_CAPS: Readonly<Record<FacadeDetailKind, number>> = {
  portal_casco: 220,
  portal_modern: 220,
  shopfront_awning: 240,
  industrial_door: 96,
  balcony: 320,
  balcony_modern: 320,
  pilaster_corner: 96,
  corner_turret: 96,
  heraldic_crest: 64,
};

/** Derive street-facing portals and balconies from each licensed GLB placement. */
export function buildBlenderFacadeDetails(
  placements: readonly BlenderBuildingPlacement[],
  instanceCapScale = 1,
): readonly BuildingDetailBatch[] {
  const batches = new Map<FacadeDetailKind, MutableFacadeBatch>();
  const push = (
    kind: FacadeDetailKind,
    x: number,
    y: number,
    z: number,
    heading: number,
    scale: number,
  ): void => {
    const cap = Math.max(1, Math.round(FACADE_CAPS[kind] * instanceCapScale));
    let batch = batches.get(kind);
    if (!batch) {
      batch = { kind, positions: [], headings: [], scales: [] };
      batches.set(kind, batch);
    }
    if (batch.headings.length >= cap) return;
    batch.positions.push(x, y, z);
    batch.headings.push(heading);
    batch.scales.push(scale);
  };

  for (const placement of placements) {
    const spec = BLENDER_MODEL_SPECS[placement.modelKey];
    if (!spec) continue;
    const historic = HISTORIC_KEYS.has(placement.modelKey);
    const hash = stableBuildingHash(placement.buildingId);
    const cos = Math.cos(placement.heading);
    const sin = Math.sin(placement.heading);
    const width = spec.nominalWidthMeters * placement.scaleX;
    const depth = spec.nominalDepthMeters * placement.scaleZ;
    const height = spec.nominalHeightMeters * placement.scaleY;
    const frontZ = depth * 0.5 + 0.16;
    const toWorld = (localX: number, localZ = frontZ): readonly [number, number] => [
      placement.x + localX * cos + localZ * sin,
      placement.z - localX * sin + localZ * cos,
    ];

    const [portalX, portalZ] = toWorld(0);
    push(
      historic ? 'portal_casco' : 'portal_modern',
      portalX,
      placement.y - 0.04,
      portalZ,
      placement.heading,
      1,
    );

    // Commercial modules reuse the front plane: awnings fill the bays, with one optional service bay.
    if (COMMERCIAL_KEYS.has(placement.modelKey)) {
      const serviceDoor = placement.modelKey === '04_commercial' && hash % 4 === 0;
      const awningBays = serviceDoor ? 2 : Math.min(3, Math.max(2, Math.round(width / 4.8)));
      const shopScale = Math.min(1.15, Math.max(0.82, height / spec.floors / 3.4));
      for (let bay = 0; bay < awningBays; bay += 1) {
        if (serviceDoor && bay === awningBays - 1) continue;
        const [x, z] = toWorld(-width * 0.36 + (width * 0.72 * bay) / (awningBays - 1));
        push('shopfront_awning', x, placement.y - 0.04, z, placement.heading, shopScale);
      }
      if (serviceDoor) {
        const [x, z] = toWorld(width * 0.36);
        push('industrial_door', x, placement.y - 0.04, z, placement.heading, shopScale);
      }
    }

    if (historic) {
      const turretSide = hash % 2 === 0 ? 1 : -1;
      const turretCorner = hash % 3 === 0;
      for (const side of [-1, 1] as const) {
        if (turretCorner && side === turretSide) continue;
        const [x, z] = toWorld(side * width * 0.46);
        push('pilaster_corner', x, placement.y, z, placement.heading, 1);
      }
      if (turretCorner) {
        const [x, z] = toWorld(turretSide * width * 0.5);
        const turretScale = Math.min(1.2, Math.max(0.8, height / 12));
        push('corner_turret', x, placement.y, z, placement.heading, turretScale);
      }
      if (spec.floors >= 2) {
        const [x, z] = toWorld(0);
        push('heraldic_crest', x, placement.y + height * 0.72, z, placement.heading, 1);
      }
    }

    const bays = Math.min(4, Math.max(2, Math.floor(width / 3.4)));
    const balconyKind = historic ? 'balcony' : 'balcony_modern';
    for (let floor = 1; floor < spec.floors; floor += 1) {
      const y = placement.y + (height * floor) / spec.floors;
      for (let bay = 0; bay < bays; bay += 1) {
        if (historic && bay % 2 === 1 && floor > 1) continue;
        const [x, z] = toWorld(-width * 0.36 + (width * 0.72 * bay) / (bays - 1));
        push(balconyKind, x, y, z, placement.heading, 0.92);
      }
    }
  }

  return [...batches.values()].map((batch) => ({
    kind: batch.kind,
    maxLod: 1,
    positions: Float32Array.from(batch.positions),
    headings: Float32Array.from(batch.headings),
    scales: Float32Array.from(batch.scales),
  }));
}
