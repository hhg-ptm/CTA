import { describe, expect, it } from 'vitest';
import { BuildingGeometryWriter } from '../src/world/building-geometry';
import { addBujacoTower } from '../src/world/bujaco-tower';
import { buildTerrainChunk } from '../src/world/mesh-builder';
import type { ChunkFeature, RawTerrainChunk } from '../src/world/types';

const bounds = { minX: -20, minZ: -20, maxX: 20, maxZ: 20 };
const terrain = buildTerrainChunk({
  id: '0_0',
  bounds,
  terrain: {
    samples: 5,
    stepMeters: 8,
    quantizationMeters: 0.25,
    heights: Array.from({ length: 25 }, () => 1600),
  },
  features: [],
} satisfies RawTerrainChunk);

const bujaco: ChunkFeature = {
  id: 'n13723182454',
  featureType: 'poi',
  zone: 'casco',
  buildingType: 'monument',
  visualHeightMeters: 24,
  position: [-8, -15],
};

const nearbyBuilding: ChunkFeature = {
  id: 'w12345',
  featureType: 'building',
  zone: 'casco',
  points: [
    [-5, -15],
    [-1, -15],
    [-1, -11],
    [-5, -11],
    [-5, -15],
  ],
};

function stoneTriangles(lod: number): number {
  const writer = new BuildingGeometryWriter(0, 0);
  addBujacoTower(writer, [bujaco, nearbyBuilding], terrain, bounds, lod);
  return writer
    .build()
    .filter((surface) => surface.material === 'monument_stone')
    .reduce((total, surface) => total + surface.indices.length / 3, 0);
}

describe('Bujaco tower LOD', () => {
  it('reduces stone triangles at LOD levels', () => {
    // LOD0: detailed with merlons
    const lod0 = stoneTriangles(0);
    const lod1 = stoneTriangles(1);
    const lod2 = stoneTriangles(2);
    // LOD0 should have more detail than LOD1
    expect(lod0).toBeGreaterThan(lod1);
    // LOD1 should have more detail than LOD2
    expect(lod1).toBeGreaterThan(lod2);
    // All should have some geometry
    expect(lod0).toBeGreaterThan(10);
    expect(lod1).toBeGreaterThan(10);
    expect(lod2).toBeGreaterThan(10);
  });

  it('preserves tower at LOD2 with minimum geometry', () => {
    const lod0 = stoneTriangles(0);
    const lod2 = stoneTriangles(2);
    // LOD2 should have at least the base and cap
    expect(lod2).toBeGreaterThan(10);
    // LOD2 should be significantly simpler than LOD0
    expect(lod2).toBeLessThan(lod0);
  });
});
