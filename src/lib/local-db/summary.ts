import type { SQLiteDatabase } from 'expo-sqlite';

import type { Currency } from '@/features/currencies/currency-api';

import { findRate } from './exchange-rates';
import { decimalsOf, roundHalfUp } from './money';

export function userConverter(db: SQLiteDatabase, base: Currency) {
  const rates = new Map<string, Promise<number | null>>();
  const missing = new Set<string>();

  const rateOf = (code: string) => {
    if (code === base.code) return Promise.resolve(1);
    let rate = rates.get(code);
    if (!rate) {
      rate = findRate(db, code, base.code);
      rates.set(code, rate);
    }
    return rate;
  };

  return {
    async toUser(amount: number, code: string) {
      const rate = await rateOf(code);
      if (rate === null) {
        missing.add(code);
        return 0;
      }
      return amount / rate;
    },
    round: (value: number) => roundHalfUp(value, decimalsOf(base)),
    missingRates: () => [...missing].sort(),
  };
}
