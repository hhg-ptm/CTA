/**
 * Mission destinations for the local bus job, derived from verified OSM
 * landmarks in data/landmarks/landmarks.json. They are NOT bus_stop nodes:
 * no verified OSM highway=bus_stop dataset exists in the repository yet, so
 * inventing stop coordinates would break geographic fidelity. Each entry
 * points to a landmark whose position and sourceIds are already audited.
 *
 * Líneas urbanas citadas en la estrategia (L1 y L8) se conservan como
 * agrupación de destinos, sin afirmar que sean paradas reales.
 */

export interface BusStop {
  readonly id: string; // landmark id used as mission destination
  readonly name: string;
  readonly x: number; // local EPSG:25829 meters
  readonly z: number;
  readonly line: 1 | 8; // Cáceres urban bus line grouping
  readonly sourceId: string; // OSM feature backing the landmark position
}

/**
 * Verified landmark positions from data/landmarks/landmarks.json.
 */
export const BUS_STOPS: readonly BusStop[] = [
  {
    id: 'plaza-mayor',
    name: 'Plaza Mayor',
    x: -4.209457283839583,
    z: 72.5548894610256,
    line: 1,
    sourceId: 'w62237623',
  },
  {
    id: 'estacion-de-tren',
    name: 'Estación de tren',
    x: -1171.8106511203805,
    z: -1499.302972377278,
    line: 1,
    sourceId: 'n11738349056',
  },
  {
    id: 'campus-universitario',
    name: 'Campus universitario',
    x: 2561.56281032064,
    z: 647.6592607013881,
    line: 8,
    sourceId: 'w83134082',
  },
  {
    id: 'hospital-de-caceres',
    name: 'Hospital de Cáceres',
    x: 3549.6917159600416,
    z: 196.86814353708178,
    line: 8,
    sourceId: 'w389025250',
  },
] as const;

/** Find the nearest verified destination within maxDistance meters. */
export function findNearestBusStop(x: number, z: number, maxDistance = 30): BusStop | undefined {
  let nearest: BusStop | undefined;
  let bestSq = maxDistance * maxDistance;

  for (const stop of BUS_STOPS) {
    const dx = stop.x - x;
    const dz = stop.z - z;
    const sq = dx * dx + dz * dz;
    if (sq < bestSq) {
      bestSq = sq;
      nearest = stop;
    }
  }
  return nearest;
}

/** Get all destinations assigned to a bus line grouping. */
export function getBusStopsForLine(line: 1 | 8): readonly BusStop[] {
  return BUS_STOPS.filter((stop) => stop.line === line);
}
