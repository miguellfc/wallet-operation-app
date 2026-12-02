import type { SQLiteDatabase } from 'expo-sqlite';

import type { Currency } from '@/features/currencies/currency-api';
import {
  amountTooLarge,
  expectedProfit,
  expectedTotal,
  investmentTotals,
  MAX_INVESTMENT_DESCRIPTION,
  MAX_INVESTMENT_RETURNS,
  payoutSums,
  remainingToReturn,
  splitPayout,
  splitReturns,
  valueTooLarge,
} from '@/features/investments/investment-math';
import type {
  InvestmentChanges,
  InvestmentCompletion,
  InvestmentCompletionInput,
  InvestmentDocument,
  InvestmentPayout,
  InvestmentReturn,
  InvestmentStatus,
  InvestmentSummary,
  InvestmentValue,
  InvestmentValueType,
  NewInvestment,
  NewInvestmentPayout,
} from '@/features/investments/investment-types';
import { ApiError } from '@/lib/api';

import { findOrCreateInvestmentCategory } from './categories';
import { getDatabase } from './database';
import { convert } from './exchange-rates';
import { newId } from './ids';
import { assertAmountDecimals, decimalsOf, notFound, roundHalfUp } from './money';
import { assertSufficientBalance, buildAmount } from './operation-builders';
import {
  insertOperation,
  readOperationDraft,
  writeOperation,
  type CategorySnapshot,
  type NewOperation,
  type WalletSnapshot,
} from './operations';
import { profileOf, type LocalProfile } from './profile';
import { runExclusive } from './queue';
import { userConverter } from './summary';
import { findWalletSnapshot } from './wallets';

type InvestmentRow = {
  id: string;
  description: string;
  amount: number;
  currency_code: string;
  currency_name: string;
  currency_symbol: string;
  currency_type: Currency['type'];
  wallet_id: string;
  wallet_name: string;
  date: string;
  profit_type: InvestmentValueType;
  profit_value: number;
  status: InvestmentStatus;
  completion_date: string | null;
  variation_type: InvestmentValueType | null;
  variation_value: number | null;
  expected_profit: number | null;
  result: number | null;
  total: number | null;
  received: number | null;
  created_at: string;
  updated_at: string;
};

type ReturnRow = { wallet_id: string; wallet_name: string; amount: number };

type PayoutRow = {
  id: string;
  position: number;
  date: string;
  wallet_id: string;
  wallet_name: string;
  amount: number;
  capital: number;
  result: number;
};

const INVESTMENT_COLUMNS = `id, description, amount, currency_code, currency_name, currency_symbol, currency_type,
  wallet_id, wallet_name, date, profit_type, profit_value, status, completion_date, variation_type, variation_value,
  expected_profit, result, total, received, created_at, updated_at`;

const VALUE_TYPES: InvestmentValueType[] = ['PERCENT', 'FIXED'];

const invalidInput = () => new ApiError(400);

const currencyOf = (row: InvestmentRow): Currency => ({
  code: row.currency_code,
  currency: row.currency_name,
  symbol: row.currency_symbol,
  type: row.currency_type,
});

const profitOf = (row: InvestmentRow): InvestmentValue => ({ type: row.profit_type, value: row.profit_value });

async function completionOf(db: SQLiteDatabase, row: InvestmentRow): Promise<InvestmentCompletion> {
  const { completion_date: date, expected_profit: expectedProfit, result, total } = row;
  const variationSet = row.variation_type !== null && row.variation_value !== null;
  const variationMissing = (row.variation_type === null) !== (row.variation_value === null);
  if (date === null || expectedProfit === null || result === null || total === null || variationMissing) {
    throw new Error(`Investment ${row.id} is COMPLETED without all its completion values`);
  }
  const returns = await db.getAllAsync<ReturnRow>(
    'SELECT wallet_id, wallet_name, amount FROM investment_returns WHERE investment_id = ? ORDER BY position',
    [row.id],
  );
  return {
    date,
    ...(variationSet ? { variation: { type: row.variation_type!, value: row.variation_value! } } : {}),
    expectedProfit,
    result,
    total,
    ...(row.received ? { received: row.received } : {}),
    returns: returns.map(item => ({ wallet: { id: item.wallet_id, name: item.wallet_name }, amount: item.amount })),
  };
}

async function payoutsOf(db: SQLiteDatabase, investmentId: string): Promise<InvestmentPayout[]> {
  const rows = await db.getAllAsync<PayoutRow>(
    `SELECT id, position, date, wallet_id, wallet_name, amount, capital, result
     FROM investment_payouts WHERE investment_id = ? ORDER BY position`,
    [investmentId],
  );
  return rows.map(row => ({
    _id: row.id,
    date: row.date,
    wallet: { id: row.wallet_id, name: row.wallet_name },
    amount: row.amount,
    capital: row.capital,
    result: row.result,
  }));
}

async function toDocument(db: SQLiteDatabase, row: InvestmentRow): Promise<InvestmentDocument> {
  const payouts = await payoutsOf(db, row.id);
  return {
    _id: row.id,
    description: row.description,
    amount: row.amount,
    currency: currencyOf(row),
    wallet: { id: row.wallet_id, name: row.wallet_name },
    date: row.date,
    profit: profitOf(row),
    status: row.status,
    ...(payouts.length ? { payouts } : {}),
    ...(row.status === 'COMPLETED' ? { completion: await completionOf(db, row) } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function cleanDescription(description: unknown) {
  const trimmed = typeof description === 'string' ? description.trim() : '';
  if (!trimmed || trimmed.length > MAX_INVESTMENT_DESCRIPTION) throw invalidInput();
  return trimmed;
}

function assertAmount(amount: unknown) {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amountTooLarge(amount)) {
    throw invalidInput();
  }
}

function assertWalletId(wallet: unknown) {
  if (typeof wallet !== 'string' || !wallet) throw invalidInput();
}

function assertDate(date: unknown) {
  if (typeof date !== 'string' || Number.isNaN(Date.parse(date))) throw invalidInput();
}

function cleanProfit(profit: unknown): InvestmentValue {
  const { type, value } = (profit ?? {}) as Partial<InvestmentValue>;
  if (!type || !VALUE_TYPES.includes(type)) throw invalidInput();
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw invalidInput();
  if (valueTooLarge({ type, value })) throw invalidInput();
  return { type, value };
}

function validInvestment(input: NewInvestment): NewInvestment {
  const description = cleanDescription(input.description);
  assertAmount(input.amount);
  assertWalletId(input.wallet);
  assertDate(input.date);
  return {
    description,
    amount: input.amount,
    wallet: input.wallet,
    date: input.date,
    profit: cleanProfit(input.profit),
  };
}

function givenChanges(changes: InvestmentChanges): InvestmentChanges {
  const given: InvestmentChanges = {};
  if (changes.description != null) given.description = cleanDescription(changes.description);
  if (changes.amount != null) {
    assertAmount(changes.amount);
    given.amount = changes.amount;
  }
  if (changes.wallet != null) {
    assertWalletId(changes.wallet);
    given.wallet = changes.wallet;
  }
  if (changes.date != null) {
    assertDate(changes.date);
    given.date = changes.date;
  }
  if (changes.profit != null) given.profit = cleanProfit(changes.profit);
  return given;
}

function assertDecimals(amount: number, profit: InvestmentValue, currency: Currency) {
  assertAmountDecimals(amount, currency);
  if (profit.type === 'FIXED') assertAmountDecimals(profit.value, currency);
}

async function findInvestmentRow(db: SQLiteDatabase, id: string) {
  const row = await db.getFirstAsync<InvestmentRow>(
    `SELECT ${INVESTMENT_COLUMNS} FROM investments WHERE id = ? AND deleted = 0`,
    [id],
  );
  if (!row) throw notFound();
  return row;
}

async function findOpenRow(db: SQLiteDatabase, id: string) {
  const row = await findInvestmentRow(db, id);
  if (row.status === 'COMPLETED') throw new ApiError(400, 'INVESTMENT_COMPLETED');
  return row;
}

async function findSourceWallet(db: SQLiteDatabase, row: InvestmentRow) {
  try {
    return await findWalletSnapshot(db, row.wallet_id);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) throw new ApiError(409, 'INVESTMENT_WALLET_DELETED');
    throw error;
  }
}

async function findCapital(db: SQLiteDatabase, investmentId: string) {
  const row = await db.getFirstAsync<{ id: string }>(
    `SELECT id FROM operations
     WHERE deleted = 0 AND investment_id = ? AND investment_action = 'CAPITAL' AND type = 'EXPENSE'`,
    [investmentId],
  );
  const draft = row ? await readOperationDraft(db, row.id) : null;
  if (!row || !draft) throw notFound();
  return { id: row.id, draft };
}

/** Every investment, completed ones included; `openOnly` keeps the OPEN ones. */
export async function listInvestments(openOnly = false): Promise<InvestmentDocument[]> {
  const db = await getDatabase();
  const open = openOnly ? " AND status = 'OPEN'" : '';
  const rows = await db.getAllAsync<InvestmentRow>(
    `SELECT ${INVESTMENT_COLUMNS} FROM investments WHERE deleted = 0${open} ORDER BY date DESC, id DESC`,
  );
  return Promise.all(rows.map(row => toDocument(db, row)));
}

export async function localInvestmentSummary(): Promise<InvestmentSummary> {
  const db = await getDatabase();
  const [profile, investments] = await Promise.all([profileOf(db), listInvestments(true)]);
  const converter = userConverter(db, profile.currency);
  let invested = 0;
  let profit = 0;
  let received = 0;
  for (const investment of investments) {
    const code = investment.currency.code;
    const decimals = decimalsOf(investment.currency);
    const expected = expectedProfit(investment.amount, investment.profit, decimals);
    invested += await converter.toUser(investment.amount, code);
    profit += await converter.toUser(expected, code);
    received += await converter.toUser(payoutSums(investment.payouts, decimals).received, code);
  }
  const totals = {
    invested: converter.round(invested),
    expectedProfit: converter.round(profit),
    received: converter.round(received),
  };
  const total = converter.round(totals.invested + totals.expectedProfit);
  return {
    currency: profile.currency,
    ...totals,
    total,
    pending: converter.round(total - totals.received),
    count: investments.length,
    missingRates: converter.missingRates(),
  };
}

export async function getInvestment(id: string): Promise<InvestmentDocument> {
  const db = await getDatabase();
  return toDocument(db, await findInvestmentRow(db, id));
}

export async function createInvestment(input: NewInvestment): Promise<{ _id: string }> {
  const investment = validInvestment(input);
  const id = newId();
  await runExclusive(async db => {
    const profile = await profileOf(db);
    const wallet = await findWalletSnapshot(db, investment.wallet);
    assertDecimals(investment.amount, investment.profit, wallet.currency);
    const category = await findOrCreateInvestmentCategory(db, 'EXPENSE');
    const operation: NewOperation = {
      type: 'EXPENSE',
      date: investment.date,
      description: investment.description,
      ...(await buildAmount(db, investment.amount, 'EXPENSE', { from: wallet }, profile)),
      category: { id: category._id, name: category.name, color: category.color, icon: category.icon },
      investment: { id, action: 'CAPITAL' },
    };
    await assertSufficientBalance(db, operation);
    const now = new Date().toISOString();
    await db.runAsync(
      `INSERT INTO investments (id, description, amount, currency_code, currency_name, currency_symbol, currency_type,
         wallet_id, wallet_name, date, profit_type, profit_value, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)`,
      [
        id,
        investment.description,
        investment.amount,
        wallet.currency.code,
        wallet.currency.currency,
        wallet.currency.symbol,
        wallet.currency.type,
        wallet.id,
        wallet.name,
        investment.date,
        investment.profit.type,
        investment.profit.value,
        now,
        now,
      ],
    );
    await insertOperation(db, operation);
  });
  return { _id: id };
}

export async function updateInvestment(id: string, changes: InvestmentChanges): Promise<{ _id: string }> {
  const given = givenChanges(changes);
  await runExclusive(async db => {
    const current = await findOpenRow(db, id);
    const amountChanged = given.amount !== undefined && given.amount !== current.amount;
    const walletChanged = given.wallet !== undefined && given.wallet !== current.wallet_id;
    const moneyChanged = amountChanged || walletChanged;
    await assertPayoutsAllowChange(db, current, given, moneyChanged);

    let wallet: WalletSnapshot | undefined;
    if (moneyChanged) {
      const source = await findSourceWallet(db, current);
      wallet = walletChanged ? await findWalletSnapshot(db, given.wallet!) : source;
    }

    const amount = given.amount ?? current.amount;
    const profit = given.profit ?? profitOf(current);
    const currency = walletChanged ? wallet!.currency : currencyOf(current);
    if (amountChanged || given.profit || currency.code !== current.currency_code) {
      assertDecimals(amount, profit, currency);
    }

    const fieldsChanged = given.description !== undefined || given.date !== undefined;
    if (!moneyChanged && !fieldsChanged && !given.profit) return;

    let capital: { id: string; operation: NewOperation } | null = null;
    if (moneyChanged || fieldsChanged) {
      const { id: capitalId, draft } = await findCapital(db, id);
      const operation: NewOperation = {
        ...draft,
        date: given.date ?? draft.date,
        description: given.description ?? draft.description,
      };
      if (moneyChanged) {
        const built = await buildAmount(db, amount, 'EXPENSE', { from: wallet! }, await profileOf(db));
        operation.from = built.from;
        operation.to = built.to;
        operation.user = built.user;
        await assertSufficientBalance(db, operation, [capitalId]);
      }
      capital = { id: capitalId, operation };
    }

    await db.runAsync(
      `UPDATE investments SET description = ?, amount = ?, currency_code = ?, currency_name = ?, currency_symbol = ?,
         currency_type = ?, wallet_id = ?, wallet_name = ?, date = ?, profit_type = ?, profit_value = ?, updated_at = ?
       WHERE id = ?`,
      [
        given.description ?? current.description,
        amount,
        currency.code,
        currency.currency,
        currency.symbol,
        currency.type,
        walletChanged ? wallet!.id : current.wallet_id,
        walletChanged ? wallet!.name : current.wallet_name,
        given.date ?? current.date,
        profit.type,
        profit.value,
        new Date().toISOString(),
        id,
      ],
    );
    if (capital) await writeOperation(db, capital.id, capital.operation);
  });
  return { _id: id };
}

export async function deleteInvestment(id: string): Promise<void> {
  await runExclusive(async db => {
    const current = await findOpenRow(db, id);
    await findSourceWallet(db, current);
    await findCapital(db, id);
    const now = new Date().toISOString();
    await db.runAsync(
      'UPDATE investments SET deleted = 1, deleted_at = ?, updated_at = ? WHERE id = ? AND deleted = 0',
      [now, now, id],
    );
    await db.runAsync(
      'UPDATE operations SET deleted = 1, deleted_at = ?, updated_at = ? WHERE investment_id = ? AND deleted = 0',
      [now, now, id],
    );
  });
}

async function assertPayoutsAllowChange(
  db: SQLiteDatabase,
  current: InvestmentRow,
  given: InvestmentChanges,
  moneyChanged: boolean,
) {
  const payouts = await payoutsOf(db, current.id);
  if (!payouts.length) return;
  if (moneyChanged) throw new ApiError(409, 'INVESTMENT_HAS_PAYOUTS');
  if (given.date) {
    const firstDay = payouts.map(payout => isoDay(payout.date)).sort()[0];
    if (isoDay(given.date) > firstDay) throw new ApiError(400, 'INVESTMENT_DATE_INVALID');
  }
  if (given.profit) {
    const decimals = decimalsOf(currencyOf(current));
    const { received } = payoutSums(payouts, decimals);
    if (received > expectedTotal(current.amount, given.profit, decimals)) {
      throw new ApiError(400, 'INVESTMENT_PAYOUT_EXCEEDS_TOTAL');
    }
  }
}

type InvestmentAction = NonNullable<NewOperation['investment']>['action'];

type CompletionContext = {
  db: SQLiteDatabase;
  investment: InvestmentRow;
  date: string;
  profile: LocalProfile;
  income: CategorySnapshot;
  payout?: string;
};

const isoDay = (date: string) => new Date(date).toISOString().slice(0, 10);

function validCompletion(input: InvestmentCompletionInput) {
  const { returns, variation, date } = input ?? {};
  if (!Array.isArray(returns) || returns.length > MAX_INVESTMENT_RETURNS) throw invalidInput();
  const given = returns.map(item => {
    const { wallet, amount } = (item ?? {}) as Partial<InvestmentReturn>;
    assertWalletId(wallet);
    assertAmount(amount);
    return { wallet: wallet as string, amount: amount as number };
  });
  let value: InvestmentValue | undefined;
  if (variation != null) {
    if (!VALUE_TYPES.includes(variation.type)) throw invalidInput();
    if (typeof variation.value !== 'number' || !Number.isFinite(variation.value)) throw invalidInput();
    if (valueTooLarge(variation)) throw invalidInput();
    value = { type: variation.type, value: variation.value + 0 };
  }
  if (date != null) assertDate(date);
  return { returns: given, variation: value, date: date ?? null };
}

async function investmentCategory(db: SQLiteDatabase, type: 'INCOME' | 'EXPENSE'): Promise<CategorySnapshot> {
  const category = await findOrCreateInvestmentCategory(db, type);
  return { id: category._id, name: category.name, color: category.color, icon: category.icon };
}

const linkedTo = (context: CompletionContext, operation: NewOperation, action: InvestmentAction): NewOperation => ({
  ...operation,
  investment: { id: context.investment.id, action, ...(context.payout ? { payout: context.payout } : {}) },
});

async function walletAmount(context: CompletionContext, wallet: WalletSnapshot, amount: number) {
  const { db, investment, profile } = context;
  if (wallet.currency.code === investment.currency_code) return amount;
  return (await convert(db, amount, investment.currency_code, wallet.currency, profile.currency)).amount;
}

async function completionIncome(context: CompletionContext, wallet: WalletSnapshot, amount: number) {
  const operation: NewOperation = {
    type: 'INCOME',
    date: context.date,
    description: context.investment.description,
    ...(await buildAmount(context.db, amount, 'INCOME', { to: wallet }, context.profile)),
    category: context.income,
  };
  return operation;
}

async function prepareReturn(
  context: CompletionContext,
  wallet: WalletSnapshot,
  amount: number,
  split: { capital: number; result: number },
): Promise<NewOperation[]> {
  const total = await walletAmount(context, wallet, amount);
  if (total === 0) throw new ApiError(400, 'INVESTMENT_RETURN_TOO_SMALL');
  if (!split.capital || !split.result) {
    return [linkedTo(context, await completionIncome(context, wallet, total), split.capital ? 'CAPITAL' : 'RESULT')];
  }

  const capitalAmount = await walletAmount(context, wallet, split.capital);
  const whole = await completionIncome(context, wallet, total);
  if (capitalAmount === 0) return [linkedTo(context, whole, 'RESULT')];
  const capital = await completionIncome(context, wallet, capitalAmount);
  const result = roundHalfUp(whole.to!.amount - capital.to!.amount, decimalsOf(wallet.currency));
  if (result === 0) return [linkedTo(context, whole, 'CAPITAL')];
  const userAmount = roundHalfUp(whole.user.amount - capital.user.amount, decimalsOf(context.profile.currency));
  return [
    linkedTo(context, capital, 'CAPITAL'),
    linkedTo(
      context,
      { ...whole, to: { ...whole.to!, amount: result }, user: { ...whole.user, amount: userAmount } },
      'RESULT',
    ),
  ];
}

async function findLossWallet(db: SQLiteDatabase, investment: InvestmentRow) {
  try {
    return await findWalletSnapshot(db, investment.wallet_id);
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
    const { draft } = await findCapital(db, investment.id);
    if (!draft.from) throw notFound();
    return draft.from.wallet;
  }
}

async function prepareLoss(context: CompletionContext, loss: number): Promise<NewOperation[]> {
  const wallet = await findLossWallet(context.db, context.investment);
  const amount = await walletAmount(context, wallet, loss);
  const capital = await completionIncome(context, wallet, amount);
  const result: NewOperation = {
    type: 'EXPENSE',
    date: capital.date,
    description: capital.description,
    from: { wallet, amount: capital.to!.amount },
    user: { currency: capital.user.currency, amount: capital.user.amount, rateFrom: capital.user.rateTo },
    category: await investmentCategory(context.db, 'EXPENSE'),
  };
  return [linkedTo(context, capital, 'CAPITAL'), linkedTo(context, result, 'RESULT')];
}

export async function completeInvestment(id: string, input: InvestmentCompletionInput): Promise<InvestmentDocument> {
  const completion = validCompletion(input);
  return runExclusive(async db => {
    const investment = await findOpenRow(db, id);
    const date = completion.date ?? new Date().toISOString();
    if (isoDay(date) < isoDay(investment.date)) throw new ApiError(400, 'INVESTMENT_DATE_INVALID');

    const walletIds = completion.returns.map(item => item.wallet);
    if (new Set(walletIds).size !== walletIds.length) throw new ApiError(400, 'INVESTMENT_RETURN_DUPLICATED');

    const { variation } = completion;
    const currency = currencyOf(investment);
    if (variation?.type === 'FIXED') assertAmountDecimals(variation.value, currency);
    completion.returns.forEach(item => assertAmountDecimals(item.amount, currency));

    const decimals = decimalsOf(currency);
    const amounts = completion.returns.map(item => item.amount);
    const totals = investmentTotals(investment.amount, profitOf(investment), variation, decimals);
    if (totals.total < 0) throw new ApiError(400, 'INVESTMENT_LOSS_EXCEEDS_AMOUNT');
    const { received, capitalReceived } = payoutSums(await payoutsOf(db, id), decimals);
    if (totals.total < received) throw new ApiError(400, 'INVESTMENT_TOTAL_BELOW_RECEIVED');
    const remaining = roundHalfUp(totals.total - received, decimals);
    if (remainingToReturn(remaining, amounts, decimals) !== 0) {
      throw new ApiError(400, 'INVESTMENT_RETURN_MISMATCH');
    }

    const wallets: WalletSnapshot[] = [];
    for (const walletId of walletIds) wallets.push(await findWalletSnapshot(db, walletId));

    const context: CompletionContext = {
      db,
      investment,
      date,
      profile: await profileOf(db),
      income: await investmentCategory(db, 'INCOME'),
    };
    const splits = splitReturns(investment.amount, totals.total, amounts, decimals, capitalReceived);
    const operations: NewOperation[] = [];
    for (const [index, wallet] of wallets.entries()) {
      operations.push(...(await prepareReturn(context, wallet, amounts[index], splits[index])));
    }
    if (totals.result < 0) operations.push(...(await prepareLoss(context, -totals.result)));

    for (const operation of operations) await insertOperation(db, operation);
    for (const [position, wallet] of wallets.entries()) {
      await db.runAsync(
        `INSERT INTO investment_returns (investment_id, position, wallet_id, wallet_name, amount)
         VALUES (?, ?, ?, ?, ?)`,
        [id, position, wallet.id, wallet.name, amounts[position]],
      );
    }
    await db.runAsync(
      `UPDATE investments SET status = 'COMPLETED', completion_date = ?, variation_type = ?, variation_value = ?,
         expected_profit = ?, result = ?, total = ?, received = ?, updated_at = ?
       WHERE id = ?`,
      [
        date,
        variation?.type ?? null,
        variation?.value ?? null,
        totals.expectedProfit,
        totals.result,
        totals.total,
        received > 0 ? received : null,
        new Date().toISOString(),
        id,
      ],
    );
    return toDocument(db, await findInvestmentRow(db, id));
  });
}

function validPayout(input: NewInvestmentPayout) {
  const { wallet, amount, date } = input ?? {};
  assertWalletId(wallet);
  assertAmount(amount);
  if (date != null) assertDate(date);
  return { wallet: wallet as string, amount: amount as number, date: date ?? null };
}

export async function addInvestmentPayout(id: string, input: NewInvestmentPayout): Promise<InvestmentDocument> {
  const payout = validPayout(input);
  return runExclusive(async db => {
    const investment = await findOpenRow(db, id);
    const date = payout.date ?? new Date().toISOString();
    if (isoDay(date) < isoDay(investment.date)) throw new ApiError(400, 'INVESTMENT_DATE_INVALID');
    const currency = currencyOf(investment);
    assertAmountDecimals(payout.amount, currency);

    const decimals = decimalsOf(currency);
    const payouts = await payoutsOf(db, id);
    const { received, capitalReceived } = payoutSums(payouts, decimals);
    const after = roundHalfUp(received + payout.amount, decimals);
    if (after > expectedTotal(investment.amount, profitOf(investment), decimals)) {
      throw new ApiError(400, 'INVESTMENT_PAYOUT_EXCEEDS_TOTAL');
    }

    const wallet = await findWalletSnapshot(db, payout.wallet);
    const payoutId = newId();
    const context: CompletionContext = {
      db,
      investment,
      date,
      profile: await profileOf(db),
      income: await investmentCategory(db, 'INCOME'),
      payout: payoutId,
    };
    const split = splitPayout(investment.amount, capitalReceived, payout.amount, decimals);
    const operations = await prepareReturn(context, wallet, payout.amount, split);

    for (const operation of operations) await insertOperation(db, operation);
    await db.runAsync(
      `INSERT INTO investment_payouts (id, investment_id, position, date, wallet_id, wallet_name, amount, capital, result)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [payoutId, id, payouts.length, date, wallet.id, wallet.name, payout.amount, split.capital, split.result],
    );
    await db.runAsync('UPDATE investments SET updated_at = ? WHERE id = ?', [new Date().toISOString(), id]);
    return toDocument(db, await findInvestmentRow(db, id));
  });
}

export async function deleteInvestmentPayout(id: string, payoutId: string): Promise<InvestmentDocument> {
  return runExclusive(async db => {
    await findOpenRow(db, id);
    const payouts = await payoutsOf(db, id);
    const index = payouts.findIndex(payout => payout._id === payoutId);
    if (index < 0) throw notFound();
    if (index !== payouts.length - 1) throw new ApiError(400, 'INVESTMENT_PAYOUT_NOT_LAST');
    const now = new Date().toISOString();
    await db.runAsync(
      `UPDATE operations SET deleted = 1, deleted_at = ?, updated_at = ?
       WHERE investment_id = ? AND investment_payout = ? AND deleted = 0`,
      [now, now, id, payoutId],
    );
    await db.runAsync('DELETE FROM investment_payouts WHERE id = ?', [payoutId]);
    await db.runAsync('UPDATE investments SET updated_at = ? WHERE id = ?', [now, id]);
    return toDocument(db, await findInvestmentRow(db, id));
  });
}
