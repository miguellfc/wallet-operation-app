import type { SQLiteDatabase } from 'expo-sqlite';

import type { CategoryType } from '@/features/categories/categories-api';
import type { FeeType, OperationType } from '@/features/operations/operations-api';
import { ApiError } from '@/lib/api';

import { findCategory, findOrCreateFeeCategory } from './categories';
import { TRANSFER_FEE_DESCRIPTION } from './defaults';
import { convert } from './exchange-rates';
import { assertAmountDecimals, decimalsOf, roundHalfUp } from './money';
import { walletBalance, type NewOperation, type WalletSnapshot } from './operations';
import type { LocalProfile } from './profile';
import { findWalletSnapshot } from './wallets';

export type Wallets = { from?: WalletSnapshot; to?: WalletSnapshot };

export const USER_TYPES: OperationType[] = ['INCOME', 'EXPENSE', 'TRANSFER'];

export const isCategoryType = (type: OperationType): type is CategoryType => type === 'INCOME' || type === 'EXPENSE';

export async function buildWallets(db: SQLiteDatabase, type: OperationType, ids: { from?: string; to?: string }) {
  const wallets: Wallets = {};
  if (type === 'EXPENSE' || type === 'TRANSFER') {
    if (!ids.from) throw new ApiError(400, 'FROM_WALLET_REQUIRED');
    wallets.from = await findWalletSnapshot(db, ids.from);
  }
  if (type === 'INCOME' || type === 'TRANSFER') {
    if (!ids.to) throw new ApiError(400, 'TO_WALLET_REQUIRED');
    wallets.to = await findWalletSnapshot(db, ids.to);
  }
  if (type === 'TRANSFER' && wallets.from?.id === wallets.to?.id) throw new ApiError(400, 'TRANSFER_SAME_WALLET');
  return wallets;
}

export async function buildAmount(
  db: SQLiteDatabase,
  amount: number,
  type: OperationType,
  wallets: Wallets,
  profile: LocalProfile,
): Promise<Pick<NewOperation, 'from' | 'to' | 'user'>> {
  const sourceSide = type === 'INCOME' ? 'to' : 'from';
  const source = wallets[sourceSide]!;
  assertAmountDecimals(amount, source.currency);
  const transfer = type === 'TRANSFER';
  const target = transfer ? wallets.to!.currency : profile.currency;
  const conversion = await convert(db, amount, source.currency.code, target, profile.currency);
  const user = { currency: profile.currency.code, amount: conversion.baseAmount };
  if (transfer) {
    return {
      from: { wallet: source, amount },
      to: { wallet: wallets.to!, amount: conversion.amount },
      user: { ...user, rateFrom: conversion.fromRate, rateTo: conversion.toRate },
    };
  }
  return sourceSide === 'to'
    ? { to: { wallet: source, amount }, user: { ...user, rateTo: conversion.fromRate } }
    : { from: { wallet: source, amount }, user: { ...user, rateFrom: conversion.fromRate } };
}

export async function buildCategory(db: SQLiteDatabase, type: CategoryType, id: string) {
  const category = await findCategory(db, id, { type, system: false });
  return { id: category._id, name: category.name, color: category.color, icon: category.icon };
}

/** The source wallet must cover the amount plus the fee; `excludeIds` leaves out the operations being edited. */
export async function assertSufficientBalance(
  db: SQLiteDatabase,
  operation: NewOperation,
  excludeIds: string[] = [],
  fee = 0,
) {
  if (!operation.from) return;
  const { wallet, amount } = operation.from;
  const decimals = decimalsOf(wallet.currency);
  const balance = await walletBalance(db, wallet, excludeIds);
  if (roundHalfUp(balance - roundHalfUp(amount + fee, decimals), decimals) < 0) {
    throw new ApiError(400, 'INSUFFICIENT_BALANCE');
  }
}

export type FeeInput = { type: FeeType; value: number };

/** A transfer fee ready to save: its config, its amount and the expense that charges it (null when 0). */
export type PreparedFee = { config: FeeInput; amount: number; operation: NewOperation | null };

export function assertFeeAllowed(type: OperationType, fee: FeeInput | null | undefined) {
  if (fee && type !== 'TRANSFER') throw new ApiError(400, 'FEE_ONLY_FOR_TRANSFERS');
}

/** The fee in the source wallet currency: fixed, or a percentage of the amount rounded to its decimals. */
function feeAmount({ type, value }: FeeInput, amount: number, currency: WalletSnapshot['currency']) {
  if (!(value > 0)) throw new ApiError(400, 'FEE_VALUE_INVALID');
  if (type === 'FIXED') {
    assertAmountDecimals(value, currency);
    return value;
  }
  if (value > 100) throw new ApiError(400, 'FEE_PERCENT_INVALID');
  return roundHalfUp((amount * value) / 100, decimalsOf(currency));
}

/**
 * The fee of a transfer and the expense that charges it, from the source wallet, in the system "Comisión" category
 * and on the transfer's date. A percentage that rounds to 0 keeps the fee but charges nothing.
 */
export async function buildFee(
  db: SQLiteDatabase,
  transfer: NewOperation,
  input: FeeInput,
  profile: LocalProfile,
): Promise<PreparedFee> {
  const source = transfer.from!;
  const config = { type: input.type, value: input.value };
  const amount = feeAmount(input, source.amount, source.wallet.currency);
  if (amount <= 0) return { config, amount: 0, operation: null };

  const category = await findOrCreateFeeCategory(db);
  const operation: NewOperation = {
    type: 'EXPENSE',
    date: transfer.date,
    description: TRANSFER_FEE_DESCRIPTION,
    ...(await buildAmount(db, amount, 'EXPENSE', { from: source.wallet }, profile)),
    category: { id: category._id, name: category.name, color: category.color, icon: category.icon },
  };
  return { config, amount, operation };
}
