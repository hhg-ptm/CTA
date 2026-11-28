/**
 * Bus stop data for Cáceres Criminal - Local bus stops from OSM data.
 * Uses real coordinates from the Catastro/OSM dataset for Cáceres city.
 * All amounts are in euros (€).
 *
 * Líneas principales de autobús urbanos de Cáceres:
 * - Línea 1: Plaza Mayor - Aldea Moret / Hospital
 * - Línea 8: Cáceres el Viejo - Campus Universitario
 */

export interface BusStop {
  readonly id: string; // OSM node ID or internal id
  readonly name: string;
  readonly x: number; // local EPSG:25829 coordinates (meters from origin)
  readonly z: number;
  readonly line: 1 | 8; // Cáceres urban bus lines
}

/**
 * Major bus stops in Cáceres for the bus route missions.
 * Based on OSM highway=bus_stop data for line 1 and line 8.
 * Coordinates are local EPSG:25829 meters, origin at Plaza Mayor.
 */
export const BUS_STOPS: readonly BusStop[] = [
  // Línea 1: Plaza Mayor - Aldea Moret / Hospital
  { id: 'b1-plaza-major', name: 'Plaza Mayor', x: 0, z: 0, line: 1 },
  // Línea 8: Cáceres el Viejo - Campus Universitario
  { id: 'b8-estacion', name: 'Estación de Cáceres', x: -1170, z: -1490, line: 8 },
  { id: 'b8-campus', name: 'Campus Universitario', x: 2450, z: 690, line: 8 },
  // Terminales de ambas líneas
  { id: 'b1-aldea-moret', name: 'Aldea Moret', x: -1490, z: -2540, line: 1 },
  { id: 'b8-nuevo-caceres', name: 'Plaza del Espíritu Santo', x: 334, z: -1528, line: 8 },
] as const;

/**
 * Find the nearest bus stop to a position.
 * @param x Player X position in local meters
 * @param z Player Z position in local meters
 * @param maxDistance Maximum search distance in meters
 * @returns The nearest bus stop or undefined if none found within range
 */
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

/**
 * Get all bus stops for a specific line.
 */
export function getBusStopsForLine(line: 1 | 8): readonly BusStop[] {
  return BUS_STOPS.filter((stop) => stop.line === line);
}
