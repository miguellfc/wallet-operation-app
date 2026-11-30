import type { ExchangeRate, SyncInterval } from '@/features/currencies/exchange-api';
import { ApiError } from '@/lib/api';
import { RATE_SOURCE_LABEL, type RateSource } from '@/lib/rates/sources';

export { RATE_SOURCE_LABEL };

export const sourceLabel = (source: RateSource) => RATE_SOURCE_LABEL[source];

export const intervalLabel = (interval: SyncInterval) => `Cada ${interval} h`;

/** "hace 5 min", "hace 3 h", "hace 2 días"; "nunca" without a date. */
export function relativeTime(iso: string | null, now = Date.now()) {
  if (!iso) return 'nunca';
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'ahora mismo';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'hace 1 día' : `hace ${days} días`;
}

/** Second line of a rate: its mode, and for an automatic one where it comes from and when. */
export function rateModeDetail(rate: ExchangeRate) {
  if (rate.mode !== 'AUTO' || !rate.source) return 'Manual';
  return `Automática · Fuente: ${sourceLabel(rate.source)} · ${relativeTime(rate.syncedAt)}`;
}

export const NOTICE_TEXT = 'Pasó a manual: su fuente ya no está disponible';

/** Messages for the errors of an automatic rate, `null` for any other error. */
export function rateSourceErrorMessage(error: unknown) {
  if (!(error instanceof ApiError)) return null;
  if (error.reference === 'RATE_SOURCE_UNAVAILABLE') {
    return 'Esa fuente no tiene tasa para esta moneda. Usa otra fuente o una tasa manual.';
  }
  if (error.reference === 'RATE_SOURCE_FAILED') return 'La fuente no respondió. Vuelve a intentarlo o usa una tasa manual.';
  if (error.reference === 'AUTO_RATE_LOCKED') {
    return 'Una tasa automática toma su valor de la fuente. Pásala a manual para editarla.';
  }
  return null;
}
