import { formatAmount, toPlainNumber } from '@/lib/format';

import { amountTooLarge, exceedsDecimals, MAX_INVESTMENT_RETURNS, remainingToReturn } from './investment-math';
import type { InvestmentReturn, InvestmentValue, InvestmentValueType } from './investment-types';

export type ReturnRow = { key: string; wallet?: string; amount: string };

const LOCKED = 'Después no podrás editar, eliminar ni reabrir esta inversión.';

export function completionConfirmMessage(total: number, currencyCode: string) {
  return total > 0
    ? `Se repartirán ${formatAmount(total, currencyCode)} entre tus billeteras. ${LOCKED}`
    : `No volverá dinero a tus billeteras. ${LOCKED}`;
}

export function variationValue(type: InvestmentValueType, text: string): InvestmentValue | undefined {
  return text === '' ? undefined : { type, value: Number(text) + 0 };
}

export function initialReturns(total: number, decimals: number, sourceWallet?: string): ReturnRow[] {
  return total > 0 && sourceWallet
    ? [{ key: 'initial', wallet: sourceWallet, amount: toPlainNumber(total, decimals) }]
    : [];
}

export function walletChoices<T extends { id: string }>(wallets: T[], rows: ReturnRow[], key?: string) {
  const taken = new Set(rows.filter(row => row.key !== key).map(row => row.wallet));
  return wallets.filter(wallet => !taken.has(wallet.id));
}

export const canAddReturn = <T extends { id: string }>(wallets: T[], rows: ReturnRow[]) =>
  rows.length < MAX_INVESTMENT_RETURNS && walletChoices(wallets, rows).length > 0;

const amountOf = (row: ReturnRow) => (row.amount === '' ? 0 : Number(row.amount));

export function splitStatus(total: number, rows: ReturnRow[], decimals: number) {
  const remaining = remainingToReturn(total, rows.map(amountOf), decimals);
  const tooPrecise = rows.some(row => row.amount !== '' && exceedsDecimals(amountOf(row), decimals));
  const tooLarge = rows.some(row => amountTooLarge(amountOf(row)));
  const wallets = rows.map(row => row.wallet);
  const filled = rows.every(row => !!row.wallet && amountOf(row) > 0) && new Set(wallets).size === rows.length;
  const sized = rows.length > 0 && rows.length <= MAX_INVESTMENT_RETURNS;
  const ready = total === 0 || (total > 0 && sized && filled && !tooPrecise && !tooLarge && remaining === 0);
  return { remaining, tooPrecise, tooLarge, ready };
}

export function completionReturns(total: number, rows: ReturnRow[]): InvestmentReturn[] {
  if (total <= 0) return [];
  return rows.map(row => ({ wallet: row.wallet ?? '', amount: amountOf(row) }));
}

export const closesBeforeStart = (closing: string, start: string) => closing.slice(0, 10) < start.slice(0, 10);

export const resultTone = (result: number) => (result > 0 ? 'income' : result < 0 ? 'expense' : null);
