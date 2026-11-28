import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

interface GlbNode {
  readonly name?: string;
  readonly translation?: readonly number[];
}

interface GlbJson {
  readonly nodes: readonly GlbNode[];
  readonly meshes: readonly {
    readonly primitives: readonly { readonly attributes: { readonly POSITION: number } }[];
  }[];
  readonly accessors: readonly {
    readonly min?: readonly number[];
    readonly max?: readonly number[];
    readonly count: number;
  }[];
}

interface VehicleGlb {
  readonly nodes: readonly GlbNode[];
  readonly min: readonly number[];
  readonly max: readonly number[];
  readonly vertexCount: number;
}

function readVehicleGlb(fileName: string): VehicleGlb {
  const buffer = readFileSync(resolve(process.cwd(), 'public/models/vehicles', fileName));
  expect(buffer.toString('ascii', 0, 4)).toBe('glTF');
  expect(buffer.readUInt32LE(4)).toBe(2);
  expect(buffer.readUInt32LE(8)).toBe(buffer.length);
  expect(buffer.toString('ascii', 16, 20)).toBe('JSON');
  const jsonLength = buffer.readUInt32LE(12);
  const parsed: unknown = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'));
  const gltf = parsed as GlbJson;
  const position = gltf.meshes[0]?.primitives[0]?.attributes.POSITION;
  expect(position).toBeTypeOf('number');
  const accessor = position === undefined ? undefined : gltf.accessors[position];
  expect(accessor?.min).toBeDefined();
  expect(accessor?.max).toBeDefined();
  if (!accessor?.min || !accessor?.max) throw new Error(`${fileName}: missing POSITION bounds`);
  return { nodes: gltf.nodes, min: accessor.min, max: accessor.max, vertexCount: accessor.count };
}

function span(min: readonly number[], max: readonly number[], axis: number): number {
  return (max[axis] ?? 0) - (min[axis] ?? 0);
}

const SHIPPED_CARS = ['caceres-gt.glb', 'caceres-gt-traffic.glb', 'caceres-gt-police.glb'] as const;
const WHEEL_PIVOTS = [
  'WheelFrontLeft',
  'WheelFrontRight',
  'WheelRearLeft',
  'WheelRearRight',
] as const;

describe('shipped vehicle GLBs', () => {
  it('keep car-scale bodies and a small vertex budget', () => {
    for (const fileName of SHIPPED_CARS) {
      const glb = readVehicleGlb(fileName);
      expect(span(glb.min, glb.max, 0)).toBeGreaterThan(2);
      expect(span(glb.min, glb.max, 0)).toBeLessThan(3);
      expect(span(glb.min, glb.max, 2)).toBeGreaterThan(4);
      expect(span(glb.min, glb.max, 2)).toBeLessThan(5);
      expect(glb.vertexCount).toBeLessThan(3000);
    }
  });

  it('place player wheel pivots inside the body footprint', () => {
    const glb = readVehicleGlb('caceres-gt.glb');
    for (const name of WHEEL_PIVOTS) {
      const node = glb.nodes.find((item) => item.name === name);
      expect(node, name).toBeDefined();
      const translation = node?.translation;
      expect(translation?.length).toBe(3);
      if (!translation) throw new Error(`${name}: missing translation`);
      const [x, , z] = translation;
      expect(Math.abs(x ?? 0)).toBeLessThan(span(glb.min, glb.max, 0) / 2 + 0.2);
      expect(Math.abs(z ?? 0)).toBeLessThan(span(glb.min, glb.max, 2) / 2 + 0.2);
    }
  });
});
