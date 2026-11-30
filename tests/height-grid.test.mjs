import { expect, it } from 'vitest';
import { sampleHeightGrid } from '../tools/normalize-data.mjs';

const elevation = {
  sample: (x, z) => 100 + x * 0.8 + z * 0.2 + Math.sin(x * 1.7) * 2,
};

const region = { gridSamples: 3, chunkMeters: 2 };

it('gives adjacent chunks identical smoothed heights on their shared border', () => {
  const west = sampleHeightGrid(elevation, { minX: 0, minZ: 0, maxX: 2, maxZ: 2 }, region);
  const east = sampleHeightGrid(elevation, { minX: 2, minZ: 0, maxX: 4, maxZ: 2 }, region);

  expect(west.missingTerrainSamples).toBe(0);
  for (let row = 0; row < region.gridSamples; row += 1) {
    expect(west.heights[row * 3 + 2]).toBe(east.heights[row * 3]);
  }
});
