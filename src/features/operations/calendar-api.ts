import { loadAccount } from '@/features/auth/account-api';
import { authRequest } from '@/features/auth/auth-request';
import type { Currency } from '@/features/currencies/currency-api';
import type { CashFlowPeriod, SeriesInterval } from '@/features/home/home-api';
import { isLocal } from '@/lib/data-source';
import { localCashFlow } from '@/lib/local-db/statistics';

export type CalendarMonth = {
  currency: Currency;
  /** Income, expense and net of the whole month. */
  totals: CashFlowPeriod;
  /** One entry per day of the month, days without operations at 0. */
  days: CashFlowPeriod[];
};

const EMPTY: Omit<CashFlowPeriod, 'period'> = { income: 0, expense: 0, net: 0 };

/**
 * A month of the calendar, with the cash flow rule (income and expense, no transfers, debts, adjustments or investment
 * capital). Both the days and the month total come from the cash flow series, so no sum is done in the app. Operations
 * store the local wall time as UTC, so the bounds are the local calendar written as UTC.
 */
export async function loadCalendarMonth(year: number, month: number): Promise<CalendarMonth> {
  const range = {
    from: new Date(Date.UTC(year, month, 1)).toISOString(),
    to: new Date(Date.UTC(year, month + 1, 0, 23, 59, 59, 999)).toISOString(),
  };
  const series = (interval: SeriesInterval) =>
    isLocal
      ? localCashFlow(range, interval)
      : authRequest<{ periods: CashFlowPeriod[] }>('/statistics/cash-flow', {
          method: 'POST',
          body: { ...range, interval },
        }).then(result => result.periods);
  const [account, days, months] = await Promise.all([loadAccount(), series('DAY'), series('MONTH')]);
  return { currency: account.currency, totals: months[0] ?? { period: range.from, ...EMPTY }, days };
}
