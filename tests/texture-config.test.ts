import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { configureAtlasTexture } from '../src/world/kit-pbr';

describe('atlas texture configuration', () => {
  it('keeps glTF vertical orientation without bleeding atlas swatches', () => {
    const source = new THREE.Texture();
    source.flipY = false;
    source.anisotropy = 2;
    const derived = new THREE.Texture();

    configureAtlasTexture(derived, source);

    expect(derived.flipY).toBe(false);
    expect(derived.magFilter).toBe(THREE.LinearFilter);
    expect(derived.minFilter).toBe(THREE.LinearFilter);
    expect(derived.generateMipmaps).toBe(false);
    expect(derived.anisotropy).toBe(4);
  });

  it('preserves a top-left source orientation when it is not a glTF texture', () => {
    const source = new THREE.Texture();
    source.flipY = true;
    source.anisotropy = 8;
    const derived = new THREE.Texture();

    configureAtlasTexture(derived, source);

    expect(derived.flipY).toBe(true);
    expect(derived.anisotropy).toBe(8);
  });
});
