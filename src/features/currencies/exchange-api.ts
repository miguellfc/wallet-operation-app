import { loadAccount } from '@/features/auth/account-api';
import { authRequest } from '@/features/auth/auth-request';
import type { Currency } from '@/features/currencies/currency-api';
import { isLocal } from '@/lib/data-source';
import * as local from '@/lib/local-db/exchange-rates';
import type { RateSource } from '@/lib/rates/sources';

export type { RateSource } from '@/lib/rates/sources';

export type RateMode = 'MANUAL' | 'AUTO';

/** Why a rate went back to manual on its own. */
export type RateNotice = 'SOURCE_UNAVAILABLE';

export type ExchangeRate = {
  _id: string;
  currency: Currency;
  exchangeRate: number;
  targetCurrency: string;
  mode: RateMode;
  source: RateSource | null;
  syncedAt: string | null;
  notice: RateNotice | null;
};

export const SYNC_INTERVALS = [1, 6, 12, 24] as const;
export type SyncInterval = (typeof SYNC_INTERVALS)[number];

/** `sources` are the automatic sources this app can use (credentials configured). */
export type SyncSettings = { interval: SyncInterval; lastSyncAt: string | null; sources: RateSource[] };

export type ExchangeRatesData = { userCurrency: Currency; rates: ExchangeRate[]; settings: SyncSettings };

export type SourceQuote = { source: RateSource; rate: number | null };

export type SyncSummary = { updated: number; manual: number; failed: number };

export type RateInput = { mode: RateMode; exchangeRate?: number; source?: RateSource };

/** An API rate saved before the automatic mode existed has no mode fields. */
const withDefaults = (rate: ExchangeRate): ExchangeRate => ({
  ...rate,
  mode: rate.mode ?? 'MANUAL',
  source: rate.source ?? null,
  syncedAt: rate.syncedAt ?? null,
  notice: rate.notice ?? null,
});

export async function loadSyncSettings(): Promise<SyncSettings> {
  if (isLocal) return local.loadSyncSettings();
  return authRequest<SyncSettings>('/currency-exchange/sync-settings');
}

export async function loadExchangeRates(): Promise<ExchangeRatesData> {
  if (isLocal) {
    const [user, rates, settings] = await Promise.all([loadAccount(), local.listRates(), local.loadSyncSettings()]);
    return { userCurrency: user.currency, rates, settings };
  }
  const [user, page, settings] = await Promise.all([
    loadAccount(),
    authRequest<{ data: ExchangeRate[] }>('/currency-exchange/search', {
      method: 'POST',
      body: { sort: { 'currency.code': 1 }, size: 200 },
    }),
    loadSyncSettings(),
  ]);
  return { userCurrency: user.currency, rates: page.data.map(withDefaults), settings };
}

/** The automatic sources of a currency against the user's, with their current rate. */
export async function loadRateSources(code: string): Promise<SourceQuote[]> {
  if (isLocal) return local.rateSources(code);
  const result = await authRequest<{ sources: SourceQuote[] }>(`/currency-exchange/sources/${encodeURIComponent(code)}`);
  return result.sources;
}

export async function createExchangeRate(currency: Currency, input: RateInput) {
  if (isLocal) return local.createRate(currency, input);
  return authRequest<{ _id: string }>('/currency-exchange', {
    method: 'POST',
    body: { currency: currency.code, type: currency.type, ...input },
  });
}

/** Mode, source or value; an AUTO rate only takes mode and source. */
export async function updateExchangeRate(id: string, changes: Partial<RateInput>) {
  if (isLocal) return local.updateRate(id, changes);
  return authRequest<{ _id: string }>(`/currency-exchange/${id}`, { method: 'PATCH', body: changes });
}

export async function deleteExchangeRate(id: string) {
  if (isLocal) return local.deleteRate(id);
  return authRequest<unknown>(`/currency-exchange/${id}`, { method: 'DELETE' });
}

export async function syncExchangeRates(): Promise<SyncSummary> {
  if (isLocal) return local.syncRates();
  return authRequest<SyncSummary>('/currency-exchange/sync', { method: 'POST' });
}

export async function updateSyncInterval(interval: SyncInterval): Promise<SyncSettings> {
  if (isLocal) return local.setSyncInterval(interval);
  return authRequest<SyncSettings>('/currency-exchange/sync-settings', { method: 'PATCH', body: { interval } });
}
