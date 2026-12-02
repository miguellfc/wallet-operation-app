import { loadAccount } from '@/features/auth/account-api';
import { authRequest } from '@/features/auth/auth-request';
import type { Currency } from '@/features/currencies/currency-api';
import type { CategoryTotal, OperationKind } from '@/features/home/home-api';
import type { Operation } from '@/features/operations/operations-api';
import { isLocal } from '@/lib/data-source';
import { getDatabase } from '@/lib/local-db/database';
import { categoryOperations } from '@/lib/local-db/operations';
import { localCategoryTotals } from '@/lib/local-db/statistics';

export type CategoryDetail = {
  currency: Currency;
  /** The category's total and count, as on the home screen (null when it has no operations left). */
  summary: CategoryTotal | null;
  operations: Operation[];
  hasMore: boolean;
};

/**
 * One category of the home breakdown: its total over the whole history and the operations it is made of, with the
 * same rule (income or expense of that type, no debt, no adjustment and no investment capital).
 */
export async function loadCategoryDetail(id: string, type: OperationKind, size: number): Promise<CategoryDetail> {
  if (isLocal) {
    const db = await getDatabase();
    const [account, totals, operations] = await Promise.all([
      loadAccount(),
      localCategoryTotals({ to: new Date().toISOString() }),
      categoryOperations(db, id, type, size + 1),
    ]);
    return {
      currency: account.currency,
      summary: totals.find(item => item.type === type && item.category.id === id) ?? null,
      operations: operations.slice(0, size),
      hasMore: operations.length > size,
    };
  }
  const [account, totals, page] = await Promise.all([
    loadAccount(),
    authRequest<{ categories: CategoryTotal[] }>('/statistics/categories', { method: 'POST', body: { type } }),
    authRequest<{ data: Operation[] }>('/operations/search', {
      method: 'POST',
      body: {
        filters: {
          'category.id': id,
          type,
          debt: null,
          adjustment: { $ne: true },
          'investment.action': { $ne: 'CAPITAL' },
        },
        sort: { date: -1 },
        size: size + 1,
      },
    }),
  ]);
  return {
    currency: account.currency,
    summary: totals.categories.find(item => item.category.id === id) ?? null,
    operations: page.data.slice(0, size),
    hasMore: page.data.length > size,
  };
}
