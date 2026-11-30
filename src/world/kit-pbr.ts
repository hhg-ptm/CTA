import * as THREE from 'three';

// The CityKit atlas is shared by every instanced façade detail and street prop.
// Deriving its PBR maps at load time adds surface depth without new downloads,
// new UVs or a second material, so the instancing budget stays unchanged.

const CELL = 32;
const ATLAS_ROWS = 6;
const NORMAL_STRENGTH = 7.5;
// Atlas cell indices (bottom-up row * 8 + col) that read as lit after sunset.
const WARM_SHOP_GLASS = 1 * 8 + 1;
const LAMP_GLOW = 2 * 8 + 6;
const COOL_BALCONY_GLASS = 5 * 8 + 5;
const SKY_GLASS = 1 * 8 + 0;

export interface KitNightController {
  setNight(enabled: boolean): void;
}

function toCanvas(
  image: CanvasImageSource,
  width: number,
  height: number,
): CanvasRenderingContext2D | null {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, width, height);
  return ctx;
}

function luminanceOf(
  texture: THREE.Texture,
): { data: Float32Array; width: number; height: number } | undefined {
  const image = texture.image as CanvasImageSource | undefined;
  if (!image) return undefined;
  const width = texture.image.width as number;
  const height = texture.image.height as number;
  if (!width || !height) return undefined;
  const ctx = toCanvas(image, width, height);
  if (!ctx) return undefined;
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const data = new Float32Array(width * height);
  for (let index = 0; index < data.length; index += 1) {
    const offset = index * 4;
    data[index] =
      ((pixels[offset] ?? 0) * 0.2126 +
        (pixels[offset + 1] ?? 0) * 0.7152 +
        (pixels[offset + 2] ?? 0) * 0.0722) /
      255;
  }
  return { data, width, height };
}

/** Neighbour index clamped to the current swatch so cell borders never bleed. */
function neighbourX(x: number, step: number, width: number, cell: number): number {
  const next = x + step;
  if (next < 0 || next >= width) return x;
  if (Math.floor(next / cell) !== Math.floor(x / cell)) return x;
  return next;
}

function neighbourY(y: number, step: number, height: number, cell: number): number {
  const next = y + step;
  if (next < 0 || next >= height) return y;
  if (Math.floor(next / cell) !== Math.floor(y / cell)) return y;
  return next;
}

/** Keep derived atlas maps aligned and filtered like their glTF source. */
export function configureAtlasTexture(texture: THREE.Texture, source?: THREE.Texture): void {
  // Packed swatch atlases have only a few texels of gutter. Mipmaps average
  // neighbouring swatches at distance, so keep the same no-mipmap policy as
  // the generators and rely on anisotropy for oblique views.
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  // GLTFLoader sets flipY=false; CanvasTexture defaults to true. Mismatching it
  // put emissive windows and roughness on the wrong rows of the facade atlas.
  if (source) {
    texture.flipY = source.flipY;
    texture.anisotropy = Math.max(4, source.anisotropy || 1);
  } else {
    texture.anisotropy = Math.max(4, texture.anisotropy || 1);
  }
  texture.needsUpdate = true;
}

function makeTexture(
  canvas: HTMLCanvasElement,
  source: THREE.Texture,
  colorSpace: THREE.ColorSpace,
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = colorSpace;
  configureAtlasTexture(texture, source);
  return texture;
}

/** Derive a normal map from an atlas that already carries baked surface detail. */
export function deriveAtlasNormalMap(
  source: THREE.Texture,
  cellSize: number,
  strength: number,
): THREE.CanvasTexture | undefined {
  const luminance = luminanceOf(source);
  if (!luminance) return undefined;
  const { data, width, height } = luminance;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  const pixels = ctx.createImageData(width, height);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const left = neighbourX(x, -1, width, cellSize);
      const right = neighbourX(x, 1, width, cellSize);
      const top = neighbourY(y, -1, height, cellSize);
      const bottom = neighbourY(y, 1, height, cellSize);
      const dx = (data[y * width + right] ?? 0) - (data[y * width + left] ?? 0);
      const dy = (data[bottom * width + x] ?? 0) - (data[top * width + x] ?? 0);
      const nx = -dx * strength;
      const ny = -dy * strength;
      const inv = 1 / Math.hypot(nx, ny, 1);
      const offset = (y * width + x) * 4;
      pixels.data[offset] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      pixels.data[offset + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      pixels.data[offset + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      pixels.data[offset + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return makeTexture(canvas, source, THREE.NoColorSpace);
}

/** Add normal, roughness and night-emissive detail derived from the shared atlas. */
export function applyKitPbr(material: THREE.MeshStandardMaterial): KitNightController | undefined {
  const map = material.map;
  if (!map || material.normalMap || material.roughnessMap) return undefined;
  const normalMap = deriveAtlasNormalMap(map, CELL, NORMAL_STRENGTH);
  if (!normalMap) return undefined;
  const luminance = luminanceOf(map);
  if (!luminance) return undefined;
  const { data, width, height } = luminance;

  const roughCanvas = document.createElement('canvas');
  const emissiveCanvas = document.createElement('canvas');
  roughCanvas.width = emissiveCanvas.width = width;
  roughCanvas.height = emissiveCanvas.height = height;
  const roughCtx = roughCanvas.getContext('2d');
  const emissiveCtx = emissiveCanvas.getContext('2d');
  if (!roughCtx || !emissiveCtx) return undefined;
  const roughPixels = roughCtx.createImageData(width, height);
  const emissivePixels = emissiveCtx.createImageData(width, height);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const left = neighbourX(x, -1, width, CELL);
      const right = neighbourX(x, 1, width, CELL);
      const top = neighbourY(y, -1, height, CELL);
      const bottom = neighbourY(y, 1, height, CELL);
      const dx = (data[y * width + right] ?? 0) - (data[y * width + left] ?? 0);
      const dy = (data[bottom * width + x] ?? 0) - (data[top * width + x] ?? 0);
      const relief = Math.min(0.14, Math.abs(dx) + Math.abs(dy));
      const roughness = Math.max(
        0.35,
        Math.min(0.92, 0.58 + (0.5 - (data[index] ?? 0.5)) * 0.28 + relief),
      );
      const byte = Math.round(roughness * 255);
      const offset = index * 4;
      roughPixels.data[offset] = byte;
      roughPixels.data[offset + 1] = byte;
      roughPixels.data[offset + 2] = byte;
      roughPixels.data[offset + 3] = 255;

      const swatch = (ATLAS_ROWS - 1 - Math.floor(y / CELL)) * 8 + Math.floor(x / CELL);
      const warm = swatch === WARM_SHOP_GLASS || swatch === LAMP_GLOW;
      const cool = swatch === COOL_BALCONY_GLASS || swatch === SKY_GLASS;
      const energy = 0.55 + (data[index] ?? 0.5) * 0.45;
      emissivePixels.data[offset] = warm
        ? Math.round(255 * energy)
        : cool
          ? Math.round(90 * energy)
          : 0;
      emissivePixels.data[offset + 1] = warm
        ? Math.round(190 * energy)
        : cool
          ? Math.round(135 * energy)
          : 0;
      emissivePixels.data[offset + 2] = warm
        ? Math.round(110 * energy)
        : cool
          ? Math.round(180 * energy)
          : 0;
      emissivePixels.data[offset + 3] = 255;
    }
  }
  roughCtx.putImageData(roughPixels, 0, 0);
  emissiveCtx.putImageData(emissivePixels, 0, 0);
  material.normalMap = normalMap;
  material.roughnessMap = makeTexture(roughCanvas, map, THREE.NoColorSpace);
  material.emissiveMap = makeTexture(emissiveCanvas, map, THREE.SRGBColorSpace);
  material.emissive.set(0xffffff);
  material.emissiveIntensity = 0;
  material.roughness = 1;
  material.normalScale.set(0.9, 0.9);
  material.needsUpdate = true;
  return {
    setNight(enabled: boolean): void {
      material.emissiveIntensity = enabled ? 0.85 : 0;
    },
  };
}
