import type { SQLiteDatabase } from 'expo-sqlite';

import { runExclusive } from './queue';

type Row = Record<string, string | number | null>;

type Doc = Record<string, unknown>;

const FORMAT = { app: 'cashen', version: 2 } as const;

const VERSION_WITHOUT_INVESTMENTS = 1;

const TABLES_TO_CLEAR = [
  'recurrence_operations',
  'recurrences',
  'operations',
  'investment_returns',
  'investment_payouts',
  'investments',
  'debts',
  'exchange_rates',
  'categories',
  'wallets',
  'profile',
];

export class InvalidBackupError extends Error {
  constructor() {
    super('INVALID_BACKUP');
  }
}

const compact = <T extends Doc>(doc: T) =>
  Object.fromEntries(Object.entries(doc).filter(([, value]) => value !== null && value !== undefined)) as T;

const bool = (value: unknown) => value === 1;

const flag = (value: unknown) => (value === undefined || value === null ? null : value ? 1 : 0);

const text = (value: unknown) => (value === undefined || value === null ? null : String(value));

const num = (value: unknown) => (value === undefined || value === null ? null : Number(value));

const currencyOf = (row: Row, prefix: string) =>
  row[`${prefix}_code`] === null
    ? undefined
    : {
        code: row[`${prefix}_code`],
        currency: row[`${prefix}_name`],
        symbol: row[`${prefix}_symbol`],
        type: row[`${prefix}_type`],
      };

const currencyColumns = (prefix: string, currency: unknown) => {
  const value = (currency ?? {}) as Doc;
  return {
    [`${prefix}_code`]: text(value.code),
    [`${prefix}_name`]: text(value.currency),
    [`${prefix}_symbol`]: text(value.symbol),
    [`${prefix}_type`]: text(value.type),
  };
};

const audit = (row: Row) =>
  compact({
    deleted: bool(row.deleted),
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

const auditColumns = (doc: Doc) => {
  const now = new Date().toISOString();
  return {
    deleted: doc.deleted ? 1 : 0,
    deleted_at: text(doc.deletedAt),
    created_at: text(doc.createdAt) ?? now,
    updated_at: text(doc.updatedAt) ?? now,
  };
};

const walletToDoc = (row: Row) =>
  compact({
    _id: row.id,
    name: row.name,
    type: row.type,
    color: row.color,
    icon: row.icon,
    excluded: bool(row.excluded),
    currency: currencyOf(row, 'currency'),
    initAmount: row.init_amount,
    ...audit(row),
  });

const walletFromDoc = (doc: Doc) => ({
  id: text(doc._id),
  name: text(doc.name),
  type: text(doc.type),
  color: text(doc.color),
  icon: text(doc.icon),
  excluded: doc.excluded ? 1 : 0,
  ...currencyColumns('currency', doc.currency),
  init_amount: num(doc.initAmount) ?? 0,
  ...auditColumns(doc),
});

const categoryToDoc = (row: Row) =>
  compact({
    _id: row.id,
    name: row.name,
    type: row.type,
    color: row.color,
    icon: row.icon,
    system: bool(row.system),
    ...audit(row),
  });

const categoryFromDoc = (doc: Doc) => ({
  id: text(doc._id),
  name: text(doc.name),
  type: text(doc.type),
  color: text(doc.color),
  icon: text(doc.icon),
  system: doc.system ? 1 : 0,
  ...auditColumns(doc),
});

const rateToDoc = (row: Row) =>
  compact({
    _id: row.id,
    currency: currencyOf(row, 'currency'),
    exchangeRate: row.exchange_rate,
    targetCurrency: row.target_currency,
    mode: row.mode,
    source: row.source,
    syncedAt: row.synced_at,
    notice: row.notice,
    ...audit(row),
  });

const rateFromDoc = (doc: Doc) => ({
  id: text(doc._id),
  ...currencyColumns('currency', doc.currency),
  exchange_rate: num(doc.exchangeRate),
  target_currency: text(doc.targetCurrency),
  // Backups made before the automatic mode have no mode: they are manual.
  mode: doc.mode === 'AUTO' ? 'AUTO' : 'MANUAL',
  source: doc.mode === 'AUTO' ? text(doc.source) : null,
  synced_at: text(doc.syncedAt),
  notice: text(doc.notice),
  ...auditColumns(doc),
});

const debtToDoc = (row: Row) =>
  compact({
    _id: row.id,
    person: row.person,
    type: row.type,
    amount: row.amount,
    pending: row.pending,
    currency: currencyOf(row, 'currency'),
    wallet: { id: row.wallet_id, name: row.wallet_name },
    date: row.date,
    color: row.color,
    description: row.description,
    status: row.status,
    ...audit(row),
  });

const debtFromDoc = (doc: Doc) => {
  const wallet = (doc.wallet ?? {}) as Doc;
  return {
    id: text(doc._id),
    person: text(doc.person),
    type: text(doc.type),
    amount: num(doc.amount),
    pending: num(doc.pending),
    ...currencyColumns('currency', doc.currency),
    wallet_id: text(wallet.id),
    wallet_name: text(wallet.name),
    date: text(doc.date),
    color: text(doc.color),
    description: text(doc.description),
    status: text(doc.status) ?? 'PENDING',
    ...auditColumns(doc),
  };
};

const sideToDoc = (row: Row, side: 'from' | 'to') =>
  row[`wallet_${side}_id`] === null
    ? undefined
    : {
        id: row[`wallet_${side}_id`],
        name: row[`wallet_${side}_name`],
        excluded: bool(row[`wallet_${side}_excluded`]),
        currency: currencyOf(row, `wallet_${side}_currency`),
      };

const amountToDoc = (row: Row, side: 'from' | 'to') =>
  row[`amount_${side}_currency`] === null
    ? undefined
    : { currency: row[`amount_${side}_currency`], amount: row[`amount_${side}_amount`] };

const operationToDoc = (row: Row) =>
  compact({
    _id: row.id,
    type: row.type,
    date: row.date,
    description: row.description,
    amount: compact({
      from: amountToDoc(row, 'from'),
      to: amountToDoc(row, 'to'),
      user: {
        currency: row.amount_user_currency,
        amount: row.amount_user_amount,
        rate: compact({ from: row.amount_user_rate_from, to: row.amount_user_rate_to }),
      },
    }),
    category:
      row.category_id === null
        ? undefined
        : compact({ id: row.category_id, name: row.category_name, color: row.category_color, icon: row.category_icon }),
    wallets: compact({ from: sideToDoc(row, 'from'), to: sideToDoc(row, 'to') }),
    debt: row.debt_id === null ? undefined : { id: row.debt_id, action: row.debt_action, amount: row.debt_amount },
    investment:
      row.investment_id === null
        ? undefined
        : compact({ id: row.investment_id, action: row.investment_action, payout: row.investment_payout }),
    adjustment: bool(row.adjustment) || undefined,
    fee:
      row.fee_type === null
        ? undefined
        : compact({ type: row.fee_type, value: row.fee_value, operation: row.fee_operation_id }),
    feeOf: row.fee_of,
    ...audit(row),
  });

const sideColumns = (side: 'from' | 'to', wallets: Doc, amount: Doc) => {
  const wallet = (wallets[side] ?? null) as Doc | null;
  const value = (amount[side] ?? null) as Doc | null;
  return {
    [`wallet_${side}_id`]: text(wallet?.id),
    [`wallet_${side}_name`]: text(wallet?.name),
    [`wallet_${side}_excluded`]: wallet ? (wallet.excluded ? 1 : 0) : null,
    ...currencyColumns(`wallet_${side}_currency`, wallet?.currency),
    [`amount_${side}_currency`]: text(value?.currency),
    [`amount_${side}_amount`]: num(value?.amount),
  };
};

const operationFromDoc = (doc: Doc) => {
  const amount = (doc.amount ?? {}) as Doc;
  const user = (amount.user ?? {}) as Doc;
  const rate = (user.rate ?? {}) as Doc;
  const wallets = (doc.wallets ?? {}) as Doc;
  const category = (doc.category ?? null) as Doc | null;
  const debt = (doc.debt ?? null) as Doc | null;
  const investment = (doc.investment ?? null) as Doc | null;
  const fee = (doc.fee ?? null) as Doc | null;
  return {
    id: text(doc._id),
    type: text(doc.type),
    date: text(doc.date),
    description: text(doc.description),
    ...sideColumns('from', wallets, amount),
    ...sideColumns('to', wallets, amount),
    amount_user_currency: text(user.currency),
    amount_user_amount: num(user.amount),
    amount_user_rate_from: num(rate.from),
    amount_user_rate_to: num(rate.to),
    category_id: text(category?.id),
    category_name: text(category?.name),
    category_color: text(category?.color),
    category_icon: text(category?.icon),
    debt_id: text(debt?.id),
    debt_action: text(debt?.action),
    debt_amount: num(debt?.amount),
    investment_id: text(investment?.id),
    investment_action: text(investment?.action),
    investment_payout: text(investment?.payout),
    adjustment: doc.adjustment ? 1 : 0,
    fee_type: text(fee?.type),
    fee_value: num(fee?.value),
    fee_operation_id: text(fee?.operation),
    fee_of: text(doc.feeOf),
    ...auditColumns(doc),
  };
};

const recurrenceToDoc = (row: Row, operations: string[]) =>
  compact({
    _id: row.id,
    recurrence: row.recurrence,
    configuration: compact({
      delay: row.delay,
      end: compact({
        type: row.end_type,
        times: row.end_times,
        timesExecuted: row.end_times_executed,
        until: row.end_until,
      }),
      daysOfWeek: row.days_of_week === null ? undefined : (JSON.parse(String(row.days_of_week)) as number[]),
      sameMonthDay: row.same_month_day === null ? undefined : bool(row.same_month_day),
      lastMonthDay: row.last_month_day === null ? undefined : bool(row.last_month_day),
    }),
    operations,
    startDate: row.start_date,
    lastExecution: row.last_execution,
    nextExecution: row.next_execution,
    completed: bool(row.completed),
    ...audit(row),
  });

const recurrenceFromDoc = (doc: Doc) => {
  const configuration = (doc.configuration ?? {}) as Doc;
  const end = (configuration.end ?? {}) as Doc;
  return {
    id: text(doc._id),
    recurrence: text(doc.recurrence),
    delay: num(configuration.delay) ?? 1,
    end_type: text(end.type) ?? 'FOREVER',
    end_times: num(end.times),
    end_times_executed: num(end.timesExecuted) ?? 0,
    end_until: text(end.until),
    days_of_week: Array.isArray(configuration.daysOfWeek) ? JSON.stringify(configuration.daysOfWeek) : null,
    same_month_day: flag(configuration.sameMonthDay),
    last_month_day: flag(configuration.lastMonthDay),
    start_date: text(doc.startDate),
    last_execution: text(doc.lastExecution) ?? text(doc.startDate),
    next_execution: text(doc.nextExecution),
    completed: doc.completed ? 1 : 0,
    ...auditColumns(doc),
  };
};

const payoutToDoc = (item: Row) => ({
  _id: item.id,
  date: item.date,
  wallet: { id: item.wallet_id, name: item.wallet_name },
  amount: item.amount,
  capital: item.capital,
  result: item.result,
});

const investmentToDoc = (row: Row, returns: Row[], payouts: Row[]) =>
  compact({
    _id: row.id,
    description: row.description,
    amount: row.amount,
    currency: currencyOf(row, 'currency'),
    wallet: { id: row.wallet_id, name: row.wallet_name },
    date: row.date,
    profit: { type: row.profit_type, value: row.profit_value },
    status: row.status,
    payouts: payouts.length ? payouts.map(payoutToDoc) : undefined,
    completion:
      row.status === 'COMPLETED'
        ? compact({
            date: row.completion_date,
            variation:
              row.variation_type === null && row.variation_value === null
                ? undefined
                : { type: row.variation_type, value: row.variation_value },
            expectedProfit: row.expected_profit,
            result: row.result,
            total: row.total,
            received: row.received,
            returns: returns.map(item => ({
              wallet: { id: item.wallet_id, name: item.wallet_name },
              amount: item.amount,
            })),
          })
        : undefined,
    ...audit(row),
  });

const investmentFromDoc = (doc: Doc) => {
  const wallet = (doc.wallet ?? {}) as Doc;
  const profit = (doc.profit ?? {}) as Doc;
  const completion = (doc.completion ?? null) as Doc | null;
  const variation = (completion?.variation ?? null) as Doc | null;
  return {
    id: text(doc._id),
    description: text(doc.description),
    amount: num(doc.amount),
    ...currencyColumns('currency', doc.currency),
    wallet_id: text(wallet.id),
    wallet_name: text(wallet.name),
    date: text(doc.date),
    profit_type: text(profit.type),
    profit_value: num(profit.value),
    status: text(doc.status),
    completion_date: text(completion?.date),
    variation_type: text(variation?.type),
    variation_value: num(variation?.value),
    expected_profit: num(completion?.expectedProfit),
    result: num(completion?.result),
    total: num(completion?.total),
    received: num(completion?.received),
    ...auditColumns(doc),
  };
};

const investmentPayoutsFromDoc = (doc: Doc) => {
  const payouts = Array.isArray(doc.payouts) ? (doc.payouts as Doc[]) : [];
  return payouts.map((item, position) => {
    const wallet = (item.wallet ?? {}) as Doc;
    return {
      id: text(item._id),
      investment_id: text(doc._id),
      position,
      date: text(item.date),
      wallet_id: text(wallet.id),
      wallet_name: text(wallet.name),
      amount: num(item.amount),
      capital: num(item.capital),
      result: num(item.result),
    };
  });
};

const investmentReturnsFromDoc = (doc: Doc) => {
  const completion = (doc.completion ?? {}) as Doc;
  const returns = Array.isArray(completion.returns) ? (completion.returns as Doc[]) : [];
  return returns.map((item, position) => {
    const wallet = (item.wallet ?? {}) as Doc;
    return {
      investment_id: text(doc._id),
      position,
      wallet_id: text(wallet.id),
      wallet_name: text(wallet.name),
      amount: num(item.amount),
    };
  });
};

const all = (db: SQLiteDatabase, table: string) => db.getAllAsync<Row>(`SELECT * FROM ${table} ORDER BY rowid`);

export async function exportBackup() {
  const [profile, wallets, categories, rates, debts, operations, recurrences, links, investments, returns, payouts] =
    await runExclusive(db =>
      Promise.all([
        db.getFirstAsync<Row>('SELECT * FROM profile WHERE id = 1'),
        all(db, 'wallets'),
        all(db, 'categories'),
        all(db, 'exchange_rates'),
        all(db, 'debts'),
        all(db, 'operations'),
        all(db, 'recurrences'),
        db.getAllAsync<Row>(
          'SELECT recurrence_id, operation_id FROM recurrence_operations ORDER BY recurrence_id, position',
        ),
        all(db, 'investments'),
        db.getAllAsync<Row>('SELECT * FROM investment_returns ORDER BY investment_id, position'),
        db.getAllAsync<Row>('SELECT * FROM investment_payouts ORDER BY investment_id, position'),
      ]),
    );
  if (!profile) throw new InvalidBackupError();
  const operationsOf = (id: unknown) =>
    links.filter(link => link.recurrence_id === id).map(link => String(link.operation_id));
  const returnsOf = (id: unknown) => returns.filter(item => item.investment_id === id);
  const payoutsOf = (id: unknown) => payouts.filter(item => item.investment_id === id);
  const backup = {
    ...FORMAT,
    exportedAt: new Date().toISOString(),
    user: compact({
      firstName: profile.first_name,
      lastName: profile.last_name,
      currency: currencyOf(profile, 'currency'),
      createdAt: profile.created_at,
      updatedAt: profile.updated_at,
    }),
    wallets: wallets.map(walletToDoc),
    categories: categories.map(categoryToDoc),
    currencyExchanges: rates.map(rateToDoc),
    debts: debts.map(debtToDoc),
    investments: investments.map(row => investmentToDoc(row, returnsOf(row.id), payoutsOf(row.id))),
    operations: operations.map(operationToDoc),
    recurrences: recurrences.map(row => recurrenceToDoc(row, operationsOf(row.id))),
  };
  return JSON.stringify(backup, null, 2);
}

async function insertRow(db: SQLiteDatabase, table: string, row: Record<string, string | number | null>) {
  const columns = Object.keys(row);
  await db.runAsync(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    columns.map(column => row[column]),
  );
}

const listOf = (value: unknown) => {
  if (!Array.isArray(value)) throw new InvalidBackupError();
  return value as Doc[];
};

const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value);

const hasCompletion = (doc: Doc) => {
  if (doc?.status !== 'COMPLETED') return true;
  const completion = (doc.completion ?? null) as Doc | null;
  if (!completion || text(completion.date) === null) return false;
  if (!finite(completion.expectedProfit) || !finite(completion.result) || !finite(completion.total)) return false;
  const variation = (completion.variation ?? null) as Doc | null;
  if (variation && (text(variation.type) === null || !finite(variation.value))) return false;
  const returns = completion.returns;
  const received = finite(completion.received) ? (completion.received as number) : 0;
  return (completion.total as number) <= received || (Array.isArray(returns) && returns.length > 0);
};

const investmentsOf = (value: unknown) => {
  const investments = listOf(value);
  if (!investments.every(hasCompletion)) throw new InvalidBackupError();
  return investments;
};

export function parseBackup(content: string) {
  let data: Doc;
  try {
    data = JSON.parse(content) as Doc;
  } catch {
    throw new InvalidBackupError();
  }
  const knownVersion = data?.version === FORMAT.version || data?.version === VERSION_WITHOUT_INVESTMENTS;
  if (!data || data.app !== FORMAT.app || !knownVersion) throw new InvalidBackupError();
  const user = (data.user ?? null) as Doc | null;
  const currency = (user?.currency ?? null) as Doc | null;
  if (!user?.firstName || !user.lastName || !currency?.code || !currency.type) throw new InvalidBackupError();
  return {
    user,
    wallets: listOf(data.wallets),
    categories: listOf(data.categories),
    currencyExchanges: listOf(data.currencyExchanges),
    debts: listOf(data.debts),
    investments: data.version === VERSION_WITHOUT_INVESTMENTS ? [] : investmentsOf(data.investments),
    operations: listOf(data.operations),
    recurrences: listOf(data.recurrences),
  };
}

export async function importBackup(content: string) {
  const backup = parseBackup(content);
  const now = new Date().toISOString();
  await runExclusive(async db => {
    for (const table of TABLES_TO_CLEAR) await db.runAsync(`DELETE FROM ${table}`);
    await insertRow(db, 'profile', {
      id: 1,
      first_name: text(backup.user.firstName),
      last_name: text(backup.user.lastName),
      ...currencyColumns('currency', backup.user.currency),
      created_at: text(backup.user.createdAt) ?? now,
      updated_at: text(backup.user.updatedAt) ?? now,
    });
    for (const doc of backup.wallets) await insertRow(db, 'wallets', walletFromDoc(doc));
    for (const doc of backup.categories) await insertRow(db, 'categories', categoryFromDoc(doc));
    for (const doc of backup.currencyExchanges) await insertRow(db, 'exchange_rates', rateFromDoc(doc));
    for (const doc of backup.debts) await insertRow(db, 'debts', debtFromDoc(doc));
    for (const doc of backup.investments) {
      await insertRow(db, 'investments', investmentFromDoc(doc));
      for (const row of investmentReturnsFromDoc(doc)) await insertRow(db, 'investment_returns', row);
      for (const row of investmentPayoutsFromDoc(doc)) await insertRow(db, 'investment_payouts', row);
    }
    for (const doc of backup.operations) await insertRow(db, 'operations', operationFromDoc(doc));
    for (const doc of backup.recurrences) {
      await insertRow(db, 'recurrences', recurrenceFromDoc(doc));
      const operations = Array.isArray(doc.operations) ? (doc.operations as unknown[]).map(String) : [];
      for (const [position, operationId] of operations.entries()) {
        await insertRow(db, 'recurrence_operations', {
          recurrence_id: text(doc._id),
          operation_id: operationId,
          position,
        });
      }
    }
  });
}
