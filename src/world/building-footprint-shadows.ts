import * as THREE from 'three';
import { sampleHeight } from './road-geometry';
import type { BuiltTerrainChunk } from './types';

// A single soft band per chunk grounds buildings without new lights or shadow
// maps. Its outline is derived only from the real footprints already present in
// BuiltBuildingChunk; the gradient texture is shared by every chunk.

type Footprint = readonly (readonly [number, number])[];
type Outward = readonly [number, number];

const BAND_WIDTH_METERS = 0.85;
const SURFACE_LIFT_METERS = 0.02;

let gradientTexture: THREE.DataTexture | undefined;
let bandMaterial: THREE.MeshBasicMaterial | undefined;

function shadowGradient(): THREE.DataTexture {
  if (gradientTexture) return gradientTexture;
  const width = 64;
  const data = new Uint8Array(width * 4);
  for (let x = 0; x < width; x += 1) {
    const t = x / (width - 1);
    const alpha = Math.round(255 * (1 - t) ** 1.8);
    const offset = x * 4;
    // alphaMap samples the green channel; RGB is filled to keep the RGBA upload valid.
    data[offset] = 255;
    data[offset + 1] = alpha;
    data[offset + 2] = 255;
    data[offset + 3] = 255;
  }
  gradientTexture = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat);
  gradientTexture.colorSpace = THREE.NoColorSpace;
  gradientTexture.magFilter = THREE.LinearFilter;
  gradientTexture.minFilter = THREE.LinearFilter;
  gradientTexture.generateMipmaps = false;
  gradientTexture.needsUpdate = true;
  return gradientTexture;
}

function footprintShadowMaterial(): THREE.MeshBasicMaterial {
  if (bandMaterial) return bandMaterial;
  bandMaterial = new THREE.MeshBasicMaterial({
    color: 0x090b09,
    alphaMap: shadowGradient(),
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    toneMapped: false,
  });
  return bandMaterial;
}

function signedArea(points: Footprint): number {
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (!a || !b) continue;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area * 0.5;
}

function edgeOutward(
  a: readonly [number, number],
  b: readonly [number, number],
  ccw: boolean,
): Outward {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  if (length < 0.01) return [0, 0];
  return ccw ? [dz / length, -dx / length] : [-dz / length, dx / length];
}

/** Each vertex uses the averaged adjacent edges so corners have no gaps. */
function vertexOutward(normals: readonly Outward[], index: number): Outward {
  const current = normals[index] ?? [0, 0];
  const previous = normals[(index - 1 + normals.length) % normals.length] ?? current;
  const x = previous[0] + current[0];
  const z = previous[1] + current[1];
  const length = Math.hypot(x, z);
  if (length < 0.01) return current;
  const nx = x / length;
  const nz = z / length;
  const alignment = Math.max(0.35, nx * current[0] + nz * current[1]);
  const miter = Math.min(BAND_WIDTH_METERS * 2, BAND_WIDTH_METERS / alignment);
  return [nx * miter, nz * miter];
}

export function createFootprintShadowMesh(
  footprints: readonly Footprint[],
  terrain: BuiltTerrainChunk | undefined,
  centerX: number,
  centerZ: number,
): THREE.Mesh | undefined {
  if (!terrain) return undefined;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (const points of footprints) {
    if (points.length < 3) continue;
    const area = signedArea(points);
    if (Math.abs(area) < 0.5) continue;
    const ccw = area > 0;
    const normals: Outward[] = [];
    for (let i = 0; i < points.length; i += 1) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      if (!a || !b) continue;
      normals.push(edgeOutward(a, b, ccw));
    }
    const offsets = normals.map((_, index) => vertexOutward(normals, index));
    const base = positions.length / 3;
    for (let i = 0; i < points.length; i += 1) {
      const point = points[i];
      const offset = offsets[i];
      if (!point || !offset) continue;
      const outerX = point[0] + offset[0];
      const outerZ = point[1] + offset[1];
      const innerY = sampleHeight(terrain, point[0], point[1]) + SURFACE_LIFT_METERS;
      const outerY = sampleHeight(terrain, outerX, outerZ) + SURFACE_LIFT_METERS;
      positions.push(point[0] - centerX, innerY, point[1] - centerZ);
      positions.push(outerX - centerX, outerY, outerZ - centerZ);
      uvs.push(0, 0.5, 1, 0.5);
    }
    for (let i = 0; i < points.length; i += 1) {
      const a = base + i * 2;
      const b = base + ((i + 1) % points.length) * 2;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  if (positions.length === 0) return undefined;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, footprintShadowMaterial());
  mesh.name = 'building-footprint-shadows';
  mesh.position.set(centerX, 0, centerZ);
  mesh.renderOrder = 1;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.noShadowCast = true;
  return mesh;
}
