import * as THREE from 'three';

/** Objects whose appearance follows the time of day. */
export interface TimeOfDayTargets {
  readonly skyGeometry: THREE.SphereGeometry;
  readonly sky: THREE.Mesh;
  readonly sun: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly hemiAmbient: THREE.HemisphereLight;
  readonly sunDisk: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  readonly sunCorona: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  readonly moonDisk: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  readonly moonCorona: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  readonly fog: THREE.FogExp2;
  readonly background: THREE.Color;
  readonly viewDistance: number;
}

/** Continuous lighting, sky and fog cycle driven by an hour in the 0-24 range. */
export class TimeOfDay {
  hour: number;

  private readonly secondsPerHour: number;
  private readonly targets: TimeOfDayTargets;
  private readonly skyPositions: THREE.BufferAttribute;
  private readonly skyColors: THREE.BufferAttribute;
  private readonly scratchColor = new THREE.Color();
  private readonly horizonColor = new THREE.Color();
  private readonly zenithColor = new THREE.Color();
  private readonly fogColor = new THREE.Color();
  private readonly diskDirection = new THREE.Vector3();
  private readonly lightDirection = new THREE.Vector3();
  private twilight = 0;

  private readonly daySky = new THREE.Color('#b2d4f2');
  private readonly nightSky = new THREE.Color('#6b86ad');
  private readonly dayGround = new THREE.Color('#827462');
  private readonly nightGround = new THREE.Color('#4a4036');
  private readonly dayHorizon = new THREE.Color('#f2d7b8');
  private readonly nightHorizon = new THREE.Color('#5b7291');
  private readonly duskHorizon = new THREE.Color('#ff7b45');
  private readonly dayZenith = new THREE.Color('#8fc4e8');
  private readonly nightZenith = new THREE.Color('#2b3e5e');
  private readonly dayFog = new THREE.Color('#c8d7df');
  private readonly nightFog = new THREE.Color('#43546e');
  private readonly duskFog = new THREE.Color('#ff9a63');
  private readonly daySun = new THREE.Color('#ffd7a3');
  private readonly nightSun = new THREE.Color('#b9cbe8');
  private readonly duskSun = new THREE.Color('#ffb27a');
  private readonly dayDisk = new THREE.Color('#fffaea');
  private readonly nightDisk = new THREE.Color('#d8e4f5');
  private readonly dayCorona = new THREE.Color('#f2d6ab');
  private readonly nightCorona = new THREE.Color('#8fa5c8');

  constructor(targets: TimeOfDayTargets, initialHour = 14, secondsPerHour = 90) {
    this.targets = targets;
    this.hour = ((initialHour % 24) + 24) % 24;
    this.secondsPerHour = secondsPerHour;
    this.skyPositions = targets.skyGeometry.attributes.position as THREE.BufferAttribute;
    this.skyColors = targets.skyGeometry.attributes.color as THREE.BufferAttribute;
  }

  /** Advance the clock. Kept constant-rate so tests and debug keys are predictable. */
  advance(seconds: number): void {
    this.hour = (this.hour + seconds / this.secondsPerHour) % 24;
  }

  /** Set an exact hour, used by debug controls and deterministic captures. */
  setHour(hour: number): void {
    this.hour = ((hour % 24) + 24) % 24;
  }

  /** Recompute lighting, atmosphere and sky vertex colours for the current hour. */
  apply(focus: THREE.Vector3): void {
    const angle = ((this.hour - 6) / 12) * Math.PI;
    const elevation = Math.sin(angle);
    const daylight = THREE.MathUtils.smoothstep(elevation, -0.15, 0.25);
    const twilight =
      1 - THREE.MathUtils.smoothstep(Math.abs(elevation), 0.05, 0.65) * (1 - daylight * 0.2);
    this.twilight = twilight;

    this.diskDirection.set(-Math.cos(angle) * 0.8, elevation, 0.35).normalize();
    this.lightDirection.copy(this.diskDirection);
    // Never light the scene from below the horizon; the disk itself may set.
    if (this.lightDirection.y < 0.08) this.lightDirection.y = 0.08;
    this.lightDirection.normalize();

    const {
      sun,
      hemiLight,
      hemiAmbient,
      sunDisk,
      sunCorona,
      moonDisk,
      moonCorona,
      fog,
      background,
    } = this.targets;
    sun.color
      .copy(this.nightSun)
      .lerp(this.daySun, daylight)
      .lerp(this.duskSun, twilight * 0.55);
    sun.intensity = 1.1 + 3.5 * daylight;
    sun.position.copy(focus).addScaledVector(this.lightDirection, 480);
    sun.target.position.copy(focus);

    hemiLight.color.copy(this.nightSky).lerp(this.daySky, daylight);
    hemiLight.groundColor.copy(this.nightGround).lerp(this.dayGround, daylight);
    hemiLight.intensity = 0.9 + 1.35 * daylight;
    hemiAmbient.color.copy(hemiLight.color);
    hemiAmbient.groundColor.copy(hemiLight.groundColor);
    hemiAmbient.intensity = 0.55 + 0.15 * daylight;

    this.fogColor
      .copy(this.nightFog)
      .lerp(this.dayFog, daylight)
      .lerp(this.duskFog, twilight * 0.45);
    fog.color.copy(this.fogColor);
    background.copy(this.fogColor);

    sunDisk.material.color
      .copy(this.nightDisk)
      .lerp(this.dayDisk, daylight)
      .lerp(this.duskSun, twilight * 0.4);
    sunCorona.material.color.copy(this.nightCorona).lerp(this.dayCorona, daylight);
    sunCorona.material.opacity = 0.08 + 0.34 * daylight + 0.12 * twilight;

    const moonlight = 1 - daylight;
    moonDisk.material.opacity = moonlight;
    moonCorona.material.opacity = 0.2 * moonlight;
    moonDisk.visible = moonlight > 0.05;
    moonCorona.visible = moonlight > 0.05;

    this.horizonColor
      .copy(this.nightHorizon)
      .lerp(this.dayHorizon, daylight)
      .lerp(this.duskHorizon, twilight * 0.65);
    this.zenithColor.copy(this.nightZenith).lerp(this.dayZenith, daylight);
    this.applySkyColors();

    const skyHeight = focus.y * 0.2;
    this.targets.sky.position.set(focus.x, skyHeight, focus.z);
    const diskDistance = this.targets.viewDistance * 0.55;
    sunDisk.position.set(
      focus.x + this.diskDirection.x * diskDistance,
      focus.y + this.diskDirection.y * diskDistance,
      focus.z + this.diskDirection.z * diskDistance,
    );
    sunDisk.lookAt(focus.x, skyHeight, focus.z);
    sunCorona.position.copy(sunDisk.position);
    sunCorona.lookAt(focus.x, skyHeight, focus.z);
    // The moon rides the opposite sky direction, so it rises as the sun sets.
    moonDisk.position.set(
      focus.x - this.diskDirection.x * diskDistance,
      focus.y - this.diskDirection.y * diskDistance,
      focus.z - this.diskDirection.z * diskDistance,
    );
    moonDisk.lookAt(focus.x, focus.y, focus.z);
    moonCorona.position.copy(moonDisk.position);
    moonCorona.lookAt(focus.x, focus.y, focus.z);
  }

  private applySkyColors(): void {
    const span = this.targets.viewDistance;
    for (let i = 0; i < this.skyPositions.count; i += 1) {
      const t = THREE.MathUtils.clamp(
        (this.skyPositions.getY(i) + span * 0.15) / (span * 1.35),
        0,
        1,
      );
      const x = this.skyPositions.getX(i);
      const z = this.skyPositions.getZ(i);
      const radial = Math.hypot(x, z);
      const sunRadial = Math.hypot(this.diskDirection.x, this.diskDirection.z) || 1;
      const alignment =
        radial > 0
          ? (x * this.diskDirection.x + z * this.diskDirection.z) / (radial * sunRadial)
          : 0;
      const glow = Math.pow(Math.max(0, alignment), 6) * this.twilight * 0.8 * (1 - t * 0.4);
      this.scratchColor
        .copy(this.horizonColor)
        .lerp(this.zenithColor, t)
        .lerp(this.duskHorizon, glow);
      this.skyColors.setXYZ(i, this.scratchColor.r, this.scratchColor.g, this.scratchColor.b);
    }
    this.skyColors.needsUpdate = true;
  }
}
