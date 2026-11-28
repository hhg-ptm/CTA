import { describe, it, expect, beforeEach } from 'vitest';
import { getMissionSystem, resetMissionSystem } from '../src/economy/mission';

describe('MissionSystem', () => {
  beforeEach(() => {
    resetMissionSystem();
  });

  it('initializes with no active mission', () => {
    const missions = getMissionSystem();
    expect(missions.getCurrentMission()).toBeNull();
  });

  it('can register and start a mission', () => {
    const missions = getMissionSystem();
    missions.registerMission({
      id: 'test-bus-route',
      kind: 'bus_route',
      title: 'Ruta de autobús test',
      description: 'Recorre la ruta por la línea 1',
      objectives: [
        {
          id: 'stop-1',
          type: 'wait_at',
          position: { x: 0, z: 0 },
          radius: 2,
          description: 'Parada 1: Plaza Mayor',
          completed: false,
        },
      ],
      reward: 15,
    });

    expect(missions.startMission('test-bus-route')).toBe(true);
    const mission = missions.getCurrentMission();
    expect(mission).not.toBeNull();
    expect(mission?.id).toBe('test-bus-route');
    expect(mission?.status).toBe('active');
    expect(mission?.reward).toBe(15);
  });

  it('can complete objectives', () => {
    const missions = getMissionSystem();
    missions.registerMission({
      id: 'test-completed',
      kind: 'bus_route',
      title: 'Mission test',
      description: 'Test',
      objectives: [
        {
          id: 'obj-1',
          type: 'reach',
          position: { x: 10, z: 10 },
          radius: 3,
          description: 'Objective 1',
          completed: false,
        },
      ],
      reward: 10,
    });

    missions.startMission('test-completed');
    expect(missions.getCurrentMission()?.currentObjectiveIndex).toBe(0);

    // Check progress at objective position
    const mission = missions.getCurrentMission();
    expect(mission && missions.checkObjectiveProgress(11, 11)).toBe(true);
    expect(missions.checkObjectiveProgress(0, 0)).toBe(false);

    // Complete objective
    missions.completeObjective();
    const completed = missions.getCurrentMission();
    expect(completed?.status).toBe('completed');
  });

  it('returns false when starting non-existent mission', () => {
    const missions = getMissionSystem();
    expect(missions.startMission('non-existent')).toBe(false);
  });

  it('returns false when completing objective twice', () => {
    const missions = getMissionSystem();
    missions.registerMission({
      id: 'test-double',
      kind: 'bus_route',
      title: 'Test',
      description: 'Test',
      objectives: [
        {
          id: 'obj',
          type: 'reach',
          position: { x: 0, z: 0 },
          radius: 2,
          description: 'Obj',
          completed: false,
        },
      ],
      reward: 5,
    });

    missions.startMission('test-double');
    expect(missions.completeObjective()).toBe(true);
    expect(missions.completeObjective()).toBe(false);
  });
});
