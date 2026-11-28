import { describe, expect, it } from 'vitest';
import { BuildingGeometryWriter } from '../src/world/building-geometry';
import { addConcatedralTower } from '../src/world/concatedral-tower';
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

const cathedral: ChunkFeature = {
  id: 'w385037723',
  featureType: 'building',
  zone: 'casco',
  buildingType: 'cathedral',
  visualFloors: 5,
  visualHeightMeters: 15,
  points: [
    [-8, -8],
    [8, -8],
    [8, 8],
    [-8, 8],
    [-8, -8],
  ],
};

function stoneTriangles(lod: number): number {
  const writer = new BuildingGeometryWriter(0, 0);
  addConcatedralTower(writer, [cathedral], terrain, bounds, lod);
  return writer
    .build()
    .filter((surface) => surface.material === 'monument_stone')
    .reduce((total, surface) => total + surface.indices.length / 3, 0);
}

describe('Concatedral tower LOD', () => {
  it('reduces stone triangles at LOD2 without dropping the tower', () => {
    expect(stoneTriangles(0)).toBe(42);
    expect(stoneTriangles(2)).toBe(10);
  });
});
