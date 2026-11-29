import { describe, expect, it } from 'vitest';
import { buildBlenderRoofDetails } from '../src/world/blender-roof-details';
import { BLENDER_MODEL_SPECS } from '../src/world/blender-geo-adapter';
import type { BlenderBuildingPlacement, BlenderModelKey } from '../src/world/types';

function placement(id: string, modelKey: BlenderModelKey): BlenderBuildingPlacement {
  return {
    buildingId: id,
    modelKey,
    x: 10,
    y: 100,
    z: -5,
    heading: Math.PI / 4,
    scaleX: 1,
    scaleY: 1,
    scaleZ: 1,
  };
}

describe('buildBlenderRoofDetails', () => {
  it('places chimneys and dormers on pitched roofs at the GLB roof height', () => {
    const result = buildBlenderRoofDetails([placement('casco-1', '01_casco_house')]);
    const chimney = result.detailBatches.find((batch) => batch.kind === 'chimney');
    const dormer = result.detailBatches.find((batch) => batch.kind === 'dormer_roof');
    const roofY = 100 + BLENDER_MODEL_SPECS['01_casco_house'].nominalHeightMeters;
    expect(chimney?.positions[1]).toBeCloseTo(roofY, 4);
    expect(dormer?.positions[1]).toBeCloseTo(roofY - 0.35, 4);
    expect(dormer?.maxLod).toBe(1);
    expect(result.roofAnchors.length).toBeGreaterThanOrEqual(2);
  });

  it('places equipment on flat modern roofs', () => {
    const result = buildBlenderRoofDetails([placement('modern-1', '02_modern_residential')]);
    const kinds = result.detailBatches.map((batch) => batch.kind);
    expect(kinds).toContain('rooftop_hvac');
    expect(kinds).toContain('rooftop_solar');
    for (const batch of result.detailBatches) {
      expect(Number.isFinite(batch.positions[0])).toBe(true);
      expect(Number.isFinite(batch.headings[0])).toBe(true);
    }
  });

  it('respects the instance cap for dense chunks', () => {
    const placements = Array.from({ length: 500 }, (_, i) =>
      placement(`casco-${i}`, '01_casco_house'),
    );
    const result = buildBlenderRoofDetails(placements, 0.5);
    const chimney = result.detailBatches.find((batch) => batch.kind === 'chimney');
    expect(chimney?.headings.length).toBeLessThanOrEqual(90);
    expect(result.roofAnchors.length).toBeLessThanOrEqual(500);
  });
});
