import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

interface GlbJson {
  readonly meshes: readonly {
    readonly primitives: readonly {
      readonly indices?: number;
      readonly attributes: { readonly POSITION: number };
    }[];
  }[];
  readonly accessors: readonly { readonly count: number }[];
}

const MODELS = resolve(process.cwd(), 'public/models');
const TRIANGLE_LIMITS = [15000, 6000, 500] as const;

function triangleCount(filePath: string): number {
  const buffer = readFileSync(filePath);
  expect(buffer.toString('ascii', 0, 4), filePath).toBe('glTF');
  expect(buffer.readUInt32LE(4), filePath).toBe(2);
  const jsonLength = buffer.readUInt32LE(12);
  const parsed: unknown = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'));
  const gltf = parsed as GlbJson;
  let triangles = 0;
  for (const mesh of gltf.meshes) {
    for (const primitive of mesh.primitives) {
      const accessor = primitive.indices ?? primitive.attributes.POSITION;
      triangles += (gltf.accessors[accessor]?.count ?? 0) / 3;
    }
  }
  return triangles;
}

function lodBases(directory: string): readonly string[] {
  return readdirSync(join(MODELS, directory))
    .filter((fileName) => fileName.endsWith('-lod0.glb'))
    .map((fileName) => join(MODELS, directory, fileName.slice(0, -'-lod0.glb'.length)));
}

describe('shipped GLB LOD budget', () => {
  it('reduces triangles at every level for all building and city-kit groups', () => {
    const bases = [...lodBases('buildings'), ...lodBases('citykit')];
    expect(bases.length).toBeGreaterThan(40);
    for (const base of bases) {
      let previous = Infinity;
      for (let lod = 0; lod < 3; lod += 1) {
        const filePath = `${base}-lod${lod}.glb`;
        if (!existsSync(filePath)) break;
        const triangles = triangleCount(filePath);
        expect(triangles, filePath).toBeLessThan(TRIANGLE_LIMITS[lod] ?? TRIANGLE_LIMITS[2]);
        expect(triangles, filePath).toBeLessThan(previous);
        previous = triangles;
      }
    }
  });
});
