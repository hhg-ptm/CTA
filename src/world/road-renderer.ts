import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRoadMaterials, createRoadPropMaterial } from './road-materials';
import type { BuiltRoadChunk, RoadSurfaceGeometry } from './types';

type RoadPropKind = BuiltRoadChunk['props'][number]['kind'];
type TreeSpecies =
  'tree' | 'tree_deciduous' | 'tree_oak' | 'tree_pine' | 'tree_palm' | 'tree_cypress';

interface TreeAssets {
  readonly trunk: THREE.BufferGeometry;
  readonly foliage: THREE.BufferGeometry;
  readonly trunkMaterial: THREE.MeshStandardMaterial;
  readonly foliageMaterial: THREE.MeshStandardMaterial;
}

const TREE_SPECIES: readonly TreeSpecies[] = [
  'tree',
  'tree_deciduous',
  'tree_oak',
  'tree_pine',
  'tree_palm',
  'tree_cypress',
];

// Mediterranean leaf tones stay separate per species so the OSM classification
// remains readable from the street and from the aerial audit view.
const TREE_PALETTES: Record<
  TreeSpecies,
  {
    readonly bark: number;
    readonly leaf: number;
    readonly roughness: number;
    readonly twoSided?: boolean;
  }
> = {
  tree: { bark: 0x503726, leaf: 0x355c2c, roughness: 0.78 },
  tree_deciduous: { bark: 0x5a4230, leaf: 0x4f7a35, roughness: 0.74 },
  tree_oak: { bark: 0x4b3527, leaf: 0x2f5529, roughness: 0.8 },
  tree_pine: { bark: 0x4a3323, leaf: 0x2d4d38, roughness: 0.82 },
  tree_palm: { bark: 0x6b5336, leaf: 0x6a8a3a, roughness: 0.72, twoSided: true },
  tree_cypress: { bark: 0x493327, leaf: 0x27452d, roughness: 0.84 },
};

function sharedGeometry<T extends THREE.BufferGeometry>(geometry: T): T {
  // Chunk unload must not dispose geometry reused by neighbouring chunks.
  geometry.userData.sharedGeometry = true;
  return geometry;
}

function treeSpeciesFor(kind: RoadPropKind): TreeSpecies | undefined {
  for (const species of TREE_SPECIES) if (species === kind) return species;
  return undefined;
}

function roadGeometry(road: RoadSurfaceGeometry): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(road.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(road.normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(road.colors, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(road.uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(road.indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

function createStreetLampGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Octagonal base pedestal
  const base = new THREE.CylinderGeometry(0.18, 0.24, 0.6, 8);
  base.translate(0, 0.3, 0);
  parts.push(base);

  // Fluted central post
  const post = new THREE.CylinderGeometry(0.045, 0.08, 3.2, 8);
  post.translate(0, 2.1, 0);
  parts.push(post);

  // Capital collar
  const collar = new THREE.CylinderGeometry(0.12, 0.06, 0.15, 8);
  collar.translate(0, 3.75, 0);
  parts.push(collar);

  // Four-sided historic lantern cage
  const lantern = new THREE.CylinderGeometry(0.22, 0.14, 0.48, 4);
  lantern.rotateY(Math.PI / 4);
  lantern.translate(0, 4.05, 0);
  parts.push(lantern);

  // Peaked cap finial
  const cap = new THREE.ConeGeometry(0.26, 0.24, 4);
  cap.rotateY(Math.PI / 4);
  cap.translate(0, 4.4, 0);
  parts.push(cap);

  return mergeGeometries(parts, false) ?? new THREE.CylinderGeometry(0.045, 0.08, 4.3, 6);
}

function createBroadleafTrunk(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const main = new THREE.CylinderGeometry(0.12, 0.22, 2.0, 7);
  main.translate(0, 1.0, 0);
  parts.push(main);

  const branch1 = new THREE.CylinderGeometry(0.06, 0.1, 1.2, 5);
  branch1.rotateZ(0.35);
  branch1.translate(0.3, 2.2, 0);
  parts.push(branch1);

  const branch2 = new THREE.CylinderGeometry(0.06, 0.09, 1.1, 5);
  branch2.rotateZ(-0.32);
  branch2.translate(-0.28, 2.1, 0.1);
  parts.push(branch2);

  return mergeGeometries(parts, false) ?? new THREE.CylinderGeometry(0.08, 0.12, 1.6, 6);
}

function createUprightTrunk(height: number): THREE.BufferGeometry {
  const shaft = new THREE.CylinderGeometry(0.09, 0.16, height, 7);
  shaft.translate(0, height * 0.5, 0);
  const root = new THREE.CylinderGeometry(0.17, 0.24, 0.34, 7);
  root.translate(0, 0.17, 0);
  return mergeGeometries([shaft, root], false) ?? shaft;
}

function createTreeTrunkGeometry(kind: TreeSpecies): THREE.BufferGeometry {
  if (kind === 'tree_palm') return createUprightTrunk(4.2);
  if (kind === 'tree_cypress') return createUprightTrunk(2.7);
  if (kind === 'tree_pine') return createUprightTrunk(2.2);
  return createBroadleafTrunk();
}

function createBroadleafFoliage(compact: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const crownY = compact ? 3.0 : 3.2;
  const clusters: readonly [number, number, number, number][] = [
    [1.25, 0, crownY, 0],
    [0.95, 0.48, crownY - 0.4, 0.35],
    [0.92, -0.45, crownY - 0.45, -0.32],
    [0.85, -0.35, crownY - 0.3, 0.4],
    [0.8, 0.1, crownY + (compact ? 0.7 : 0.95), -0.1],
  ];
  for (const [radius, x, y, z] of clusters) {
    const volume = new THREE.DodecahedronGeometry(radius, 1);
    volume.translate(x, y, z);
    parts.push(volume);
  }
  return mergeGeometries(parts, false) ?? new THREE.DodecahedronGeometry(1.1, 1);
}

function createConiferFoliage(narrow: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const tiers = narrow ? 5 : 4;
  const base = narrow ? 2.0 : 1.8;
  const step = narrow ? 0.62 : 0.72;
  const height = narrow ? 1.15 : 1.05;
  const segments = narrow ? 7 : 9;
  for (let tier = 0; tier < tiers; tier += 1) {
    const radius = narrow ? 0.72 - tier * 0.09 : 1.35 - tier * 0.24;
    const cone = new THREE.ConeGeometry(Math.max(0.2, radius), height, segments);
    cone.translate(0, base + tier * step + height * 0.5, 0);
    parts.push(cone);
  }
  const tip = new THREE.ConeGeometry(narrow ? 0.24 : 0.42, narrow ? 0.8 : 0.75, segments);
  tip.translate(0, base + tiers * step + 0.1, 0);
  parts.push(tip);
  return mergeGeometries(parts, false) ?? new THREE.ConeGeometry(1.1, 3.2, segments);
}

function createPalmFoliage(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const crown = new THREE.IcosahedronGeometry(0.26, 1);
  crown.translate(0, 4.32, 0);
  parts.push(crown);
  const frondCount = 9;
  const frondLength = 2.25;
  for (let index = 0; index < frondCount; index += 1) {
    // The polyhedron crown is non-indexed, so fronds must match or mergeGeometries rejects them.
    const frond = new THREE.PlaneGeometry(frondLength, 0.34, 5, 1).toNonIndexed();
    const positions = frond.getAttribute('position');
    for (let vertex = 0; vertex < positions.count; vertex += 1) {
      const x = positions.getX(vertex);
      const t = (x + frondLength * 0.5) / frondLength;
      const side = Math.sign(positions.getY(vertex));
      // Radial leaf, tapering to a drooping tip instead of a flat green disc.
      positions.setX(vertex, x + frondLength * 0.5);
      positions.setY(vertex, side * 0.17 * (1 - t * 0.85) - 0.62 * t * t);
    }
    positions.needsUpdate = true;
    frond.computeVertexNormals();
    frond.rotateY((index / frondCount) * Math.PI * 2 + 0.18);
    frond.translate(0, 4.32, 0);
    parts.push(frond);
  }
  return mergeGeometries(parts, false) ?? new THREE.ConeGeometry(1.4, 1.2, 8);
}

function createTreeFoliageGeometry(kind: TreeSpecies): THREE.BufferGeometry {
  if (kind === 'tree_palm') return createPalmFoliage();
  if (kind === 'tree_pine') return createConiferFoliage(false);
  if (kind === 'tree_cypress') return createConiferFoliage(true);
  if (kind === 'tree_deciduous') return createBroadleafFoliage(false);
  return createBroadleafFoliage(true);
}

function propGeometry(kind: RoadPropKind): THREE.BufferGeometry {
  if (kind === 'street_lamp' || kind === 'street_lamp_modern') return createStreetLampGeometry();
  if (kind === 'traffic_signals') {
    const geometry = new THREE.BoxGeometry(0.22, 2.8, 0.2);
    geometry.translate(0, 1.4, 0);
    return geometry;
  }
  if (kind === 'bus_shelter') {
    const geometry = new THREE.BoxGeometry(2.8, 2.3, 1.2);
    geometry.translate(0, 1.15, 0);
    return geometry;
  }
  if (kind === 'bench' || kind === 'hedge' || kind === 'shrub' || kind === 'fountain') {
    const geometry =
      kind === 'fountain'
        ? new THREE.CylinderGeometry(1.2, 1.3, 0.6, 8)
        : new THREE.BoxGeometry(1.4, 0.6, 0.5);
    geometry.translate(0, 0.3, 0);
    return geometry;
  }
  if (kind === 'waste_basket') {
    const geometry = new THREE.CylinderGeometry(0.2, 0.2, 0.85, 6);
    geometry.translate(0, 0.42, 0);
    return geometry;
  }
  const shape = new THREE.Shape();
  shape.moveTo(-0.045, 0);
  shape.lineTo(0.045, 0);
  shape.lineTo(0.045, 1.7);
  if (kind === 'give_way') {
    shape.lineTo(0.27, 1.82);
    shape.lineTo(0, 2.26);
    shape.lineTo(-0.27, 1.82);
  } else {
    shape.lineTo(0.18, 1.84);
    shape.lineTo(0.18, 2.02);
    shape.lineTo(0.1, 2.1);
    shape.lineTo(-0.1, 2.1);
    shape.lineTo(-0.18, 2.02);
    shape.lineTo(-0.18, 1.84);
  }
  shape.lineTo(-0.045, 1.7);
  shape.closePath();
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.computeVertexNormals();
  return geometry;
}

export class RoadRenderer {
  private readonly roadMaterials = createRoadMaterials();
  private readonly propMaterials = new Map(
    [
      'traffic_signals',
      'stop',
      'give_way',
      'street_lamp',
      'street_lamp_modern',
      'tree',
      'shrub',
      'hedge',
      'bus_shelter',
      'bench',
      'waste_basket',
      'fountain',
    ].map((kind) => [kind, createRoadPropMaterial(kind)]),
  );
  private readonly materials = new Map([...this.roadMaterials, ...this.propMaterials]);
  private readonly treeCache = new Map<TreeSpecies, TreeAssets>();

  private treeAssetsFor(kind: TreeSpecies): TreeAssets {
    const cached = this.treeCache.get(kind);
    if (cached) return cached;
    const palette = TREE_PALETTES[kind];
    const assets: TreeAssets = {
      trunk: sharedGeometry(createTreeTrunkGeometry(kind)),
      foliage: sharedGeometry(createTreeFoliageGeometry(kind)),
      trunkMaterial: new THREE.MeshStandardMaterial({ color: palette.bark, roughness: 0.92 }),
      foliageMaterial: new THREE.MeshStandardMaterial({
        color: palette.leaf,
        roughness: palette.roughness,
        metalness: 0.03,
        side: palette.twoSided ? THREE.DoubleSide : THREE.FrontSide,
      }),
    };
    this.treeCache.set(kind, assets);
    return assets;
  }

  createMeshes(
    roads: BuiltRoadChunk | undefined,
    centerX: number,
    centerZ: number,
    includeProps = true,
  ): THREE.Mesh[] {
    if (!roads) return [];
    const meshes: THREE.Mesh[] = [];
    for (const surface of roads.surfaces) {
      if (surface.indices.length === 0) continue;
      const mesh = new THREE.Mesh(roadGeometry(surface), this.materials.get(surface.style));
      mesh.position.set(centerX, 0, centerZ);
      mesh.receiveShadow = true;
      meshes.push(mesh);
    }
    if (roads.markings.indices.length > 0) {
      const markings = new THREE.Mesh(roadGeometry(roads.markings), this.materials.get('marking'));
      markings.position.set(centerX, 0, centerZ);
      meshes.push(markings);
    }
    if (includeProps) {
      const matrix = new THREE.Matrix4();
      const rotation = new THREE.Quaternion();
      const scale = new THREE.Vector3(1, 1, 1);
      for (const batch of roads.props) {
        if (batch.positions.length < 3) continue;
        const species = treeSpeciesFor(batch.kind);
        if (species !== undefined) {
          const count = batch.positions.length / 3;
          const assets = this.treeAssetsFor(species);
          const trunkMesh = new THREE.InstancedMesh(assets.trunk, assets.trunkMaterial, count);
          const foliageMesh = new THREE.InstancedMesh(
            assets.foliage,
            assets.foliageMaterial,
            count,
          );
          for (let index = 0; index < count; index += 1) {
            const offset = index * 3;
            const x = batch.positions[offset] ?? 0;
            const y = batch.positions[offset + 1] ?? 0;
            const z = batch.positions[offset + 2] ?? 0;
            const s = 0.8 + ((index * 37) % 5) * 0.12;
            scale.set(s, s, s);
            rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), batch.headings[index] ?? 0);
            matrix.compose(new THREE.Vector3(x, y, z), rotation, scale);
            trunkMesh.setMatrixAt(index, matrix);
            foliageMesh.setMatrixAt(index, matrix);
          }
          trunkMesh.computeBoundingSphere();
          foliageMesh.computeBoundingSphere();
          trunkMesh.position.set(centerX, 0, centerZ);
          foliageMesh.position.set(centerX, 0, centerZ);
          trunkMesh.castShadow = true;
          foliageMesh.castShadow = true;
          meshes.push(trunkMesh, foliageMesh);
          continue;
        }
        const mesh = new THREE.InstancedMesh(
          propGeometry(batch.kind),
          this.materials.get(batch.kind),
          batch.positions.length / 3,
        );
        for (let index = 0; index < batch.positions.length / 3; index += 1) {
          const offset = index * 3;
          const height = 0;
          rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), batch.headings[index] ?? 0);
          matrix.compose(
            new THREE.Vector3(
              batch.positions[offset] ?? 0,
              (batch.positions[offset + 1] ?? 0) + height,
              batch.positions[offset + 2] ?? 0,
            ),
            rotation,
            scale,
          );
          mesh.setMatrixAt(index, matrix);
        }
        mesh.computeBoundingSphere();
        mesh.position.set(centerX, 0, centerZ);
        mesh.castShadow = true;
        meshes.push(mesh);
      }
    }
    return meshes;
  }

  async prepare(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    terrainMaterial: THREE.Material,
  ): Promise<void> {
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const warmup: THREE.Mesh[] = [new THREE.Mesh(geometry, terrainMaterial)];
    for (const material of this.roadMaterials.values())
      warmup.push(new THREE.Mesh(geometry, material));
    for (const material of this.propMaterials.values())
      warmup.push(new THREE.InstancedMesh(geometry, material, 1));
    for (const species of TREE_SPECIES) {
      const assets = this.treeAssetsFor(species);
      warmup.push(new THREE.Mesh(assets.trunk, assets.trunkMaterial));
      warmup.push(new THREE.Mesh(assets.foliage, assets.foliageMaterial));
    }
    for (const material of this.materials.values())
      if (material.map) renderer.initTexture(material.map);
    for (const mesh of warmup) scene.add(mesh);
    try {
      await renderer.compileAsync(scene, camera);
    } finally {
      for (const mesh of warmup) scene.remove(mesh);
      geometry.dispose();
    }
  }

  dispose(): void {
    for (const material of this.roadMaterials.values()) {
      material.map?.dispose();
      material.dispose();
    }
    for (const material of this.propMaterials.values()) material.dispose();
    for (const assets of this.treeCache.values()) {
      assets.trunk.dispose();
      assets.foliage.dispose();
      assets.trunkMaterial.dispose();
      assets.foliageMaterial.dispose();
    }
  }
}
