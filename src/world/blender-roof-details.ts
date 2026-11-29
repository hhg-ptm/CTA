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
