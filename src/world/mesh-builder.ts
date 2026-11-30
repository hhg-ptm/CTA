import { GROUND_COLORS, classifyGround, type GroundMaterial } from './materials';
import type { BuiltTerrainChunk, ChunkFeature, RawTerrainChunk, TerrainLodData } from './types';

const LOD_STEPS = [1, 2, 4] as const;
const SKIRT_DEPTH_METERS = 4;

function pointInsidePolygon(x: number, z: number, points: ChunkFeature['points']): boolean {
  if (!points || points.length < 3) return false;
  let inside = false;
  for (
    let index = 0, previous = points.length - 1;
    index < points.length;
    previous = index, index += 1
  ) {
    const current = points[index];
    const prior = points[previous];
    if (!current || !prior) continue;
    const crosses =
      current[1] > z !== prior[1] > z &&
      x <
        ((prior[0] - current[0]) * (z - current[1])) / (prior[1] - current[1] || Number.EPSILON) +
          current[0];
    if (crosses) inside = !inside;
  }
  return inside;
}

function materialAt(x: number, z: number, surfaces: readonly ChunkFeature[]): GroundMaterial {
  for (const surface of surfaces) {
    if (pointInsidePolygon(x, z, surface.points))
      return classifyGround(surface.kind, surface.value, surface.surface);
  }
  return 'grass';
}

function perimeter(size: number): number[] {
  const result: number[] = [];
  for (let column = 0; column < size; column += 1) result.push(column);
  for (let row = 1; row < size; row += 1) result.push(row * size + size - 1);
  for (let column = size - 2; column >= 0; column -= 1) result.push((size - 1) * size + column);
  for (let row = size - 2; row > 0; row -= 1) result.push(row * size);
  return result;
}

function buildLod(
  chunk: RawTerrainChunk,
  heights: Float32Array,
  surfaces: readonly ChunkFeature[],
  level: number,
  sampleStep: number,
): TerrainLodData {
  const size = (chunk.terrain.samples - 1) / sampleStep + 1;
  if (!Number.isInteger(size) || size < 2)
    throw new Error(`Terrain sample count is incompatible with LOD ${level}.`);
  const vertexCount = size * size;
  const edge = perimeter(size);
  // Skirts duplicate their top ring so outward-facing normals never leak into
  // the ground surface that shares the same perimeter coordinates.
  const skirtVertices = edge.length * 2;
  const positions = new Float32Array((vertexCount + skirtVertices) * 3);
  const normals = new Float32Array((vertexCount + skirtVertices) * 3);
  const colors = new Float32Array((vertexCount + skirtVertices) * 3);
  const indices = new Uint32Array((size - 1) * (size - 1) * 6 + edge.length * 6);
  const spacing = chunk.terrain.stepMeters * sampleStep;

  for (let row = 0; row < size; row += 1) {
    const sourceRow = row * sampleStep;
    const z = chunk.bounds.minZ + sourceRow * chunk.terrain.stepMeters;
    for (let column = 0; column < size; column += 1) {
      const sourceColumn = column * sampleStep;
      const x = chunk.bounds.minX + sourceColumn * chunk.terrain.stepMeters;
      const vertex = row * size + column;
      const height = heights[sourceRow * chunk.terrain.samples + sourceColumn] ?? 0;
      const left =
        heights[sourceRow * chunk.terrain.samples + Math.max(0, sourceColumn - sampleStep)] ??
        height;
      const right =
        heights[
          sourceRow * chunk.terrain.samples +
            Math.min(chunk.terrain.samples - 1, sourceColumn + sampleStep)
        ] ?? height;
      const down =
        heights[Math.max(0, sourceRow - sampleStep) * chunk.terrain.samples + sourceColumn] ??
        height;
      const up =
        heights[
          Math.min(chunk.terrain.samples - 1, sourceRow + sampleStep) * chunk.terrain.samples +
            sourceColumn
        ] ?? height;
      const dx =
        (right - left) /
        (spacing * (sourceColumn === 0 || sourceColumn === chunk.terrain.samples - 1 ? 1 : 2));
      const dz =
        (up - down) /
        (spacing * (sourceRow === 0 || sourceRow === chunk.terrain.samples - 1 ? 1 : 2));
      const normalLength = Math.hypot(dx, dz, 1);
      positions.set(
        [
          x - (chunk.bounds.minX + chunk.bounds.maxX) / 2,
          height,
          z - (chunk.bounds.minZ + chunk.bounds.maxZ) / 2,
        ],
        vertex * 3,
      );
      normals.set(
        [dx === 0 ? 0 : -dx / normalLength, 1 / normalLength, dz === 0 ? 0 : -dz / normalLength],
        vertex * 3,
      );
      const baseColor = GROUND_COLORS[materialAt(x, z, surfaces)];
      const variation =
        ((Math.sin(x * 0.37 + z * 0.71) + Math.cos(x * 0.13 - z * 0.41)) * 0.5 + 0.5) * 0.02 - 0.01;
      colors.set(
        [
          Math.min(1, Math.max(0, baseColor[0] + variation)),
          Math.min(1, Math.max(0, baseColor[1] + variation * 0.7)),
          Math.min(1, Math.max(0, baseColor[2] + variation * 0.4)),
        ],
        vertex * 3,
      );
    }
  }

  let indexOffset = 0;
  for (let row = 0; row < size - 1; row += 1) {
    for (let column = 0; column < size - 1; column += 1) {
      const southWest = row * size + column;
      const southEast = southWest + 1;
      const northWest = southWest + size;
      const northEast = northWest + 1;

      // Keep the NW-SE diagonal on every cell. sampleHeight(), roads, buildings
      // and Rapier's heightfield all use it; flipping per cell made four
      // different surfaces meet at the same world position and look jagged.
      indices.set([southWest, northWest, southEast, southEast, northWest, northEast], indexOffset);
      indexOffset += 6;
    }
  }

  const skirtBase = vertexCount;
  for (let edgeIndex = 0; edgeIndex < edge.length; edgeIndex += 1) {
    const source = edge[edgeIndex] ?? 0;
    const next = edge[(edgeIndex + 1) % edge.length] ?? source;
    const topSkirt = skirtBase + edgeIndex * 2;
    const bottomSkirt = topSkirt + 1;
    const sourceOffset = source * 3;
    const topOffset = topSkirt * 3;
    const bottomOffset = bottomSkirt * 3;
    const x = positions[sourceOffset] ?? 0;
    const y = positions[sourceOffset + 1] ?? 0;
    const z = positions[sourceOffset + 2] ?? 0;
    const nextX = positions[next * 3] ?? 0;
    const nextZ = positions[next * 3 + 2] ?? 0;
    positions.set([x, y, z], topOffset);
    positions.set([x, y - SKIRT_DEPTH_METERS, z], bottomOffset);
    // The perimeter is clockwise seen from above, so (dz, 0, -dx) faces outward.
    // Sharing the ground normal or vertex made seams light up like raised ridges.
    const edgeLength = Math.hypot(nextX - x, nextZ - z) || 1;
    const outwardX = (nextZ - z) / edgeLength;
    const outwardZ = -(nextX - x) / edgeLength;
    normals.set([outwardX, 0, outwardZ], topOffset);
    normals.set([outwardX, 0, outwardZ], bottomOffset);
    colors.set(colors.subarray(sourceOffset, sourceOffset + 3), topOffset);
    colors.set(colors.subarray(sourceOffset, sourceOffset + 3), bottomOffset);
    const nextTopSkirt = skirtBase + ((edgeIndex + 1) % edge.length) * 2;
    const nextBottomSkirt = nextTopSkirt + 1;
    indices.set(
      [topSkirt, nextTopSkirt, bottomSkirt, nextTopSkirt, nextBottomSkirt, bottomSkirt],
      indexOffset,
    );
    indexOffset += 6;
  }
  return { level, size, stepMeters: spacing, positions, normals, colors, indices };
}

export function buildTerrainChunk(raw: RawTerrainChunk): BuiltTerrainChunk {
  const expectedHeights = raw.terrain.samples ** 2;
  if (raw.terrain.heights.length !== expectedHeights || raw.terrain.heights.includes(-32768)) {
    throw new Error(`Chunk ${raw.id} has incomplete elevation data.`);
  }
  const heights = Float32Array.from(
    raw.terrain.heights,
    (height) => height * raw.terrain.quantizationMeters,
  );
  const surfaces = raw.features.filter((feature) => feature.featureType === 'surface');
  const levels = LOD_STEPS.map((step, index) => buildLod(raw, heights, surfaces, index, step));
  let minimumHeight = Infinity;
  let maximumHeight = -Infinity;
  for (const height of heights) {
    minimumHeight = Math.min(minimumHeight, height);
    maximumHeight = Math.max(maximumHeight, height);
  }
  return {
    id: raw.id,
    bounds: raw.bounds,
    samples: raw.terrain.samples,
    stepMeters: raw.terrain.stepMeters,
    heights,
    minimumHeight,
    maximumHeight,
    levels,
  };
}
