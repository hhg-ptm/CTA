import { describe, expect, it } from 'vitest';
import { addCiguenasTower } from '../src/world/ciguenas-tower';
import { BuildingGeometryWriter } from '../src/world/building-geometry';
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

const features: ChunkFeature[] = [
  { featureType: 'poi', id: 'n13723182454', position: [0, 0] },
  { featureType: 'poi', id: 'r5728956' },
];

function stoneTriangles(lod: number): number {
  const writer = new BuildingGeometryWriter(0, 0);
  addCiguenasTower(writer, features, terrain, bounds, lod);
  return writer
    .build()
    .filter((surface) => surface.material === 'monument_stone')
    .reduce((total, surface) => total + surface.indices.length / 3, 0);
}

describe('Ciguenas tower LOD', () => {
  it('drops corbels and merlons at LOD2 while keeping one tower', () => {
    expect(stoneTriangles(0)).toBe(300);
    expect(stoneTriangles(1)).toBe(260);
    expect(stoneTriangles(2)).toBe(10);
  });
});
