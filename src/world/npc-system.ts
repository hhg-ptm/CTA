import * as THREE from 'three';
import type { Camera } from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { AgentColliderSink } from './agent-colliders';
import { createContactShadowMesh } from './contact-shadows';
import { headlightBeamTexture } from './light-projections';
import { RoadGraph } from './road-graph';
import type { AgentMode } from './road-graph';
import {
  createDetailedPedestrianGeometry,
  createDetailedVehicleGeometry,
  createPedestrianVariantMesh,
  createVehicleMesh,
  disposeAgentMesh,
  PEDESTRIAN_VARIANTS,
  replaceInstancedModel,
} from './npc-models';

export interface NpcWorld {
  groundHeightAt(x: number, z: number): number | undefined;
  collidesWithBuilding(x: number, z: number, radius?: number): boolean;
}

export interface NpcCounts {
  readonly pedestrians: number;
  readonly vehicles: number;
}

export interface ClaimedVehicle {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly color: number;
}

const MAX_ROUTE = 24;
const SPAWN_MIN_METERS = 45;
const DESPAWN_METERS = 330;
const INTERSECTION_YIELD_SECONDS = 1;
const LANE_OFFSET_METERS = 0.8;
const LANE_BLEND_RATE = 4;
// Distant agents keep their footprint and collider but advance less often.
const LOD_NEAR_METERS = 90;
const LOD_MID_METERS = 210;
const NEIGHBOR_CELL_METERS = 12;
// The baked walk clip lasts 0.958 s; nine phases avoid a repeated freeze-frame.
const PEDESTRIAN_POSE_TIMES = [0.02, 0.13, 0.24, 0.35, 0.46, 0.57, 0.68, 0.79, 0.9] as const;

type DetailedModel = {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material;
};

function collectMaterials(
  material: THREE.Material | THREE.Material[],
  into: Set<THREE.Material>,
): void {
  if (Array.isArray(material)) for (const item of material) into.add(item);
  else into.add(material);
}

/** One interface for the small set of per-silhouette pedestrian meshes. */
class PedestrianCrowd {
  readonly meshes: THREE.InstancedMesh[] = [];

  constructor(capacity: number) {
    for (let variant = 0; variant < PEDESTRIAN_VARIANTS.length; variant += 1)
      this.meshes.push(createPedestrianVariantMesh(capacity, variant));
  }

  mesh(variant: number): THREE.InstancedMesh {
    const mesh = this.meshes[variant] ?? this.meshes[0];
    if (!mesh) throw new Error('Pedestrian crowd has no meshes.');
    return mesh;
  }

  /** Assign one baked pose per silhouette; dispose each old resource once. */
  replaceModels(detailed: readonly DetailedModel[]): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    for (const mesh of this.meshes) geometries.add(mesh.geometry);
    for (const mesh of this.meshes) collectMaterials(mesh.material, materials);
    for (const [index, mesh] of this.meshes.entries()) {
      const model = detailed[index] ?? detailed[0];
      if (!model) throw new Error('Pedestrian crowd has no baked models.');
      mesh.geometry = model.geometry;
      mesh.material = model.material;
    }
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  }

  dispose(): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    for (const mesh of this.meshes) {
      geometries.add(mesh.geometry);
      collectMaterials(mesh.material, materials);
      mesh.dispose();
    }
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  }
}

/**
 * Ambient pedestrians and traffic driven by the OSM-derived road graph.
 * All agent state lives in typed arrays and instances are pooled, so the hot
 * loop performs no per-agent allocations; silhouettes add draw calls, not work.
 */
export class NpcSystem {
  readonly group = new THREE.Group();
  private readonly graph: RoadGraph;
  private readonly colliders: AgentColliderSink | undefined;
  private readonly colliderIds: Int32Array;
  private readonly crowd: PedestrianCrowd;
  private readonly vehicleMesh: THREE.InstancedMesh;
  private readonly vehicleBeamMesh: THREE.InstancedMesh;
  private readonly vehicleShadowMesh: THREE.InstancedMesh;
  private readonly pedestrianShadowMesh: THREE.InstancedMesh;
  private readonly pedestrianCapacity: number;
  private readonly vehicleCapacity: number;
  private readonly active: Uint8Array;
  private readonly kind: Uint8Array;
  private readonly x: Float32Array;
  private readonly y: Float32Array;
  private readonly z: Float32Array;
  private readonly heading: Float32Array;
  private readonly speed: Float32Array;
  private readonly accumulatedUpdateSeconds: Float32Array;
  private readonly scale: Float32Array;
  private readonly edge: Int32Array;
  private readonly progress: Float32Array;
  private readonly route: Int32Array;
  private readonly routeLength: Uint8Array;
  private readonly routeIndex: Uint8Array;
  private readonly stuckTime: Float32Array;
  private readonly checkedMid: Uint8Array;
  private readonly reroutes: Uint8Array;
  private readonly claimTime: Float32Array;
  private readonly intersectionOwner: Int32Array;
  private readonly claimedNode: Int32Array;
  private readonly laneOffsetX: Float32Array;
  private readonly laneOffsetZ: Float32Array;
  private readonly laneBlocked: Uint8Array;
  private readonly colorIndex: Uint8Array;
  private readonly pedestrianVariant: Uint8Array;
  private readonly pedestrianInstance: Uint32Array;
  private readonly variantFree: number[][] = [];
  private readonly variantHigh: number[] = [];
  private readonly pedestrianTints: THREE.Color[] = [];
  private readonly fleeTime: Float32Array;
  private readonly fleeX: Float32Array;
  private readonly fleeZ: Float32Array;
  private readonly freePedestrians: number[] = [];
  private readonly freeVehicles: number[] = [];
  private readonly vehicleColors: THREE.Color[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly cameraDirection = new THREE.Vector3();
  private readonly temporaryColor = new THREE.Color();
  private readonly agentCells = new Map<number, number[]>();
  private readonly cellPool: number[][] = [];
  // -1 until the first roll seeds the paint cycle; no extra state per vehicle.
  private vehiclePaintCursor = -1;
  private randomState = 0x9e3779b9;
  private elapsed = 0;
  private spawnCooldown = 0;
  private activePedestrians = 0;
  private activeVehicles = 0;
  private pedestrianShadowHigh = 0;
  private totalReroutes = 0;
  private totalDespawns = 0;
  private followingBrakes = 0;
  private roundaboutExits = 0;
  private updateFrame = 0;
  private night = false;
  private readonly lodPopulation: [number, number, number] = [0, 0, 0];

  constructor(graph: RoadGraph, counts: NpcCounts, colliders?: AgentColliderSink) {
    this.graph = graph;
    this.colliders = colliders;
    this.pedestrianCapacity = Math.max(1, counts.pedestrians);
    this.vehicleCapacity = Math.max(1, counts.vehicles);
    const capacity = this.pedestrianCapacity + this.vehicleCapacity;
    this.colliderIds = new Int32Array(capacity).fill(-1);
    this.crowd = new PedestrianCrowd(this.pedestrianCapacity);
    this.vehicleMesh = createVehicleMesh(this.vehicleCapacity);
    const beamGeometry = new THREE.PlaneGeometry(2.4, 9);
    beamGeometry.rotateX(Math.PI / 2);
    const beamMaterial = new THREE.MeshBasicMaterial({
      map: headlightBeamTexture(),
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.vehicleBeamMesh = new THREE.InstancedMesh(
      beamGeometry,
      beamMaterial,
      this.vehicleCapacity,
    );
    this.vehicleBeamMesh.name = 'traffic-headlights';
    this.vehicleBeamMesh.count = 0;
    this.vehicleBeamMesh.frustumCulled = false;
    this.vehicleBeamMesh.renderOrder = 2;
    this.vehicleBeamMesh.visible = false;
    this.vehicleBeamMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.vehicleShadowMesh = createContactShadowMesh(
      this.vehicleCapacity,
      'traffic-contact-shadows',
    );
    this.pedestrianShadowMesh = createContactShadowMesh(
      this.pedestrianCapacity,
      'pedestrian-contact-shadows',
    );
    // Keep the historical child order: crowd first, traffic second, then extras.
    this.group.add(
      this.crowd.mesh(0),
      this.vehicleMesh,
      this.vehicleBeamMesh,
      this.vehicleShadowMesh,
      this.pedestrianShadowMesh,
    );
    for (let variant = 1; variant < this.crowd.meshes.length; variant += 1)
      this.group.add(this.crowd.mesh(variant));
    this.active = new Uint8Array(capacity);
    this.kind = new Uint8Array(capacity);
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.z = new Float32Array(capacity);
    this.heading = new Float32Array(capacity);
    this.speed = new Float32Array(capacity);
    this.accumulatedUpdateSeconds = new Float32Array(capacity);
    this.scale = new Float32Array(capacity);
    this.edge = new Int32Array(capacity);
    this.progress = new Float32Array(capacity);
    this.route = new Int32Array(capacity * MAX_ROUTE);
    this.routeLength = new Uint8Array(capacity);
    this.routeIndex = new Uint8Array(capacity);
    this.stuckTime = new Float32Array(capacity);
    this.checkedMid = new Uint8Array(capacity);
    this.reroutes = new Uint8Array(capacity);
    this.claimTime = new Float32Array(graph.nodeCount);
    this.intersectionOwner = new Int32Array(graph.nodeCount);
    this.claimedNode = new Int32Array(capacity).fill(-1);
    this.laneOffsetX = new Float32Array(capacity);
    this.laneOffsetZ = new Float32Array(capacity);
    this.laneBlocked = new Uint8Array(capacity);
    this.colorIndex = new Uint8Array(capacity);
    this.pedestrianVariant = new Uint8Array(capacity);
    this.pedestrianInstance = new Uint32Array(capacity);
    this.fleeTime = new Float32Array(capacity);
    this.fleeX = new Float32Array(capacity);
    this.fleeZ = new Float32Array(capacity);
    for (let slot = this.pedestrianCapacity - 1; slot >= 0; slot -= 1)
      this.freePedestrians.push(slot);
    for (let slot = capacity - 1; slot >= this.pedestrianCapacity; slot -= 1)
      this.freeVehicles.push(slot);
    // Whole-instance tints stay near white so baked skin and cloth colours survive.
    const TINT_HEXES = [
      0xffffff, 0xf5eee6, 0xe9e2d8, 0xdad6d0, 0xe7eef6, 0xf3e5dc, 0xe9e6f2, 0xdfe8e2,
    ];
    for (const hex of TINT_HEXES) this.pedestrianTints.push(new THREE.Color(hex));
    // Each silhouette owns an instance range; pooling keeps the counts compact.
    for (let variant = 0; variant < PEDESTRIAN_VARIANTS.length; variant += 1) {
      const instances: number[] = [];
      for (let index = this.pedestrianCapacity - 1; index >= 0; index -= 1) instances.push(index);
      this.variantFree.push(instances);
      this.variantHigh.push(0);
    }
    // Same curated paints, ordered light/dark/saturated so consecutive traffic
    // spawns stay visually distinct without adding colours or textures.
    const AUTOMOTIVE_PAINTS = [
      0xf0f3f6, 0x1c1d20, 0xd94432, 0x1c3258, 0xb29b7c, 0x274332, 0x592332, 0x9da3a8, 0x325a88,
      0x4a463d, 0x8b1e22, 0x383c42, 0x5c6970, 0x252a30,
    ];
    for (const hex of AUTOMOTIVE_PAINTS) this.vehicleColors.push(new THREE.Color(hex));
  }

  get counts(): NpcCounts {
    return { pedestrians: this.activePedestrians, vehicles: this.activeVehicles };
  }

  /** Ambient-agent counts for the near, middle and far simulation tiers. */
  get lodCounts(): readonly [number, number, number] {
    return this.lodPopulation;
  }

  get diagnostics(): {
    readonly reroutes: number;
    readonly despawns: number;
    readonly followingBrakes: number;
    readonly roundaboutExits: number;
  } {
    return {
      reroutes: this.totalReroutes,
      despawns: this.totalDespawns,
      followingBrakes: this.followingBrakes,
      roundaboutExits: this.roundaboutExits,
    };
  }

  getVehiclePositions(result: { x: number; z: number; heading?: number }[]): void {
    result.length = 0;
    const capacity = this.pedestrianCapacity + this.vehicleCapacity;
    for (let slot = this.pedestrianCapacity; slot < capacity; slot += 1) {
      if (this.active[slot] === 1) {
        result.push({
          x: this.x[slot] ?? 0,
          z: this.z[slot] ?? 0,
          heading: this.heading[slot] ?? 0,
        });
      }
    }
  }

  /** Replace the low-poly crowd with distinct baked walk phases from the CC0 rig. */
  setPedestrianModel(gltf: GLTF): void {
    this.crowd.replaceModels(
      PEDESTRIAN_POSE_TIMES.map((time) => createDetailedPedestrianGeometry(gltf, time)),
    );
  }

  /** Replace the built-in sedans with the instanced Caceres GT traffic LOD. */
  setVehicleModel(gltf: GLTF): void {
    replaceInstancedModel(this.vehicleMesh, createDetailedVehicleGeometry(gltf));
  }

  /** Ambient headlight pools are only drawn during the dark hours. */
  setNight(enabled: boolean): void {
    this.night = enabled;
    this.vehicleBeamMesh.visible = enabled;
  }

  /** Pedestrians within the radius run away and avoid the threat at junctions. */
  alarm(x: number, z: number, radius = 65): number {
    const squared = radius * radius;
    let alarmed = 0;
    for (let slot = 0; slot < this.pedestrianCapacity; slot += 1) {
      if (this.active[slot] !== 1 || this.kind[slot] !== 0) continue;
      const dx = (this.x[slot] ?? 0) - x;
      const dz = (this.z[slot] ?? 0) - z;
      if (dx * dx + dz * dz > squared) continue;
      this.fleeTime[slot] = 6;
      this.fleeX[slot] = x;
      this.fleeZ[slot] = z;
      alarmed += 1;
    }
    return alarmed;
  }

  /** Removes the closest ambient car so the player can drive it away. */
  claimVehicle(position: THREE.Vector3, maxDistance = 4): ClaimedVehicle | undefined {
    let chosen = -1;
    let bestSquared = maxDistance * maxDistance;
    const capacity = this.pedestrianCapacity + this.vehicleCapacity;
    for (let slot = this.pedestrianCapacity; slot < capacity; slot += 1) {
      if (this.active[slot] !== 1) continue;
      const dx = (this.x[slot] ?? 0) - position.x;
      const dz = (this.z[slot] ?? 0) - position.z;
      const squared = dx * dx + dz * dz;
      if (squared >= bestSquared) continue;
      bestSquared = squared;
      chosen = slot;
    }
    if (chosen < 0) return undefined;
    const colorObj = this.vehicleColors[this.colorIndex[chosen] ?? 0] ?? this.vehicleColors[0];
    const color = colorObj ? colorObj.getHex() : 0xc94a3a;
    const claimed: ClaimedVehicle = {
      x: this.x[chosen] ?? 0,
      y: this.y[chosen] ?? 0,
      z: this.z[chosen] ?? 0,
      heading: this.heading[chosen] ?? 0,
      color,
    };
    this.release(chosen);
    return claimed;
  }

  /** True when a pedestrian is inside the impact radius of the player's car. */
  checkVehicleImpact(position: THREE.Vector3, radius = 2.4): boolean {
    const squared = radius * radius;
    for (let slot = 0; slot < this.pedestrianCapacity; slot += 1) {
      if (this.active[slot] !== 1 || this.kind[slot] !== 0) continue;
      const dx = (this.x[slot] ?? 0) - position.x;
      const dz = (this.z[slot] ?? 0) - position.z;
      if (dx * dx + dz * dz <= squared) return true;
    }
    return false;
  }

  /** Pushes an on-foot player out of agent footprints (Rapier handles the car). */
  resolveCollision(position: THREE.Vector3, radius = 0.4): void {
    const capacity = this.pedestrianCapacity + this.vehicleCapacity;
    for (let slot = 0; slot < capacity; slot += 1) {
      if (this.active[slot] !== 1) continue;
      const minimum = (this.kind[slot] === 0 ? 0.32 : 1.1) + radius;
      const dx = position.x - (this.x[slot] ?? 0);
      const dz = position.z - (this.z[slot] ?? 0);
      const distance = Math.hypot(dx, dz);
      if (distance >= minimum) continue;
      if (distance < 1e-4) {
        position.x += minimum;
        continue;
      }
      const push = (minimum - distance) / distance;
      position.x += dx * push;
      position.z += dz * push;
    }
  }

  update(deltaSeconds: number, player: THREE.Vector3, camera: Camera, world: NpcWorld): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.05);
    this.elapsed += dt;
    this.updateFrame += 1;
    this.lodPopulation[0] = 0;
    this.lodPopulation[1] = 0;
    this.lodPopulation[2] = 0;
    this.cameraDirection.set(0, 0, -1).applyQuaternion(camera.quaternion);
    this.maintainPopulation(dt, player, world);
    this.rebuildSpatialIndex();
    for (let slot = 0; slot < this.active.length; slot += 1) {
      if (this.active[slot] !== 1) continue;
      const dx = (this.x[slot] ?? 0) - player.x;
      const dz = (this.z[slot] ?? 0) - player.z;
      const squared = dx * dx + dz * dz;
      const lod: 0 | 1 | 2 =
        squared < LOD_NEAR_METERS * LOD_NEAR_METERS
          ? 0
          : squared < LOD_MID_METERS * LOD_MID_METERS
            ? 1
            : 2;
      this.lodPopulation[lod] = (this.lodPopulation[lod] ?? 0) + 1;
      // Stagger updates across frames so far agents cost a quarter of the work.
      const cadence = lod === 0 ? 1 : lod === 1 ? 2 : 4;
      this.accumulatedUpdateSeconds[slot] = (this.accumulatedUpdateSeconds[slot] ?? 0) + dt;
      if (this.updateFrame % cadence === slot % cadence) {
        // A single advance must not skip a short segment, so discard spare time.
        const updateSeconds = Math.min(this.accumulatedUpdateSeconds[slot] ?? dt, 0.05);
        this.accumulatedUpdateSeconds[slot] = 0;
        this.advance(slot, updateSeconds, player, world);
      }
      // Redraw every frame: a pooled instance must not show the previous agent.
      if (this.active[slot] === 1) this.render(slot);
    }
    // High-water counts cover every live instance; released ones keep a zero matrix.
    for (let variant = 0; variant < this.crowd.meshes.length; variant += 1) {
      const mesh = this.crowd.mesh(variant);
      mesh.count = this.variantHigh[variant] ?? 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.vehicleMesh.count = this.activeVehicles;
    this.vehicleMesh.instanceMatrix.needsUpdate = true;
    if (this.vehicleMesh.instanceColor) this.vehicleMesh.instanceColor.needsUpdate = true;
    this.vehicleBeamMesh.count = this.night ? this.activeVehicles : 0;
    if (this.night) this.vehicleBeamMesh.instanceMatrix.needsUpdate = true;
    this.vehicleShadowMesh.count = this.activeVehicles;
    this.vehicleShadowMesh.instanceMatrix.needsUpdate = true;
    this.pedestrianShadowMesh.count = this.pedestrianShadowHigh;
    this.pedestrianShadowMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (let slot = 0; slot < this.active.length; slot += 1) {
      if (this.active[slot] === 1) this.release(slot);
    }
    for (const mesh of this.crowd.meshes) this.group.remove(mesh);
    this.group.remove(
      this.vehicleMesh,
      this.vehicleBeamMesh,
      this.vehicleShadowMesh,
      this.pedestrianShadowMesh,
    );
    this.crowd.dispose();
    disposeAgentMesh(this.vehicleMesh);
    disposeAgentMesh(this.vehicleBeamMesh);
    // Shadow geometry and material are shared process-wide, so do not dispose them here.
  }

  private maintainPopulation(dt: number, player: THREE.Vector3, world: NpcWorld): void {
    this.spawnCooldown -= dt;
    if (this.spawnCooldown > 0) return;
    this.spawnCooldown = 0.25;
    const despawnSquared = DESPAWN_METERS * DESPAWN_METERS;
    for (let slot = 0; slot < this.active.length; slot += 1) {
      if (this.active[slot] !== 1) continue;
      const dx = (this.x[slot] ?? 0) - player.x;
      const dz = (this.z[slot] ?? 0) - player.z;
      if (dx * dx + dz * dz > despawnSquared) this.release(slot);
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (this.activePedestrians < this.pedestrianCapacity) this.spawn(0, player, world);
      if (this.activeVehicles < this.vehicleCapacity) this.spawn(1, player, world);
    }
  }

  private spawn(kind: number, player: THREE.Vector3, world: NpcWorld): void {
    const pool = kind === 0 ? this.freePedestrians : this.freeVehicles;
    const slot = pool.pop();
    if (slot === undefined) return;
    const mode: AgentMode = kind === 0 ? 'pedestrian' : 'vehicle';
    for (let attempt = 0; attempt < 14; attempt += 1) {
      const angle = this.random() * Math.PI * 2;
      const radius = SPAWN_MIN_METERS + this.random() * (DESPAWN_METERS - SPAWN_MIN_METERS - 40);
      const x = player.x + Math.cos(angle) * radius;
      const z = player.z + Math.sin(angle) * radius;
      const towardX = x - player.x;
      const towardZ = z - player.z;
      // Stricter filter: agents only spawn well behind the camera so the player
      // never catches a pop-in.
      if (
        towardX * (this.cameraDirection.x ?? 0) + towardZ * (this.cameraDirection.z ?? 0) >
        -radius * 0.4
      )
        continue;
      const height = world.groundHeightAt(x, z);
      if (height === undefined || world.collidesWithBuilding(x, z, 1)) continue;
      const start = this.graph.nearestNode(x, z, mode);
      if (start < 0) continue;
      const edges = this.graph.outgoingEdges(start, mode);
      if (edges.length === 0) continue;
      const first = edges[Math.floor(this.random() * edges.length)] ?? -1;
      if (first < 0) continue;
      const firstInfo = this.graph.segments[this.graph.edgeSegment(first)];
      if (!firstInfo) continue;
      const firstForward = (first & 1) === 0;
      const startX = this.graph.nodeX[firstForward ? firstInfo.from : firstInfo.to] ?? x;
      const startZ = this.graph.nodeZ[firstForward ? firstInfo.from : firstInfo.to] ?? z;
      const endX = this.graph.nodeX[firstForward ? firstInfo.to : firstInfo.from] ?? startX;
      const endZ = this.graph.nodeZ[firstForward ? firstInfo.to : firstInfo.from] ?? startZ;
      const directionX = endX - startX;
      const directionZ = endZ - startZ;
      const inverseLength = 1 / Math.max(Math.hypot(directionX, directionZ), 0.01);
      const laneWidth = this.laneOffsetFor(first, mode);
      const spawnX = startX + directionZ * inverseLength * laneWidth;
      const spawnZ = startZ - directionX * inverseLength * laneWidth;
      const spawnHeight = world.groundHeightAt(spawnX, spawnZ);
      if (spawnHeight === undefined || world.collidesWithBuilding(spawnX, spawnZ, 1)) continue;
      const spawnHeading = Math.atan2(directionX, directionZ);
      if (kind === 0) {
        // Slot modulo spreads slots evenly across silhouettes; instances are
        // pooled per variant so each mesh only draws its own agents.
        const variant = slot % PEDESTRIAN_VARIANTS.length;
        const instance = this.variantFree[variant]?.pop();
        if (instance === undefined) {
          pool.push(slot);
          return;
        }
        this.pedestrianVariant[slot] = variant;
        this.pedestrianInstance[slot] = instance;
        this.variantHigh[variant] = Math.max(this.variantHigh[variant] ?? 0, instance + 1);
        this.pedestrianShadowHigh = Math.max(this.pedestrianShadowHigh, instance + 1);
      }
      this.active[slot] = 1;
      this.kind[slot] = kind;
      this.x[slot] = spawnX;
      this.y[slot] = spawnHeight;
      this.z[slot] = spawnZ;
      this.heading[slot] = spawnHeading;
      this.laneOffsetX[slot] = directionZ * inverseLength * laneWidth;
      this.laneOffsetZ[slot] = -(directionX * inverseLength) * laneWidth;
      this.laneBlocked[slot] = 0;
      this.claimedNode[slot] = -1;
      this.scale[slot] = kind === 0 ? 0.84 + this.random() * 0.32 : 0.92 + this.random() * 0.16;
      this.speed[slot] = 0;
      this.accumulatedUpdateSeconds[slot] = 0;
      this.edge[slot] = first;
      this.progress[slot] = 0;
      this.routeLength[slot] = 0;
      this.routeIndex[slot] = 0;
      this.stuckTime[slot] = 0;
      this.checkedMid[slot] = 0;
      this.reroutes[slot] = 0;
      this.fleeTime[slot] = 0;
      if (kind === 0) {
        this.colorIndex[slot] = (slot * 5 + 3) % this.pedestrianTints.length;
      } else {
        // Keep the original random draw so spawn positions and routes never shift.
        this.colorIndex[slot] = this.nextVehiclePaint(this.random());
      }
      if (kind === 0) this.activePedestrians += 1;
      else this.activeVehicles += 1;
      this.colliderIds[slot] =
        this.colliders?.create(mode, spawnX, spawnHeight, spawnZ, spawnHeading) ?? -1;
      this.setRoute(slot, start, mode);
      return;
    }
    pool.push(slot);
  }

  private advance(slot: number, dt: number, player: THREE.Vector3, world: NpcWorld): void {
    const edge = this.edge[slot] ?? -1;
    const segment = this.graph.edgeSegment(edge);
    const info = this.graph.segments[segment];
    if (!info) {
      this.release(slot);
      return;
    }
    const forward = (edge & 1) === 0;
    const toNode = forward ? info.to : info.from;
    const mode: AgentMode = this.kind[slot] === 0 ? 'pedestrian' : 'vehicle';
    const onRoundabout = mode === 'vehicle' && info.roundabout;
    let desired = mode === 'pedestrian' ? 1.5 : Math.min(info.speed, 14);
    desired *=
      this.kind[slot] === 0
        ? 0.85 + (this.scale[slot] ?? 1) * 0.2
        : 0.75 + (this.scale[slot] ?? 1) * 0.25;
    if (this.kind[slot] === 0 && (this.fleeTime[slot] ?? 0) > 0) {
      this.fleeTime[slot] = Math.max(0, (this.fleeTime[slot] ?? 0) - dt);
      desired = Math.max(desired, 3.6);
    }

    const gap = this.distanceAhead(slot, player);
    if (gap < Infinity) {
      if (mode === 'vehicle') {
        const followingSpeed = Math.max(0, gap - 3) * 1.3;
        if (followingSpeed < desired - 0.2) this.followingBrakes += 1;
        desired = Math.min(desired, followingSpeed);
      } else if (gap < 2.4) {
        desired = 0;
      }
    }
    // Circulating traffic must not claim the junction at every short segment.
    // Cars still yield before entering a roundabout from an approach road.
    if (!onRoundabout && (this.progress[slot] ?? 0) > 0.94) {
      const owner = this.intersectionOwner[toNode] ?? 0;
      const heldFor = this.elapsed - (this.claimTime[toNode] ?? 0);
      if (owner !== 0 && owner !== slot + 1 && heldFor < INTERSECTION_YIELD_SECONDS) desired = 0;
      else {
        this.intersectionOwner[toNode] = slot + 1;
        this.claimTime[toNode] = this.elapsed;
        this.claimedNode[slot] = toNode;
      }
    }

    const currentSpeed = this.speed[slot] ?? 0;
    // Accelerate gently, decelerate more decisively — cars and people look more
    // natural when they ease into motion but stop with purpose.
    const ramp = desired > currentSpeed ? dt * 2.0 : dt * 5.0;
    const nextSpeed = currentSpeed + (desired - currentSpeed) * Math.min(1, ramp);
    this.speed[slot] = nextSpeed;
    if (nextSpeed < 0.2) this.stuckTime[slot] = (this.stuckTime[slot] ?? 0) + dt;
    else this.stuckTime[slot] = 0;
    if ((this.stuckTime[slot] ?? 0) > 3) this.handleStuck(slot, toNode, mode);
    if (this.active[slot] !== 1) return;

    let progress = (this.progress[slot] ?? 0) + (nextSpeed * dt) / info.length;
    if (progress >= 1) {
      const nextEdge = this.selectNextEdge(slot, toNode, mode);
      if (nextEdge < 0) {
        this.release(slot);
        return;
      }
      if (
        mode === 'vehicle' &&
        this.graph.isRoundaboutEdge(edge) &&
        !this.graph.isRoundaboutEdge(nextEdge)
      )
        this.roundaboutExits += 1;
      // The claim ends as soon as its owner has entered the next edge.
      const claimed = this.claimedNode[slot] ?? -1;
      if (claimed >= 0) {
        if ((this.intersectionOwner[claimed] ?? 0) === slot + 1)
          this.intersectionOwner[claimed] = 0;
        this.claimedNode[slot] = -1;
      }
      this.edge[slot] = nextEdge;
      this.checkedMid[slot] = 0;
      this.laneBlocked[slot] = 0;
      progress -= 1;
    }
    this.progress[slot] = progress;
    const current = this.edge[slot] ?? edge;
    const currentInfo = this.graph.segments[this.graph.edgeSegment(current)];
    if (!currentInfo) {
      this.release(slot);
      return;
    }
    const currentForward = (current & 1) === 0;
    const ax = this.graph.nodeX[currentForward ? currentInfo.from : currentInfo.to] ?? 0;
    const az = this.graph.nodeZ[currentForward ? currentInfo.from : currentInfo.to] ?? 0;
    const bx = this.graph.nodeX[currentForward ? currentInfo.to : currentInfo.from] ?? 0;
    const bz = this.graph.nodeZ[currentForward ? currentInfo.to : currentInfo.from] ?? 0;
    const directionX = bx - ax;
    const directionZ = bz - az;
    const inverseLength = 1 / Math.max(Math.hypot(directionX, directionZ), 0.01);
    const lateral = this.laneBlocked[slot] === 1 ? 0 : this.laneOffsetFor(current, mode);
    const targetOffsetX = directionZ * inverseLength * lateral;
    const targetOffsetZ = -directionX * inverseLength * lateral;
    const blend = Math.min(1, dt * LANE_BLEND_RATE);
    let offsetX =
      (this.laneOffsetX[slot] ?? 0) + (targetOffsetX - (this.laneOffsetX[slot] ?? 0)) * blend;
    let offsetZ =
      (this.laneOffsetZ[slot] ?? 0) + (targetOffsetZ - (this.laneOffsetZ[slot] ?? 0)) * blend;
    const centerX = ax + directionX * progress;
    const centerZ = az + directionZ * progress;
    let pointX = centerX + offsetX;
    let pointZ = centerZ + offsetZ;
    let height = world.groundHeightAt(pointX, pointZ);
    if (height === undefined) {
      this.release(slot);
      return;
    }
    // Footprint tests walk all nearby chunks, so sample once per half segment.
    const mid = progress >= 0.5 ? 1 : 0;
    if (mid !== (this.checkedMid[slot] ?? 0)) {
      this.checkedMid[slot] = mid;
      if (world.collidesWithBuilding(pointX, pointZ, 0.5)) {
        if (lateral > 0) {
          // Narrow historic ways may be mapped wider than their real carriageway.
          this.laneBlocked[slot] = 1;
          offsetX = 0;
          offsetZ = 0;
          pointX = centerX;
          pointZ = centerZ;
          height = world.groundHeightAt(pointX, pointZ);
          if (height === undefined) {
            this.release(slot);
            return;
          }
        }
        if (world.collidesWithBuilding(pointX, pointZ, 0.5)) {
          this.release(slot);
          return;
        }
      }
    }
    this.laneOffsetX[slot] = offsetX;
    this.laneOffsetZ[slot] = offsetZ;
    this.x[slot] = pointX;
    this.z[slot] = pointZ;
    this.y[slot] = height;
    if (this.kind[slot] === 0 && (this.fleeTime[slot] ?? 0) > 0) {
      const awayX = (this.x[slot] ?? 0) - (this.fleeX[slot] ?? 0);
      const awayZ = (this.z[slot] ?? 0) - (this.fleeZ[slot] ?? 0);
      if (Math.hypot(awayX, awayZ) > 0.2) {
        const fleeHeading = Math.atan2(awayX, awayZ);
        let fleeDelta = fleeHeading - (this.heading[slot] ?? 0);
        if (fleeDelta > Math.PI) fleeDelta -= Math.PI * 2;
        if (fleeDelta < -Math.PI) fleeDelta += Math.PI * 2;
        this.heading[slot] = (this.heading[slot] ?? 0) + fleeDelta * Math.min(1, dt * 10);
      }
    } else if (nextSpeed > 0.05) {
      // Smooth angular interpolation so agents turn gradually instead of
      // snapping to the new edge direction.
      const targetHeading = Math.atan2(bx - ax, bz - az);
      let headingDelta = targetHeading - (this.heading[slot] ?? 0);
      if (headingDelta > Math.PI) headingDelta -= Math.PI * 2;
      if (headingDelta < -Math.PI) headingDelta += Math.PI * 2;
      const turnRate = this.kind[slot] === 0 ? 8 : 5;
      this.heading[slot] = (this.heading[slot] ?? 0) + headingDelta * Math.min(1, dt * turnRate);
    }
    this.colliders?.move(
      this.colliderIds[slot] ?? -1,
      this.x[slot] ?? 0,
      this.y[slot] ?? 0,
      this.z[slot] ?? 0,
      this.heading[slot] ?? 0,
    );
  }

  /** Rebuilds a uniform grid once per frame so neighbor checks are not O(n²). */
  private rebuildSpatialIndex(): void {
    for (const bucket of this.agentCells.values()) {
      bucket.length = 0;
      this.cellPool.push(bucket);
    }
    this.agentCells.clear();
    for (let slot = 0; slot < this.active.length; slot += 1) {
      if (this.active[slot] !== 1) continue;
      const key = this.cellKey(this.x[slot] ?? 0, this.z[slot] ?? 0);
      let bucket = this.agentCells.get(key);
      if (!bucket) {
        bucket = this.cellPool.pop() ?? [];
        this.agentCells.set(key, bucket);
      }
      bucket.push(slot);
    }
  }

  private cellKey(x: number, z: number): number {
    const cellX = Math.floor(x / NEIGHBOR_CELL_METERS);
    const cellZ = Math.floor(z / NEIGHBOR_CELL_METERS);
    return (cellX + 4096) * 8192 + cellZ + 4096;
  }

  /** Right-hand lane offset from the OSM lane counts; zero on narrow historic ways. */
  private laneOffsetFor(edge: number, mode: AgentMode): number {
    if (mode !== 'vehicle') return 0;
    const info = this.graph.segments[this.graph.edgeSegment(edge)];
    if (!info || info.roundabout) return 0;
    const lanes = (edge & 1) === 0 ? info.forwardLanes : info.reverseLanes;
    if (lanes < 2) return 0;
    return Math.min((lanes - 1) * LANE_OFFSET_METERS, 1.6);
  }

  /** Forward clearance to the closest agent in the same lane. */
  private distanceAhead(slot: number, player: THREE.Vector3): number {
    const x = this.x[slot] ?? 0;
    const z = this.z[slot] ?? 0;
    const heading = this.heading[slot] ?? 0;
    const forwardX = Math.sin(heading);
    const forwardZ = Math.cos(heading);
    const isPedestrian = this.kind[slot] === 0;
    const reach = isPedestrian ? 2.4 : 12;
    const lateralLimit = isPedestrian ? 0.8 : 1.8;
    const baseX = Math.floor(x / NEIGHBOR_CELL_METERS);
    const baseZ = Math.floor(z / NEIGHBOR_CELL_METERS);
    let nearest = Infinity;

    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const key = (baseX + dx + 4096) * 8192 + baseZ + dz + 4096;
        for (const other of this.agentCells.get(key) ?? []) {
          if (other === slot || this.active[other] !== 1) continue;
          const offsetX = (this.x[other] ?? 0) - x;
          const offsetZ = (this.z[other] ?? 0) - z;
          const along = offsetX * forwardX + offsetZ * forwardZ;
          if (along <= 0 || along > reach) continue;
          const lateral = Math.abs(offsetX * forwardZ - offsetZ * forwardX);
          if (lateral > lateralLimit) continue;
          nearest = Math.min(nearest, along);
        }
      }
    }
    if (isPedestrian) {
      const offsetX = player.x - x;
      const offsetZ = player.z - z;
      const along = offsetX * forwardX + offsetZ * forwardZ;
      if (along > 0 && along < 3 && Math.abs(offsetX * forwardZ - offsetZ * forwardX) < 0.8) {
        nearest = Math.min(nearest, along);
      }
    }
    return nearest;
  }

  private handleStuck(slot: number, node: number, mode: AgentMode): void {
    this.stuckTime[slot] = 0;
    this.reroutes[slot] = (this.reroutes[slot] ?? 0) + 1;
    this.totalReroutes += 1;
    if ((this.reroutes[slot] ?? 0) > 2) {
      this.totalDespawns += 1;
      this.release(slot);
      return;
    }
    this.setRoute(slot, node, mode);
    const edges = this.graph.outgoingEdges(node, mode);
    const next = edges[Math.floor(this.random() * edges.length)];
    if (next !== undefined) this.edge[slot] = next;
    this.checkedMid[slot] = 0;
    this.laneBlocked[slot] = 0;
    this.progress[slot] = 0;
  }

  private setRoute(slot: number, start: number, mode: AgentMode): void {
    // Long cross-city searches would spike a frame; keep ambient trips local.
    let destination = -1;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const candidate = Math.floor(this.random() * this.graph.nodeCount);
      const dx = (this.graph.nodeX[candidate] ?? 0) - (this.graph.nodeX[start] ?? 0);
      const dz = (this.graph.nodeZ[candidate] ?? 0) - (this.graph.nodeZ[start] ?? 0);
      const squared = dx * dx + dz * dz;
      if (squared > 80 * 80 && squared < 520 * 520) {
        destination = candidate;
        break;
      }
    }
    const path = destination >= 0 ? this.graph.route(start, destination, mode) : [];
    const limit = Math.min(path.length, MAX_ROUTE);
    for (let i = 0; i < limit; i += 1) this.route[slot * MAX_ROUTE + i] = path[i] ?? -1;
    this.routeLength[slot] = limit;
    this.routeIndex[slot] = 1;
  }

  private selectNextEdge(slot: number, node: number, mode: AgentMode): number {
    const index = this.routeIndex[slot] ?? 0;
    const target =
      index < (this.routeLength[slot] ?? 0) ? (this.route[slot * MAX_ROUTE + index] ?? -1) : -1;
    const edges = this.graph.outgoingEdges(node, mode);
    if (mode === 'pedestrian' && (this.fleeTime[slot] ?? 0) > 0) {
      let bestEdge = -1;
      let bestDistance = -Infinity;
      for (const edge of edges) {
        const destination = this.graph.edgeDestination(edge);
        const dx = (this.graph.nodeX[destination] ?? 0) - (this.fleeX[slot] ?? 0);
        const dz = (this.graph.nodeZ[destination] ?? 0) - (this.fleeZ[slot] ?? 0);
        const distance = dx * dx + dz * dz;
        if (distance <= bestDistance) continue;
        bestDistance = distance;
        bestEdge = edge;
      }
      if (bestEdge >= 0) return bestEdge;
    }
    for (const edge of edges) {
      if (this.graph.edgeDestination(edge) === target) {
        this.routeIndex[slot] = index + 1;
        return edge;
      }
    }
    if (index >= (this.routeLength[slot] ?? 0)) this.setRoute(slot, node, mode);
    // Pick a different street when the planned turn is unavailable; avoid a U-turn.
    let alternatives = 0;
    for (const edge of edges) if (this.graph.edgeDestination(edge) !== node) alternatives += 1;
    if (alternatives === 0) return edges[0] ?? -1;
    let pick = Math.floor(this.random() * alternatives);
    for (const edge of edges) {
      if (this.graph.edgeDestination(edge) === node) continue;
      if (pick === 0) return edge;
      pick -= 1;
    }
    return edges[0] ?? -1;
  }

  private render(slot: number): void {
    const isPedestrian = this.kind[slot] === 0;
    const variant = isPedestrian ? (this.pedestrianVariant[slot] ?? 0) : 0;
    const mesh = isPedestrian ? this.crowd.mesh(variant) : this.vehicleMesh;
    const instance = isPedestrian
      ? (this.pedestrianInstance[slot] ?? 0)
      : slot - this.pedestrianCapacity;
    // Taller bob, offset by slot index to break the unison.
    const walkSpeed = this.speed[slot] ?? 0;
    const bob = isPedestrian
      ? Math.sin(this.elapsed * 9.5 + slot * 2.3) * Math.min(walkSpeed / 3, 0.12)
      : 0;
    const pitch = isPedestrian ? Math.min(walkSpeed / 25, 0.12) : 0;
    this.dummy.position.set(this.x[slot] ?? 0, (this.y[slot] ?? 0) + bob, this.z[slot] ?? 0);
    this.dummy.rotation.set(pitch, this.heading[slot] ?? 0, 0);
    if (isPedestrian) {
      // Width comes from the baked variant, height from the per-instance scale.
      const build = PEDESTRIAN_VARIANTS[variant]?.build ?? 1;
      const size = this.scale[slot] ?? 1;
      this.dummy.scale.set(size * build, size, size * build);
    } else {
      this.dummy.scale.setScalar(this.scale[slot] ?? 1);
    }
    this.dummy.updateMatrix();
    mesh.setMatrixAt(instance, this.dummy.matrix);
    if (isPedestrian) {
      // Near-white modulation keeps the baked skin and cloth colours readable.
      const tint = this.pedestrianTints[this.colorIndex[slot] ?? 0];
      if (tint) mesh.setColorAt(instance, tint);
      const pedestrianScale = this.scale[slot] ?? 1;
      const build = PEDESTRIAN_VARIANTS[variant]?.build ?? 1;
      this.dummy.position.set(this.x[slot] ?? 0, (this.y[slot] ?? 0) + 0.02, this.z[slot] ?? 0);
      this.dummy.rotation.set(0, this.heading[slot] ?? 0, 0);
      this.dummy.scale.set(0.62 * pedestrianScale * build, 1, 0.42 * pedestrianScale);
      this.dummy.updateMatrix();
      this.pedestrianShadowMesh.setMatrixAt(instance, this.dummy.matrix);
    } else {
      const color = this.vehicleColors[this.colorIndex[slot] ?? 0] ?? this.vehicleColors[0];
      if (color) mesh.setColorAt(instance, this.temporaryColor.copy(color));
      const vehicleHeading = this.heading[slot] ?? 0;
      this.dummy.position.set(
        (this.x[slot] ?? 0) + Math.sin(vehicleHeading) * 5,
        (this.y[slot] ?? 0) + 0.02,
        (this.z[slot] ?? 0) + Math.cos(vehicleHeading) * 5,
      );
      this.dummy.rotation.set(0, vehicleHeading, 0);
      this.dummy.updateMatrix();
      this.vehicleBeamMesh.setMatrixAt(instance, this.dummy.matrix);
      const vehicleScale = this.scale[slot] ?? 1;
      this.dummy.position.set(this.x[slot] ?? 0, (this.y[slot] ?? 0) + 0.02, this.z[slot] ?? 0);
      this.dummy.scale.set(1.1 * vehicleScale, 1, 2.2 * vehicleScale);
      this.dummy.updateMatrix();
      this.vehicleShadowMesh.setMatrixAt(instance, this.dummy.matrix);
    }
  }

  private release(slot: number): void {
    if (this.active[slot] !== 1) return;
    this.active[slot] = 0;
    this.accumulatedUpdateSeconds[slot] = 0;
    const claimed = this.claimedNode[slot] ?? -1;
    if (claimed >= 0 && (this.intersectionOwner[claimed] ?? 0) === slot + 1)
      this.intersectionOwner[claimed] = 0;
    this.claimedNode[slot] = -1;
    const colliderId = this.colliderIds[slot] ?? -1;
    if (colliderId >= 0) this.colliders?.remove(colliderId);
    this.colliderIds[slot] = -1;

    // Immediately remove/hide the released agent instance matrix so no ghost stays behind.
    const isPedestrian = this.kind[slot] === 0;
    const variant = this.pedestrianVariant[slot] ?? 0;
    const instance = isPedestrian
      ? (this.pedestrianInstance[slot] ?? 0)
      : slot - this.pedestrianCapacity;
    const mesh = isPedestrian ? this.crowd.mesh(variant) : this.vehicleMesh;
    this.dummy.position.set(0, -9999, 0);
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(instance, this.dummy.matrix);
    mesh.instanceMatrix.needsUpdate = true;
    if (!isPedestrian) {
      this.vehicleBeamMesh.setMatrixAt(instance, this.dummy.matrix);
      this.vehicleBeamMesh.instanceMatrix.needsUpdate = true;
      this.vehicleShadowMesh.setMatrixAt(instance, this.dummy.matrix);
      this.vehicleShadowMesh.instanceMatrix.needsUpdate = true;
    }

    if (isPedestrian) {
      this.pedestrianShadowMesh.setMatrixAt(instance, this.dummy.matrix);
      this.pedestrianShadowMesh.instanceMatrix.needsUpdate = true;
      this.variantFree[variant]?.push(instance);
      this.activePedestrians -= 1;
      this.freePedestrians.push(slot);
    } else {
      this.activeVehicles -= 1;
      this.freeVehicles.push(slot);
    }
  }

  /** Cycle the existing paints so nearby vehicles avoid random duplicate colours. */
  private nextVehiclePaint(roll: number): number {
    const count = this.vehicleColors.length;
    if (this.vehiclePaintCursor < 0) this.vehiclePaintCursor = Math.floor(roll * count) % count;
    const index = this.vehiclePaintCursor;
    this.vehiclePaintCursor = (index + 1) % count;
    return index;
  }

  private random(): number {
    let state = this.randomState;
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    this.randomState = state >>> 0;
    return this.randomState / 0x100000000;
  }
}
