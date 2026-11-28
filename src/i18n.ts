/** Minimal i18n seam: all new in-game strings are keys, not literals in systems. */
export type TranslationKey =
  | 'hud.wanted'
  | 'hud.busted'
  | 'hud.balance'
  | 'hud.activeJob'
  | 'hud.jobProgress'
  | 'notice.vehicleTheft'
  | 'notice.pedestrianImpact'
  | 'notice.busted'
  | 'notice.noVehicle'
  | 'notice.jobAccepted'
  | 'notice.jobCompleted'
  | 'notice.jobFailed'
  | 'notice.audioMuted'
  | 'notice.audioUnmuted'
  | 'notice.currencyReset'
  | 'controls.hint';

const SPANISH: Readonly<Record<TranslationKey, string>> = {
  'hud.wanted': 'Búsqueda',
  'hud.busted': 'DETENIDO',
  'hud.balance': 'Dinero',
  'hud.activeJob': 'Trabajo',
  'hud.jobProgress': 'Progreso',
  'notice.vehicleTheft': 'Vehículo requisado. La policía va detrás de ti.',
  'notice.pedestrianImpact': 'Has atropellado a un peatón. Huye.',
  'notice.busted': 'Detenido. Volviendo a Plaza Mayor…',
  'notice.noVehicle': 'No hay ningún vehículo cerca.',
  'notice.jobAccepted': 'Trabajo aceptado',
  'notice.jobCompleted': 'Trabajo completado',
  'notice.jobFailed': 'Trabajo cancelado',
  'notice.audioMuted': 'Audio silenciado (M para activar)',
  'notice.audioUnmuted': 'Audio activado',
  'notice.currencyReset': 'Saldo reiniciado',
  'controls.hint': 'WASD camina/conduce · E entra/sale · Espacio frena · H claxon · M audio',
};

export function t(key: TranslationKey): string {
  return SPANISH[key];
}
