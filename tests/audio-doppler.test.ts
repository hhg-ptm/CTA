import { describe, expect, it } from 'vitest';
import { dopplerPitchFactor } from '../src/engine/audio-system';

describe('dopplerPitchFactor', () => {
  it('raises pitch when the vehicle approaches the listener', () => {
    // Vehicle at x=10 heading -X (Math.PI * 1.5) moves toward player at origin.
    const factor = dopplerPitchFactor(24, Math.PI * 1.5, 0, 0, 10, 0);
    expect(factor).toBeGreaterThan(1);
  });

  it('lowers pitch when the vehicle recedes from the listener', () => {
    // Vehicle at x=10 heading +X (Math.PI / 2) moves away from origin.
    const factor = dopplerPitchFactor(24, Math.PI / 2, 0, 0, 10, 0);
    expect(factor).toBeLessThan(1);
  });

  it('is neutral for stationary vehicles or sideways motion', () => {
    expect(dopplerPitchFactor(0, 0, 0, 0, 10, 0)).toBe(1);
    expect(dopplerPitchFactor(20, Math.PI, 0, 0, 10, 0)).toBeCloseTo(1, 5);
  });

  it('clamps the shift to ±15%', () => {
    const approaching = dopplerPitchFactor(80, Math.PI * 1.5, 0, 0, 10, 0);
    const receding = dopplerPitchFactor(80, Math.PI / 2, 0, 0, 10, 0);
    expect(approaching).toBeCloseTo(1.15, 5);
    expect(receding).toBeCloseTo(0.85, 5);
  });
});
