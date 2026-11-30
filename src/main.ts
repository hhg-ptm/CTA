import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { CameraRig } from './engine/camera-rig';
import { FixedStepLoop } from './engine/game-loop';
import { InputManager } from './engine/input-manager';
import { DebugConsole } from './engine/debug-console';
import { Logger } from './engine/logger';
import { QUALITY_PRESETS } from './engine/quality';
import { t } from './i18n';
import { AgentColliders } from './world/agent-colliders';
import { SHADOW_PROXY_LAYER } from './world/blender-building-renderer';
import { ChunkManager, type BlenderShadowStats } from './world/chunk-manager';
import { Character } from './world/character';
import { CrimeSystem } from './world/crime-system';
import { getCurrencySystem } from './economy/currency';
import { NpcSystem } from './world/npc-system';
import { PoliceSystem } from './world/police-system';
import { RoadGraph } from './world/road-graph';
import type { RoadNetwork, ShadowLodProfile } from './world/types';
import { NEUTRAL_DRIVE_INPUT, Vehicle, type VehicleDriveInput } from './world/vehicle';
import type { VehicleCommands, VehicleSimulationApi } from './world/vehicle-simulation-api';
import { VehicleSimulation, type VehicleSimulationMetrics } from './world/vehicle-simulation';
import { TimeOfDay } from './world/time-of-day';
import { createPhysicsWorld } from './world/terrain-physics';
import type { World } from '@dimforge/rapier3d-compat';
import { AudioSystem } from './engine/audio-system';
import { Minimap, type MinimapBlip } from './ui/minimap';
import './style.css';

function requiredElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Falta un elemento requerido: ${selector}.`);
  return element;
}

// A failed WebGL context used to leave an empty black canvas with no explanation.
function showRenderFailure(message: string): void {
  if (document.querySelector('#render-failure')) return;
  const overlay = document.createElement('section');
  overlay.id = 'render-failure';
  overlay.setAttribute('role', 'alert');
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:2rem;background:#101312;color:#f3ede3;font:16px/1.5 system-ui,sans-serif;text-align:center';
  const content = document.createElement('div');
  content.style.maxWidth = '36rem';
  const title = document.createElement('h1');
  title.textContent = 'No se puede iniciar el juego';
  const detail = document.createElement('p');
  detail.textContent = message;
  content.append(title, detail);
  overlay.append(content);
  document.body.append(overlay);
}

function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  try {
    return new THREE.WebGLRenderer({
      canvas,
      antialias: QUALITY_PRESETS.high.antialias,
      powerPreference: 'high-performance',
    });
  } catch (error) {
    showRenderFailure(
      'Tu navegador o dispositivo no ha podido crear un contexto WebGL 2. Activa la aceleración gráfica, actualiza el navegador y vuelve a cargar la página.',
    );
    throw error;
  }
}

const canvas = requiredElement<HTMLCanvasElement>('#world');
const fpsLabel = requiredElement<HTMLElement>('#fps');
const frameLabel = requiredElement<HTMLElement>('#frame-time');
const chunksLabel = requiredElement<HTMLElement>('#chunks');
const collidersLabel = requiredElement<HTMLElement>('#colliders');
const drawCallsLabel = requiredElement<HTMLElement>('#draw-calls');
const trianglesLabel = requiredElement<HTMLElement>('#triangles');
const memoryLabel = requiredElement<HTMLElement>('#memory');
const heapMemoryLabel = requiredElement<HTMLElement>('#heap-memory');
const agentsLabel = requiredElement<HTMLElement>('#agents');
const agentsLodLabel = requiredElement<HTMLElement>('#agents-lod');
const systemTimesLabel = requiredElement<HTMLElement>('#system-times');
const debugModesLabel = requiredElement<HTMLElement>('#debug-modes');
const balanceLabel = requiredElement<HTMLElement>('#balance');
const wantedLabel = requiredElement<HTMLElement>('#wanted');
const noticeLabel = requiredElement<HTMLElement>('#notice');
const statusLabel = requiredElement<HTMLElement>('#world-status');
const debugPanel = requiredElement<HTMLElement>('.debug-panel');
const minimapCanvas = requiredElement<HTMLCanvasElement>('#minimap');
const minimap = new Minimap(minimapCanvas);
const audio = new AudioSystem();
const currency = getCurrencySystem();
requiredElement<HTMLElement>('#balance-label').textContent = t('hud.balance');
requiredElement<HTMLElement>('#wanted-label').textContent = t('hud.wanted');
requiredElement<HTMLElement>('#controls-hint').textContent = t('controls.hint');
const query = new URLSearchParams(window.location.search);
// A cached index.html may still lack the inline normalization. The hashed entry is aliased,
// so enforce the same verified view here as well and drop the old safe-only shortcut.
if (!query.has('debug')) {
  query.delete('safe');
  query.set('debug', '1');
  window.location.replace(`${window.location.pathname}?${query.toString()}${window.location.hash}`);
}
const debugMode = query.get('debug') === '1';
if (debugMode) {
  debugPanel.classList.remove('is-hidden');
}
const cityKitEnabled = query.get('citykit') !== '0';
const quality = QUALITY_PRESETS.high;
const renderer = createRenderer(canvas);
canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  showRenderFailure(
    'El contexto gráfico se ha perdido. Recarga la página para volver a entrar en Cáceres.',
  );
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality.pixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;

interface DisjointTimerQueryExt {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}
interface PendingGpuQuery {
  readonly kind: 'shadow' | 'main';
  readonly query: WebGLQuery;
}

const rawGl = renderer.getContext();
const gl2 =
  typeof WebGL2RenderingContext !== 'undefined' && rawGl instanceof WebGL2RenderingContext
    ? rawGl
    : null;
let timerExt = gl2
  ? (gl2.getExtension('EXT_disjoint_timer_query_webgl2') as DisjointTimerQueryExt | null)
  : null;
const pendingGpuQueries: PendingGpuQuery[] = [];
let gpuShadowMs: number | null = null;
let gpuMainMs: number | null = null;

function disableGpuTimer(): void {
  timerExt = null;
  pendingGpuQueries.length = 0;
}

function pollGpuQueries(): void {
  if (!gl2 || !timerExt || pendingGpuQueries.length === 0) return;
  const ext = timerExt;
  try {
    const disjoint = Boolean(gl2.getParameter(ext.GPU_DISJOINT_EXT));
    while (pendingGpuQueries.length > 0) {
      const head = pendingGpuQueries[0];
      if (!head) break;
      const available = Boolean(gl2.getQueryParameter(head.query, gl2.QUERY_RESULT_AVAILABLE));
      if (!available && !disjoint) break;
      pendingGpuQueries.shift();
      if (!disjoint && available) {
        const ns = Number(gl2.getQueryParameter(head.query, gl2.QUERY_RESULT));
        const ms = ns / 1_000_000;
        if (head.kind === 'shadow') gpuShadowMs = ms;
        else gpuMainMs = ms;
      }
      gl2.deleteQuery(head.query);
    }
  } catch {
    disableGpuTimer();
  }
}

function beginGpuTimer(): WebGLQuery | null {
  if (!gl2 || !timerExt || pendingGpuQueries.length >= 6) return null;
  const ext = timerExt;
  try {
    const query = gl2.createQuery();
    if (!query) return null;
    gl2.beginQuery(ext.TIME_ELAPSED_EXT, query);
    return query;
  } catch {
    disableGpuTimer();
    return null;
  }
}

function endGpuTimer(query: WebGLQuery | null, kind: 'shadow' | 'main'): void {
  if (!gl2 || !timerExt || !query) return;
  try {
    gl2.endQuery(timerExt.TIME_ELAPSED_EXT);
  } catch {
    disableGpuTimer();
    return;
  }
  pendingGpuQueries.push({ kind, query });
}

const SHADOW_TRIGGER_LAYER = 2;
const shadowDummyTarget = new THREE.WebGLRenderTarget(1, 1, {
  depthBuffer: false,
  stencilBuffer: false,
});
const shadowDriverCamera = new THREE.PerspectiveCamera(1, 1, 0.1, 1);
shadowDriverCamera.layers.set(SHADOW_TRIGGER_LAYER);

let runShadowCaptureOnTrigger = false;
const shadowTriggerGeometry = new THREE.BufferGeometry();
shadowTriggerGeometry.setAttribute(
  'position',
  new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3),
);
const shadowTriggerMaterial = new THREE.PointsMaterial({
  size: 1,
  colorWrite: false,
  depthWrite: false,
  depthTest: false,
});
const shadowTriggerPoints = new THREE.Points(shadowTriggerGeometry, shadowTriggerMaterial);
shadowTriggerPoints.layers.set(SHADOW_TRIGGER_LAYER);
shadowTriggerPoints.frustumCulled = false;
shadowTriggerPoints.castShadow = false;
shadowTriggerPoints.receiveShadow = false;
const fogColor = '#c8d7df';
renderer.setClearColor(fogColor);

const scene = new THREE.Scene();
const background = new THREE.Color(fogColor);
scene.background = background;
// Exponential haze fades distant geometry smoothly, without the hard band of
// linear fog. Density must scale with view distance or low presets stay clear.
const fog = new THREE.FogExp2(fogColor, 1.2 / quality.viewDistance);
scene.fog = fog;

// Gradient sky sphere with warm Iberian horizon and rich azure zenith.
const skyGeometry = new THREE.SphereGeometry(quality.viewDistance * 1.25, 32, 16);
const skyPositions = skyGeometry.attributes.position as THREE.BufferAttribute;
const skyColors = new Float32Array(skyPositions.count * 3);
for (let i = 0; i < skyPositions.count; i += 1) {
  const y = skyPositions.getY(i);
  const t = Math.max(
    0,
    Math.min(1, (y + quality.viewDistance * 0.15) / (quality.viewDistance * 1.35)),
  );
  const r =
    t < 0.28
      ? THREE.MathUtils.lerp(0.96, 0.68, t / 0.28)
      : THREE.MathUtils.lerp(0.68, 0.28, (t - 0.28) / 0.72);
  const g =
    t < 0.28
      ? THREE.MathUtils.lerp(0.88, 0.81, t / 0.28)
      : THREE.MathUtils.lerp(0.81, 0.52, (t - 0.28) / 0.72);
  const b =
    t < 0.28
      ? THREE.MathUtils.lerp(0.78, 0.9, t / 0.28)
      : THREE.MathUtils.lerp(0.9, 0.76, (t - 0.28) / 0.72);
  skyColors[i * 3] = r;
  skyColors[i * 3 + 1] = g;
  skyColors[i * 3 + 2] = b;
}
skyGeometry.setAttribute('color', new THREE.BufferAttribute(skyColors, 3));
const skyMaterial = new THREE.MeshBasicMaterial({
  vertexColors: true,
  side: THREE.BackSide,
  depthWrite: false,
  // The sky dome sits inside the fog volume; without this the gradient is
  // blended almost entirely into the fog colour and reads as a flat backdrop.
  fog: false,
});
const sky = new THREE.Mesh(skyGeometry, skyMaterial);
scene.add(sky);

// Bake the sky gradient into a tiny IBL: PBR glass, paint and stone then pick up
// direction-dependent reflections instead of reading as flat painted surfaces.
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene();
envScene.add(new THREE.Mesh(skyGeometry, skyMaterial));
const skyEnvMap = pmrem.fromScene(envScene, 0.04, 1, quality.viewDistance * 3).texture;
scene.environment = skyEnvMap;
scene.environmentIntensity = 0.35;
pmrem.dispose();

// Low-poly daylight clouds travel with the sky dome, adding readable depth
// above the city without any new asset or texture.
const cloudGroup = new THREE.Group();
const cloudGeometry = new THREE.IcosahedronGeometry(1, 0);
const cloudMaterial = new THREE.MeshBasicMaterial({
  color: 0xd6e2ee,
  transparent: true,
  opacity: 0.62,
  depthWrite: false,
  fog: false,
});
for (let i = 0; i < 20; i += 1) {
  const angle = (i / 20) * Math.PI * 2 + 0.35;
  const radius = quality.viewDistance * 0.92;
  const cloud = new THREE.Mesh(cloudGeometry, cloudMaterial);
  cloud.position.set(
    Math.cos(angle) * radius,
    radius * (0.65 + (i % 3) * 0.12),
    Math.sin(angle) * radius,
  );
  cloud.scale.set(radius * 0.42, radius * 0.09, radius * 0.18);
  cloud.rotation.y = angle;
  cloud.renderOrder = 1;
  cloudGroup.add(cloud);
}
scene.add(cloudGroup);

// Deterministic star field for clear nights, carried by the player like the sky.
const STAR_COUNT = 600;
const starPositions = new Float32Array(STAR_COUNT * 3);
let starSeed = 7;
const nextStarUnit = (): number => {
  starSeed = (Math.imul(starSeed, 1664525) + 1013904223) >>> 0;
  return starSeed / 0xffffffff;
};
const starRadius = quality.viewDistance * 0.9;
for (let i = 0; i < STAR_COUNT; i += 1) {
  const azimuth = nextStarUnit() * Math.PI * 2;
  const elevation = 0.15 + nextStarUnit() * 1.2;
  const horizontal = Math.cos(elevation) * starRadius;
  starPositions[i * 3] = Math.cos(azimuth) * horizontal;
  starPositions[i * 3 + 1] = Math.sin(elevation) * starRadius;
  starPositions[i * 3 + 2] = Math.sin(azimuth) * horizontal;
}
const starGeometry = new THREE.BufferGeometry();
starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
const starMaterial = new THREE.PointsMaterial({
  color: 0xeaf2ff,
  size: 6.5,
  sizeAttenuation: false,
  transparent: true,
  opacity: 0,
  depthWrite: false,
  fog: false,
});
const stars = new THREE.Points(starGeometry, starMaterial);
stars.renderOrder = 2;
scene.add(stars);

// Radiant Sun disc and warm atmospheric halo in the Iberian sky
const sunDiskGeo = new THREE.CircleGeometry(quality.viewDistance * 0.075, 24);
const sunDiskMat = new THREE.MeshBasicMaterial({
  color: 0xfffaea,
  side: THREE.DoubleSide,
  depthWrite: false,
  fog: false,
});
const sunDisk = new THREE.Mesh(sunDiskGeo, sunDiskMat);
scene.add(sunDisk);

const sunCoronaGeo = new THREE.RingGeometry(
  quality.viewDistance * 0.065,
  quality.viewDistance * 0.2,
  24,
);
const sunCoronaMat = new THREE.MeshBasicMaterial({
  color: 0xf2d6ab,
  transparent: true,
  opacity: 0.3,
  side: THREE.DoubleSide,
  depthWrite: false,
  fog: false,
});
const sunCorona = new THREE.Mesh(sunCoronaGeo, sunCoronaMat);
sunCorona.position.copy(sunDisk.position);
sunCorona.lookAt(0, 0, 0);
scene.add(sunCorona);

// Pale moon and soft halo; the night counterpart of the Iberian daylight sky.
const moonDiskGeo = new THREE.CircleGeometry(quality.viewDistance * 0.022, 24);
const moonDiskMat = new THREE.MeshBasicMaterial({
  color: 0xeef3ff,
  transparent: true,
  side: THREE.DoubleSide,
  depthWrite: false,
  fog: false,
});
const moonDisk = new THREE.Mesh(moonDiskGeo, moonDiskMat);
scene.add(moonDisk);

const moonCoronaGeo = new THREE.RingGeometry(
  quality.viewDistance * 0.021,
  quality.viewDistance * 0.065,
  24,
);
const moonCoronaMat = new THREE.MeshBasicMaterial({
  color: 0xa9bfdf,
  transparent: true,
  opacity: 0.35,
  side: THREE.DoubleSide,
  depthWrite: false,
  fog: false,
});
const moonCorona = new THREE.Mesh(moonCoronaGeo, moonCoronaMat);
scene.add(moonCorona);

const camera = new THREE.PerspectiveCamera(
  54,
  window.innerWidth / window.innerHeight,
  0.5,
  quality.viewDistance + 50,
);
camera.position.set(0, 570, 72);
const input = new InputManager(canvas);
const cameraRig = new CameraRig(camera, input, 5.2, 0.002, 2.07, -0.12);
cameraRig.mode = 'thirdPerson';

// Soft glow pass: daylight haze and night window bloom share one composer.
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
// Screen-space contact occlusion settles facades and window recesses into the street scene.
const gtaoPass = new GTAOPass(scene, camera, window.innerWidth, window.innerHeight);
gtaoPass.blendIntensity = 1;
gtaoPass.updateGtaoMaterial({ radius: 1, thickness: 2 });
composer.addPass(gtaoPass);
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.48,
  0.38,
  0.53,
);
composer.addPass(bloomPass);
// Lift global saturation so the low-poly city reads in full colour instead of a grey haze.
const saturationPass = new ShaderPass({
  uniforms: {
    tDiffuse: { value: null },
    saturation: { value: 1.5 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float saturation;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float luma = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      gl_FragColor = vec4(mix(vec3(luma), c.rgb, saturation), c.a);
    }
  `,
});
composer.addPass(saturationPass);
composer.addPass(new OutputPass());
const logger = new Logger('world', 'info');

// Some drivers render the post-processing chain as a black screen without throwing.
// A direct render of the same scene keeps the game playable on those devices.
let safeRenderMode = false;
let showShadows = true;
let worldReady = false;
let blackFrames = 0;
let blackChecks = 0;
const blackPixel = new Uint8Array(4);
const blackSamplePoints: readonly (readonly [number, number])[] = [
  [0.5, 0.5],
  [0.25, 0.5],
  [0.75, 0.5],
  [0.5, 0.25],
  [0.5, 0.75],
];

function enableSafeMode(reason: string): void {
  if (safeRenderMode) return;
  safeRenderMode = true;
  timerExt = null;
  showShadows = false;
  renderer.shadowMap.enabled = false;
  renderer.setPixelRatio(1);
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  logger.warn('Direct rendering fallback enabled', { reason });
}

if (query.get('safe') === '1') enableSafeMode('requested by ?safe=1');

function checkBlackFrame(): void {
  if (!worldReady || safeRenderMode || blackChecks >= 90 || !gl2) return;
  blackChecks += 1;
  try {
    gl2.bindFramebuffer(gl2.FRAMEBUFFER, null);
    const width = gl2.drawingBufferWidth;
    const height = gl2.drawingBufferHeight;
    let bright = false;
    for (const [fx, fy] of blackSamplePoints) {
      gl2.readPixels(
        Math.floor(width * fx),
        Math.floor(height * fy),
        1,
        1,
        gl2.RGBA,
        gl2.UNSIGNED_BYTE,
        blackPixel,
      );
      if ((blackPixel[0] ?? 0) > 8 || (blackPixel[1] ?? 0) > 8 || (blackPixel[2] ?? 0) > 8) {
        bright = true;
        break;
      }
    }
    blackFrames = bright ? 0 : blackFrames + 1;
    if (blackFrames >= 45) enableSafeMode('black canvas after world was ready');
  } catch {
    // A driver that refuses readPixels should not keep paying for the probe.
    blackChecks = 90;
  }
}

const character = new Character();

// Primary hemispheric lighting: bright sky, warm ground bounce for natural daylight
const hemiLight = new THREE.HemisphereLight('#b2d4f2', '#827462', 2.2);
scene.add(hemiLight);

// Secondary ambient hemispheric light: subtle bounce light for depth and corner shading
// Provides subtle occlusion in crevices without expensive SSAO pass
const hemiAmbient = new THREE.HemisphereLight('#d4e6f8', '#6a5a4a', 0.45);
hemiAmbient.position.set(0, 1, 0);
scene.add(hemiAmbient);

scene.add(character.group);

// Dramatic warm afternoon sun angle creating authentic long shadows
const sun = new THREE.DirectionalLight('#fff0d6', 3.6);
sun.position.set(-320, 240, 220);
sun.castShadow = true;
sun.shadow.mapSize.width = quality.shadowMapSize;
sun.shadow.mapSize.height = quality.shadowMapSize;
sun.shadow.camera.near = 50;
sun.shadow.camera.far = 850;
const shadowSpan = 240;
sun.shadow.camera.left = -shadowSpan;
sun.shadow.camera.right = shadowSpan;
sun.shadow.camera.top = shadowSpan;
sun.shadow.camera.bottom = -shadowSpan;
const shadowBias = -0.00025;
const shadowNormalBias = 0.04;
sun.shadow.bias = shadowBias;
sun.shadow.normalBias = shadowNormalBias;
scene.add(sun);
scene.add(sun.target);

const requestedHour = Number(query.get('hour') ?? '14');
const timeOfDay = new TimeOfDay(
  {
    skyGeometry,
    sky,
    sun,
    hemiLight,
    hemiAmbient,
    sunDisk,
    sunCorona,
    moonDisk,
    moonCorona,
    fog,
    background,
    viewDistance: quality.viewDistance,
  },
  Number.isFinite(requestedHour) ? requestedHour : 14,
);
timeOfDay.apply(new THREE.Vector3());

let world: World | undefined;
let chunks: ChunkManager | undefined;
let nightEnabled: boolean | undefined;
let agentColliders: AgentColliders | undefined;
let npcs: NpcSystem | undefined;
let police: PoliceSystem | undefined;
let vehicleSimulation: VehicleSimulation | undefined;
let vehicleApi: VehicleSimulationApi | undefined;
const crime = new CrimeSystem();
const vehicles: Vehicle[] = [];

type EnterVehicleOptions = Parameters<VehicleCommands['enterVehicle']>[0];
type ExitVehicleOptions = Parameters<VehicleCommands['exitVehicle']>[0];

function modelUrl(path: string): string {
  const baseUrl = new URL(import.meta.env.BASE_URL, window.location.href);
  return new URL(path, baseUrl).href;
}

function loadVehicleVisual(vehicle: Vehicle): void {
  if (!chunks) return;
  // Late spawns must match the current time of day before their GLB materials merge.
  vehicle.setNight(nightEnabled ?? false);
  void vehicle
    .loadModel(chunks, modelUrl('models/vehicles/caceres-gt.glb'))
    .catch((error: unknown) => {
      logger.warn('Detailed vehicle model failed to load; keeping the built-in vehicle', {
        error: String(error),
      });
    });
}

let activeVehicle: Vehicle | null = null;
let initialVehiclePlaced = false;
let inVehicle = false;
let spacePressed = false;
let hornPressed = false;
let previousStars = 0;
const minimapVehicles: MinimapBlip[] = [];
const minimapPolice: MinimapBlip[] = [];
let showDebug = debugMode;
let showChunkBorders = debugMode;
let showColliderWireframes = false;
let showRoadWireframes = false;
let showLodBounds = false;
let noclipEnabled = false;
let frameCount = 0;
let frameWindowStart = performance.now();
let previousFrameTimestamp = frameWindowStart;
let maximumFrameMs = 0;
let lastStatsUpdate = frameWindowStart;
let physicsQueryMs = 0;
let actorUpdateMs = 0;
let cameraOcclusionMs = 0;
let npcAiMs = 0;
let streamingUpdateMs = 0;
let shadowRenderMs = 0;
let mainRenderMs = 0;
let renderUpdateMs = 0;
let mainDrawCallsCount = 0;
let mainTrianglesCount = 0;
let shadowDrawCallsCount = 0;
let shadowTrianglesCount = 0;
let noticeUntil = 0;
let bustCooldownUntil = 0;
let recklessSeconds = 0;
let focusInitialized = false;
const previousFocus = new THREE.Vector3();
const camFallbackDir = new THREE.Vector3();

interface DebugSnapshot {
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  readonly groundHeight: number | null;
  readonly loadedChunks: number;
  readonly pendingChunks: number;
  readonly colliderCount: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly worldMemoryMiB: number;
  readonly heapMemoryMiB: number | null;
  readonly agentsByLod: readonly [number, number, number];
  readonly vehicleSimulation: VehicleSimulationMetrics | null;
  readonly trafficEvents: {
    readonly followingBrakes: number;
    readonly roundaboutExits: number;
  } | null;
  readonly fps: number;
  readonly peakFrameMs: number;
  readonly systemTimesMs: {
    readonly physicsQuery: number;
    readonly actorUpdate: number;
    readonly cameraOcclusion: number;
    readonly npcAi: number;
    readonly streamingUpdate: number;
    readonly render: number;
  };
  readonly passBreakdown: {
    readonly mainDrawCalls: number;
    readonly mainTriangles: number;
    readonly shadowDrawCalls: number;
    readonly shadowTriangles: number;
    readonly totalDrawCalls: number;
    readonly totalTriangles: number;
    readonly cpuShadowMs: number;
    readonly cpuMainMs: number;
    readonly cpuRenderTotalMs: number;
    readonly gpuTimerSupported: boolean;
    readonly gpuShadowMs: number | null;
    readonly gpuMainMs: number | null;
    readonly gpuTotalMs: number | null;
    readonly blenderShadowStats: BlenderShadowStats | null;
  };
}

declare global {
  interface Window {
    __CTA_DEBUG__?: {
      teleport(x: number, z: number): void;
      setView(x: number, y: number, z: number, yaw: number, pitch: number): void;
      thirdPersonView(x: number, z: number, yaw?: number, pitch?: number): void;
      setShadowProfile(profile: ShadowLodProfile): void;
      metrics(): DebugSnapshot;
      vehicleApi?: VehicleSimulationApi;
      renderProfile?: () => unknown;
    };
  }
}

const debugConsole = new DebugConsole(
  requiredElement<HTMLElement>('#debug-console'),
  requiredElement<HTMLElement>('#debug-console-output'),
  requiredElement<HTMLFormElement>('#debug-console-form'),
  requiredElement<HTMLInputElement>('#debug-console-input'),
  {
    teleport: teleportToLandmark,
    spawnVehicle: spawnDebugVehicle,
    toggleNoclip: () => {
      noclipEnabled = !noclipEnabled;
      cameraRig.mode = noclipEnabled ? 'free' : 'thirdPerson';
      return `Cámara noclip ${noclipEnabled ? 'activada' : 'desactivada'}.`;
    },
    modifyMoney: (amount: number) => {
      const newBalance = currency.modifyBalance(amount, 'comando consola');
      return `Saldo ${amount >= 0 ? 'incrementado' : 'reducido'} en ${Math.abs(amount)} €. Nuevo saldo: ${newBalance} €`;
    },
    resetCurrency: () => {
      currency.reset();
      return 'Saldo reiniciado a 0 €';
    },
  },
);

function debugSnapshot(): DebugSnapshot {
  const position = character.position;
  const browserMemory = (performance as Performance & { memory?: { usedJSHeapSize: number } })
    .memory;
  return {
    position: { x: position.x, y: position.y, z: position.z },
    groundHeight: chunks?.groundHeightAt(position.x, position.z) ?? null,
    loadedChunks: chunks?.loadedCount ?? 0,
    pendingChunks: chunks?.pendingCount ?? 0,
    colliderCount: chunks?.colliderCount ?? 0,
    drawCalls: mainDrawCallsCount,
    triangles: mainTrianglesCount,
    worldMemoryMiB: chunks?.memoryMiB ?? 0,
    heapMemoryMiB: browserMemory ? browserMemory.usedJSHeapSize / (1024 * 1024) : null,
    agentsByLod: npcs?.lodCounts ?? [0, 0, 0],
    vehicleSimulation: vehicleSimulation?.metrics ?? null,
    trafficEvents: npcs
      ? {
          followingBrakes: npcs.diagnostics.followingBrakes,
          roundaboutExits: npcs.diagnostics.roundaboutExits,
        }
      : null,
    fps: Number(fpsLabel.textContent ?? 0),
    peakFrameMs: maximumFrameMs,
    systemTimesMs: {
      physicsQuery: physicsQueryMs,
      actorUpdate: actorUpdateMs,
      cameraOcclusion: cameraOcclusionMs,
      npcAi: npcAiMs,
      streamingUpdate: streamingUpdateMs,
      render: renderUpdateMs,
    },
    passBreakdown: {
      mainDrawCalls: mainDrawCallsCount,
      mainTriangles: mainTrianglesCount,
      shadowDrawCalls: shadowDrawCallsCount,
      shadowTriangles: shadowTrianglesCount,
      totalDrawCalls: mainDrawCallsCount + shadowDrawCallsCount,
      totalTriangles: mainTrianglesCount + shadowTrianglesCount,
      cpuShadowMs: shadowRenderMs,
      cpuMainMs: mainRenderMs,
      cpuRenderTotalMs: renderUpdateMs,
      gpuTimerSupported: timerExt !== null,
      gpuShadowMs,
      gpuMainMs,
      gpuTotalMs:
        gpuShadowMs !== null && gpuMainMs !== null
          ? gpuShadowMs + gpuMainMs
          : (gpuMainMs ?? gpuShadowMs),
      blenderShadowStats: chunks?.getBlenderShadowStats() ?? null,
    },
  };
}

function teleportForAudit(x: number, z: number): void {
  noclipEnabled = false;
  inVehicle = false;
  activeVehicle = null;
  cameraRig.resetFeel();
  cameraRig.mode = 'thirdPerson';
  const ground = chunks?.groundHeightAt(x, z);
  character.position.set(x, ground ?? character.position.y, z);
  character.group.visible = true;
  focusInitialized = false;
  cameraRig.setCameraPose(
    x,
    (ground ?? character.position.y) + 8,
    z + 9,
    cameraRig.getYaw(),
    -0.25,
  );
}

function setDebugFreeView(x: number, y: number, z: number, yaw: number, pitch: number): void {
  noclipEnabled = true;
  inVehicle = false;
  activeVehicle = null;
  cameraRig.resetFeel();
  cameraRig.mode = 'free';
  character.group.visible = false;
  cameraRig.setCameraPose(x, y, z, yaw, pitch);
}

function setThirdPersonAuditView(x: number, z: number, yaw = 2.07, pitch = -0.14): void {
  noclipEnabled = false;
  inVehicle = false;
  activeVehicle = null;
  cameraRig.resetFeel();
  cameraRig.mode = 'thirdPerson';
  const ground = chunks?.groundHeightAt(x, z);
  character.position.set(x, ground ?? character.position.y, z);
  character.group.visible = true;
  focusInitialized = false;
  cameraRig.setCameraPose(x, (ground ?? character.position.y) + 2.6, z + 7.5, yaw, pitch);
}

if (debugMode) {
  window.__CTA_DEBUG__ = {
    teleport: teleportForAudit,
    setView: setDebugFreeView,
    thirdPersonView: setThirdPersonAuditView,
    setShadowProfile: (profile) => chunks?.setShadowProfile(profile),
    metrics: debugSnapshot,
    get vehicleApi() {
      return vehicleApi;
    },
    renderProfile: () => {
      const buckets = new Map<
        string,
        {
          meshes: number;
          instancedCalls: number;
          instances: number;
          tris: number;
          castShadowMeshes: number;
          castShadowTris: number;
        }
      >();
      scene.traverse((obj) => {
        const node = obj as unknown as {
          isMesh?: boolean;
          isInstancedMesh?: boolean;
          count?: number;
          visible?: boolean;
          castShadow?: boolean;
          receiveShadow?: boolean;
          name?: string;
          parent?: { visible?: boolean; name?: string } | null;
          geometry?: {
            index?: { count: number } | null;
            attributes?: { position?: { count: number } };
          };
          material?:
            | {
                name?: string;
                type?: string;
                colorWrite?: boolean;
                roughness?: number;
                vertexColors?: boolean;
                map?: { image?: { width?: number; height?: number } } | null;
              }
            | Array<{
                name?: string;
                type?: string;
                colorWrite?: boolean;
                roughness?: number;
                vertexColors?: boolean;
                map?: { image?: { width?: number; height?: number } } | null;
              }>;
        };
        if (!node.isMesh) return;
        let cur: {
          visible?: boolean;
          parent?: { visible?: boolean; name?: string } | null;
        } | null = node;
        let ancestorHidden = false;
        while (cur) {
          if (cur.visible === false) {
            ancestorHidden = true;
            break;
          }
          cur = cur.parent ?? null;
        }
        if (ancestorHidden) return;
        const posCount = node.geometry?.attributes?.position?.count ?? 0;
        const baseTris = node.geometry?.index
          ? Math.round(node.geometry.index.count / 3)
          : Math.round(posCount / 3);
        const instCount = node.isInstancedMesh ? (node.count ?? 0) : 1;
        if (node.isInstancedMesh && instCount <= 0) return;
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        const firstMat = mats[0];
        const matTag = firstMat
          ? firstMat.colorWrite === false
            ? 'shadowProxy(colorWrite=false)'
            : `${firstMat.type ?? 'mat'}:${firstMat.name || ''}:r=${firstMat.roughness ?? ''}:vc=${Boolean(firstMat.vertexColors)}:tex=${firstMat.map?.image?.width ?? 0}x${firstMat.map?.image?.height ?? 0}:m=${mats.length}`
          : 'nomat';
        const key = `${node.isInstancedMesh ? 'INST' : 'MESH'}|${node.parent?.name || '-'}|${node.name || '-'}|${matTag}|cast=${Boolean(node.castShadow)}|recv=${Boolean(node.receiveShadow)}`;
        const prev = buckets.get(key) ?? {
          meshes: 0,
          instancedCalls: 0,
          instances: 0,
          tris: 0,
          castShadowMeshes: 0,
          castShadowTris: 0,
        };
        prev.meshes += 1;
        if (node.isInstancedMesh) prev.instancedCalls += 1;
        prev.instances += instCount;
        prev.tris += baseTris * instCount;
        if (node.castShadow) {
          prev.castShadowMeshes += 1;
          prev.castShadowTris += baseTris * instCount;
        }
        buckets.set(key, prev);
      });
      return Array.from(buckets.entries())
        .map(([key, v]) => ({ key, ...v }))
        .sort((a, b) => b.meshes - a.meshes);
    },
  };
}

function normalizeLandmarkQuery(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es-ES')
    .trim();
}

async function teleportToLandmark(query: string): Promise<string> {
  const response = await fetch(
    new URL(
      'data/landmarks/landmarks.json',
      new URL(import.meta.env.BASE_URL, window.location.href),
    ),
  );
  if (!response.ok) throw new Error(`no se pudo leer el catálogo de hitos (${response.status}).`);
  const catalog = (await response.json()) as {
    landmarks: {
      id: string;
      name: string;
      position?: { localMeters?: readonly [number, number] };
    }[];
  };
  const normalized = normalizeLandmarkQuery(query);
  const landmark = catalog.landmarks.find(
    (item) =>
      normalizeLandmarkQuery(item.id) === normalized ||
      normalizeLandmarkQuery(item.name) === normalized,
  );
  const point = landmark?.position?.localMeters;
  if (!landmark || !point)
    throw new Error(`no encuentro el hito «${query}» con coordenadas disponibles.`);
  teleportForAudit(point[0], point[1]);
  return `Teletransporte: ${landmark.name}.`;
}

function spawnDebugVehicle(): string {
  if (!world || !chunks) throw new Error('el mundo físico todavía no está listo.');
  const position = character.position;
  const x = position.x + 4;
  const z = position.z;
  const height = chunks.groundHeightAt(x, z) ?? position.y;
  const vehicle = new Vehicle(world, x, height, z, cameraRig.getYaw());
  vehicles.push(vehicle);
  scene.add(vehicle.group);
  loadVehicleVisual(vehicle);
  world.updateSceneQueries();
  return 'Vehículo de pruebas creado a 4 m del jugador.';
}

/** Command behind VehicleSimulationApi.enterVehicle. */
function enterControlledVehicle(options?: EnterVehicleOptions): boolean {
  if (inVehicle || !chunks) return false;
  const origin = options?.position
    ? new THREE.Vector3(options.position.x, character.position.y, options.position.z)
    : character.position;
  const maxDistance = options?.maxDistance ?? 3;
  let nearest: Vehicle | null = null;

  if (options?.id !== undefined) {
    const candidate = vehicles[options.id];
    if (candidate && candidate.position.distanceTo(origin) <= maxDistance) nearest = candidate;
  } else {
    let best = maxDistance;
    for (const vehicle of vehicles) {
      const distance = vehicle.position.distanceTo(origin);
      if (distance >= best) continue;
      best = distance;
      nearest = vehicle;
    }
    if (!nearest && options?.position === undefined && npcs && world) {
      const claimed = npcs.claimVehicle(origin, Math.max(maxDistance, 4.5));
      if (claimed) {
        const stolen = new Vehicle(
          world,
          claimed.x,
          claimed.y,
          claimed.z,
          claimed.heading,
          claimed.color,
        );
        vehicles.push(stolen);
        scene.add(stolen.group);
        stolen.chassisBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
        stolen.chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
        loadVehicleVisual(stolen);
        world.updateSceneQueries();
        nearest = stolen;
        if (crime.report('vehicleTheft', claimed.x, claimed.z)) {
          npcs.alarm(claimed.x, claimed.z);
          showNotice(t('notice.vehicleTheft'), performance.now());
        }
      }
    }
  }

  if (!nearest) {
    if (options === undefined) showNotice(t('notice.noVehicle'), performance.now(), 1600);
    return false;
  }
  inVehicle = true;
  activeVehicle = nearest;
  character.position.copy(nearest.position);
  character.group.visible = false;
  // Keep the camera behind the nose after entering an already moving vehicle.
  cameraRig.setYaw(nearest.heading + Math.PI);
  vehicleSimulation?.notifyEntered(nearest);
  return true;
}

/** Command behind VehicleSimulationApi.exitVehicle. */
function exitControlledVehicle(options?: ExitVehicleOptions): boolean {
  if (!inVehicle || !activeVehicle || !chunks) return false;
  const sideSign = options?.side === 'left' ? -1 : 1;
  const side = new THREE.Vector3(1.8 * sideSign, 0, 0).applyQuaternion(
    activeVehicle.group.quaternion,
  );
  let exitPos = activeVehicle.position.clone().add(side);
  if (chunks.collidesWithBuilding(exitPos.x, exitPos.z, 0.4)) {
    exitPos = activeVehicle.position.clone().sub(side);
  }
  character.position.copy(exitPos);
  const height = chunks.groundHeightAt(character.position.x, character.position.z);
  if (height !== undefined) character.position.y = height;
  vehicleSimulation?.notifyExited(activeVehicle);
  inVehicle = false;
  activeVehicle = null;
  character.group.visible = true;
  cameraRig.mode = 'thirdPerson';
  return true;
}

function updateDebugModeLabel(): void {
  debugModesLabel.textContent = `F5 colisiones ${showColliderWireframes ? 'ON' : 'OFF'} · F6 calzadas ${showRoadWireframes ? 'ON' : 'OFF'} · F7 LOD ${showLodBounds ? 'ON' : 'OFF'} · F8 sombras ${showShadows ? 'ON' : 'OFF'} · F9 city kit ${cityKitEnabled ? 'ON' : 'OFF'}`;
}

updateDebugModeLabel();

function showNotice(message: string, timestamp: number, durationMs = 3000): void {
  noticeLabel.textContent = message;
  noticeLabel.hidden = false;
  noticeUntil = timestamp + durationMs;
}

function handleBust(timestamp: number): void {
  bustCooldownUntil = timestamp + 4000;
  crime.reset();
  audio.playBusted();
  cameraRig.addTrauma(0.5);
  if (activeVehicle) vehicleSimulation?.notifyExited(activeVehicle);
  inVehicle = false;
  activeVehicle = null;
  character.group.visible = true;
  character.position.set(0, chunks?.groundHeightAt(0, 0) ?? 0, 0);
  cameraRig.mode = 'thirdPerson';
  focusInitialized = false;
  showNotice(t('notice.busted'), timestamp, 3500);
  logger.info('Player busted', { stars: crime.stars });
}

function updateDebug(timestamp: number): void {
  if (!chunks || timestamp - lastStatsUpdate < 250) return;
  chunksLabel.textContent = `${chunks.loadedCount} cargados · ${chunks.pendingCount} en cola · ${chunks.failures} errores`;
  collidersLabel.textContent = String(chunks.colliderCount);
  drawCallsLabel.textContent = String(renderer.info.render.calls);
  trianglesLabel.textContent = renderer.info.render.triangles.toLocaleString('es-ES');
  memoryLabel.textContent = `≈ ${chunks.memoryMiB.toFixed(1)} MiB`;
  const browserMemory = (performance as Performance & { memory?: { usedJSHeapSize: number } })
    .memory;
  heapMemoryLabel.textContent = browserMemory
    ? `≈ ${(browserMemory.usedJSHeapSize / (1024 * 1024)).toFixed(1)} MiB`
    : 'n/d';
  systemTimesLabel.textContent = `física ${physicsQueryMs.toFixed(2)} · jugador ${actorUpdateMs.toFixed(2)} · streaming ${streamingUpdateMs.toFixed(2)} · render ${renderUpdateMs.toFixed(2)} ms`;
  const agents = npcs?.counts;
  agentsLabel.textContent = agents
    ? `${agents.pedestrians} peatones · ${agents.vehicles} coches`
    : 'cargando red viaria…';
  agentsLodLabel.textContent = (npcs?.lodCounts ?? [0, 0, 0]).join(' / ');
  const stars = crime.stars;
  wantedLabel.textContent = stars > 0 ? `${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}` : '—';
  // Update currency display
  const balance = currency.getBalance();
  balanceLabel.textContent = `${balance} €`;
  statusLabel.textContent = `${
    chunks.loadedCount > 0
      ? 'Edificios, calles y terreno MDT05 en streaming'
      : 'Preparando la ciudad desde datos oficiales…'
  }${safeRenderMode ? ' · modo compatibilidad' : ''}`;
  if (noticeUntil > 0 && timestamp >= noticeUntil) {
    noticeLabel.hidden = true;
    noticeUntil = 0;
  }
  lastStatsUpdate = timestamp;
}

const loop = new FixedStepLoop(
  [],
  (interpolation, frameSeconds, timestamp) => {
    void interpolation;
    // Rapier raycasts (vehicle suspension, camera occlusion) need an up-to-date
    // query pipeline before any of this frame's collider consumers run.
    let systemStart = debugMode ? performance.now() : 0;
    chunks?.refreshPhysicsQueries();
    if (debugMode) physicsQueryMs = performance.now() - systemStart;
    systemStart = debugMode ? performance.now() : 0;
    const rawFrameMs = Math.max(0, timestamp - previousFrameTimestamp);
    previousFrameTimestamp = timestamp;
    maximumFrameMs = Math.max(maximumFrameMs, rawFrameMs);
    let driveInput: VehicleDriveInput = NEUTRAL_DRIVE_INPUT;
    if (inVehicle && activeVehicle) {
      driveInput = {
        forward: input.isPressed('moveForward'),
        backward: input.isPressed('moveBack'),
        left: input.isPressed('moveLeft'),
        right: input.isPressed('moveRight'),
        handbrake: spacePressed,
      };
    }
    // One Rapier step for every dynamic chassis, including parked traffic cars.
    vehicleSimulation?.step(frameSeconds, inVehicle ? activeVehicle : null, driveInput);
    const focus = inVehicle && activeVehicle ? activeVehicle.position : character.position;
    let playerSpeed = 0;
    if (focusInitialized)
      playerSpeed = Math.min(focus.distanceTo(previousFocus) / Math.max(frameSeconds, 1 / 120), 25);
    previousFocus.copy(focus);
    focusInitialized = true;
    if (inVehicle && activeVehicle) playerSpeed = activeVehicle.speed;
    if (inVehicle && activeVehicle) {
      audio.updateVehicleEngine(
        true,
        activeVehicle.speed,
        driveInput.forward || driveInput.backward,
      );
      const isSkidding =
        (driveInput.handbrake && activeVehicle.speed > 3) ||
        ((driveInput.left || driveInput.right) && activeVehicle.speed > 9);
      audio.updateSkid(isSkidding);
      audio.setHorn(hornPressed);
      if (debugMode) actorUpdateMs = performance.now() - systemStart;
      const camStart = debugMode ? performance.now() : 0;
      cameraRig.mode = 'thirdPerson';
      const forwardSpeed = Math.abs(activeVehicle.forwardSpeed());
      const steer = (driveInput.right ? 1 : 0) - (driveInput.left ? 1 : 0);
      cameraRig.setSpeedFov(forwardSpeed);
      // Fixed debug views must not inherit gameplay look-ahead or target height.
      if (!debugMode)
        cameraRig.setFeel(activeVehicle.heading, Math.min(forwardSpeed * 0.16, 4.5), steer, 0.8);
      cameraRig.update(frameSeconds, activeVehicle.position);
      const vh = chunks?.groundHeightAt(camera.position.x, camera.position.z);
      if (vh !== undefined && camera.position.y < vh + 0.5) camera.position.y = vh + 0.5;
      if (chunks?.collidesWithBuilding(camera.position.x, camera.position.z, 0)) {
        camFallbackDir.copy(camera.position).sub(activeVehicle.position);
        const dist = camFallbackDir.length();
        if (dist > 0.1) {
          camFallbackDir.normalize();
          for (let i = 0; i < 8; i += 1) {
            camera.position
              .copy(activeVehicle.position)
              .addScaledVector(camFallbackDir, dist * (1 - (i + 1) / 9));
            if (!chunks.collidesWithBuilding(camera.position.x, camera.position.z, 0)) break;
          }
        }
      }
      if (debugMode) cameraOcclusionMs = performance.now() - camStart;
    } else if (cameraRig.mode === 'thirdPerson') {
      cameraRig.resetFov();
      audio.updateVehicleEngine(false, 0, false);
      audio.updateSkid(false);
      audio.setHorn(false);
      const groundHere = chunks?.groundHeightAt(character.position.x, character.position.z);
      if (groundHere !== undefined) {
        character.update(frameSeconds, input, chunks, cameraRig.getYaw(), spacePressed);
        if (character.stepTriggered) audio.playFootstep();
        // The character is scripted (not a Rapier body), so resolve agent overlap here.
        npcs?.resolveCollision(character.position, 0.35);
        police?.resolveCollision(character.position, 0.35);
      }
      if (debugMode) actorUpdateMs = performance.now() - systemStart;
      const camStart = debugMode ? performance.now() : 0;
      if (!debugMode)
        cameraRig.setFeel(character.group.rotation.y, Math.min(playerSpeed * 0.18, 1.4), 0, 1.1);
      cameraRig.update(frameSeconds, character.position);
      const ch = chunks?.groundHeightAt(camera.position.x, camera.position.z);
      if (ch !== undefined && camera.position.y < ch + 0.5) camera.position.y = ch + 0.5;
      // Safety: if the camera ended up inside a building footprint, pull it toward the character.
      if (chunks?.collidesWithBuilding(camera.position.x, camera.position.z, 0)) {
        camFallbackDir.copy(camera.position).sub(character.position);
        const dist = camFallbackDir.length();
        if (dist > 0.1) {
          camFallbackDir.normalize();
          for (let i = 0; i < 8; i += 1) {
            camera.position
              .copy(character.position)
              .addScaledVector(camFallbackDir, dist * (1 - (i + 1) / 9));
            if (!chunks.collidesWithBuilding(camera.position.x, camera.position.z, 0)) break;
          }
        }
        const ch2 = chunks.groundHeightAt(camera.position.x, camera.position.z);
        if (ch2 !== undefined && camera.position.y < ch2 + 0.5) camera.position.y = ch2 + 0.5;
      }
      if (debugMode) cameraOcclusionMs = performance.now() - camStart;
    } else {
      audio.updateVehicleEngine(false, 0, false);
      audio.updateSkid(false);
      audio.setHorn(false);
      if (debugMode) actorUpdateMs = performance.now() - systemStart;
      const camStart = debugMode ? performance.now() : 0;
      cameraRig.update(frameSeconds);
      character.position.copy(camera.position);
      const characterGround = chunks?.groundHeightAt(character.position.x, character.position.z);
      if (characterGround !== undefined) character.position.y = characterGround;
      if (debugMode) cameraOcclusionMs = performance.now() - camStart;
    }
    if (cameraRig.mode === 'free' && !noclipEnabled) {
      camera.position.x = THREE.MathUtils.clamp(camera.position.x, -500, 500);
      camera.position.z = THREE.MathUtils.clamp(camera.position.z, -500, 500);
      const groundHeight = chunks?.groundHeightAt(camera.position.x, camera.position.z);
      if (groundHeight !== undefined) camera.position.y = groundHeight + 1.7;
    }
    timeOfDay.advance(frameSeconds);
    timeOfDay.apply(focus);
    const shouldBeNight = timeOfDay.hour >= 19 || timeOfDay.hour < 7;
    // The baked map is a daylight capture; night keeps its dark mood without it.
    const desiredEnvironment = shouldBeNight ? null : skyEnvMap;
    if (scene.environment !== desiredEnvironment) scene.environment = desiredEnvironment;
    const daylight = Math.max(0, Math.sin(((timeOfDay.hour - 6) / 12) * Math.PI));
    cloudGroup.position.copy(focus);
    cloudGroup.visible = daylight > 0.12;
    cloudMaterial.opacity = 0.62 * Math.min(1, daylight * 1.6);
    const nightFactor = 1 - daylight;
    character.setLantern(nightFactor > 0.25);
    stars.position.copy(focus);
    stars.visible = nightFactor > 0.15;
    starMaterial.opacity = 0.85 * Math.min(1, nightFactor * 1.4);
    if (chunks && nightEnabled !== shouldBeNight) {
      nightEnabled = shouldBeNight;
      chunks.setNight(shouldBeNight);
      for (const car of vehicles) car.setNight(shouldBeNight);
      npcs?.setNight(shouldBeNight);
      bloomPass.strength = shouldBeNight ? 1.1 : 0.22;
      bloomPass.radius = shouldBeNight ? 0.55 : 0.38;
      bloomPass.threshold = shouldBeNight ? 0.5 : 0.53;
    }

    const aiStart = debugMode ? performance.now() : 0;
    if (npcs && chunks) npcs.update(frameSeconds, focus, camera, chunks);
    if (police && chunks) {
      police.update(frameSeconds, crime.stars, focus, camera, chunks);
      crime.update(frameSeconds, police.nearestDistance(focus), playerSpeed);
      if (crime.busted && timestamp > bustCooldownUntil) handleBust(timestamp);
    }
    if (crime.stars > previousStars) {
      audio.playCrimeAlert();
    }
    previousStars = crime.stars;
    audio.updatePoliceSiren(crime.stars, police ? police.nearestDistance(focus) : 999);
    if (debugMode) npcAiMs = performance.now() - aiStart;

    if (
      npcs &&
      inVehicle &&
      activeVehicle &&
      activeVehicle.speed > 6 &&
      npcs.checkVehicleImpact(activeVehicle.position)
    ) {
      if (crime.report('pedestrianImpact', activeVehicle.position.x, activeVehicle.position.z)) {
        npcs.alarm(activeVehicle.position.x, activeVehicle.position.z);
        showNotice(t('notice.pedestrianImpact'), timestamp);
        audio.playCollision(0.8);
        cameraRig.addTrauma(0.55);
      }
    }
    if (inVehicle && activeVehicle && activeVehicle.speed > 16) {
      recklessSeconds += frameSeconds;
      if (recklessSeconds > 2.5 && crime.report('recklessDriving', focus.x, focus.z))
        recklessSeconds = 0;
    } else {
      recklessSeconds = 0;
    }

    if (npcs) npcs.getVehiclePositions(minimapVehicles);
    if (police) police.getPatrolPositions(minimapPolice);
    minimap.update(
      focus.x,
      focus.z,
      cameraRig.getYaw(),
      inVehicle,
      crime.stars,
      minimapVehicles,
      minimapPolice,
      frameSeconds,
    );

    systemStart = debugMode ? performance.now() : 0;
    chunks?.update(camera, timestamp);
    if (debugMode) streamingUpdateMs = performance.now() - systemStart;
    // The initial vehicle is created before chunk heights exist; place it as soon
    // as streaming publishes the spawn height so it cannot fall through the map.
    const initialVehicle = vehicles[0];
    if (!initialVehiclePlaced && initialVehicle && chunks) {
      const ground = chunks.groundHeightAt(8, 8);
      if (ground !== undefined) {
        initialVehicle.teleport(8, ground, 8, 0);
        initialVehiclePlaced = true;
      }
    }
    pollGpuQueries();
    if (renderer.shadowMap.enabled) {
      if (!shadowTriggerPoints.parent) {
        scene.add(shadowTriggerPoints);
        sun.layers.enable(SHADOW_TRIGGER_LAYER);
        shadowTriggerPoints.onBeforeRender = () => {
          if (!runShadowCaptureOnTrigger) return;
          shadowDriverCamera.layers.enable(0);
          shadowDriverCamera.layers.enable(SHADOW_PROXY_LAYER);
          renderer.info.reset();
          renderer.shadowMap.needsUpdate = true;
          const shadowStart = debugMode ? performance.now() : 0;
          const shadowQuery = beginGpuTimer();
          (
            renderer.shadowMap as unknown as {
              render(lights: THREE.Light[], s: THREE.Scene, c: THREE.Camera): void;
            }
          ).render([sun], scene, shadowDriverCamera);
          endGpuTimer(shadowQuery, 'shadow');
          if (debugMode) shadowRenderMs = performance.now() - shadowStart;
          shadowDrawCallsCount = renderer.info.render.calls;
          shadowTrianglesCount = renderer.info.render.triangles;
          shadowDriverCamera.layers.set(SHADOW_TRIGGER_LAYER);
          renderer.shadowMap.needsUpdate = false;
        };
      }

      const savedBg = scene.background;
      const savedFog = scene.fog;
      const savedAutoClear = renderer.autoClear;
      const savedAutoReset = renderer.info.autoReset;
      scene.background = null;
      scene.fog = null;
      renderer.autoClear = false;
      renderer.info.autoReset = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = false;
      runShadowCaptureOnTrigger = true;
      renderer.setRenderTarget(shadowDummyTarget);
      renderer.render(scene, shadowDriverCamera);
      runShadowCaptureOnTrigger = false;
      renderer.setRenderTarget(null);
      scene.background = savedBg;
      scene.fog = savedFog;
      renderer.autoClear = savedAutoClear;
      renderer.info.autoReset = savedAutoReset;
    } else {
      renderer.shadowMap.autoUpdate = false;
      shadowRenderMs = 0;
      shadowDrawCallsCount = 0;
      shadowTrianglesCount = 0;
    }

    systemStart = debugMode ? performance.now() : 0;
    const mainQuery = beginGpuTimer();
    if (safeRenderMode) renderer.render(scene, camera);
    else composer.render();
    endGpuTimer(mainQuery, 'main');
    checkBlackFrame();
    if (debugMode) {
      mainRenderMs = performance.now() - systemStart;
      renderUpdateMs = shadowRenderMs + mainRenderMs;
    }
    mainDrawCallsCount = renderer.info.render.calls;
    mainTrianglesCount = renderer.info.render.triangles;
    frameCount += 1;
    if (timestamp - frameWindowStart >= 500) {
      fpsLabel.textContent = String(
        Math.round((frameCount * 1000) / (timestamp - frameWindowStart)),
      );
      frameLabel.textContent = `${maximumFrameMs.toFixed(1)} ms`;
      frameCount = 0;
      frameWindowStart = timestamp;
      maximumFrameMs = 0;
    }
    updateDebug(timestamp);
  },
  1 / 60,
  5,
  (error, consecutiveErrors) => {
    enableSafeMode(error instanceof Error ? error.message : 'render loop error');
    if (consecutiveErrors >= 5) {
      showRenderFailure(
        'El juego encontró un error repetido al dibujar la escena. Recarga la página o abre el enlace con ?safe=1.',
      );
    }
  },
);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

window.addEventListener('keydown', (event: KeyboardEvent) => {
  if (!debugMode) {
    if (event.code !== 'F4') return;
    event.preventDefault();
    showDebug = !showDebug;
    debugPanel.classList.toggle('is-hidden', !showDebug);
    chunks?.setDebugBorders(showDebug);
    return;
  }
  if (event.code === 'Escape' && debugConsole.isOpen) {
    debugConsole.setOpen(false);
    return;
  }
  if (debugConsole.isInputFocused) return;
  switch (event.code) {
    case 'F3':
      event.preventDefault();
      showDebug = !showDebug;
      debugPanel.classList.toggle('is-hidden', !showDebug);
      break;
    case 'F4':
      event.preventDefault();
      showChunkBorders = !showChunkBorders;
      chunks?.setDebugBorders(showChunkBorders);
      break;
    case 'F5':
      event.preventDefault();
      showColliderWireframes = !showColliderWireframes;
      chunks?.setDebugColliders(showColliderWireframes);
      break;
    case 'F6':
      event.preventDefault();
      showRoadWireframes = !showRoadWireframes;
      chunks?.setDebugRoadSurfaces(showRoadWireframes);
      break;
    case 'F7':
      event.preventDefault();
      showLodBounds = !showLodBounds;
      chunks?.setDebugLodBounds(showLodBounds);
      break;
    case 'F8':
      event.preventDefault();
      showShadows = !showShadows;
      renderer.shadowMap.enabled = showShadows;
      break;
    case 'F9':
      event.preventDefault();
      debugConsole.append(
        cityKitEnabled
          ? 'F9: city kit GLB activo. Añade ?citykit=0 para comparar con el mobiliario procedural.'
          : 'F9: city kit desactivado (?citykit=0). Recarga sin ese parámetro para volver a los GLB.',
      );
      debugConsole.setOpen(true);
      break;
    case 'Backquote':
      event.preventDefault();
      debugConsole.toggle();
      break;
    default:
      return;
  }
  updateDebugModeLabel();
});

canvas.addEventListener('click', () => {
  input.requestPointerLock();
  audio.resume();
});
window.addEventListener('pointerdown', () => audio.resume(), { once: true });
window.addEventListener('keydown', (event: KeyboardEvent) => {
  audio.resume();
  if (event.code === 'KeyH') hornPressed = true;
  if (event.code === 'KeyM') {
    const isMuted = audio.toggleMute();
    showNotice(isMuted ? t('notice.audioMuted') : t('notice.audioUnmuted'), performance.now());
  }
  if (event.code === 'Space') {
    spacePressed = true;
    event.preventDefault();
  }
  if (event.code === 'KeyE') {
    const changed = inVehicle
      ? (vehicleApi?.exitVehicle() ?? false)
      : (vehicleApi?.enterVehicle() ?? false);
    if (!changed && !vehicleApi) showNotice(t('notice.noVehicle'), performance.now(), 1600);
  }
});
window.addEventListener('keyup', (event: KeyboardEvent) => {
  if (event.code === 'Space') spacePressed = false;
  if (event.code === 'KeyH') hornPressed = false;
});
window.addEventListener('pagehide', () => {
  loop.stop();
  input.dispose();
  npcs?.dispose();
  police?.dispose();
  agentColliders?.dispose();
  chunks?.close();
  shadowDummyTarget.dispose();
  shadowTriggerGeometry.dispose();
  shadowTriggerMaterial.dispose();
  renderer.dispose();
});

const worldParam = query.get('world');
const requestedWorld =
  worldParam === 'cc-prototype' ||
  worldParam === 'cc-blender-sector' ||
  worldParam === 'cc-blender-staging'
    ? worldParam
    : 'cc-monumental';
const buildingPipelineParam = query.get('buildings') === 'blender' ? 'blender-library' : undefined;
const rawBudget = query.get('budget');
const requestedBudget =
  rawBudget === '600k' || rawBudget === '1200k' || rawBudget === '2000k' ? rawBudget : '1200k';
const rawShadowProfile = query.get('shadowProfile');
const requestedShadowProfile: ShadowLodProfile =
  rawShadowProfile === 'wide' || rawShadowProfile === 'balanced' || rawShadowProfile === 'proxy'
    ? rawShadowProfile
    : 'proxy';

async function initializeWorld(): Promise<void> {
  world = await createPhysicsWorld();
  agentColliders = new AgentColliders(world);
  const worldBaseUrl = new URL(import.meta.env.BASE_URL, window.location.href);
  const manifestUrl = new URL(`world/${requestedWorld}/manifest.json`, worldBaseUrl);
  chunks = new ChunkManager(
    scene,
    world,
    manifestUrl,
    worldBaseUrl,
    cityKitEnabled,
    requestedBudget,
    buildingPipelineParam,
    requestedShadowProfile,
  );
  cameraRig.occlusion = (origin, dir, maxDist) =>
    chunks?.cameraOcclusion(origin, dir, maxDist) ?? maxDist;
  chunks.events.on('chunkLoaded', ({ id, lod }) =>
    logger.debug('Terrain chunk loaded', { id, lod }),
  );
  chunks.events.on('chunkUnloaded', ({ id }) => logger.debug('Terrain chunk unloaded', { id }));
  await chunks.initialize();
  const startHeight = chunks.groundHeightAt(0, 0);
  if (startHeight !== undefined) character.position.y = startHeight;
  if (world) {
    vehicleSimulation = new VehicleSimulation(world, vehicles);
    vehicleApi = vehicleSimulation.createApi(
      {
        enterVehicle: (options) => enterControlledVehicle(options),
        exitVehicle: (options) => exitControlledVehicle(options),
      },
      () => activeVehicle,
    );
    const spawnH = chunks.groundHeightAt(8, 8) ?? 0;
    const vehicle = new Vehicle(world, 8, spawnH, 8, 0);
    vehicles.push(vehicle);
    scene.add(vehicle.group);
    // The chassis collider was created outside TerrainColliders.
    world.updateSceneQueries();
  }
  await chunks.prepareRenderer(renderer, camera);
  chunks.setDebugBorders(showDebug);
  void character
    .loadModel(chunks, modelUrl('models/characters/caceres-pedestrian.glb'))
    .catch((error: unknown) => {
      logger.warn('Detailed player model failed to load; keeping the built-in character', {
        error: String(error),
      });
    });
  for (const vehicle of vehicles) loadVehicleVisual(vehicle);
  statusLabel.textContent = 'Ciudad lista · WASD camina · clic captura el ratón';
  document.getElementById('loading-screen')?.classList.add('is-hidden');
  worldReady = true;
  logger.info('World streaming initialized', { region: requestedWorld, stepHz: 60, lods: 3 });
  void initializeNpcs(worldBaseUrl).catch((error: unknown) => {
    agentsLabel.textContent = 'sin red viaria';
    logger.warn('Traffic initialization failed', { error: String(error) });
  });
}

async function initializeNpcs(worldBaseUrl: URL): Promise<void> {
  // Deferred until the visible world is ready: the road graph is ~30 MB and
  // must not block the first rendered frame.
  const url = new URL('world/cc-monumental/road-network.json', worldBaseUrl);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`road-network.json HTTP ${response.status}`);
  const network = (await response.json()) as RoadNetwork;
  const graph = new RoadGraph(network);
  npcs = new NpcSystem(
    graph,
    {
      pedestrians: Math.round(150 * quality.populationDensity),
      vehicles: Math.round(60 * quality.populationDensity),
    },
    agentColliders,
  );
  scene.add(npcs.group);
  npcs.setNight(timeOfDay.hour >= 19 || timeOfDay.hour < 7);
  police = new PoliceSystem(graph, agentColliders);
  scene.add(police.group);
  if (chunks) {
    void chunks
      .loadModel(modelUrl('models/characters/caceres-pedestrian.glb'), 60)
      .then((gltf) => npcs?.setPedestrianModel(gltf))
      .catch((error: unknown) => {
        logger.warn('Detailed pedestrian model failed to load; keeping the built-in crowd', {
          error: String(error),
        });
      });
    void chunks
      .loadModel(modelUrl('models/vehicles/caceres-gt-traffic.glb'), 60)
      .then((gltf) => npcs?.setVehicleModel(gltf))
      .catch((error: unknown) => {
        logger.warn('Traffic vehicle model failed to load; keeping the built-in sedans', {
          error: String(error),
        });
      });
    void chunks
      .loadModel(modelUrl('models/vehicles/caceres-gt-police.glb'), 60)
      .then((gltf) => police?.setVehicleModel(gltf))
      .catch((error: unknown) => {
        logger.warn('Police vehicle model failed to load; keeping the built-in patrol cars', {
          error: String(error),
        });
      });
  }
  logger.info('Traffic and pedestrians initialized', {
    nodes: graph.nodeCount,
    segments: graph.segments.length,
    density: quality.populationDensity,
  });
}

void initializeWorld().catch((error: unknown) => {
  statusLabel.textContent =
    error instanceof Error
      ? `No se pudo iniciar el mundo: ${error.message}`
      : 'No se pudo iniciar el mundo.';
  logger.error('World initialization failed', { error: String(error) });
});
loop.start();
