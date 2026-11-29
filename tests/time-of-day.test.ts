import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { TimeOfDay, type TimeOfDayTargets } from '../src/world/time-of-day';

function makeTargets(): TimeOfDayTargets {
  const viewDistance = 1000;
  const skyGeometry = new THREE.SphereGeometry(viewDistance * 1.25, 8, 4);
  const vertexCount = skyGeometry.attributes.position.count;
  skyGeometry.setAttribute(
    'color',
    new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3),
  );
  return {
    skyGeometry,
    sky: new THREE.Mesh(skyGeometry, new THREE.MeshBasicMaterial({ vertexColors: true })),
    sun: new THREE.DirectionalLight(),
    hemiLight: new THREE.HemisphereLight(),
    hemiAmbient: new THREE.HemisphereLight(),
    sunDisk: new THREE.Mesh(new THREE.CircleGeometry(20, 8), new THREE.MeshBasicMaterial()),
    sunCorona: new THREE.Mesh(new THREE.RingGeometry(20, 40, 8), new THREE.MeshBasicMaterial()),
    moonDisk: new THREE.Mesh(new THREE.CircleGeometry(20, 8), new THREE.MeshBasicMaterial()),
    moonCorona: new THREE.Mesh(new THREE.RingGeometry(20, 40, 8), new THREE.MeshBasicMaterial()),
    fog: new THREE.FogExp2(0xc8d7df, 0.001),
    background: new THREE.Color(),
    viewDistance,
  };
}

describe('TimeOfDay', () => {
  it('brightens the scene and raises the sun at noon', () => {
    const targets = makeTargets();
    const cycle = new TimeOfDay(targets, 12);
    cycle.apply(new THREE.Vector3(0, 0, 0));
    expect(targets.sun.intensity).toBeGreaterThan(3);
    expect(targets.sun.position.y).toBeGreaterThan(200);
    expect(targets.sunDisk.position.y).toBeGreaterThan(0);
    expect(targets.background.equals(targets.fog.color)).toBe(true);
  });

  it('darkens the scene and lowers the sun at midnight', () => {
    const targets = makeTargets();
    const cycle = new TimeOfDay(targets, 0);
    cycle.apply(new THREE.Vector3(0, 0, 0));
    expect(targets.sun.intensity).toBeLessThan(1.5);
    expect(targets.sun.intensity).toBeGreaterThan(0.8);
    expect(targets.sunDisk.position.y).toBeLessThan(0);
    expect(targets.fog.color.b).toBeGreaterThan(targets.fog.color.r);
    expect(targets.sunCorona.material.opacity).toBeLessThan(0.1);
  });

  it('advances one hour per configured interval', () => {
    const cycle = new TimeOfDay(makeTargets(), 10, 90);
    cycle.advance(90);
    expect(cycle.hour).toBeCloseTo(11);
  });
});
