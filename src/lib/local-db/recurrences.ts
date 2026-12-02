import type { SQLiteDatabase } from 'expo-sqlite';

import type { Operation } from '@/features/operations/operations-api';
import type { Frequency, RecurrenceDocument, RecurrenceEnd } from '@/features/operations/recurrence-form-api';
import type { RecurrenceItem, RecurrenceSummary } from '@/features/wallets/wallets-api';
import { ApiError } from '@/lib/api';

import { getDatabase } from './database';
import { newId } from './ids';
import { notFound } from './money';
import {
  NEXT_EXECUTION,
  getNextExecution,
  isRecurrenceCompleted,
  toScheduleDay,
  type ScheduleConfiguration,
  type ScheduleEnd,
} from './next-execution';
import { buildAmount, buildCategory, buildWallets, isCategoryType } from './operation-builders';
import { insertOperation, OPERATION_COLUMNS, readOperationDraft, toOperation, type NewOperation } from './operations';
import { findProfile, profileOf, readProfile, type LocalProfile } from './profile';
import { runExclusive } from './queue';
import { userConverter } from './summary';

export type RecurrencePayload = {
  recurrence: Frequency;
  configuration: {
    delay: number;
    end: { type: string; times?: number; until?: string };
    daysOfWeek?: number[];
    sameMonthDay?: boolean;
    lastMonthDay?: boolean;
  };
};

type RecurrenceRow = {
  id: string;
  recurrence: Frequency;
  delay: number;
  end_type: RecurrenceEnd;
  end_times: number | null;
  end_times_executed: number;
  end_until: string | null;
  days_of_week: string | null;
  same_month_day: number | null;
  last_month_day: number | null;
  start_date: string;
  last_execution: string;
  next_execution: string | null;
  completed: number;
};

const RECURRENCE_COLUMNS = `id, recurrence, delay, end_type, end_times, end_times_executed, end_until, days_of_week,
  same_month_day, last_month_day, start_date, last_execution, next_execution, completed`;

const JOINED_OPERATION_COLUMNS = OPERATION_COLUMNS.replace(/(^|,\s*)/g, '$1operations.');

const configurationOf = (row: RecurrenceRow): ScheduleConfiguration => ({
  delay: row.delay,
  ...(row.days_of_week ? { daysOfWeek: JSON.parse(row.days_of_week) as number[] } : {}),
  ...(row.same_month_day !== null ? { sameMonthDay: row.same_month_day === 1 } : {}),
  ...(row.last_month_day !== null ? { lastMonthDay: row.last_month_day === 1 } : {}),
});

const endOf = (row: RecurrenceRow): ScheduleEnd => ({
  type: row.end_type,
  times: row.end_times ?? undefined,
  timesExecuted: row.end_times_executed,
  until: row.end_until ?? undefined,
});

const flag = (value?: boolean) => (value === undefined ? null : value ? 1 : 0);

export async function createLocalRecurrence(operationId: string, { recurrence, configuration }: RecurrencePayload) {
  const id = newId();
  await runExclusive(async db => {
    const operation = await readOperationDraft(db, operationId);
    if (!operation) throw notFound();
    if (operation.debt) throw new ApiError(400, 'DEBT_OPERATION_NOT_RECURRENT');
    if (operation.investment) throw new ApiError(400, 'INVESTMENT_OPERATION_NOT_RECURRENT');
    if (operation.type === 'OPENING') throw new ApiError(400, 'OPENING_OPERATION_NOT_RECURRENT');

    const end: ScheduleEnd = {
      type: configuration.end.type as RecurrenceEnd,
      times: configuration.end.times,
      timesExecuted: 0,
      until: configuration.end.until,
    };
    const startDate = toScheduleDay(operation.date).toDate();
    const nextExecution = getNextExecution({ recurrence, startDate, configuration }, startDate);
    const completed = isRecurrenceCompleted(end, nextExecution);
    const now = new Date().toISOString();

    await db.runAsync(
      `INSERT INTO recurrences (id, recurrence, delay, end_type, end_times, end_times_executed, end_until, days_of_week,
         same_month_day, last_month_day, start_date, last_execution, next_execution, completed, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        recurrence,
        configuration.delay,
        end.type ?? 'FOREVER',
        end.times ?? null,
        end.until ? toScheduleDay(end.until).toISOString() : null,
        configuration.daysOfWeek ? JSON.stringify(configuration.daysOfWeek) : null,
        flag(configuration.sameMonthDay),
        flag(configuration.lastMonthDay),
        startDate.toISOString(),
        startDate.toISOString(),
        completed ? null : nextExecution.toISOString(),
        completed ? 1 : 0,
        now,
        now,
      ],
    );
    await db.runAsync('INSERT INTO recurrence_operations (recurrence_id, operation_id, position) VALUES (?, ?, 0)', [
      id,
      operationId,
    ]);
  });
  return { _id: id };
}

/** Every recurrence, finished ones included (last), the active ones by their next execution. */
export async function listLocalRecurrences(): Promise<RecurrenceItem[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<RecurrenceRow>(
    `SELECT ${RECURRENCE_COLUMNS} FROM recurrences WHERE deleted = 0
     ORDER BY completed, next_execution IS NULL, next_execution, id`,
  );
  return Promise.all(
    rows.map(async row => {
      const links = await db.getAllAsync<{ operation_id: string }>(
        'SELECT operation_id FROM recurrence_operations WHERE recurrence_id = ? ORDER BY position',
        [row.id],
      );
      const template = await findTemplate(db, row.id);
      return {
        recurrence: {
          _id: row.id,
          recurrence: row.recurrence,
          nextExecution: row.next_execution,
          completed: row.completed === 1,
          operations: links.map(link => link.operation_id),
        },
        ...(template ? { template: toOperation(template) } : {}),
      };
    }),
  );
}

const timesPerMonth = (row: Pick<RecurrenceRow, 'recurrence' | 'delay' | 'days_of_week'>) => {
  const delay = Math.max(row.delay || 1, 1);
  const days = Math.max(row.days_of_week ? (JSON.parse(row.days_of_week) as number[]).length : 0, 1);
  if (row.recurrence === 'DAILY') return 365 / 12 / delay;
  if (row.recurrence === 'WEEKLY') return (days * 52) / 12 / delay;
  if (row.recurrence === 'YEARLY') return 1 / (12 * delay);
  return 1 / delay;
};

export async function localRecurrenceSummary(): Promise<RecurrenceSummary> {
  const db = await getDatabase();
  const profile = await profileOf(db);
  const rows = await db.getAllAsync<Pick<RecurrenceRow, 'id' | 'recurrence' | 'delay' | 'days_of_week'>>(
    'SELECT id, recurrence, delay, days_of_week FROM recurrences WHERE deleted = 0 AND completed = 0',
  );
  const converter = userConverter(db, profile.currency);
  const sums = { INCOME: { total: 0, count: 0 }, EXPENSE: { total: 0, count: 0 } };
  for (const row of rows) {
    const template = await findTemplate(db, row.id);
    if (!template) continue;
    const operation = toOperation(template);
    if (operation.type !== 'INCOME' && operation.type !== 'EXPENSE') continue;
    const side = operation.type === 'INCOME' ? operation.amount.to : operation.amount.from;
    if (!side) continue;
    sums[operation.type].total += await converter.toUser(side.amount * timesPerMonth(row), side.currency);
    sums[operation.type].count += 1;
  }
  const income = { total: converter.round(sums.INCOME.total), count: sums.INCOME.count };
  const expense = { total: converter.round(sums.EXPENSE.total), count: sums.EXPENSE.count };
  return {
    currency: profile.currency,
    income,
    expense,
    net: converter.round(income.total - expense.total),
    missingRates: converter.missingRates(),
  };
}

async function findTemplate(db: SQLiteDatabase, recurrenceId: string) {
  return db.getFirstAsync<Parameters<typeof toOperation>[0]>(
    `SELECT ${JOINED_OPERATION_COLUMNS} FROM operations
     JOIN recurrence_operations ON recurrence_operations.operation_id = operations.id
     WHERE recurrence_operations.recurrence_id = ? AND operations.deleted = 0
     ORDER BY operations.date DESC, operations.id DESC LIMIT 1`,
    [recurrenceId],
  );
}

async function complete(db: SQLiteDatabase, id: string) {
  await db.runAsync('UPDATE recurrences SET completed = 1, next_execution = NULL, updated_at = ? WHERE id = ?', [
    new Date().toISOString(),
    id,
  ]);
}

async function prepareCopy(db: SQLiteDatabase, template: NewOperation, date: Date, profile: LocalProfile) {
  const sourceSide = template.type === 'INCOME' ? template.to : template.from;
  let references: Pick<NewOperation, 'category'> & { wallets: Awaited<ReturnType<typeof buildWallets>> };
  try {
    references = {
      wallets: await buildWallets(db, template.type, { from: template.from?.wallet.id, to: template.to?.wallet.id }),
      ...(isCategoryType(template.type) && template.category
        ? { category: await buildCategory(db, template.type, template.category.id) }
        : {}),
    };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
  const operation: NewOperation = {
    type: template.type,
    date: date.toISOString(),
    description: template.description,
    ...(await buildAmount(db, sourceSide!.amount, template.type, references.wallets, profile)),
    ...(references.category ? { category: references.category } : {}),
  };
  return operation;
}

type CopyResult = { created: boolean; next: string | null };

const STOP: CopyResult = { created: false, next: null };

async function createCopy(db: SQLiteDatabase, id: string, expected: string, now: Date): Promise<CopyResult> {
  const row = await db.getFirstAsync<RecurrenceRow>(
    `SELECT ${RECURRENCE_COLUMNS} FROM recurrences WHERE id = ? AND deleted = 0 AND completed = 0`,
    [id],
  );
  const scheduled = new Date(expected);
  if (!row || row.next_execution !== expected || scheduled > now) return STOP;
  const profile = await findProfile(db);
  if (!profile) return STOP;

  const templateRow = await findTemplate(db, id);
  const template = templateRow ? await readOperationDraft(db, templateRow.id) : null;
  const copy = template ? await prepareCopy(db, template, scheduled, profile) : null;
  if (!copy) {
    await complete(db, id);
    return STOP;
  }

  const start = toScheduleDay(row.start_date);
  const following = NEXT_EXECUTION[row.recurrence](start, toScheduleDay(scheduled), configurationOf(row));
  const executed = row.end_times_executed + 1;
  const done = isRecurrenceCompleted({ ...endOf(row), timesExecuted: executed }, following.toDate());
  const next = done ? null : following.toDate().toISOString();

  const operationId = await insertOperation(db, copy);
  await db.runAsync(
    `UPDATE recurrences SET last_execution = ?, next_execution = ?, completed = ?, end_times_executed = ?, updated_at = ?
     WHERE id = ?`,
    [scheduled.toISOString(), next, done ? 1 : 0, executed, new Date().toISOString(), id],
  );
  await db.runAsync(
    `INSERT INTO recurrence_operations (recurrence_id, operation_id, position)
     VALUES (?, ?, (SELECT COUNT(*) FROM recurrence_operations WHERE recurrence_id = ?))`,
    [id, operationId, id],
  );
  return { created: true, next };
}

async function processRecurrence(id: string, nextExecution: string, now: Date) {
  let expected: string | null = nextExecution;
  let created = 0;
  while (expected) {
    const current: string = expected;
    const result = await runExclusive(db => createCopy(db, id, current, now));
    if (result.created) created++;
    expected = result.next;
  }
  return created;
}

let running: Promise<number> | null = null;

async function runDue(now: Date) {
  const profile = await readProfile();
  if (!profile) return 0;
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ id: string; next_execution: string }>(
    `SELECT id, next_execution FROM recurrences
     WHERE deleted = 0 AND completed = 0 AND next_execution IS NOT NULL AND next_execution <= ? ORDER BY id`,
    [now.toISOString()],
  );
  let created = 0;
  for (const row of rows) {
    created += await processRecurrence(row.id, row.next_execution, now).catch(() => 0);
  }
  return created;
}

export function runDueRecurrences(now = new Date()) {
  running ??= runDue(now).finally(() => {
    running = null;
  });
  return running;
}

async function findRecurrenceRow(db: SQLiteDatabase, id: string) {
  const row = await db.getFirstAsync<RecurrenceRow>(
    `SELECT ${RECURRENCE_COLUMNS} FROM recurrences WHERE id = ? AND deleted = 0`,
    [id],
  );
  if (!row) throw notFound();
  return row;
}

const toDocument = (row: RecurrenceRow, operations: string[]): RecurrenceDocument => ({
  _id: row.id,
  recurrence: row.recurrence,
  configuration: {
    ...configurationOf(row),
    end: {
      type: row.end_type,
      ...(row.end_times !== null ? { times: row.end_times } : {}),
      timesExecuted: row.end_times_executed,
      ...(row.end_until ? { until: row.end_until } : {}),
    },
  },
  operations,
  startDate: row.start_date,
  lastExecution: row.last_execution,
  nextExecution: row.next_execution,
  completed: row.completed === 1,
});

export async function getLocalRecurrence(id: string): Promise<{ recurrence: RecurrenceDocument; operations: Operation[] }> {
  const db = await getDatabase();
  const row = await findRecurrenceRow(db, id);
  const links = await db.getAllAsync<{ operation_id: string }>(
    'SELECT operation_id FROM recurrence_operations WHERE recurrence_id = ? ORDER BY position',
    [id],
  );
  const rows = await db.getAllAsync<Parameters<typeof toOperation>[0]>(
    `SELECT ${JOINED_OPERATION_COLUMNS} FROM operations
     JOIN recurrence_operations ON recurrence_operations.operation_id = operations.id
     WHERE recurrence_operations.recurrence_id = ? AND operations.deleted = 0
     ORDER BY operations.date DESC, operations.id DESC`,
    [id],
  );
  return {
    recurrence: toDocument(
      row,
      links.map(link => link.operation_id),
    ),
    operations: rows.map(toOperation),
  };
}

/** A finished recurrence is history: it can be read, but not edited or removed (as `RECURRENCE_COMPLETED_LOCKED` in the API). */
function assertNotCompleted(row: RecurrenceRow) {
  if (row.completed === 1) throw new ApiError(400, 'RECURRENCE_COMPLETED_LOCKED');
}

export async function updateLocalRecurrence(id: string, { recurrence, configuration }: RecurrencePayload) {
  await runExclusive(async db => {
    const row = await findRecurrenceRow(db, id);
    assertNotCompleted(row);
    const { end: requestedEnd, ...rest } = configuration;
    const current = endOf(row);
    const end: ScheduleEnd = {
      ...current,
      ...(requestedEnd.type ? { type: requestedEnd.type as RecurrenceEnd } : {}),
      ...(requestedEnd.times !== undefined ? { times: requestedEnd.times } : {}),
      ...(requestedEnd.until !== undefined ? { until: requestedEnd.until } : {}),
    };
    const merged: ScheduleConfiguration = { ...configurationOf(row), ...rest };
    const nextExecution = getNextExecution(
      { recurrence, startDate: row.start_date, configuration: merged },
      row.last_execution,
    );
    const completed = isRecurrenceCompleted(end, nextExecution);
    await db.runAsync(
      `UPDATE recurrences SET recurrence = ?, delay = ?, end_type = ?, end_times = ?, end_until = ?, days_of_week = ?,
         same_month_day = ?, last_month_day = ?, next_execution = ?, completed = ?, updated_at = ? WHERE id = ?`,
      [
        recurrence,
        merged.delay ?? 1,
        end.type ?? 'FOREVER',
        end.times ?? null,
        end.until ? toScheduleDay(end.until).toISOString() : null,
        merged.daysOfWeek ? JSON.stringify(merged.daysOfWeek) : null,
        flag(merged.sameMonthDay),
        flag(merged.lastMonthDay),
        completed ? null : nextExecution.toISOString(),
        completed ? 1 : 0,
        new Date().toISOString(),
        id,
      ],
    );
  });
  return { _id: id };
}

export async function deleteLocalRecurrence(id: string) {
  await runExclusive(async db => {
    assertNotCompleted(await findRecurrenceRow(db, id));
    const now = new Date().toISOString();
    await db.runAsync('UPDATE recurrences SET deleted = 1, deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, id]);
  });
}
