import type { SQLiteDatabase } from 'expo-sqlite';

import type { Currency } from '@/features/currencies/currency-api';
import type {
  ExchangeRate,
  RateInput,
  RateMode,
  RateNotice,
  SourceQuote,
  SyncInterval,
  SyncSettings,
  SyncSummary,
} from '@/features/currencies/exchange-api';
import { ApiError } from '@/lib/api';
import { readRateCredentials } from '@/lib/rates/credentials';
import {
  enabledSources,
  isSourceAvailable,
  readRate,
  requireRate,
  sourcesFor,
  type RateCredentials,
  type RateSource,
} from '@/lib/rates/sources';

import { getDatabase } from './database';
import { newId } from './ids';
import { decimalsOf, notFound, roundHalfUp } from './money';
import { findProfile, profileOf, requireProfile } from './profile';
import { dataChanged, runExclusive } from './queue';

type RateRow = {
  id: string;
  currency_code: string;
  currency_name: string;
  currency_symbol: string;
  currency_type: Currency['type'];
  exchange_rate: number;
  target_currency: string;
  mode: RateMode;
  source: RateSource | null;
  synced_at: string | null;
  notice: RateNotice | null;
};

const RATE_COLUMNS =
  'id, currency_code, currency_name, currency_symbol, currency_type, exchange_rate, target_currency, mode, source, synced_at, notice';

const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_INTERVAL: SyncInterval = 24;

const toRate = (row: RateRow): ExchangeRate => ({
  _id: row.id,
  currency: { code: row.currency_code, currency: row.currency_name, symbol: row.currency_symbol, type: row.currency_type },
  exchangeRate: row.exchange_rate,
  targetCurrency: row.target_currency,
  mode: row.mode ?? 'MANUAL',
  source: row.source ?? null,
  syncedAt: row.synced_at ?? null,
  notice: row.notice ?? null,
});

const duplicateRate = () => new ApiError(409, 'CURRENCY_EXCHANGE_ALREADY_EXISTS');

export async function listRates() {
  const [db, profile] = await Promise.all([getDatabase(), requireProfile()]);
  const rows = await db.getAllAsync<RateRow>(
    `SELECT ${RATE_COLUMNS} FROM exchange_rates WHERE deleted = 0 AND target_currency = ? ORDER BY currency_code`,
    [profile.currency.code],
  );
  return rows.map(toRate);
}

export async function findRate(db: SQLiteDatabase, code: string, target: string) {
  const row = await db.getFirstAsync<{ exchange_rate: number }>(
    'SELECT exchange_rate FROM exchange_rates WHERE deleted = 0 AND target_currency = ? AND currency_code = ?',
    [target, code],
  );
  return row?.exchange_rate ?? null;
}

/** The value and mode fields of a rate about to be written. */
export type ResolvedRate = { exchangeRate: number; mode: RateMode; source: RateSource | null; syncedAt: string | null };

/**
 * AUTO reads the value from its source (the given one, or the default of the
 * pair) right away, so a source that can't price the pair or doesn't answer
 * fails before anything is written, as in the API.
 */
export async function resolveRate(input: RateInput, code: string, base: string): Promise<ResolvedRate> {
  if (input.mode !== 'AUTO') {
    if (input.exchangeRate === undefined) throw new ApiError(400, 'EXCHANGE_RATE_REQUIRED');
    return { exchangeRate: input.exchangeRate, mode: 'MANUAL', source: null, syncedAt: null };
  }
  const credentials = await readRateCredentials();
  const source = input.source ?? sourcesFor(code, base, credentials)[0];
  if (!source) throw new ApiError(400, 'RATE_SOURCE_UNAVAILABLE');
  const exchangeRate = await requireRate(source, code, base, credentials);
  return { exchangeRate, mode: 'AUTO', source, syncedAt: new Date().toISOString() };
}

export async function insertRate(db: SQLiteDatabase, currency: Currency, rate: number | ResolvedRate, target: string) {
  if ((await findRate(db, currency.code, target)) !== null) throw duplicateRate();
  const resolved: ResolvedRate =
    typeof rate === 'number' ? { exchangeRate: rate, mode: 'MANUAL', source: null, syncedAt: null } : rate;
  const id = newId();
  const now = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO exchange_rates (id, currency_code, currency_name, currency_symbol, currency_type, exchange_rate, target_currency,
       mode, source, synced_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      currency.code,
      currency.currency,
      currency.symbol,
      currency.type,
      resolved.exchangeRate,
      target,
      resolved.mode,
      resolved.source,
      resolved.syncedAt,
      now,
      now,
    ],
  );
  return { _id: id };
}

export async function createRate(currency: Currency, input: RateInput) {
  const [db, profile] = await Promise.all([getDatabase(), requireProfile()]);
  if ((await findRate(db, currency.code, profile.currency.code)) !== null) throw duplicateRate();
  const resolved = await resolveRate(input, currency.code, profile.currency.code);
  return runExclusive(async turn => {
    if ((await profileOf(turn)).currency.code !== profile.currency.code) throw dataChanged();
    return insertRate(turn, currency, resolved, profile.currency.code);
  });
}

async function findRateRow(db: SQLiteDatabase, id: string) {
  return db.getFirstAsync<RateRow>(`SELECT ${RATE_COLUMNS} FROM exchange_rates WHERE id = ? AND deleted = 0`, [id]);
}

const sameRate = (current: RateRow | null, read: RateRow) =>
  current !== null &&
  current.target_currency === read.target_currency &&
  current.mode === read.mode &&
  current.source === read.source;

export async function updateRate(id: string, changes: Partial<RateInput>) {
  const row = await findRateRow(await getDatabase(), id);
  if (!row) throw notFound();
  const mode = changes.mode ?? row.mode ?? 'MANUAL';
  if (mode === 'AUTO' && changes.exchangeRate !== undefined) throw new ApiError(400, 'AUTO_RATE_LOCKED');

  let resolved: ResolvedRate | null = null;
  if (mode === 'AUTO' && (changes.mode !== undefined || changes.source !== undefined)) {
    const keep = row.mode === 'AUTO' ? (row.source ?? undefined) : undefined;
    resolved = await resolveRate(
      { mode: 'AUTO', source: changes.source ?? keep },
      row.currency_code,
      row.target_currency,
    );
  }

  await runExclusive(async db => {
    const current = await findRateRow(db, id);
    if (!current || !sameRate(current, row)) throw dataChanged();

    let next: ResolvedRate = {
      exchangeRate: current.exchange_rate,
      mode: current.mode,
      source: current.source,
      syncedAt: current.synced_at,
    };
    if (resolved) next = resolved;
    else if (mode === 'MANUAL') {
      const exchangeRate = changes.exchangeRate ?? current.exchange_rate;
      next = { exchangeRate, mode: 'MANUAL', source: null, syncedAt: null };
    }

    // Any edit by the user clears the notice of a rate that went manual.
    await db.runAsync(
      `UPDATE exchange_rates SET exchange_rate = ?, mode = ?, source = ?, synced_at = ?, notice = NULL, updated_at = ?
       WHERE id = ? AND deleted = 0`,
      [next.exchangeRate, next.mode, next.source, next.syncedAt, new Date().toISOString(), id],
    );
  });
  return { _id: id };
}

export async function deleteRate(id: string) {
  const now = new Date().toISOString();
  await runExclusive(async db => {
    const result = await db.runAsync(
      'UPDATE exchange_rates SET deleted = 1, deleted_at = ?, updated_at = ? WHERE id = ? AND deleted = 0',
      [now, now, id],
    );
    if (result.changes === 0) throw notFound();
  });
}

export type Conversion = { amount: number; baseAmount: number; fromRate: number; toRate: number };

export async function convert(
  db: SQLiteDatabase,
  amount: number,
  from: string,
  to: { code: string; type?: string },
  base: { code: string; type?: string },
): Promise<Conversion> {
  const rateOf = async (code: string) => (code === base.code ? 1 : findRate(db, code, base.code));
  const [fromRate, toRate] = await Promise.all([rateOf(from), rateOf(to.code)]);
  if (fromRate === null || toRate === null) throw notFound();
  return {
    fromRate,
    toRate,
    baseAmount: roundHalfUp(amount / fromRate, decimalsOf(base)),
    amount: roundHalfUp((amount / fromRate) * toRate, decimalsOf(to)),
  };
}

/* ------------------------------ Automatic sync ------------------------------ */

type SyncRow = { interval_hours: SyncInterval; last_sync_at: string | null };

async function readSyncRow(db: SQLiteDatabase): Promise<SyncRow> {
  const row = await db.getFirstAsync<SyncRow>('SELECT interval_hours, last_sync_at FROM rate_sync WHERE id = 1');
  return row ?? { interval_hours: DEFAULT_INTERVAL, last_sync_at: null };
}

const settingsOf = (row: SyncRow, credentials: RateCredentials): SyncSettings => ({
  interval: row.interval_hours,
  lastSyncAt: row.last_sync_at,
  sources: enabledSources(credentials),
});

export async function loadSyncSettings(): Promise<SyncSettings> {
  const [db, credentials] = await Promise.all([getDatabase(), readRateCredentials()]);
  return settingsOf(await readSyncRow(db), credentials);
}

export async function setSyncInterval(interval: SyncInterval) {
  await runExclusive(db =>
    db.runAsync(
      `INSERT INTO rate_sync (id, interval_hours) VALUES (1, ?)
       ON CONFLICT (id) DO UPDATE SET interval_hours = excluded.interval_hours`,
      [interval],
    ),
  );
  return loadSyncSettings();
}

export async function rateSources(code: string): Promise<SourceQuote[]> {
  const [profile, credentials] = await Promise.all([requireProfile(), readRateCredentials()]);
  const base = profile.currency.code;
  return Promise.all(
    sourcesFor(code, base, credentials).map(async source => ({
      source,
      rate: await readRate(source, code, base, credentials).catch(() => null),
    })),
  );
}

/**
 * Refreshes every AUTO rate. A source that can no longer price the pair
 * (credential removed, currency not published) turns the rate MANUAL with a
 * notice and its last value; a source that doesn't answer keeps the value and
 * is retried next time.
 */
export async function syncRates(): Promise<SyncSummary> {
  const [db, credentials] = await Promise.all([getDatabase(), readRateCredentials()]);
  const profile = await findProfile(db);
  const rows = await db.getAllAsync<RateRow>(`SELECT ${RATE_COLUMNS} FROM exchange_rates WHERE deleted = 0 AND mode = 'AUTO'`);
  const summary: SyncSummary = { updated: 0, manual: 0, failed: 0 };
  const now = new Date().toISOString();

  const writeIfUnchanged = (row: RateRow, source: string, params: (string | number)[]) =>
    runExclusive(async turn => {
      if (!sameRate(await findRateRow(turn, row.id), row)) return false;
      await turn.runAsync(source, params);
      return true;
    });

  const toManual = (row: RateRow) =>
    writeIfUnchanged(
      row,
      `UPDATE exchange_rates SET mode = 'MANUAL', source = NULL, notice = 'SOURCE_UNAVAILABLE', updated_at = ?
       WHERE id = ? AND mode = 'AUTO' AND deleted = 0`,
      [now, row.id],
    );

  for (const row of rows) {
    if (!isSourceAvailable(row.source, row.currency_code, row.target_currency, credentials)) {
      if (await toManual(row)) summary.manual++;
      continue;
    }
    try {
      const value = await readRate(row.source!, row.currency_code, row.target_currency, credentials);
      if (value === null) {
        if (await toManual(row)) summary.manual++;
        continue;
      }
      const updated = await writeIfUnchanged(
        row,
        `UPDATE exchange_rates SET exchange_rate = ?, synced_at = ?, updated_at = ? WHERE id = ? AND mode = 'AUTO' AND deleted = 0`,
        [value, now, now, row.id],
      );
      if (updated) summary.updated++;
    } catch {
      summary.failed++;
    }
  }

  await runExclusive(async turn => {
    if ((await findProfile(turn))?.currency.code !== profile?.currency.code) return;
    await turn.runAsync(
      `INSERT INTO rate_sync (id, last_sync_at) VALUES (1, ?)
       ON CONFLICT (id) DO UPDATE SET last_sync_at = excluded.last_sync_at`,
      [now],
    );
  });
  return summary;
}

/** Runs the sync when the app opens or comes back, if the interval has passed. */
export async function runDueRateSync() {
  const db = await getDatabase();
  const auto = await db.getFirstAsync<{ found: number }>(
    "SELECT 1 AS found FROM exchange_rates WHERE deleted = 0 AND mode = 'AUTO' LIMIT 1",
  );
  if (!auto) return null;
  const { interval_hours, last_sync_at } = await readSyncRow(db);
  if (last_sync_at && Date.now() - new Date(last_sync_at).getTime() < interval_hours * HOUR_MS) return null;
  return syncRates();
}
