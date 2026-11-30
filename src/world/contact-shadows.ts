import * as THREE from 'three';
import type { BuiltRoadChunk } from './types';

// One radial alpha texture and one flat plane are shared by every contact
// shadow. They ground props and vehicles without adding real lights or assets.

type RoadPropKind = BuiltRoadChunk['props'][number]['kind'];

let texture: THREE.DataTexture | undefined;
let geometry: THREE.PlaneGeometry | undefined;
let material: THREE.MeshBasicMaterial | undefined;

function contactShadowTexture(): THREE.DataTexture {
  if (texture) return texture;
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = ((x + 0.5) / size) * 2 - 1;
      const dy = ((y + 0.5) / size) * 2 - 1;
      const radius = Math.hypot(dx, dy);
      const alpha = Math.max(0, 1 - radius) ** 1.8 * 255;
      const offset = (y * size + x) * 4;
      data[offset] = 0;
      data[offset + 1] = 0;
      data[offset + 2] = 0;
      data[offset + 3] = Math.round(alpha);
    }
  }
  texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.colorSpace = THREE.NoColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function contactShadowGeometry(): THREE.PlaneGeometry {
  if (geometry) return geometry;
  geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  // Chunk unload only disposes procedural geometry, never this shared plane.
  geometry.userData.sharedGeometry = true;
  return geometry;
}

export function contactShadowMaterial(): THREE.MeshBasicMaterial {
  if (material) return material;
  material = new THREE.MeshBasicMaterial({
    map: contactShadowTexture(),
    color: 0x0b0f0c,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  return material;
}

export function createContactShadowMesh(capacity: number, name: string): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(contactShadowGeometry(), contactShadowMaterial(), capacity);
  mesh.name = name;
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return mesh;
}

function shadowSize(kind: RoadPropKind): readonly [number, number] | undefined {
  if (kind.startsWith('tree')) return [1.8, 1.8];
  if (kind === 'bench') return [1.1, 0.6];
  if (kind === 'waste_basket') return [0.55, 0.55];
  return undefined;
}

/**
 * Builds the single per-chunk prop shadow mesh. Matrices are stored per LOD so
 * a distant chunk never shows a shadow for a bench or bin that is no longer drawn.
 */
export function createPropContactShadows(
  roads: BuiltRoadChunk | undefined,
  centerX: number,
  centerZ: number,
): THREE.InstancedMesh | undefined {
  if (!roads) return undefined;
  const near: number[] = [];
  const far: number[] = [];
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);

  for (const batch of roads.props) {
    const size = shadowSize(batch.kind);
    if (!size) continue;
    const isTree = batch.kind.startsWith('tree');
    const count = Math.min(batch.positions.length / 3, batch.headings.length);
    for (let index = 0; index < count; index += 1) {
      const offset = index * 3;
      const x = batch.positions[offset];
      const y = batch.positions[offset + 1];
      const z = batch.positions[offset + 2];
      if (x === undefined || y === undefined || z === undefined) continue;
      position.set(x, y + 0.02, z);
      rotation.setFromAxisAngle(up, batch.headings[index] ?? 0);
      scale.set(size[0], 1, size[1]);
      matrix.compose(position, rotation, scale);
      near.push(...matrix.elements);
      if (isTree) far.push(...matrix.elements);
    }
  }
  if (near.length === 0) return undefined;

  const mesh = createContactShadowMesh(
    Math.max(near.length, far.length) / 16,
    'prop-contact-shadows',
  );
  mesh.position.set(centerX, 0, centerZ);
  mesh.userData.contactShadow = true;
  // LOD2 draws no road props, so its shadow level must be empty.
  mesh.userData.lodMatrices = [
    Float32Array.from(near),
    Float32Array.from(far),
    new Float32Array(0),
  ];
  applyPropContactShadowLod(mesh, 0);
  return mesh;
}

export function applyPropContactShadowLod(mesh: THREE.InstancedMesh, lod: number): void {
  const raw: unknown = mesh.userData.lodMatrices;
  if (!(raw instanceof Array)) return;
  const levels = raw as Float32Array[];
  const data = levels[Math.min(Math.max(lod, 0), levels.length - 1)];
  if (!data) return;
  mesh.count = data.length / 16;
  mesh.visible = mesh.count > 0;
  if (mesh.count === 0) return;
  const target = mesh.instanceMatrix.array as Float32Array;
  target.set(data.subarray(0, mesh.count * 16));
  mesh.instanceMatrix.needsUpdate = true;
}
