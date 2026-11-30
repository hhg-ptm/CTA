import { Euler, MathUtils, PerspectiveCamera, Vector3 } from 'three';
import type { InputManager, MovementAxes } from './input-manager';

export type CameraMode = 'free' | 'thirdPerson';

export class CameraRig {
  mode: CameraMode = 'free';
  occlusion: ((origin: Vector3, dir: Vector3, maxDist: number) => number) | undefined;
  private yaw = 0.58;
  private pitch = -0.27;
  private readonly direction = new Vector3();
  private readonly target = new Vector3();
  private readonly orbitOffset = new Vector3();
  private readonly orbitEuler = new Euler(0, 0, 0, 'YXZ');
  private readonly upAxis = new Vector3(0, 1, 0);
  private readonly axes: MovementAxes = { horizontal: 0, vertical: 0 };
  private mouseX = 0;
  private mouseY = 0;
  private readonly camera: PerspectiveCamera;
  private readonly input: InputManager;
  private readonly moveSpeed: number;
  private readonly mouseSensitivity: number;
  private readonly smoothPosition = new Vector3();
  private readonly desiredPosition = new Vector3();
  private readonly occlusionDirection = new Vector3();
  private readonly cameraRay = new Vector3();
  private readonly aim = new Vector3();
  private readonly aimTarget = new Vector3();
  private readonly lookTarget = new Vector3();
  private smoothInitialized = false;
  private targetFov: number;
  private readonly baseFov: number;
  private trauma = 0;
  private feelHeading = 0;
  private feelLead = 0;
  private feelSteer = 0;
  private feelHeight = 0;
  private safeDistance = Infinity;

  constructor(
    camera: PerspectiveCamera,
    input: InputManager,
    moveSpeed = 8,
    mouseSensitivity = 0.002,
    initialYaw = 0.58,
    initialPitch = -0.27,
  ) {
    this.camera = camera;
    this.input = input;
    this.moveSpeed = moveSpeed;
    this.mouseSensitivity = mouseSensitivity;
    this.yaw = initialYaw;
    this.pitch = MathUtils.clamp(initialPitch, -1.45, 1.45);
    this.camera.rotation.order = 'YXZ';
    this.baseFov = camera.fov;
    this.targetFov = camera.fov;
    this.syncRotation();
  }

  toggleMode(): CameraMode {
    this.mode = this.mode === 'free' ? 'thirdPerson' : 'free';
    return this.mode;
  }

  getYaw(): number {
    return this.yaw;
  }

  /** Set explicit camera pose (used in debug inspection & free-camera tour screenshots). */
  setCameraPose(x: number, y: number, z: number, yaw: number, pitch: number): void {
    this.camera.position.set(x, y, z);
    this.yaw = yaw;
    this.pitch = MathUtils.clamp(pitch, -1.45, 1.45);
    this.smoothInitialized = false;
    this.syncRotation();
  }

  /** Point the orbit camera behind a heading and snap the follow next frame. */
  setYaw(yaw: number): void {
    this.yaw = MathUtils.euclideanModulo(yaw + Math.PI, Math.PI * 2) - Math.PI;
    this.smoothInitialized = false;
    this.syncRotation();
  }

  /** Widens the field of view proportionally to driving speed. */
  setSpeedFov(speed: number): void {
    this.targetFov = this.baseFov + Math.min(speed * 0.35, 12);
  }

  resetFov(): void {
    this.targetFov = this.baseFov;
  }

  /**
   * Small look-ahead for the current agent. Yaw and orbit are untouched, so
   * camera-relative movement and fixed debug poses stay deterministic.
   */
  setFeel(heading: number, leadMeters: number, steer = 0, heightMeters = 0): void {
    this.feelHeading = heading;
    this.feelLead = Math.max(0, leadMeters);
    this.feelSteer = MathUtils.clamp(steer, -1, 1);
    this.feelHeight = heightMeters;
  }

  clearFeel(): void {
    this.feelLead = 0;
    this.feelSteer = 0;
    this.feelHeight = 0;
  }

  /** Hard reset for teleports and audit views: no carry-over shake, FOV or aim. */
  resetFeel(): void {
    this.clearFeel();
    this.aim.set(0, 0, 0);
    this.trauma = 0;
    this.targetFov = this.baseFov;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this.input.consumeLookDelta();
  }

  /** Adds rotational and positional trauma for impacts and crashes. */
  addTrauma(amount: number): void {
    this.trauma = MathUtils.clamp(this.trauma + amount, 0, 1);
  }

  update(deltaSeconds: number, focus?: Vector3): void {
    this.input.sampleGamepad();
    if (this.input.consumePressed('lookToggle')) this.toggleMode();
    this.mouseX = this.input.lookX;
    this.mouseY = this.input.lookY;
    this.input.consumeLookDelta();
    this.yaw -= this.mouseX * this.mouseSensitivity;
    this.pitch = MathUtils.clamp(this.pitch - this.mouseY * this.mouseSensitivity, -1.45, 1.45);
    this.syncRotation();

    if (this.mode === 'thirdPerson' && focus) {
      this.target.copy(focus);
      const lateral = this.feelSteer * Math.min(this.feelLead * 0.18, 0.6);
      this.aimTarget.set(
        Math.sin(this.feelHeading) * this.feelLead + Math.cos(this.feelHeading) * lateral,
        this.feelHeight,
        Math.cos(this.feelHeading) * this.feelLead - Math.sin(this.feelHeading) * lateral,
      );
      this.aim.lerp(this.aimTarget, Math.min(1, deltaSeconds * 6));
      this.lookTarget.copy(this.target).add(this.aim);
      this.orbitEuler.set(this.pitch, this.yaw, 0, 'YXZ');
      this.orbitOffset.set(0, 2.6, 7.5).applyEuler(this.orbitEuler);
      this.desiredPosition.copy(this.target).add(this.orbitOffset);
      this.safeDistance = Infinity;
      if (this.occlusion) {
        this.occlusionDirection.copy(this.desiredPosition).sub(this.target);
        const maxDist = this.occlusionDirection.length();
        if (maxDist > 0.01) {
          this.occlusionDirection.normalize();
          const toi = this.occlusion(this.target, this.occlusionDirection, maxDist);
          if (toi < maxDist - 0.2) {
            this.safeDistance = Math.max(0.5, toi - 0.3);
            this.desiredPosition
              .copy(this.target)
              .addScaledVector(this.occlusionDirection, this.safeDistance);
          }
        }
      }
      // Smooth follow instead of snapping; the camera glides toward the target.
      if (!this.smoothInitialized) {
        this.smoothPosition.copy(this.desiredPosition);
        this.smoothInitialized = true;
      }
      this.smoothPosition.lerp(this.desiredPosition, Math.min(1, deltaSeconds * 7));
      // Keep the smoothed camera out of the wall the desired pose already avoided.
      if (this.safeDistance < Infinity) {
        this.cameraRay.copy(this.smoothPosition).sub(this.target);
        const distance = this.cameraRay.length();
        if (distance > this.safeDistance && distance > 0.01)
          this.smoothPosition
            .copy(this.target)
            .addScaledVector(this.cameraRay, this.safeDistance / distance);
      }
      this.camera.position.copy(this.smoothPosition);
      if (this.trauma > 0) {
        const shake = this.trauma * this.trauma;
        this.camera.position.x += (Math.random() - 0.5) * 0.45 * shake;
        this.camera.position.y += (Math.random() - 0.5) * 0.35 * shake;
        this.camera.position.z += (Math.random() - 0.5) * 0.45 * shake;
        this.trauma = Math.max(0, this.trauma - deltaSeconds * 2.8);
      }
      this.camera.lookAt(this.lookTarget);
      this.updateFov(deltaSeconds);
      return;
    }

    this.clearFeel();
    this.resetFov();
    this.input.movement(this.axes);
    this.direction
      .set(this.axes.horizontal, 0, -this.axes.vertical)
      .applyAxisAngle(this.upAxis, this.yaw);
    const speedMultiplier = this.input.isPressed('sprint') ? 5 : 1;
    this.camera.position.addScaledVector(
      this.direction,
      this.moveSpeed * speedMultiplier * deltaSeconds,
    );
    this.updateFov(deltaSeconds);
  }

  /** Smoothly interpolates the camera FOV toward the target value. */
  private updateFov(deltaSeconds: number): void {
    const diff = this.targetFov - this.camera.fov;
    if (Math.abs(diff) > 0.05) {
      this.camera.fov += diff * Math.min(1, deltaSeconds * 4);
      this.camera.updateProjectionMatrix();
    }
  }

  private syncRotation(): void {
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }
}
