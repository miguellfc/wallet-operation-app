import type { SQLiteDatabase } from 'expo-sqlite';

import type { OperationChanges, NewOperation as OperationInput } from '@/features/operations/operation-form-api';
import type { OperationType, RangeOperations } from '@/features/operations/operations-api';
import { ApiError } from '@/lib/api';

import { currencyByCode } from './currencies';
import { removeDebtOperation, updateDebtOperation } from './debts';
import { getDatabase } from './database';
import { convert } from './exchange-rates';
import { decimalsOf, notFound, roundHalfUp } from './money';
import {
  assertFeeAllowed,
  assertSufficientBalance,
  buildAmount,
  buildCategory,
  buildFee,
  buildWallets,
  isCategoryType,
  USER_TYPES,
  type PreparedFee,
} from './operation-builders';
import {
  findOperation,
  insertOperation,
  rangeIncomeExpense,
  rangeOperations,
  readOperationDraft,
  softDeleteOperation,
  userBalance,
  writeOperation,
  type NewOperation,
} from './operations';
import { profileOf, requireProfile } from './profile';
import { runExclusive } from './queue';

const investmentLocked = () => new ApiError(400, 'INVESTMENT_OPERATION_LOCKED');

const inputAmount = (operation: NewOperation, type: OperationType) =>
  (type === 'INCOME' ? (operation.to ?? operation.from) : (operation.from ?? operation.to))!.amount;

/** After a transfer is written: updates, creates or removes its fee expense and records the result on it. */
async function syncFee(
  db: SQLiteDatabase,
  transferId: string,
  transfer: NewOperation,
  oldFeeId: string | undefined,
  fee: PreparedFee | null,
) {
  let feeId: string | undefined;
  if (fee?.operation) {
    const expense: NewOperation = { ...fee.operation, feeOf: transferId };
    if (oldFeeId) await writeOperation(db, oldFeeId, expense);
    feeId = oldFeeId ?? (await insertOperation(db, expense));
  } else if (oldFeeId) {
    await softDeleteOperation(db, oldFeeId);
  }
  await writeOperation(db, transferId, {
    ...transfer,
    fee: fee ? { ...fee.config, ...(feeId ? { operation: feeId } : {}) } : undefined,
  });
}

export async function createLocalOperation(input: OperationInput) {
  if (!USER_TYPES.includes(input.type)) throw new ApiError(400, 'INVALID_OPERATION_TYPE');
  if (isCategoryType(input.type) && !input.category) throw new ApiError(400, 'CATEGORY_REQUIRED');
  assertFeeAllowed(input.type, input.fee);
  return runExclusive(async db => {
    const profile = await profileOf(db);
    const wallets = await buildWallets(db, input.type, input);
    const operation: NewOperation = {
      type: input.type,
      date: input.date,
      description: input.description?.trim() || undefined,
      ...(await buildAmount(db, input.amount, input.type, wallets, profile)),
      ...(isCategoryType(input.type) ? { category: await buildCategory(db, input.type, input.category!) } : {}),
    };
    // A transfer with a fee: the source pays the amount plus the fee, and the fee is an expense of its own.
    const fee = input.fee ? await buildFee(db, operation, input.fee, profile) : null;
    await assertSufficientBalance(db, operation, [], fee?.amount);
    const id = await insertOperation(db, operation);
    if (fee) await syncFee(db, id, operation, undefined, fee);
    return { _id: id };
  });
}

export async function updateLocalOperation(id: string, changes: OperationChanges) {
  await runExclusive(async db => {
    const profile = await profileOf(db);
    const current = await readOperationDraft(db, id);
    if (!current) throw notFound();
    if (current.type === 'OPENING') throw new ApiError(400, 'OPENING_OPERATION_LOCKED');
    if (current.feeOf) throw new ApiError(400, 'TRANSFER_FEE_LOCKED');
    if (current.investment) throw investmentLocked();

    const type = changes.type ?? current.type;
    const typeChanged = type !== current.type;
    assertFeeAllowed(type, changes.fee);
    if (current.debt && typeChanged) throw new ApiError(400, 'DEBT_OPERATION_TYPE_LOCKED');
    if (current.debt && changes.category) throw new ApiError(400, 'DEBT_OPERATION_CATEGORY_LOCKED');
    if (typeChanged && isCategoryType(type) && !changes.category) throw new ApiError(400, 'CATEGORY_REQUIRED');

    const next: NewOperation = {
      ...current,
      type,
      date: changes.date ?? current.date,
      description: changes.description === undefined ? current.description : changes.description.trim() || undefined,
    };

    if (!isCategoryType(type)) next.category = undefined;
    else if (changes.category) next.category = await buildCategory(db, type, changes.category);

    const walletsChanged = typeChanged || Boolean(changes.from || changes.to);
    const wallets = walletsChanged
      ? await buildWallets(db, type, {
          from: changes.from ?? current.from?.wallet.id,
          to: changes.to ?? current.to?.wallet.id,
        })
      : { from: current.from?.wallet, to: current.to?.wallet };

    const amountChanged = changes.amount !== undefined || walletsChanged;
    if (amountChanged) {
      const amount = changes.amount ?? inputAmount(current, type);
      const built = await buildAmount(db, amount, type, wallets, profile);
      next.from = built.from;
      next.to = built.to;
      next.user = built.user;
    }

    if (current.debt) {
      const dateChanged = current.debt.action === 'OPENING' && changes.date !== undefined;
      await updateDebtOperation(db, id, next, { amountChanged, dateChanged }, profile);
      return;
    }

    // The fee follows its transfer: kept (and recomputed) unless the update removes it with `fee: null` or the
    // operation stops being a transfer.
    const feeInput =
      type !== 'TRANSFER'
        ? null
        : changes.fee === undefined
          ? current.fee && { type: current.fee.type, value: current.fee.value }
          : changes.fee;
    const fee = feeInput ? await buildFee(db, next, feeInput, profile) : null;
    const oldFeeId = current.fee?.operation;
    if (amountChanged || fee || current.fee) {
      await assertSufficientBalance(db, next, oldFeeId ? [id, oldFeeId] : [id], fee?.amount);
    }
    if (fee || current.fee) await syncFee(db, id, next, oldFeeId, fee);
    else await writeOperation(db, id, next);
  });
  return { _id: id };
}

export async function deleteLocalOperation(id: string) {
  await runExclusive(async db => {
    const current = await readOperationDraft(db, id);
    if (!current) throw notFound();
    if (current.type === 'OPENING') throw new ApiError(400, 'OPENING_OPERATION_LOCKED');
    if (current.feeOf) throw new ApiError(400, 'TRANSFER_FEE_LOCKED');
    if (current.investment) throw investmentLocked();
    if (current.debt) {
      await removeDebtOperation(db, id, current.debt);
      return;
    }
    await softDeleteOperation(db, id);
    const feeId = current.fee?.operation;
    if (feeId) await softDeleteOperation(db, feeId);
  });
}

export async function getLocalOperation(id: string) {
  const operation = await findOperation(await getDatabase(), id);
  if (!operation) throw notFound();
  return operation;
}

export async function convertLocalAmount(amount: number, from: string, to: string) {
  const [db, profile] = await Promise.all([getDatabase(), requireProfile()]);
  const target = currencyByCode(to) ?? { code: to };
  const conversion = await convert(db, amount, from, target, profile.currency);
  return { amount: conversion.amount, currency: to };
}

export async function loadLocalRange(
  bounds: { from: string; to: string },
  size: number,
): Promise<Omit<RangeOperations, 'firstName'>> {
  const [db, profile] = await Promise.all([getDatabase(), requireProfile()]);
  const decimals = decimalsOf(profile.currency);
  const [closingBalance, totals, operations] = await Promise.all([
    userBalance(db, profile.currency, bounds.to),
    rangeIncomeExpense(db, bounds.from, bounds.to),
    rangeOperations(db, bounds.from, bounds.to, size + 1),
  ]);
  return {
    currency: profile.currency,
    closingBalance,
    income: roundHalfUp(totals.income, decimals),
    expense: roundHalfUp(totals.expense, decimals),
    operations: operations.slice(0, size),
    hasMore: operations.length > size,
  };
}
