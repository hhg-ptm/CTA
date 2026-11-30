import * as THREE from 'three';
import type { RoadSurfaceStyle } from './types';

// Stronger contrast between surfaces so the player can read sidewalk edges,
// crossings and intersections at a glance while driving.
const ROAD_PALETTES: Record<
  Exclude<RoadSurfaceStyle, 'marking'>,
  readonly [number, number, number]
> = {
  asphalt: [52, 56, 64],
  stone: [178, 180, 176],
  sidewalk: [216, 216, 210],
  concrete: [160, 164, 166],
  earth: [172, 134, 94],
};

// Albedo alone reads as painted paper on nearby paving. A tangent-space normal
// and roughness map, derived from the same deterministic canvas, give granite
// joints and asphalt aggregate real relief without new assets or UV changes.
const NORMAL_STRENGTH: Record<Exclude<RoadSurfaceStyle, 'marking'>, number> = {
  asphalt: 0.55,
  stone: 1.5,
  sidewalk: 1.1,
  concrete: 0.8,
  earth: 0.9,
};
const ROUGHNESS_LEVEL: Record<Exclude<RoadSurfaceStyle, 'marking'>, number> = {
  asphalt: 232,
  stone: 224,
  sidewalk: 218,
  concrete: 226,
  earth: 246,
};

export function createRoadMaterials(): Map<RoadSurfaceStyle, THREE.MeshStandardMaterial> {
  const materials = new Map<RoadSurfaceStyle, THREE.MeshStandardMaterial>();
  for (const style of ['asphalt', 'stone', 'sidewalk', 'concrete', 'earth'] as const) {
    const texture = makeRoadTexture(style);
    const detail = deriveRoadDetail(style, texture.image as HTMLCanvasElement);
    materials.set(
      style,
      new THREE.MeshStandardMaterial({
        map: texture,
        normalMap: detail.normalMap,
        normalScale: new THREE.Vector2(NORMAL_STRENGTH[style], NORMAL_STRENGTH[style]),
        roughnessMap: detail.roughnessMap,
        vertexColors: true,
        roughness: 1,
        side: THREE.DoubleSide,
      }),
    );
  }
  materials.set(
    'marking',
    new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.8,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  return materials;
}

export function createRoadPropMaterial(kind: string): THREE.MeshStandardMaterial {
  if (kind === 'street_lamp' || kind === 'street_lamp_modern') {
    return new THREE.MeshStandardMaterial({
      color: '#26292b',
      roughness: 0.6,
      metalness: 0.65,
      emissive: '#ffd988',
      emissiveIntensity: 0.25,
    });
  }
  const colors: Record<string, string> = {
    traffic_signals: '#34443d',
    stop: '#ab443b',
    give_way: '#d8d1bb',
    bus_shelter: '#3b648f',
    bench: '#7a5232',
    waste_basket: '#333940',
    fountain: '#a89f8d',
    shrub: '#3d7434',
    hedge: '#29572a',
  };
  return new THREE.MeshStandardMaterial({
    color: colors[kind] ?? '#d8d1bb',
    roughness: 0.8,
    metalness: 0.12,
  });
}

function makeRoadTexture(style: Exclude<RoadSurfaceStyle, 'marking'>): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create procedural road texture.');
  const [red, green, blue] = ROAD_PALETTES[style];
  context.fillStyle = `rgb(${red} ${green} ${blue})`;
  context.fillRect(0, 0, 256, 256);

  let seed = style.length * 9187 + 41;
  const random = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  if (style === 'stone') {
    // Historic Cáceres granite cobblestones (adoquines de granito)
    const blockW = 32;
    const blockH = 20;
    const rows = 256 / blockH;
    for (let row = 0; row < rows; row += 1) {
      const y = row * blockH;
      const xOffset = (row % 2) * (blockW / 2);
      for (let x = -blockW; x <= 256 + blockW; x += blockW) {
        const curX = x + xOffset;
        const toneVar = Math.round((random() - 0.5) * 36);
        const r = Math.max(0, Math.min(255, red + toneVar));
        const g = Math.max(0, Math.min(255, green + toneVar - 2));
        const b = Math.max(0, Math.min(255, blue + toneVar - 6));
        context.fillStyle = `rgb(${r} ${g} ${b})`;
        context.fillRect(curX + 1.5, y + 1.5, blockW - 3, blockH - 3);

        // Chiseled stone bevel highlight (top edge) and shadow (bottom edge)
        context.fillStyle = 'rgb(255 255 255 / 20%)';
        context.fillRect(curX + 2, y + 2, blockW - 4, 1.5);
        context.fillStyle = 'rgb(0 0 0 / 30%)';
        context.fillRect(curX + 2, y + blockH - 3.5, blockW - 4, 1.5);

        // Granite mineral flecks
        for (let k = 0; k < 6; k += 1) {
          const fx = curX + 3 + random() * (blockW - 6);
          const fy = y + 3 + random() * (blockH - 6);
          context.fillStyle = random() > 0.5 ? 'rgb(255 255 255 / 35%)' : 'rgb(30 30 30 / 30%)';
          context.fillRect(fx, fy, 1.5, 1.5);
        }
      }
    }
  } else if (style === 'sidewalk') {
    // Large dressed granite paving slabs (losas de granito serradas)
    const slabW = 64;
    const slabH = 32;
    for (let row = 0; row < 8; row += 1) {
      const y = row * slabH;
      const xOffset = (row % 2) * (slabW / 2);
      for (let x = -slabW; x <= 256 + slabW; x += slabW) {
        const curX = x + xOffset;
        const toneVar = Math.round((random() - 0.5) * 18);
        context.fillStyle = `rgb(${red + toneVar} ${green + toneVar} ${blue + toneVar})`;
        context.fillRect(curX + 1.5, y + 1.5, slabW - 3, slabH - 3);

        // Clean grooved joints with soft shadow
        context.fillStyle = 'rgb(255 255 255 / 18%)';
        context.fillRect(curX + 2, y + 2, slabW - 4, 1.5);
        context.fillStyle = 'rgb(40 35 30 / 32%)';
        context.fillRect(curX + 2, y + slabH - 3, slabW - 4, 1.5);

        // Anti-slip stone texture flecks
        for (let k = 0; k < 12; k += 1) {
          const fx = curX + 3 + random() * (slabW - 6);
          const fy = y + 3 + random() * (slabH - 6);
          context.fillStyle = random() > 0.5 ? 'rgb(255 255 255 / 25%)' : 'rgb(40 40 40 / 18%)';
          context.fillRect(fx, fy, 1.5, 1.5);
        }
      }
    }
  } else {
    // Aggregate asphalt or compacted earth
    const count = style === 'earth' ? 1400 : 1800;
    for (let index = 0; index < count; index += 1) {
      const shade = random() > 0.5 ? 1 : -1;
      const alpha = style === 'asphalt' ? 0.08 + random() * 0.22 : 0.06 + random() * 0.2;
      const gray = shade > 0 ? 255 : 20;
      context.fillStyle = `rgb(${gray} ${gray} ${gray} / ${alpha})`;
      const size = 1 + random() * (style === 'earth' ? 3.5 : 2.2);
      context.fillRect(random() * 256, random() * 256, size, size);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

interface RoadDetailTextures {
  readonly normalMap: THREE.CanvasTexture;
  readonly roughnessMap: THREE.CanvasTexture;
}

function deriveRoadDetail(
  style: Exclude<RoadSurfaceStyle, 'marking'>,
  canvas: HTMLCanvasElement,
): RoadDetailTextures {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not read procedural road texture.');
  const { width, height } = canvas;
  const pixels = context.getImageData(0, 0, width, height).data;
  const heights = new Float32Array(width * height);
  for (let index = 0; index < heights.length; index += 1) {
    const offset = index * 4;
    heights[index] =
      (0.2126 * (pixels[offset] ?? 0) +
        0.7152 * (pixels[offset + 1] ?? 0) +
        0.0722 * (pixels[offset + 2] ?? 0)) /
      255;
  }

  const normalCanvas = document.createElement('canvas');
  const roughnessCanvas = document.createElement('canvas');
  normalCanvas.width = roughnessCanvas.width = width;
  normalCanvas.height = roughnessCanvas.height = height;
  const normalContext = normalCanvas.getContext('2d');
  const roughnessContext = roughnessCanvas.getContext('2d');
  if (!normalContext || !roughnessContext)
    throw new Error('Could not create procedural road detail textures.');
  const normalImage = normalContext.createImageData(width, height);
  const roughnessImage = roughnessContext.createImageData(width, height);
  const strength = NORMAL_STRENGTH[style];
  const roughnessLevel = ROUGHNESS_LEVEL[style];

  for (let y = 0; y < height; y += 1) {
    const up = ((y + height - 1) % height) * width;
    const down = ((y + 1) % height) * width;
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const left = heights[y * width + ((x + width - 1) % width)] ?? 0;
      const right = heights[y * width + ((x + 1) % width)] ?? 0;
      const nx = (left - right) * strength;
      const ny = ((heights[up + x] ?? 0) - (heights[down + x] ?? 0)) * strength;
      const inverse = 1 / Math.hypot(nx, ny, 1);
      const offset = index * 4;
      normalImage.data[offset] = Math.round((nx * inverse * 0.5 + 0.5) * 255);
      normalImage.data[offset + 1] = Math.round((ny * inverse * 0.5 + 0.5) * 255);
      normalImage.data[offset + 2] = Math.round((inverse * 0.5 + 0.5) * 255);
      normalImage.data[offset + 3] = 255;
      const roughness = Math.round(
        Math.max(150, Math.min(255, roughnessLevel + ((heights[index] ?? 0) - 0.5) * 34)),
      );
      roughnessImage.data[offset] = roughness;
      roughnessImage.data[offset + 1] = roughness;
      roughnessImage.data[offset + 2] = roughness;
      roughnessImage.data[offset + 3] = 255;
    }
  }
  normalContext.putImageData(normalImage, 0, 0);
  roughnessContext.putImageData(roughnessImage, 0, 0);
  return {
    normalMap: detailTexture(normalCanvas),
    roughnessMap: detailTexture(roughnessCanvas),
  };
}

function detailTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
