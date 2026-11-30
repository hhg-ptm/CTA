import * as THREE from 'three';

// Projection decals are generated once and shared by every vehicle. They add a
// warm pool in front of the headlights and a red brake wash without extra lights,
// shadow maps or downloads. DataTexture keeps generation DOM-free for unit tests.

let headlightTexture: THREE.DataTexture | undefined;
let brakeTexture: THREE.DataTexture | undefined;

function textureFromPixels(
  width: number,
  height: number,
  paint: (u: number, v: number) => readonly [number, number, number, number],
): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = paint((x + 0.5) / width, (y + 0.5) / height);
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = a;
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export function headlightBeamTexture(): THREE.DataTexture {
  if (headlightTexture) return headlightTexture;
  headlightTexture = textureFromPixels(128, 256, (u, v) => {
    // Texture top maps to the far end of the plane; bottom sits under the bumper.
    const spread = 0.2 + (1 - v) * 0.55;
    const lateral = Math.max(0, 1 - (Math.abs(u - 0.5) * 2) / spread);
    const falloff = Math.pow(v, 1.35) * (0.65 + 0.35 * lateral);
    const alpha = Math.pow(lateral, 1.5) * falloff * 210;
    return [255, 238, 196, Math.round(alpha)];
  });
  return headlightTexture;
}

export function brakeGlowTexture(): THREE.DataTexture {
  if (brakeTexture) return brakeTexture;
  brakeTexture = textureFromPixels(128, 128, (u, v) => {
    const dx = (u - 0.5) * 2;
    const dy = (v - 0.5) * 2.4;
    const radius = Math.hypot(dx, dy);
    const alpha = Math.max(0, 1 - radius) ** 1.6 * 220;
    return [255, 42, 28, Math.round(alpha)];
  });
  return brakeTexture;
}
