import { BuildingGeometryWriter, type BuildingColor, type BuildingUv } from './building-geometry';
import { sampleHeight, type RoadPoint, type RoadPoint3 } from './road-geometry';
import type { BuiltTerrainChunk, ChunkFeature, ProjectedBounds } from './types';

const STONE: BuildingColor = [0.92, 0.86, 0.73];
const UV: readonly [BuildingUv, BuildingUv, BuildingUv, BuildingUv] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

interface Axis {
  readonly x: number;
  readonly z: number;
}

function pointInBounds(point: RoadPoint, bounds: ProjectedBounds): boolean {
  return (
    point[0] >= bounds.minX &&
    point[0] < bounds.maxX &&
    point[1] >= bounds.minZ &&
    point[1] < bounds.maxZ
  );
}

function worldPoint(
  center: RoadPoint,
  axis: Axis,
  normal: Axis,
  along: number,
  across: number,
  y: number,
): RoadPoint3 {
  return [
    center[0] + axis.x * along + normal.x * across,
    y,
    center[1] + axis.z * along + normal.z * across,
  ];
}

function addStoneFace(
  writer: BuildingGeometryWriter,
  v0: RoadPoint3,
  v1: RoadPoint3,
  v2: RoadPoint3,
  v3: RoadPoint3,
  color: BuildingColor,
): void {
  writer.addQuad('monument_stone', [v0, v1, v2, v3], color, UV);
}

/** Add a single tower body segment; dimensions are visual estimates pending photo review. */
function addTowerBody(
  writer: BuildingGeometryWriter,
  center: RoadPoint,
  axis: Axis,
  normal: Axis,
  baseY: number,
  width: number,
  depth: number,
  height: number,
): void {
  const hw = width / 2;
  const hd = depth / 2;
  const p0 = worldPoint(center, axis, normal, -hw, -hd, baseY);
  const p1 = worldPoint(center, axis, normal, hw, -hd, baseY);
  const p2 = worldPoint(center, axis, normal, hw, hd, baseY);
  const p3 = worldPoint(center, axis, normal, -hw, hd, baseY);
  const t0 = [p0[0], p0[1] + height, p0[2]] as RoadPoint3;
  const t1 = [p1[0], p1[1] + height, p1[2]] as RoadPoint3;
  const t2 = [p2[0], p2[1] + height, p2[2]] as RoadPoint3;
  const t3 = [p3[0], p3[1] + height, p3[2]] as RoadPoint3;

  // Bottom
  addStoneFace(writer, p0, p1, p2, p3, STONE);
  // Top
  addStoneFace(writer, t3, t2, t1, t0, STONE);
  // Front (along axis)
  addStoneFace(writer, p0, p1, t1, t0, STONE);
  // Side (across normal)
  addStoneFace(writer, p3, t3, t1, p2, STONE);
  // Back (against normal)
  addStoneFace(writer, p0, t0, t3, p3, STONE);
  // Other side
  addStoneFace(writer, p1, p2, t2, t1, STONE);
}

/** Add merlons along the top edge; count varies by LOD. */
function addMerlons(
  writer: BuildingGeometryWriter,
  center: RoadPoint,
  axis: Axis,
  normal: Axis,
  baseY: number,
  width: number,
  depth: number,
  height: number,
  lod: number,
): void {
  const hw = width / 2;
  const merlonCount = lod === 0 ? Math.max(1, Math.floor(width / 0.9)) : 1;
  const merlonWidth = lod === 0 ? 0.52 : width;
  const merlonDepth = lod === 0 ? 0.65 : depth;

  for (let i = 0; i < merlonCount; i++) {
    const along = (-hw + 0.5 + (i / Math.max(1, merlonCount - 1)) * width) * axis.x;
    const altz = (-hw + 0.5 + (i / Math.max(1, merlonCount - 1)) * width) * axis.z;
    const merlonCenter: RoadPoint = [center[0] + along, center[1] + altz];
    addTowerBody(
      writer,
      merlonCenter,
      axis,
      normal,
      baseY + height,
      merlonWidth,
      merlonDepth,
      0.65,
    );
  }
}

/** Add the Torre de las Cigüeñas; height 24m documented, footprint is point POI. */
export function addBujacoTower(
  writer: BuildingGeometryWriter,
  features: readonly ChunkFeature[],
  terrain: BuiltTerrainChunk,
  bounds: ProjectedBounds,
  lod?: number,
): void {
  // OSM node n13723182454 is the named point; use the closest edge direction
  const tower = features.find(
    (feature) => feature.featureType === 'poi' && feature.id === 'n13723182454' && feature.position,
  );
  if (!tower?.position) return;

  const center: RoadPoint = [tower.position[0], tower.position[1]];
  if (!pointInBounds(center, bounds)) return;

  const ground = sampleHeight(terrain, center[0], center[1]);
  const towerHeight = 24; // Documented from museum references
  const baseWidth = 6;
  const baseDepth = 6;
  const upperWidth = 6.8;
  const upperDepth = 6.8;
  const upperHeight = 4.2;

  // Find orientation from nearby building edge or use default
  let axis: Axis = { x: 1, z: 0 };
  const nearbyBuilding = features.find(
    (f) =>
      f.featureType === 'building' &&
      f.points &&
      f.points.length > 2 &&
      !f.name?.toLowerCase().includes('catedral') &&
      !f.name?.toLowerCase().includes('iglesia'),
  );
  if (nearbyBuilding?.points?.[0] && nearbyBuilding?.points?.[1]) {
    const p0 = nearbyBuilding.points[0];
    const p1 = nearbyBuilding.points[1];
    const dx = p1[0] - p0[0];
    const dz = p1[1] - p0[1];
    const len = Math.hypot(dx, dz);
    if (len > 0) {
      axis = { x: dx / len, z: dz / len };
    }
  }
  const normal: Axis = { x: -axis.z, z: axis.x };

  // LOD2: simple octagonal base with cap
  if (lod === 2) {
    addTowerBody(writer, center, axis, normal, ground, baseWidth, baseDepth, towerHeight);
    // Cap
    const cap = [
      worldPoint(center, axis, normal, -2.4, -2.4, ground + towerHeight),
      worldPoint(center, axis, normal, 2.4, -2.4, ground + towerHeight),
      worldPoint(center, axis, normal, 2.4, 2.4, ground + towerHeight),
      worldPoint(center, axis, normal, -2.4, 2.4, ground + towerHeight),
    ] as const;
    addStoneFace(writer, cap[3], cap[2], cap[1], cap[0], STONE);
    return;
  }

  // LOD0/1: detailed tower with merlons
  // Main base body
  addTowerBody(
    writer,
    center,
    axis,
    normal,
    ground,
    baseWidth,
    baseDepth,
    towerHeight - upperHeight,
  );
  // Upper body
  addTowerBody(
    writer,
    center,
    axis,
    normal,
    ground + towerHeight - upperHeight,
    upperWidth,
    upperDepth,
    upperHeight,
  );
  // Merlons on top
  addMerlons(
    writer,
    center,
    axis,
    normal,
    ground,
    baseWidth,
    baseDepth,
    towerHeight - upperHeight,
    lod ?? 0,
  );
}
