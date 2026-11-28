/**
 * Mission system for Cáceres Criminal - Local jobs and objectives.
 * All mission data is location-based using real Cáceres coordinates.
 * Text strings use i18n keys.
 */

export type MissionStatus = 'inactive' | 'active' | 'completed' | 'failed' | 'in_progress';

export type MissionKind = 'bus_route' | 'delivery' | 'tourist_guide' | 'street_race';

export interface MissionObjective {
  id: string;
  type: 'reach' | 'wait_at' | 'deliver';
  position: { x: number; z: number };
  description: string;
  radius?: number;
  timeLimitSeconds?: number;
  completed: boolean;
}

export interface Mission {
  readonly id: string;
  readonly kind: MissionKind;
  readonly status: MissionStatus;
  readonly title: string;
  readonly description: string;
  readonly objectives: readonly MissionObjective[];
  readonly reward: number; // in euros
  readonly currentObjectiveIndex: number;
  readonly elapsedSeconds: number;
}

/**
 * Mission manager handles active missions and progress.
 * Integrates with CurrencySystem for rewards.
 */
export class MissionSystem {
  private currentMission: Mission | null = null;
  private missionRegistry = new Map<string, Mission>();

  /** Get the currently active mission (if any) */
  getCurrentMission(): Mission | null {
    return this.currentMission;
  }

  /** Start a mission by ID */
  startMission(id: string): boolean {
    const registry = this.missionRegistry.get(id);
    if (!registry) return false;

    this.currentMission = {
      id: registry.id,
      kind: registry.kind,
      status: 'active',
      title: registry.title,
      description: registry.description,
      objectives: registry.objectives.map((obj) => ({ ...obj, completed: false })),
      reward: registry.reward,
      currentObjectiveIndex: 0,
      elapsedSeconds: 0,
    };
    return true;
  }

  /** Complete a mission objective and advance to next */
  completeObjective(): boolean {
    if (!this.currentMission) return false;
    const obj = this.currentMission.objectives[this.currentMission.currentObjectiveIndex];
    if (!obj || obj.completed) return false;

    obj.completed = true;
    const nextIndex = this.currentMission.currentObjectiveIndex + 1;
    const newStatus = nextIndex >= this.currentMission.objectives.length ? 'completed' : 'active';

    this.currentMission = {
      ...this.currentMission,
      status: newStatus,
      currentObjectiveIndex: nextIndex,
      objectives: this.currentMission.objectives,
    };
    return true;
  }

  /** Check if player is at the current objective */
  checkObjectiveProgress(playerX: number, playerZ: number): boolean {
    if (!this.currentMission) return false;
    const obj = this.currentMission.objectives[this.currentMission.currentObjectiveIndex];
    if (!obj || obj.completed) return false;

    const dx = playerX - obj.position.x;
    const dz = playerZ - obj.position.z;
    const distSq = dx * dx + dz * dz;
    const radius = obj.radius ?? 2;
    return distSq <= radius * radius;
  }

  /** Reset current mission */
  resetMission(): void {
    if (!this.currentMission) return;
    this.currentMission = {
      ...this.currentMission,
      status: 'inactive',
      currentObjectiveIndex: 0,
      elapsedSeconds: 0,
      objectives: this.currentMission.objectives.map((obj) => ({ ...obj, completed: false })),
    };
  }

  /** Update mission timer */
  update(deltaSeconds: number): void {
    if (!this.currentMission) return;
    this.currentMission = {
      ...this.currentMission,
      elapsedSeconds: this.currentMission.elapsedSeconds + deltaSeconds,
    };
  }

  /** Register a mission template (used at startup) */
  registerMission(
    mission: Omit<Mission, 'status' | 'elapsedSeconds' | 'currentObjectiveIndex'> & {
      objectives: MissionObjective[];
    },
  ): void {
    this.missionRegistry.set(mission.id, {
      ...mission,
      status: 'inactive',
      elapsedSeconds: 0,
      currentObjectiveIndex: 0,
    });
  }

  /** Get available (inactive) missions from registry */
  getAvailableMissions(): Mission[] {
    return Array.from(this.missionRegistry.values()).filter((m) => m.status === 'inactive');
  }
}

/** Singleton instance */
let _instance: MissionSystem | null = null;

export function getMissionSystem(): MissionSystem {
  if (!_instance) {
    _instance = new MissionSystem();
  }
  return _instance;
}

export function resetMissionSystem(): void {
  _instance = null;
}
